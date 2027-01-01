import { Config } from "../Config";
import {
  DbUtilsClose,
  DbUtilsExecSQL,
  DbUtilsInit,
  DbUtilsInitGetDatabase,
  DbUtilsQuerySQL,
} from "./DbUtils";

interface MockPool {
  options: Record<string, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: jest.Mock<any, any>;
  connect: jest.Mock;
  end: jest.Mock;
  emit: (event: string, ...args: unknown[]) => boolean;
  listenerCount: (event: string) => number;
}

const mockPoolInstances: MockPool[] = [];
let mockPoolQueryError: Error | null = null;

jest.mock("pg", () => {
  const { EventEmitter } = require("events");
  class MockPoolImpl extends EventEmitter {
    options: Record<string, unknown>;
    query = jest.fn(() => {
      if (mockPoolQueryError) {
        return Promise.reject(mockPoolQueryError);
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    connect = jest.fn();
    end = jest.fn().mockResolvedValue(undefined);
    constructor(options: Record<string, unknown>) {
      super();
      this.options = options;
      mockPoolInstances.push(this as unknown as MockPool);
    }
  }
  return { Pool: MockPoolImpl };
});

const PG_ENV_KEYS = [
  "DATABASE_POSTGRES_HOST",
  "DATABASE_POSTGRES_PORT",
  "DATABASE_POSTGRES_USER",
  "DATABASE_POSTGRES_PASSWORD",
  "DATABASE_POSTGRES_DATABASE",
  "DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS",
  "DATABASE_POSTGRES_IDLE_TIMEOUT_MS",
  "DATABASE_POSTGRES_STATEMENT_TIMEOUT_MS",
  "DATABASE_POSTGRES_QUERY_TIMEOUT_MS",
  "DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS",
];

const savedEnv: Record<string, string | undefined> = {};

function makeConfig(devMode = false): Config {
  const config = new Config();
  config.DATABASE_TYPE = "postgres";
  config.DEV_MODE = devMode;
  return config;
}

describe("DbUtils (PostgreSQL)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPoolInstances.length = 0;
    mockPoolQueryError = null;
    for (const key of PG_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(async () => {
    await DbUtilsClose().catch(() => {});
    mockPoolQueryError = null;
    for (const key of PG_ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    jest.restoreAllMocks();
  });

  it("should apply default pool options and register a pool error handler", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";

    await DbUtilsInit(makeConfig());

    expect(mockPoolInstances).toHaveLength(1);
    const pool = mockPoolInstances[0];
    expect(pool.options).toMatchObject({
      host: "localhost",
      port: 5432,
      user: "planner",
      password: "secret",
      database: "planner",
      keepAlive: true,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      statement_timeout: 60000,
      query_timeout: 60000,
      idle_in_transaction_session_timeout: 60000,
    });
    expect(pool.listenerCount("error")).toBe(1);
    expect(pool.query).toHaveBeenCalledWith("SELECT 1");
  });

  it("should apply environment overrides", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";
    process.env.DATABASE_POSTGRES_HOST = "db.internal";
    process.env.DATABASE_POSTGRES_PORT = "6543";
    process.env.DATABASE_POSTGRES_USER = "app";
    process.env.DATABASE_POSTGRES_DATABASE = "appdb";
    process.env.DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS = "1500";
    process.env.DATABASE_POSTGRES_IDLE_TIMEOUT_MS = "2500";
    process.env.DATABASE_POSTGRES_STATEMENT_TIMEOUT_MS = "3000";
    process.env.DATABASE_POSTGRES_QUERY_TIMEOUT_MS = "4000";
    process.env.DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS = "5000";

    await DbUtilsInit(makeConfig());

    expect(mockPoolInstances[0].options).toMatchObject({
      host: "db.internal",
      port: 6543,
      user: "app",
      database: "appdb",
      password: "secret",
      connectionTimeoutMillis: 1500,
      idleTimeoutMillis: 2500,
      statement_timeout: 3000,
      query_timeout: 4000,
      idle_in_transaction_session_timeout: 5000,
    });
  });

  it("should disable optional timeouts with 0 and warn on invalid values", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";
    process.env.DATABASE_POSTGRES_STATEMENT_TIMEOUT_MS = "0";
    process.env.DATABASE_POSTGRES_QUERY_TIMEOUT_MS = "0";
    process.env.DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS = "-5";
    process.env.DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS = "not-a-number";
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    await DbUtilsInit(makeConfig());

    const options = mockPoolInstances[0].options;
    expect(options).not.toHaveProperty("statement_timeout");
    expect(options).not.toHaveProperty("query_timeout");
    expect(options.idle_in_transaction_session_timeout).toBe(60000);
    expect(options.connectionTimeoutMillis).toBe(10000);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS"),
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS"),
    );
  });

  it("should reject a missing password outside DEV_MODE", async () => {
    await expect(DbUtilsInit(makeConfig(false))).rejects.toThrow(
      "DATABASE_POSTGRES_PASSWORD",
    );
    await expect(DbUtilsInit(makeConfig(false))).rejects.toThrow("DEV_MODE=true");
    expect(mockPoolInstances).toHaveLength(0);
  });

  it("should reject an empty password outside DEV_MODE", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "   ";
    await expect(DbUtilsInit(makeConfig(false))).rejects.toThrow(
      "DATABASE_POSTGRES_PASSWORD",
    );
    expect(mockPoolInstances).toHaveLength(0);
  });

  it("should fall back to the local development password in DEV_MODE with a warning", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    await DbUtilsInit(makeConfig(true));

    expect(mockPoolInstances[0].options.password).toBe("planner");
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("DEV_MODE=true"),
    );
  });

  it("should use an explicit password in DEV_MODE without warning", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "from-env";
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    await DbUtilsInit(makeConfig(true));

    expect(mockPoolInstances[0].options.password).toBe("from-env");
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("should reject, end the pool and clear the database when SELECT 1 fails", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";
    mockPoolQueryError = new Error("connection refused");

    await expect(DbUtilsInit(makeConfig())).rejects.toThrow("connection refused");

    expect(mockPoolInstances).toHaveLength(1);
    expect(mockPoolInstances[0].end).toHaveBeenCalledTimes(1);
    expect(DbUtilsInitGetDatabase()).toBeNull();
  });

  it("should handle a pool error event without throwing and log it", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    await DbUtilsInit(makeConfig());
    const pool = mockPoolInstances[0];

    expect(() => pool.emit("error", new Error("idle client error"))).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(
      "[DbUtils] PostgreSQL pool connection error:",
      expect.any(Error),
    );
  });

  it("should convert placeholders for queries and execs and propagate errors", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";
    await DbUtilsInit(makeConfig());
    const pool = mockPoolInstances[0];
    pool.query.mockImplementation(
      (
        sql: string,
        params: unknown[],
        cb: (error: Error | null, result?: unknown) => void,
      ) => {
        cb(null, { rows: [{ id: 1 }], rowCount: 3 });
      },
    );

    const rows = await DbUtilsQuerySQL(
      "SELECT * FROM t WHERE a = ? AND b = '?'",
      [1],
    );
    expect(rows).toEqual([{ id: 1 }]);
    expect(pool.query).toHaveBeenLastCalledWith(
      "SELECT * FROM t WHERE a = $1 AND b = '?'",
      [1],
      expect.any(Function),
    );

    const changes = await DbUtilsExecSQL("UPDATE t SET a = ? WHERE id = ?", [
      "x",
      2,
    ]);
    expect(changes).toBe(3);
    expect(pool.query).toHaveBeenLastCalledWith(
      "UPDATE t SET a = $1 WHERE id = $2",
      ["x", 2],
      expect.any(Function),
    );

    pool.query.mockImplementation(
      (
        _sql: string,
        _params: unknown[],
        cb: (error: Error | null, result?: unknown) => void,
      ) => {
        cb(new Error("query failed"));
      },
    );
    await expect(DbUtilsQuerySQL("SELECT ?", [1])).rejects.toThrow("query failed");
    await expect(DbUtilsExecSQL("DELETE FROM t WHERE id = ?", [1])).rejects.toThrow(
      "query failed",
    );
  });

  it("should end the pool on close", async () => {
    process.env.DATABASE_POSTGRES_PASSWORD = "secret";
    await DbUtilsInit(makeConfig());
    const pool = mockPoolInstances[0];

    await DbUtilsClose();

    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(DbUtilsInitGetDatabase()).toBeNull();
  });
});
