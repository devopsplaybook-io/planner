import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import Fastify, { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  LoginCodesEvent,
  LoginCodesRoutesOptions,
} from "@devopsplaybook.io/common-utils/users/login-codes";
import { Config } from "../Config";
import { DbUtilsClose, DbUtilsExecSQL, DbUtilsInit } from "../utils/DbUtils";
import { RunMigrations } from "../DbMigrations";
import { LoginCodesRegisterRoutes } from "./LoginCodes";
import { LOGIN_CODES_TABLE } from "./LoginCodesData";

const dir = path.join(os.tmpdir(), `planner-login-code-poll-ip-${Date.now()}`);
const PREFIX = "/api/users/login-codes";
const APPROVER_ID = "approver-1";
const APPROVER_NAME = "Approver";
const BASE_MS = 1700000000000;

function makeConfig(overrides: Partial<Config> = {}): Config {
  const config = new Config();
  config.JWT_KEY = "poll-ip-test-key";
  return Object.assign(config, overrides);
}

async function buildApp(
  configOverrides: Partial<Config> = {},
  optionOverrides: Partial<LoginCodesRoutesOptions> = {},
): Promise<FastifyInstance> {
  const config = makeConfig(configOverrides);
  const app = Fastify();
  await app.register(rateLimit, { global: false, hook: "preHandler" });
  await app.register(
    async (instance) => {
      await LoginCodesRegisterRoutes(instance, config, {
        now: () => BASE_MS,
        ...optionOverrides,
      });
    },
    { prefix: PREFIX },
  );
  await app.ready();
  return app;
}

beforeAll(async () => {
  await fs.remove(dir);
  await fs.ensureDir(dir);
  const config = new Config();
  config.DATA_DIR = dir;
  await DbUtilsInit(config);
  await RunMigrations();
  await DbUtilsExecSQL(
    "INSERT OR IGNORE INTO users (id, name, passwordEncrypted, role, dateCreated, tokenVersion) VALUES (?,?,?,?,?,0)",
    [APPROVER_ID, APPROVER_NAME, "x", "admin", new Date(BASE_MS).toISOString()],
  );
});

afterAll(async () => {
  await DbUtilsClose();
  await fs.remove(dir);
});

beforeEach(async () => {
  await DbUtilsExecSQL(`DELETE FROM "${LOGIN_CODES_TABLE}"`);
  await DbUtilsExecSQL(
    "INSERT OR IGNORE INTO users (id, name, passwordEncrypted, role, dateCreated, tokenVersion) VALUES (?,?,?,?,?,0)",
    [APPROVER_ID, APPROVER_NAME, "x", "admin", new Date(BASE_MS).toISOString()],
  );
});

describe("LoginCodesRegisterRoutes poll IP limit", () => {
  it("should cap poll requests per client IP regardless of request token", async () => {
    const app = await buildApp({ LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX: 3 });
    try {
      for (let i = 0; i < 3; i++) {
        const res = await app.inject({
          method: "POST",
          url: `${PREFIX}/poll`,
          remoteAddress: "203.0.113.10",
          payload: { requestToken: `unknown-token-${i}` },
        });
        expect(res.statusCode).toBe(400);
      }

      const blocked = await app.inject({
        method: "POST",
        url: `${PREFIX}/poll`,
        remoteAddress: "203.0.113.10",
        payload: { requestToken: "unknown-token-final" },
      });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toEqual({ error: "Too Many Attempts" });
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

      const otherIp = await app.inject({
        method: "POST",
        url: `${PREFIX}/poll`,
        remoteAddress: "203.0.113.11",
        payload: { requestToken: "unknown-token-other" },
      });
      expect(otherIp.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("should not apply the poll IP limit to create", async () => {
    const app = await buildApp({ LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX: 1 });
    try {
      for (let i = 0; i < 3; i++) {
        const res = await app.inject({
          method: "POST",
          url: PREFIX,
          remoteAddress: "203.0.113.20",
          payload: {},
        });
        expect(res.statusCode).toBe(201);
      }
    } finally {
      await app.close();
    }
  });

  it("should skip the IP limit when configured to 0", async () => {
    const unlimitedConfig = makeConfig();
    unlimitedConfig.LOGIN_CODE_RATE_LIMIT_POLL_IP_MAX = 0;
    const unlimited = Fastify();
    await unlimited.register(rateLimit, { global: false, hook: "preHandler" });
    await unlimited.register(
      async (instance) => {
        await LoginCodesRegisterRoutes(instance, unlimitedConfig, {
          now: () => BASE_MS,
        });
      },
      { prefix: PREFIX },
    );
    await unlimited.ready();
    try {
      for (let i = 0; i < 4; i++) {
        const res = await unlimited.inject({
          method: "POST",
          url: `${PREFIX}/poll`,
          remoteAddress: "203.0.113.30",
          payload: { requestToken: `unknown-${i}` },
        });
        expect(res.statusCode).toBe(400);
      }
    } finally {
      await unlimited.close();
    }
  });
});

describe("login-code redemption after approver deletion", () => {
  it("should never issue a session when the approver disappears between lookup and consume", async () => {
    const events: LoginCodesEvent[] = [];
    let approverLookups = 0;
    let sessionIssued = 0;
    const app = await buildApp(
      {},
      {
        getApprovingUser: async (req) =>
          req.headers["x-test-auth"] === "jwt"
            ? { id: APPROVER_ID, name: APPROVER_NAME }
            : null,
        getUserById: async (id) => {
          if (id !== APPROVER_ID) {
            return null;
          }
          approverLookups++;
          return approverLookups === 1
            ? { id: APPROVER_ID, name: APPROVER_NAME }
            : null;
        },
        issueSession: async (user) => {
          sessionIssued++;
          return {
            token: "must-not-be-issued",
            user: { id: user.id, name: user.name, role: "admin" },
          };
        },
        onEvent: (event) => {
          events.push(event);
        },
      },
    );
    try {
      const created = await app.inject({
        method: "POST",
        url: PREFIX,
        payload: {},
        headers: { "user-agent": "spec-agent" },
      });
      expect(created.statusCode).toBe(201);
      const { requestToken, code } = created.json();

      const approved = await app.inject({
        method: "POST",
        url: `${PREFIX}/approve`,
        payload: { code },
        headers: { "x-test-auth": "jwt" },
      });
      expect(approved.statusCode).toBe(200);

      // The approver is deleted after the poll request looked the user up.
      await DbUtilsExecSQL("DELETE FROM users WHERE id = ?", [APPROVER_ID]);

      const raced = await app.inject({
        method: "POST",
        url: `${PREFIX}/poll`,
        payload: { requestToken },
      });
      expect(raced.statusCode).toBe(409);
      expect(raced.json().code).toBe("ALREADY_USED");
      expect(raced.json().token).toBeUndefined();

      const next = await app.inject({
        method: "POST",
        url: `${PREFIX}/poll`,
        payload: { requestToken },
      });
      expect(next.statusCode).toBe(200);
      expect(next.json().status).toBe("failed");
      expect(next.json().token).toBeUndefined();
      expect(sessionIssued).toBe(0);
      expect(
        events.some(
          (event) =>
            event.type === "login_code_failed" &&
            event.reason === "approver_missing",
        ),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("should fail closed when the approver is already gone at poll time", async () => {
    const events: LoginCodesEvent[] = [];
    const app = await buildApp(
      {},
      {
        getApprovingUser: async (req) =>
          req.headers["x-test-auth"] === "jwt"
            ? { id: APPROVER_ID, name: APPROVER_NAME }
            : null,
        issueSession: async () => {
          throw new Error("must not be called");
        },
        onEvent: (event) => {
          events.push(event);
        },
      },
    );
    try {
      const created = await app.inject({
        method: "POST",
        url: PREFIX,
        payload: {},
        headers: { "user-agent": "spec-agent" },
      });
      const { requestToken, code } = created.json();
      const approved = await app.inject({
        method: "POST",
        url: `${PREFIX}/approve`,
        payload: { code },
        headers: { "x-test-auth": "jwt" },
      });
      expect(approved.statusCode).toBe(200);

      await DbUtilsExecSQL("DELETE FROM users WHERE id = ?", [APPROVER_ID]);
      const polled = await app.inject({
        method: "POST",
        url: `${PREFIX}/poll`,
        payload: { requestToken },
      });
      expect(polled.statusCode).toBe(200);
      expect(polled.json().status).toBe("failed");
      expect(polled.json().token).toBeUndefined();
      expect(
        events.some(
          (event) =>
            event.type === "login_code_failed" &&
            event.reason === "approver_missing",
        ),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });
});
