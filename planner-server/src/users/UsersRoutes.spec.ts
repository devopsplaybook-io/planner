/* eslint-disable @typescript-eslint/no-explicit-any */
import Fastify from "fastify";
import { FastifyInstance } from "fastify";
import {
  CALENDAR_ICS_MAX_EVENTS,
  LoginRateLimiter,
  UsersRoutes,
} from "./UsersRoutes";
import { ApiKey } from "../model/ApiKey";
import { Task } from "../model/Task";
import { User } from "../model/User";
import {
  AuthGenerateJWT,
  AuthGetInteractiveSession,
  AuthGetUserSession,
  AuthInvalidateUserCache,
  AuthMustBeAdmin,
} from "./Auth";
import {
  UserPasswordCheckPassword,
  UserPasswordCompareDummy,
  UserPasswordSetPassword,
  UserPasswordValidate,
} from "./UserPassword";
import {
  UsersDataAdd,
  UsersDataDelete,
  UsersDataGet,
  UsersDataGetByName,
  UsersDataList,
  UsersDataUpdatePassword,
  UsersDataUpdateUser,
} from "./UsersData";
import {
  ApiKeysDataAdd,
  ApiKeysDataDeleteByUserId,
  ApiKeysDataGetByKey,
  ApiKeysDataGetByUserId,
  ApiKeysDataList,
} from "./ApiKeysData";
import { TasksDataList } from "../tasks/TasksData";
import { ProjectsDataList } from "../projects/ProjectsData";

jest.mock("./Auth", () => ({
  AuthGenerateJWT: jest.fn(),
  AuthGetInteractiveSession: jest.fn(),
  AuthGetUserSession: jest.fn(),
  AuthInvalidateUserCache: jest.fn(),
  AuthMustBeAdmin: jest.fn(),
}));

jest.mock("./UserPassword", () => {
  const actual = jest.requireActual("./UserPassword");
  return {
    ...actual,
    UserPasswordCheckPassword: jest.fn(),
    UserPasswordCompareDummy: jest.fn(async () => undefined),
    UserPasswordSetPassword: jest.fn(),
    UserPasswordValidate: jest.fn(actual.UserPasswordValidate),
  };
});

jest.mock("./UsersData", () => ({
  UsersDataAdd: jest.fn(),
  UsersDataDelete: jest.fn(),
  UsersDataGet: jest.fn(),
  UsersDataGetByName: jest.fn(),
  UsersDataList: jest.fn(async () => []),
  UsersDataUpdatePassword: jest.fn(),
  UsersDataUpdateUser: jest.fn(),
}));

jest.mock("./ApiKeysData", () => ({
  ApiKeysDataAdd: jest.fn(),
  ApiKeysDataDeleteByUserId: jest.fn(),
  ApiKeysDataGetByKey: jest.fn(),
  ApiKeysDataGetByUserId: jest.fn(),
  ApiKeysDataList: jest.fn(async () => []),
}));

jest.mock("../tasks/TasksData", () => ({
  TasksDataList: jest.fn(async () => []),
}));

jest.mock("../projects/ProjectsData", () => ({
  ProjectsDataList: jest.fn(async () => []),
}));

function makeUser(overrides: Record<string, unknown> = {}): User {
  const user = new User();
  user.name = "User";
  Object.assign(user, overrides);
  return user;
}

describe("LoginRateLimiter", () => {
  it("should allow requests below the failure limit", () => {
    const limiter = new LoginRateLimiter(3, 1000);
    limiter.registerFailure("k", 0);
    limiter.registerFailure("k", 0);
    expect(limiter.retryAfterSeconds("k", 0)).toBe(0);
  });

  it("should block at the limit and report the retry delay", () => {
    const limiter = new LoginRateLimiter(2, 60000);
    limiter.registerFailure("k", 0);
    limiter.registerFailure("k", 1000);
    const retry = limiter.retryAfterSeconds("k", 1000);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
  });

  it("should forget failures outside the window", () => {
    const limiter = new LoginRateLimiter(1, 1000);
    limiter.registerFailure("k", 0);
    expect(limiter.retryAfterSeconds("k", 500)).toBeGreaterThan(0);
    expect(limiter.retryAfterSeconds("k", 2000)).toBe(0);
  });

  it("should clear the key on reset (successful login)", () => {
    const limiter = new LoginRateLimiter(1, 60000);
    limiter.registerFailure("k", 0);
    limiter.reset("k");
    expect(limiter.retryAfterSeconds("k", 0)).toBe(0);
  });

  it("should keep different keys independent", () => {
    const limiter = new LoginRateLimiter(1, 60000);
    limiter.registerFailure("a", 0);
    expect(limiter.retryAfterSeconds("b", 0)).toBe(0);
  });

  it("should sweep fully expired keys and keep recent ones", () => {
    const limiter = new LoginRateLimiter(2, 1000);
    limiter.registerFailure("old|alice", 1000);
    limiter.registerFailure("fresh|bob", 5000);
    expect(limiter.size()).toBe(2);

    expect(limiter.sweep(4500)).toBe(1);
    expect(limiter.size()).toBe(1);

    // The fresh key was not pruned and is still usable
    expect(limiter.retryAfterSeconds("fresh|bob", 4500)).toBe(0);
    limiter.registerFailure("fresh|bob", 4500);
    expect(limiter.retryAfterSeconds("fresh|bob", 4500)).toBeGreaterThan(0);
  });

  it("should keep a fresh lockout after a sweep", () => {
    const limiter = new LoginRateLimiter(2, 60000);
    limiter.registerFailure("ip|carol", 1000);
    limiter.registerFailure("ip|carol", 2000);

    expect(limiter.sweep(2500)).toBe(0);
    expect(limiter.size()).toBe(1);
    expect(limiter.retryAfterSeconds("ip|carol", 2500)).toBeGreaterThan(0);
  });
});

describe("UsersRoutes", () => {
  let app: FastifyInstance;

  const userSession = {
    isAuthenticated: true,
    userId: "user-1",
    userName: "User",
    role: "user" as const,
  };

  const adminSession = {
    isAuthenticated: true,
    userId: "admin-1",
    userName: "Admin",
    role: "admin" as const,
  };

  beforeAll(async () => {
    app = Fastify();
    await new UsersRoutes().getRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (AuthGetInteractiveSession as jest.Mock).mockResolvedValue(null);
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (AuthMustBeAdmin as jest.Mock).mockResolvedValue(undefined);
    (AuthGenerateJWT as jest.Mock).mockResolvedValue("fake-token");
  });

  afterAll(async () => {
    await app.close();
  });

  // ==================== SESSION (Login) ====================
  it("should refresh the token for an already authenticated session", async () => {
    const user = makeUser({ id: "user-1", name: "alice" });
    (AuthGetInteractiveSession as jest.Mock).mockResolvedValue({
      userId: "user-1",
      userName: "User",
      role: "user",
      credentialType: "jwt",
    });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({ method: "POST", url: "/session", payload: {} });

    expect(res.statusCode).toBe(201);
    expect(res.json().token).toBe("fake-token");
    expect(UsersDataGet).toHaveBeenCalledWith("user-1");
  });

  it("should not mint a token from an API-key-only request", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/session",
      headers: { "x-api-key": "pk_x" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Missing: Name");
    expect(AuthGenerateJWT).not.toHaveBeenCalled();
    expect(res.json().token).toBeUndefined();
  });

  it("should mint a token when a JWT and an API key are both present", async () => {
    const user = makeUser({ id: "user-1", name: "alice" });
    (AuthGetInteractiveSession as jest.Mock).mockResolvedValue({
      userId: "user-1",
      userName: "User",
      role: "user",
      credentialType: "jwt",
    });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({
      method: "POST",
      url: "/session",
      headers: { authorization: "Bearer token", "x-api-key": "pk_x" },
      payload: {},
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().token).toBe("fake-token");
  });

  it("should answer 400 when the name is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/session",
      payload: { password: "x" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("should answer 400 (not 500) when the session body is missing", async () => {
    const res = await app.inject({ method: "POST", url: "/session" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Missing: Name");
    expect(UsersDataGetByName).not.toHaveBeenCalled();
  });

  it("should answer 400 for a malformed JSON session body", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/session",
      headers: { "content-type": "application/json" },
      payload: '{"name":',
    });
    expect(res.statusCode).toBe(400);
    expect(UsersDataGetByName).not.toHaveBeenCalled();
  });

  it("should answer 403 for unknown credentials without leaking which part failed", async () => {
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "POST",
      url: "/session",
      payload: { name: "ghost", password: "x" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Authentication Failed" });
    // The miss performs the same bcrypt work as a wrong password
    expect(UserPasswordCompareDummy).toHaveBeenCalledWith("x");
    expect(UserPasswordValidate).not.toHaveBeenCalled();
  });

  it("should answer 201 with a token on a correct login", async () => {
    const user = makeUser({ id: "user-1", name: "alice" });
    (UsersDataGetByName as jest.Mock).mockResolvedValue(user);
    (UserPasswordCheckPassword as jest.Mock).mockResolvedValue(true);

    const res = await app.inject({
      method: "POST",
      url: "/session",
      payload: { name: "alice", password: "pw" },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().token).toBe("fake-token");
    expect(res.json().user).toEqual(user.toTransportJson());
  });

  it("should let a legacy short password log in without policy validation", async () => {
    const user = makeUser({ id: "user-1", name: "legacy" });
    (UsersDataGetByName as jest.Mock).mockResolvedValue(user);
    (UserPasswordCheckPassword as jest.Mock).mockResolvedValue(true);

    const res = await app.inject({
      method: "POST",
      url: "/session",
      payload: { name: "legacy", password: "pw" },
    });

    expect(res.statusCode).toBe(201);
    expect(UserPasswordValidate).not.toHaveBeenCalled();
  });

  it("should answer 429 with Retry-After after too many failures", async () => {
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);
    const payload = { name: "bruteforce-target", password: "wrong" };

    for (let i = 0; i < 10; i++) {
      const res = await app.inject({ method: "POST", url: "/session", payload });
      expect(res.statusCode).toBe(403);
    }

    const blocked = await app.inject({ method: "POST", url: "/session", payload });
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });

  // ==================== CURRENT USER ====================
  it("should return the authenticated identity without minting a token", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/me",
      headers: { "x-api-key": "pk_x" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      user: { id: "user-1", name: "User", role: "user" },
    });
    expect(res.json().token).toBeUndefined();
    expect(AuthGenerateJWT).not.toHaveBeenCalled();
  });

  it("should resolve /me from either credential, not the interactive-only path", async () => {
    await app.inject({
      method: "GET",
      url: "/me",
      headers: { "x-api-key": "pk_x" },
    });

    expect(AuthGetUserSession).toHaveBeenCalled();
    expect(AuthGetInteractiveSession).not.toHaveBeenCalled();
  });

  it("should answer 401 on /me when unauthenticated", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });

    const res = await app.inject({ method: "GET", url: "/me" });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "Access Denied" });
  });

  // ==================== LIST (Admin) ====================
  it("should answer 401 for the user list without a session", async () => {
    (AuthMustBeAdmin as jest.Mock).mockImplementation(
      async (_req: any, res: any) => {
        res.status(401).send({ error: "Access Denied" });
        throw new Error("Access Denied");
      },
    );
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(401);
  });

  it("should attach api key metadata (never key material) to the user list", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue(adminSession);
    (UsersDataList as jest.Mock).mockResolvedValue([
      makeUser({ id: "u1", name: "with-key" }),
      makeUser({ id: "u2", name: "without-key" }),
    ]);
    (ApiKeysDataList as jest.Mock).mockResolvedValue([
      ApiKey.fromJson({
        id: "key-1",
        userId: "u1",
        key: "",
        keyHash: "hash-1",
        keyPrefix: "pk_12345",
        expiresAt: null,
        dateCreated: "2026-01-01T00:00:00.000Z",
      }),
    ]);

    const res = await app.inject({ method: "GET", url: "/" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body[0].apiKey).toEqual({
      keyPrefix: "pk_12345",
      expiresAt: null,
      dateCreated: "2026-01-01T00:00:00.000Z",
    });
    expect(body[1].apiKey).toBeNull();
    expect(JSON.stringify(body)).not.toContain("hash-1");
  });

  // ==================== USER PICKER ====================
  it("should answer 401 for the picker without a session", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    const res = await app.inject({ method: "GET", url: "/picker" });
    expect(res.statusCode).toBe(401);
  });

  it("should expose only id and name in the picker", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([
      makeUser({ id: "u1", name: "alice" }),
    ]);
    const res = await app.inject({ method: "GET", url: "/picker" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ id: "u1", name: "alice" }]);
  });

  // ==================== CREATE (bootstrap) ====================
  it("should create the very first user as admin without authentication", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([]);
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);

    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "root", password: "password123" },
    });

    expect(res.statusCode).toBe(201);
    expect(AuthMustBeAdmin).not.toHaveBeenCalled();
    expect((UsersDataAdd as jest.Mock).mock.calls[0][0].role).toBe("admin");
  });

  it("should enforce admin rights once a user exists", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([makeUser({ id: "u1" })]);
    (AuthMustBeAdmin as jest.Mock).mockImplementation(
      async (_req: any, res: any) => {
        res.status(403).send({ error: "Access Denied" });
        throw new Error("Access Denied");
      },
    );

    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "newbie", password: "password123" },
    });

    expect(res.statusCode).toBe(403);
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  it("should answer 400 (not 500) when the user creation body is missing", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([]);
    const res = await app.inject({ method: "POST", url: "/" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Missing: Name");
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  it("should reject a too short password on user creation without writing", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([]);
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);

    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "shorty", password: "1234567" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(
      "Invalid: Password (minimum 8 characters)",
    );
    expect(UserPasswordSetPassword).not.toHaveBeenCalled();
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  it("should answer 409 when the username already exists", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([]);
    (UsersDataGetByName as jest.Mock).mockResolvedValue(
      makeUser({ id: "u1", name: "taken" }),
    );

    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "taken", password: "password123" },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("Username Already Exists");
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  it("should answer 409 when the insert loses the unique-name race", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([]);
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);
    (UsersDataAdd as jest.Mock).mockRejectedValueOnce({
      code: "SQLITE_CONSTRAINT_UNIQUE",
      message: "UNIQUE constraint failed: users.name",
    });

    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "racy", password: "password123" },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("Username Already Exists");
  });

  it("should rethrow other database errors on user creation", async () => {
    (UsersDataList as jest.Mock).mockResolvedValue([]);
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);
    (UsersDataAdd as jest.Mock).mockRejectedValueOnce(
      new Error("database is locked"),
    );

    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { name: "broken", password: "password123" },
    });

    expect(res.statusCode).toBe(500);
  });

  // ==================== OWN PASSWORD ====================
  it("should answer 401 for the own-password change without a session", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    const res = await app.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "newPassword123", passwordOld: "old" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("should answer 403 when the old password is wrong", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue(makeUser());
    (UserPasswordCheckPassword as jest.Mock).mockResolvedValue(false);
    const res = await app.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "newPassword123", passwordOld: "wrong" },
    });
    expect(res.statusCode).toBe(403);
    expect(UsersDataUpdatePassword).not.toHaveBeenCalled();
  });

  it("should answer 400 (not 500) when the password change body is missing", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue(makeUser());
    const res = await app.inject({ method: "PUT", url: "/password" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Missing: Password");
    expect(UsersDataUpdatePassword).not.toHaveBeenCalled();
  });

  it("should reject a too short new password without checking the old one or writing", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue(makeUser());

    const res = await app.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "1234567", passwordOld: "old" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(
      "Invalid: Password (minimum 8 characters)",
    );
    expect(UserPasswordCheckPassword).not.toHaveBeenCalled();
    expect(UserPasswordSetPassword).not.toHaveBeenCalled();
    expect(UsersDataUpdatePassword).not.toHaveBeenCalled();
  });

  it("should still accept a short legacy password as passwordOld", async () => {
    const user = makeUser({ id: "user-1" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);
    (UserPasswordCheckPassword as jest.Mock).mockResolvedValue(true);

    const res = await app.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "newPassword123", passwordOld: "pw" },
    });

    expect(res.statusCode).toBe(201);
    expect(UserPasswordCheckPassword).toHaveBeenCalledWith(user, "pw");
    expect(UsersDataUpdatePassword).toHaveBeenCalledWith(user);
  });

  it("should change the password and revoke every session", async () => {
    const user = makeUser({ id: "user-1" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);
    (UserPasswordCheckPassword as jest.Mock).mockResolvedValue(true);

    const res = await app.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "newPassword123", passwordOld: "old" },
    });

    expect(res.statusCode).toBe(201);
    expect(UserPasswordSetPassword).toHaveBeenCalled();
    expect(UsersDataUpdatePassword).toHaveBeenCalledWith(user);
    expect(AuthInvalidateUserCache).toHaveBeenCalledWith("user-1");
  });

  // ==================== ADMIN: UPDATE USER ====================
  it("should refuse to demote the last remaining admin", async () => {
    const onlyAdmin = makeUser({ id: "admin-2", role: "admin" });
    (UsersDataGet as jest.Mock).mockResolvedValue(onlyAdmin);
    (UsersDataList as jest.Mock).mockResolvedValue([onlyAdmin]);

    const res = await app.inject({
      method: "PUT",
      url: "/admin-2",
      payload: { role: "user" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("At least 1 admin must be defined");
    expect(UsersDataUpdateUser).not.toHaveBeenCalled();
  });

  it("should allow demoting an admin when another admin remains", async () => {
    const admin = makeUser({ id: "admin-2", role: "admin" });
    const other = makeUser({ id: "admin-3", role: "admin" });
    (UsersDataGet as jest.Mock).mockResolvedValue(admin);
    (UsersDataList as jest.Mock).mockResolvedValue([admin, other]);

    const res = await app.inject({
      method: "PUT",
      url: "/admin-2",
      payload: { role: "user" },
    });

    expect(res.statusCode).toBe(201);
    expect(admin.role).toBe("user");
    expect(UsersDataUpdateUser).toHaveBeenCalledWith(admin);
    expect(AuthInvalidateUserCache).toHaveBeenCalledWith("admin-2");
  });

  it("should promote a user to admin", async () => {
    const user = makeUser({ id: "user-2", role: "user" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({
      method: "PUT",
      url: "/user-2",
      payload: { role: "admin" },
    });

    expect(res.statusCode).toBe(201);
    expect(UsersDataUpdateUser).toHaveBeenCalledWith(user);
  });

  it("should not write when the requested role is unchanged", async () => {
    const user = makeUser({ id: "user-2", role: "user" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({
      method: "PUT",
      url: "/user-2",
      payload: { role: "user" },
    });

    expect(res.statusCode).toBe(201);
    expect(UsersDataUpdateUser).not.toHaveBeenCalled();
  });

  it("should answer 400 (not 500) when the admin update body is missing", async () => {
    const user = makeUser({ id: "user-2", role: "user" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({ method: "PUT", url: "/user-2" });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Missing: body");
    expect(UsersDataUpdateUser).not.toHaveBeenCalled();
  });

  it("should reject a too short password on admin update without writing", async () => {
    const user = makeUser({ id: "user-2", role: "user" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({
      method: "PUT",
      url: "/user-2",
      payload: { role: "admin", password: "1234567" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(
      "Invalid: Password (minimum 8 characters)",
    );
    // The invalid password rejects the request before the role write
    expect(user.role).toBe("user");
    expect(UserPasswordSetPassword).not.toHaveBeenCalled();
    expect(UsersDataUpdatePassword).not.toHaveBeenCalled();
    expect(UsersDataUpdateUser).not.toHaveBeenCalled();
  });

  it("should set an admin-updated password when it satisfies the policy", async () => {
    const user = makeUser({ id: "user-2", role: "user" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);

    const res = await app.inject({
      method: "PUT",
      url: "/user-2",
      payload: { password: "password123" },
    });

    expect(res.statusCode).toBe(201);
    expect(UserPasswordSetPassword).toHaveBeenCalledWith(user, "password123");
    expect(UsersDataUpdatePassword).toHaveBeenCalledWith(user);
  });

  // ==================== ADMIN: DELETE USER ====================
  it("should refuse to delete your own account", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue(adminSession);
    const res = await app.inject({ method: "DELETE", url: "/admin-1" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Cannot Delete Yourself");
  });

  it("should refuse to delete the last remaining admin", async () => {
    const onlyAdmin = makeUser({ id: "admin-2", role: "admin" });
    (UsersDataGet as jest.Mock).mockResolvedValue(onlyAdmin);
    (UsersDataList as jest.Mock).mockResolvedValue([onlyAdmin]);
    const res = await app.inject({ method: "DELETE", url: "/admin-2" });
    expect(res.statusCode).toBe(400);
    expect(UsersDataDelete).not.toHaveBeenCalled();
  });

  it("should delete another user including all related rows", async () => {
    const user = makeUser({ id: "user-2", role: "user" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);
    const res = await app.inject({ method: "DELETE", url: "/user-2" });
    expect(res.statusCode).toBe(201);
    expect(UsersDataDelete).toHaveBeenCalledWith("user-2");
    expect(AuthInvalidateUserCache).toHaveBeenCalledWith("user-2");
  });

  it("should answer 404 when deleting a missing user", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({ method: "DELETE", url: "/missing" });
    expect(res.statusCode).toBe(404);
  });

  // ==================== API KEYS (Self) ====================
  it("should answer 401 for the own api-key endpoints without a session", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    expect((await app.inject({ method: "GET", url: "/api-key" })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: "POST", url: "/api-key", payload: {} }))
        .statusCode,
    ).toBe(401);
    expect((await app.inject({ method: "DELETE", url: "/api-key" })).statusCode).toBe(401);
  });

  it("should create an api key and return the full key exactly once", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api-key",
      payload: {},
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.key.startsWith("pk_")).toBe(true);
    expect(body.keyPrefix).toBe(body.key.substring(0, 8));
    const stored = (ApiKeysDataAdd as jest.Mock).mock.calls[0][0] as ApiKey;
    expect(stored.userId).toBe("user-1");
    expect(stored.keyHash).toBeDefined();
  });

  it("should reject an invalid expiresAt", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api-key",
      payload: { expiresAt: "garbage" },
    });
    expect(res.statusCode).toBe(400);
    expect(ApiKeysDataAdd).not.toHaveBeenCalled();
  });

  it("should normalize a valid expiresAt to ISO 8601", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api-key",
      payload: { expiresAt: "2027-01-01" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().expiresAt).toBe("2027-01-01T00:00:00.000Z");
  });

  it("should return the api key metadata masked (never the full key)", async () => {
    (ApiKeysDataGetByUserId as jest.Mock).mockResolvedValue(
      ApiKey.fromJson({
        id: "key-1",
        userId: "user-1",
        key: "",
        keyHash: "hash-1",
        keyPrefix: "pk_12345",
        expiresAt: null,
        dateCreated: "2026-01-01T00:00:00.000Z",
      }),
    );
    const res = await app.inject({ method: "GET", url: "/api-key" });
    expect(res.statusCode).toBe(200);
    expect(res.json().key).toBe("pk_12345...");
    expect(JSON.stringify(res.json())).not.toContain("hash-1");
  });

  it("should answer 404 when no api key exists", async () => {
    (ApiKeysDataGetByUserId as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: "/api-key" });
    expect(res.statusCode).toBe(404);
  });

  it("should delete the own api key", async () => {
    const res = await app.inject({ method: "DELETE", url: "/api-key" });
    expect(res.statusCode).toBe(201);
    expect(ApiKeysDataDeleteByUserId).toHaveBeenCalledWith("user-1");
  });

  // ==================== API KEYS (Admin) ====================
  it("should answer 404 when creating an api key for a missing user", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "POST",
      url: "/missing/api-key",
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(ApiKeysDataAdd).not.toHaveBeenCalled();
  });

  it("should create an api key for another user as admin", async () => {
    const user = makeUser({ id: "user-2" });
    (UsersDataGet as jest.Mock).mockResolvedValue(user);
    const res = await app.inject({
      method: "POST",
      url: "/user-2/api-key",
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    expect((ApiKeysDataAdd as jest.Mock).mock.calls[0][0].userId).toBe("user-2");
  });

  // ==================== CALENDAR FEED (ICS) ====================
  function makeTask(overrides: Record<string, unknown> = {}): Task {
    const task = new Task();
    task.id = "task-1";
    task.projectId = "proj-1";
    task.title = "Task title";
    task.description = "Task description";
    task.dueDate = "2026-10-17";
    Object.assign(task, overrides);
    return task;
  }

  it("should answer 401 for the calendar feed without any credentials", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    (ApiKeysDataGetByKey as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: "/calendar.ics" });
    expect(res.statusCode).toBe(401);
    expect(TasksDataList).not.toHaveBeenCalled();
  });

  it("should answer 401 for an unknown api key query parameter", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    (ApiKeysDataGetByKey as jest.Mock).mockResolvedValue(null);
    const res = await app.inject({
      method: "GET",
      url: "/calendar.ics?apiKey=pk_unknown",
    });
    expect(res.statusCode).toBe(401);
    expect(ApiKeysDataGetByKey).toHaveBeenCalledWith("pk_unknown");
    expect(TasksDataList).not.toHaveBeenCalled();
  });

  it("should serve an ICS feed for an authenticated session", async () => {
    (TasksDataList as jest.Mock).mockResolvedValue([makeTask()]);
    (ProjectsDataList as jest.Mock).mockResolvedValue([
      { id: "proj-1", name: "Home/Parents" },
    ]);

    const res = await app.inject({ method: "GET", url: "/calendar.ics" });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/calendar");
    const body = res.body;
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("UID:task-1@planner");
    expect(body).toContain("SUMMARY:Home/Parents / Task title");
    expect(body).toContain("END:VCALENDAR");
  });

  it("should resolve the feed through the apiKey query parameter fallback", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    (ApiKeysDataGetByKey as jest.Mock).mockResolvedValue({
      userId: "user-1",
    });
    (UsersDataGet as jest.Mock).mockResolvedValue(makeUser({ id: "user-1" }));
    (TasksDataList as jest.Mock).mockResolvedValue([]);
    (ProjectsDataList as jest.Mock).mockResolvedValue([]);

    const res = await app.inject({
      method: "GET",
      url: "/calendar.ics?apiKey=pk_12345",
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/calendar");
    expect(ApiKeysDataGetByKey).toHaveBeenCalledWith("pk_12345");
    expect(UsersDataGet).toHaveBeenCalledWith("user-1");
  });

  it("should scope the task list to visible projects for non-admin users", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (TasksDataList as jest.Mock).mockResolvedValue([]);
    (ProjectsDataList as jest.Mock).mockResolvedValue([]);

    await app.inject({ method: "GET", url: "/calendar.ics" });

    const filters = (TasksDataList as jest.Mock).mock.calls[0][0];
    expect(filters.visibleTo).toEqual({ userId: "user-1" });
    expect(filters.hasDueDate).toBe(true);
    expect(filters.doneSince).toBeDefined();
    expect(filters.limit).toBe(CALENDAR_ICS_MAX_EVENTS);
    expect(filters.orderBy).toBe("dueDate");
  });

  it("should not restrict the task list for admin users", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue(adminSession);
    (TasksDataList as jest.Mock).mockResolvedValue([]);
    (ProjectsDataList as jest.Mock).mockResolvedValue([]);

    await app.inject({ method: "GET", url: "/calendar.ics" });

    const filters = (TasksDataList as jest.Mock).mock.calls[0][0];
    expect(filters.visibleTo).toBeUndefined();
    expect(filters.hasDueDate).toBe(true);
    expect(filters.limit).toBe(CALENDAR_ICS_MAX_EVENTS);
    expect(filters.orderBy).toBe("dueDate");
  });
});
