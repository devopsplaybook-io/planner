import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import Fastify, { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Config, ParseTrustProxy } from "./Config";
import { LoginCodesEvent } from "@devopsplaybook.io/common-utils/users/login-codes";
import { DbUtilsClose, DbUtilsExecSQL, DbUtilsInit } from "./utils/DbUtils";
import { RunMigrations } from "./DbMigrations";
import { UsersRoutes } from "./users/UsersRoutes";
import { LoginCodesRegisterRoutes } from "./users/LoginCodes";
import { LOGIN_CODES_TABLE } from "./users/LoginCodesData";
import { LoginRateLimiterResetAll } from "./users/LoginRateLimiter";
import {
  AuthGenerateJWT,
  AuthGetInteractiveSession,
} from "./users/Auth";
import { UsersDataGetByName } from "./users/UsersData";
import {
  UserPasswordCheckPassword,
  UserPasswordCompareDummy,
  UserPasswordSetPassword,
  UserPasswordValidate,
} from "./users/UserPassword";

jest.mock("./users/Auth", () => ({
  AuthGenerateJWT: jest.fn(),
  AuthGetInteractiveSession: jest.fn(),
  AuthGetUserSession: jest.fn(),
  AuthInvalidateUserCache: jest.fn(),
  AuthMustBeAdmin: jest.fn(),
  AuthMustBeAdminInteractive: jest.fn(),
  AuthMustBeInteractive: jest.fn(),
  AuthGetCredentialSession: jest.fn(),
  AuthRateLimitKey: jest.fn(),
}));

jest.mock("./users/UsersData", () => ({
  UsersDataAdminUpdate: jest.fn(),
  UsersDataBootstrapFirstAdmin: jest.fn(),
  UsersDataDeleteWithGuard: jest.fn(),
  UsersDataGet: jest.fn(),
  UsersDataGetByName: jest.fn(),
  UsersDataList: jest.fn(async () => []),
  UsersDataUpdatePassword: jest.fn(),
}));

jest.mock("./users/UserPassword", () => ({
  UserPasswordCheckPassword: jest.fn(),
  UserPasswordCompareDummy: jest.fn(),
  UserPasswordSetPassword: jest.fn(),
  UserPasswordValidate: jest.fn(),
}));

function trustProxyDefault(): boolean | string[] {
  return ParseTrustProxy(new Config().TRUST_PROXY);
}

describe("trustProxy resolution", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ trustProxy: trustProxyDefault() });
    app.get("/ip", async (req) => ({ ip: req.ip }));
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("should take the client IP from X-Forwarded-For for a loopback peer", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/ip",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.5" },
    });
    expect(res.json().ip).toBe("203.0.113.5");
  });

  it("should walk the chain past trusted proxies", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/ip",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.5, 10.1.2.3" },
    });
    expect(res.json().ip).toBe("203.0.113.5");
  });

  it("should ignore X-Forwarded-For from an untrusted peer", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/ip",
      remoteAddress: "198.51.100.7",
      headers: { "x-forwarded-for": "203.0.113.5" },
    });
    expect(res.json().ip).toBe("198.51.100.7");
  });

  it("should ignore spoofed headers when TRUST_PROXY is disabled", async () => {
    const direct = Fastify({ trustProxy: ParseTrustProxy("false") });
    direct.get("/ip", async (req) => ({ ip: req.ip }));
    await direct.ready();
    try {
      const res = await direct.inject({
        method: "GET",
        url: "/ip",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.5" },
      });
      expect(res.json().ip).toBe("127.0.0.1");
    } finally {
      await direct.close();
    }
  });
});

describe("UsersRoutes login limiter behind a trusted proxy", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ trustProxy: trustProxyDefault() });
    await new UsersRoutes().getRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    LoginRateLimiterResetAll();
    (AuthGetInteractiveSession as jest.Mock).mockResolvedValue(null);
    (UsersDataGetByName as jest.Mock).mockResolvedValue(null);
    (UserPasswordCompareDummy as jest.Mock).mockResolvedValue(undefined);
    (UserPasswordCheckPassword as jest.Mock).mockResolvedValue(false);
    (UserPasswordSetPassword as jest.Mock).mockResolvedValue(undefined);
    (UserPasswordValidate as jest.Mock).mockReturnValue(null);
    (AuthGenerateJWT as jest.Mock).mockResolvedValue("token");
  });

  it("should bucket failed logins by the forwarded client IP", async () => {
    for (let i = 0; i < 30; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/session",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.50" },
        payload: { name: `forwarded-${i}`, password: "wrong" },
      });
      expect(res.statusCode).toBe(403);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/session",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.50" },
      payload: { name: "forwarded-final", password: "wrong" },
    });
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

    const otherClient = await app.inject({
      method: "POST",
      url: "/session",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.51" },
      payload: { name: "forwarded-final", password: "wrong" },
    });
    expect(otherClient.statusCode).toBe(403);
  });

  it("should not trust a spoofed X-Forwarded-For from an untrusted peer", async () => {
    // Exhaust the bucket for the forwarded address 203.0.113.60 via the proxy.
    for (let i = 0; i < 30; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/session",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.60" },
        payload: { name: `spoof-${i}`, password: "wrong" },
      });
      expect(res.statusCode).toBe(403);
    }

    // A direct, untrusted peer sending the same header is bucketed by its own
    // address and is not affected by the proxy bucket.
    const direct = await app.inject({
      method: "POST",
      url: "/session",
      remoteAddress: "198.51.100.7",
      headers: { "x-forwarded-for": "203.0.113.60" },
      payload: { name: "spoof-final", password: "wrong" },
    });
    expect(direct.statusCode).toBe(403);
  });
});

describe("login-code events behind a trusted proxy", () => {
  const dir = path.join(os.tmpdir(), `planner-trust-proxy-codes-${Date.now()}`);
  const PREFIX = "/api/users/login-codes";
  const APPROVER_ID = "approver-proxy";
  const APPROVER_NAME = "Proxy Approver";
  const BASE_MS = 1700000000000;
  let app: FastifyInstance;
  let loginCodeEvents: LoginCodesEvent[] = [];

  beforeAll(async () => {
    await fs.remove(dir);
    await fs.ensureDir(dir);
    const dbConfig = new Config();
    dbConfig.DATA_DIR = dir;
    await DbUtilsInit(dbConfig);
    await RunMigrations();
    await DbUtilsExecSQL(
      "INSERT OR IGNORE INTO users (id, name, passwordEncrypted, role, dateCreated, tokenVersion) VALUES (?,?,?,?,?,0)",
      [APPROVER_ID, APPROVER_NAME, "x", "admin", new Date(BASE_MS).toISOString()],
    );

    loginCodeEvents = [];
    const config = new Config();
    config.JWT_KEY = "trust-proxy-test-key";
    app = Fastify({ trustProxy: trustProxyDefault() });
    await app.register(rateLimit, { global: false, hook: "preHandler" });
    await app.register(
      async (instance) => {
        await LoginCodesRegisterRoutes(instance, config, {
          now: () => BASE_MS,
          getApprovingUser: async (req) =>
            req.headers["x-test-auth"] === "jwt"
              ? { id: APPROVER_ID, name: APPROVER_NAME }
              : null,
          getUserById: async (id) =>
            id === APPROVER_ID ? { id, name: APPROVER_NAME } : null,
          issueSession: async (user) => ({
            token: "session-token",
            user: { id: user.id, name: user.name, role: "admin" },
          }),
          onEvent: (event) => {
            loginCodeEvents.push(event);
          },
        });
      },
      { prefix: PREFIX },
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await DbUtilsClose();
    await fs.remove(dir);
  });

  beforeEach(async () => {
    loginCodeEvents = [];
    await DbUtilsExecSQL(`DELETE FROM "${LOGIN_CODES_TABLE}"`);
  });

  it("should record the forwarded client IP on login-code events", async () => {
    const created = await app.inject({
      method: "POST",
      url: PREFIX,
      remoteAddress: "127.0.0.1",
      headers: {
        "x-forwarded-for": "203.0.113.77",
        "user-agent": "spec-agent",
      },
      payload: {},
    });
    expect(created.statusCode).toBe(201);
    const { code } = created.json();

    const approved = await app.inject({
      method: "POST",
      url: `${PREFIX}/approve`,
      remoteAddress: "127.0.0.1",
      headers: {
        "x-forwarded-for": "203.0.113.77",
        "x-test-auth": "jwt",
      },
      payload: { code },
    });
    expect(approved.statusCode).toBe(200);

    const events = loginCodeEvents;
    const approvedEvent = events.find(
      (event) => event.type === "login_code_approved",
    );
    expect(approvedEvent).toBeDefined();
    expect(approvedEvent.ip).toBe("203.0.113.77");
  });
});
