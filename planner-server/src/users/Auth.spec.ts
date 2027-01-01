/* eslint-disable @typescript-eslint/no-explicit-any */
import * as jwt from "jsonwebtoken";
import {
  AUTH_USER_CACHE_TTL_MS,
  AuthInit,
  AuthGenerateJWT,
  AuthInvalidateUserCache,
  AuthMustBeAuthenticated,
  AuthMustBeAdmin,
  AuthGetUserSession,
  AuthGetCredentialSession,
  AuthGetInteractiveSession,
  AuthRateLimitKey,
  AuthMustBeInteractive,
  AuthMustBeAdminInteractive,
} from "../users/Auth";
import { User } from "../model/User";

jest.mock("jsonwebtoken", () => ({
  sign: jest.fn(() => "fake-jwt-token"),
  verify: jest.fn(() => {
    throw new Error("token expired");
  }),
}));

jest.mock("./UsersData", () => ({
  UsersDataGet: jest.fn(),
}));

jest.mock("./ApiKeysData", () => ({
  ApiKeysDataGetByKey: jest.fn(),
}));

import { UsersDataGet } from "./UsersData";
import { ApiKeysDataGetByKey } from "./ApiKeysData";

const mockJwt = jwt as jest.Mocked<typeof jwt>;
const mockUsersDataGet = UsersDataGet as jest.Mock;
const mockApiKeysDataGetByKey = ApiKeysDataGetByKey as jest.Mock;

const mockConfig = {
  JWT_KEY: "test-key",
  JWT_VALIDITY_DURATION: 3600,
  JWT_SESSION_MAX_DURATION: 3600 * 24 * 90,
} as any;

function makeUser(overrides: Partial<User> = {}): User {
  const user = new User();
  user.id = "user-1";
  user.name = "testuser";
  user.role = "user";
  user.tokenVersion = 0;
  Object.assign(user, overrides);
  return user;
}

function makeRes() {
  return { status: jest.fn().mockReturnThis(), send: jest.fn() };
}

describe("Auth", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    // Reset the module-level user cache between tests
    await AuthInit(mockConfig);
  });

  describe("AuthGenerateJWT", () => {
    it("should sign the user payload including the token version", async () => {
      const user = makeUser({ id: "user-1", name: "testuser", role: "user" });

      const token = await AuthGenerateJWT(user);

      expect(token).toBe("fake-jwt-token");
      expect(mockJwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-1",
          userName: "testuser",
          role: "user",
          tv: 0,
          exp: expect.any(Number),
        }),
        "test-key",
      );
    });

    it("should sign the current token version", async () => {
      const user = makeUser({ tokenVersion: 4 });
      await AuthGenerateJWT(user);
      expect(mockJwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({ tv: 4 }),
        "test-key",
      );
    });

    it("should record sessionStartedAt and cap exp at the session max", async () => {
      const user = makeUser();
      const now = Math.floor(Date.now() / 1000);
      await AuthGenerateJWT(user);
      const payload = (mockJwt.sign as jest.Mock).mock.calls[0][0];
      expect(payload.sessionStartedAt).toBeGreaterThanOrEqual(now);
      expect(payload.sessionStartedAt).toBeLessThanOrEqual(now + 1);
      expect(payload.exp).toBeLessThanOrEqual(
        payload.sessionStartedAt + mockConfig.JWT_SESSION_MAX_DURATION,
      );

      const previousMax = mockConfig.JWT_SESSION_MAX_DURATION;
      mockConfig.JWT_SESSION_MAX_DURATION = 100;
      try {
        await AuthGenerateJWT(user);
        const capped = (mockJwt.sign as jest.Mock).mock.calls[1][0];
        expect(capped.exp).toBe(capped.sessionStartedAt + 100);
      } finally {
        mockConfig.JWT_SESSION_MAX_DURATION = previousMax;
      }
    });

    it("should keep a past sessionStartedAt and shorten exp", async () => {
      const user = makeUser();
      const previousMax = mockConfig.JWT_SESSION_MAX_DURATION;
      mockConfig.JWT_SESSION_MAX_DURATION = 100;
      try {
        const startedAt = Math.floor(Date.now() / 1000) - 50;
        await AuthGenerateJWT(user, startedAt);
        const payload = (mockJwt.sign as jest.Mock).mock.calls[0][0];
        expect(payload.sessionStartedAt).toBe(startedAt);
        expect(payload.exp).toBe(startedAt + 100);
      } finally {
        mockConfig.JWT_SESSION_MAX_DURATION = previousMax;
      }
    });

    it("should never move sessionStartedAt into the future", async () => {
      const user = makeUser();
      const now = Math.floor(Date.now() / 1000);
      await AuthGenerateJWT(user, now + 3600);
      const payload = (mockJwt.sign as jest.Mock).mock.calls[0][0];
      expect(payload.sessionStartedAt).toBeLessThanOrEqual(now + 1);
    });
  });

  describe("AuthMustBeAuthenticated", () => {
    it("should pass when the token is valid and the user exists", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const req = { headers: { authorization: "Bearer valid-token" } };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).resolves.toBeUndefined();
      expect(res.status).not.toHaveBeenCalled();
    });

    it("should answer 401 when no credential is provided", async () => {
      const req = { headers: {} };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).rejects.toThrow("Access Denied");
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.send).toHaveBeenCalledWith({ error: "Access Denied" });
    });

    it("should answer 401 when the token is invalid", async () => {
      (mockJwt.verify as jest.Mock).mockImplementationOnce(() => {
        throw new Error("jwt malformed");
      });

      const req = { headers: { authorization: "Bearer bad-token" } };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).rejects.toThrow("Access Denied");
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("should answer 401 when the user behind the token no longer exists", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "deleted-user",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(null);

      const req = { headers: { authorization: "Bearer valid-token" } };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).rejects.toThrow("Access Denied");
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("should answer 401 when the token version is revoked (tv mismatch)", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
      });
      // Password change / role change / delete bumped the stored version
      mockUsersDataGet.mockResolvedValue(makeUser({ tokenVersion: 1 }));

      const req = { headers: { authorization: "Bearer old-token" } };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).rejects.toThrow("Access Denied");
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("should authenticate through a valid API key", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const req = { headers: { "x-api-key": "pk_valid" } };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).resolves.toBeUndefined();
      expect(mockApiKeysDataGetByKey).toHaveBeenCalledWith("pk_valid");
    });

    it("should answer 401 for an unknown or expired API key", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue(null);

      const req = { headers: { "x-api-key": "pk_unknown" } };
      const res = makeRes();

      await expect(
        AuthMustBeAuthenticated(req as any, res as any),
      ).rejects.toThrow("Access Denied");
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("should cache the decoded payload on the request", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValue({
        userId: "user-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const req: any = { headers: { authorization: "Bearer token" } };
      const res = makeRes();

      await AuthMustBeAuthenticated(req as any, res as any);
      expect(req._jwtPayload).toBeDefined();
      expect(req._jwtPayload.userId).toBe("user-1");

      // Second call should use the request cache, not call jwt.verify again
      await AuthMustBeAuthenticated(req as any, res as any);
      expect(mockJwt.verify).toHaveBeenCalledTimes(1);
    });

    it("should reuse the validated user across requests within the TTL", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValue({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser());

      await AuthMustBeAuthenticated(
        { headers: { authorization: "Bearer t1" } } as any,
        makeRes() as any,
      );
      await AuthMustBeAuthenticated(
        { headers: { authorization: "Bearer t2" } } as any,
        makeRes() as any,
      );

      expect(mockUsersDataGet).toHaveBeenCalledTimes(1);
    });

    it("should re-validate the user after an explicit cache invalidation", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValue({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser());

      await AuthMustBeAuthenticated(
        { headers: { authorization: "Bearer t1" } } as any,
        makeRes() as any,
      );
      AuthInvalidateUserCache("user-1");
      await AuthMustBeAuthenticated(
        { headers: { authorization: "Bearer t2" } } as any,
        makeRes() as any,
      );

      expect(mockUsersDataGet).toHaveBeenCalledTimes(2);
    });

    it("should document a short cache TTL (revocation latency bound)", () => {
      expect(AUTH_USER_CACHE_TTL_MS).toBeLessThanOrEqual(60 * 1000);
    });
  });

  describe("AuthMustBeAdmin", () => {
    it("should pass for an admin", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "admin-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(
        makeUser({ id: "admin-1", role: "admin" }),
      );

      const req = { headers: { authorization: "Bearer admin-token" } };
      const res = makeRes();

      await expect(
        AuthMustBeAdmin(req as any, res as any),
      ).resolves.toBeUndefined();
    });

    it("should answer 403 for an authenticated non-admin", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const req = { headers: { authorization: "Bearer user-token" } };
      const res = makeRes();

      await expect(AuthMustBeAdmin(req as any, res as any)).rejects.toThrow(
        "Access Denied",
      );
      expect(res.status).toHaveBeenCalledWith(403);
    });

    it("should answer 401 when not authenticated at all", async () => {
      const req = { headers: {} };
      const res = makeRes();

      await expect(AuthMustBeAdmin(req as any, res as any)).rejects.toThrow(
        "Access Denied",
      );
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  describe("AuthGetUserSession", () => {
    it("should return the authenticated session for a valid token", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser({ name: "Alice" }));

      const req = { headers: { authorization: "Bearer valid-token" } };
      const session = await AuthGetUserSession(req as any);

      expect(session.isAuthenticated).toBe(true);
      expect(session.userId).toBe("user-1");
      expect(session.userName).toBe("Alice");
      expect(session.role).toBe("user");
    });

    it("should prefer the stored user over the token claims", async () => {
      // The token says admin but the database says user (role downgraded):
      // the stored role wins
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        role: "admin",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser({ role: "user" }));

      const req = { headers: { authorization: "Bearer old-token" } };
      const session = await AuthGetUserSession(req as any);

      expect(session.isAuthenticated).toBe(true);
      expect(session.role).toBe("user");
    });

    it("should return an unauthenticated session when no credential is given", async () => {
      const session = await AuthGetUserSession({ headers: {} } as any);
      expect(session.isAuthenticated).toBe(false);
      expect(session.userId).toBeUndefined();
      expect(session.credentialType).toBeUndefined();
    });

    it("should expose the credential type for JWT and API keys", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser());
      const jwtSession = await AuthGetUserSession({
        headers: { authorization: "Bearer valid-token" },
      } as any);
      expect(jwtSession.credentialType).toBe("jwt");

      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });
      const keySession = await AuthGetUserSession({
        headers: { "x-api-key": "pk_valid" },
      } as any);
      expect(keySession.isAuthenticated).toBe(true);
      expect(keySession.credentialType).toBe("apiKey");
    });
  });

  describe("AuthGetCredentialSession", () => {
    it("should report a JWT credential and mark the request", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser({ name: "Alice" }));

      const req: any = { headers: { authorization: "Bearer token" } };
      const session = await AuthGetCredentialSession(req);

      expect(session).toEqual({
        userId: "user-1",
        userName: "Alice",
        role: "user",
        credentialType: "jwt",
      });
      expect(req._authCredentialType).toBe("jwt");
    });

    it("should report an API key credential and mark the request", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const req: any = { headers: { "x-api-key": "pk_valid" } };
      const session = await AuthGetCredentialSession(req);

      expect(session?.credentialType).toBe("apiKey");
      expect(session?.userId).toBe("user-1");
      expect(req._authCredentialType).toBe("apiKey");
    });

    it("should keep the credential type on the cached request path", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValue({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const req: any = { headers: { authorization: "Bearer token" } };
      await AuthGetCredentialSession(req);
      const second = await AuthGetCredentialSession(req);

      expect(second?.credentialType).toBe("jwt");
      expect(mockJwt.verify).toHaveBeenCalledTimes(1);
    });

    it("should prefer the JWT when a request carries both credentials", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser());
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });

      const req: any = {
        headers: { authorization: "Bearer token", "x-api-key": "pk_valid" },
      };
      const session = await AuthGetCredentialSession(req);

      expect(session?.credentialType).toBe("jwt");
      expect(mockApiKeysDataGetByKey).not.toHaveBeenCalled();
    });

    it("should return null without any credential", async () => {
      expect(await AuthGetCredentialSession({ headers: {} } as any)).toBeNull();
    });

    it("should return null when the JWT user was deleted or revoked", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "gone", tv: 0 });
      mockUsersDataGet.mockResolvedValue(null);
      expect(
        await AuthGetCredentialSession({ headers: { authorization: "Bearer t" } } as any),
      ).toBeNull();

      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser({ tokenVersion: 3 }));
      expect(
        await AuthGetCredentialSession({ headers: { authorization: "Bearer t" } } as any),
      ).toBeNull();
    });

    it("should expose sessionStartedAt for tokens that carry it", async () => {
      const startedAt = Math.floor(Date.now() / 1000) - 100;
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
        sessionStartedAt: startedAt,
      });
      mockUsersDataGet.mockResolvedValue(makeUser());
      const session = await AuthGetCredentialSession({
        headers: { authorization: "Bearer token" },
      } as any);

      expect(session?.sessionStartedAt).toBe(startedAt);
    });

    it("should reject a token whose session exceeded the absolute cap", async () => {
      mockUsersDataGet.mockResolvedValue(makeUser());
      const startedAt =
        Math.floor(Date.now() / 1000) -
        mockConfig.JWT_SESSION_MAX_DURATION -
        10;
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
        sessionStartedAt: startedAt,
      });

      expect(
        await AuthGetCredentialSession({
          headers: { authorization: "Bearer token" },
        } as any),
      ).toBeNull();
    });

    it("should omit sessionStartedAt for API keys", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });
      mockUsersDataGet.mockResolvedValue(makeUser());
      const session = await AuthGetCredentialSession({
        headers: { "x-api-key": "pk_valid" },
      } as any);
      expect(session?.credentialType).toBe("apiKey");
      expect(session?.sessionStartedAt).toBeUndefined();
    });
  });

  describe("AuthMustBeInteractive and AuthMustBeAdminInteractive", () => {
    it("should answer 401 for anonymous callers", async () => {
      for (const helper of [
        AuthMustBeInteractive,
        AuthMustBeAdminInteractive,
      ]) {
        const res = makeRes();
        expect(
          await helper({ headers: {} } as any, res as any),
        ).toBeNull();
        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.send).toHaveBeenCalledWith({ error: "Access Denied" });
      }
    });

    it("should answer 403 for API-key callers even when admin", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "admin-1" });
      mockUsersDataGet.mockResolvedValue(
        makeUser({ id: "admin-1", role: "admin" }),
      );

      for (const helper of [
        AuthMustBeInteractive,
        AuthMustBeAdminInteractive,
      ]) {
        const res = makeRes();
        expect(
          await helper({ headers: { "x-api-key": "pk_valid" } } as any, res as any),
        ).toBeNull();
        expect(res.status).toHaveBeenCalledWith(403);
      }
    });

    it("should answer 403 for a non-admin interactive session on admin helper", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser({ role: "user" }));

      const userRes = makeRes();
      const userSession = await AuthMustBeInteractive(
        { headers: { authorization: "Bearer token" } } as any,
        userRes as any,
      );
      expect(userSession?.userId).toBe("user-1");
      expect(userRes.status).not.toHaveBeenCalled();

      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      const adminRes = makeRes();
      expect(
        await AuthMustBeAdminInteractive(
          { headers: { authorization: "Bearer token" } } as any,
          adminRes as any,
        ),
      ).toBeNull();
      expect(adminRes.status).toHaveBeenCalledWith(403);
    });

    it("should pass for an admin interactive session", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "admin-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(
        makeUser({ id: "admin-1", role: "admin" }),
      );
      const res = makeRes();
      const session = await AuthMustBeAdminInteractive(
        { headers: { authorization: "Bearer token" } } as any,
        res as any,
      );
      expect(session?.role).toBe("admin");
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("AuthGetInteractiveSession", () => {
    it("should accept a JWT session", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser());

      const session = await AuthGetInteractiveSession({
        headers: { authorization: "Bearer token" },
      } as any);

      expect(session?.credentialType).toBe("jwt");
      expect(session?.userId).toBe("user-1");
    });

    it("should refuse an API key (no session minting from a long-lived key)", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });
      mockUsersDataGet.mockResolvedValue(makeUser());

      expect(
        await AuthGetInteractiveSession({ headers: { "x-api-key": "pk_valid" } } as any),
      ).toBeNull();
    });

    it("should accept a JWT even when an API key is also present", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({ userId: "user-1", tv: 0 });
      mockUsersDataGet.mockResolvedValue(makeUser());
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });

      const session = await AuthGetInteractiveSession({
        headers: { authorization: "Bearer token", "x-api-key": "pk_valid" },
      } as any);

      expect(session?.credentialType).toBe("jwt");
      expect(mockApiKeysDataGetByKey).not.toHaveBeenCalled();
    });

    it("should return null for an anonymous request", async () => {
      expect(await AuthGetInteractiveSession({ headers: {} } as any)).toBeNull();
    });
  });

  describe("AuthRateLimitKey", () => {
    it("should key by user id for a verifiable JWT", async () => {
      (mockJwt.verify as jest.Mock).mockReturnValueOnce({
        userId: "user-1",
        tv: 0,
      });
      mockUsersDataGet.mockResolvedValue(makeUser());
      expect(
        await AuthRateLimitKey({
          headers: { authorization: "Bearer some-token" },
          ip: "1.2.3.4",
        }),
      ).toBe("user:user-1");
    });

    it("should key by resolved user id for API keys (rotation keeps the bucket)", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue({ userId: "user-1" });
      mockUsersDataGet.mockResolvedValue(makeUser());
      const first = await AuthRateLimitKey({
        headers: { "x-api-key": "pk_secret_one" },
        ip: "1.2.3.4",
      });
      const second = await AuthRateLimitKey({
        headers: { "x-api-key": "pk_secret_two" },
        ip: "9.9.9.9",
      });
      expect(first).toBe("user:user-1");
      expect(second).toBe("user:user-1");
      expect(first).not.toContain("pk_secret_one");
    });

    it("should fall back to the client IP for an invalid API key", async () => {
      mockApiKeysDataGetByKey.mockResolvedValue(null);
      const key = await AuthRateLimitKey({
        headers: { "x-api-key": "pk_unknown" },
        ip: "1.2.3.4",
      });
      expect(key).toBe("ip:1.2.3.4");
    });

    it("should fall back to the client IP without any credential", async () => {
      expect(
        await AuthRateLimitKey({ headers: {}, ip: "1.2.3.4" }),
      ).toBe("ip:1.2.3.4");
    });
  });
});
