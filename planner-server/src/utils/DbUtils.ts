/**
 * Planner DB layer (SQLite via better-sqlite3, PostgreSQL via pg).
 *
 * Hardened custom layer: PostgreSQL credentials must be provided through
 * DATABASE_POSTGRES_PASSWORD outside DEV_MODE, the pool has an `error` handler
 * so an idle-client failure cannot crash the process, connection/query/
 * statement timeouts are configurable through env vars, and SQLite prepared
 * statements are cached in a bounded LRU.
 *
 * The shared `@devopsplaybook.io/common-utils/db` facade is not adopted: it
 * changes the call signatures (Span argument, sync/async union), replaces
 * Planner's migration format (`metadata.key='migrations'` JSON array vs
 * `db_version` rows) and custom SQLite migration handling, and drops
 * `DbUtilsQueryCountGet` test hooks and the AsyncLocalStorage transaction
 * serialization; adopting it would break existing SQLite/PostgreSQL databases.
 * Only the shared SQL-aware placeholder converter is consumed. No telemetry
 * (spans or metric instruments) is added here.
 */
import { AsyncLocalStorage } from "async_hooks";
import { convertToPostgresPlaceholdersCached as convertToPostgresPlaceholders } from "@devopsplaybook.io/common-utils/db";
import { Config } from "../Config";

export { convertToPostgresPlaceholders };

const SQLITE_STATEMENT_CACHE_MAX = 100;

let databaseType: "sqlite" | "postgres" = "sqlite";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let database: any = null;
let queryCount = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sqliteStatementCache = new Map<string, any>();

interface TransactionContext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pgClient: any | null;
}

const transactionStorage = new AsyncLocalStorage<TransactionContext>();

function parseTimeoutMsEnv(
  name: string,
  raw: string | undefined,
  defaultValue: number,
): number {
  if (raw === undefined || raw.trim() === "") {
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    console.warn(
      `[DbUtils] Invalid ${name}="${raw}", using default ${defaultValue}`,
    );
    return defaultValue;
  }
  return Math.floor(parsed);
}

function resolvePostgresPassword(config: Config): string {
  const configured = process.env.DATABASE_POSTGRES_PASSWORD;
  if (configured && configured.trim().length > 0) {
    return configured;
  }
  if (config.DEV_MODE) {
    console.warn(
      "[DbUtils] DEV_MODE=true: DATABASE_POSTGRES_PASSWORD is not set, using the local development default",
    );
    return "planner";
  }
  throw new Error(
    "DATABASE_POSTGRES_PASSWORD must be set when using PostgreSQL (or start with DEV_MODE=true for local development)",
  );
}

export async function DbUtilsInit(config: Config): Promise<void> {
  databaseType = config.DATABASE_TYPE as "sqlite" | "postgres";
  sqliteStatementCache.clear();
  if (databaseType === "postgres") {
    const password = resolvePostgresPassword(config);
    const { Pool } = await import("pg");
    const poolOptions: Record<string, unknown> = {
      host: process.env.DATABASE_POSTGRES_HOST || "localhost",
      port: parseInt(process.env.DATABASE_POSTGRES_PORT || "5432", 10),
      user: process.env.DATABASE_POSTGRES_USER || "planner",
      password,
      database: process.env.DATABASE_POSTGRES_DATABASE || "planner",
      keepAlive: true,
      connectionTimeoutMillis: parseTimeoutMsEnv(
        "DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS",
        process.env.DATABASE_POSTGRES_CONNECTION_TIMEOUT_MS,
        10000,
      ),
      idleTimeoutMillis: parseTimeoutMsEnv(
        "DATABASE_POSTGRES_IDLE_TIMEOUT_MS",
        process.env.DATABASE_POSTGRES_IDLE_TIMEOUT_MS,
        30000,
      ),
    };
    const statementTimeoutMs = parseTimeoutMsEnv(
      "DATABASE_POSTGRES_STATEMENT_TIMEOUT_MS",
      process.env.DATABASE_POSTGRES_STATEMENT_TIMEOUT_MS,
      60000,
    );
    if (statementTimeoutMs > 0) {
      poolOptions.statement_timeout = statementTimeoutMs;
    }
    const queryTimeoutMs = parseTimeoutMsEnv(
      "DATABASE_POSTGRES_QUERY_TIMEOUT_MS",
      process.env.DATABASE_POSTGRES_QUERY_TIMEOUT_MS,
      60000,
    );
    if (queryTimeoutMs > 0) {
      poolOptions.query_timeout = queryTimeoutMs;
    }
    const idleInTransactionTimeoutMs = parseTimeoutMsEnv(
      "DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS",
      process.env.DATABASE_POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS,
      60000,
    );
    if (idleInTransactionTimeoutMs > 0) {
      poolOptions.idle_in_transaction_session_timeout =
        idleInTransactionTimeoutMs;
    }
    const pool = new Pool(poolOptions);
    pool.on("error", (err: Error) => {
      console.error("[DbUtils] PostgreSQL pool connection error:", err);
    });
    database = pool;
    try {
      await database.query("SELECT 1");
    } catch (error) {
      await pool.end().catch(() => {});
      database = null;
      throw error;
    }
  } else {
    const Database = (await import("better-sqlite3")).default;
    database = new Database(`${config.DATA_DIR}/database.db`);
    database.pragma("journal_mode = WAL");
    // SQLite defaults to off: without this, declared FOREIGN KEY constraints
    // are parsed but never enforced.
    database.pragma("foreign_keys = ON");
  }
}

export function DbUtilsInitGetDatabase() {
  return database;
}

export async function DbUtilsClose(): Promise<void> {
  sqliteStatementCache.clear();
  if (!database) {
    return;
  }
  if (databaseType === "postgres") {
    await database.end();
  } else {
    database.close();
  }
  database = null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getSqliteStatement(sql: string): any {
  const cached = sqliteStatementCache.get(sql);
  if (cached) {
    sqliteStatementCache.delete(sql);
    sqliteStatementCache.set(sql, cached);
    return cached;
  }
  const statement = database.prepare(sql);
  sqliteStatementCache.set(sql, statement);
  if (sqliteStatementCache.size > SQLITE_STATEMENT_CACHE_MAX) {
    const oldest = sqliteStatementCache.keys().next().value;
    if (oldest !== undefined) {
      sqliteStatementCache.delete(oldest);
    }
  }
  return statement;
}

/**
 * Number of SQLite prepared statements currently cached. Used by unit tests.
 */
export function DbUtilsPreparedStatementCacheSizeGet(): number {
  return sqliteStatementCache.size;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getPostgresClient(): any {
  return transactionStorage.getStore()?.pgClient || database;
}

/**
 * Serializes access to the single SQLite connection: transactions and plain
 * statements queue up behind each other so a statement from another request
 * can never execute inside an open transaction. Work that already belongs to
 * the active transaction (recognized through AsyncLocalStorage) runs directly
 * because it owns the queue until the transaction settles.
 */
async function runSerialized<T>(fn: () => Promise<T> | T): Promise<T> {
  if (transactionStorage.getStore()) {
    return fn();
  }
  const previous = sqliteQueue;
  let release: () => void = () => {};
  sqliteQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

let sqliteQueue: Promise<void> = Promise.resolve();

/**
 * Runs fn inside a database transaction. All DbUtilsExecSQL/DbUtilsQuerySQL
 * calls made from within fn join the same transaction (on PostgreSQL through
 * a dedicated pooled client; on SQLite BEGIN/COMMIT on the single connection).
 * Nested calls join the transaction already open in the async context instead
 * of starting another one. On SQLite every plain statement is serialized
 * against open transactions, so it can never be committed or rolled back with
 * one by accident.
 */
export async function DbUtilsTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (transactionStorage.getStore()) {
    return fn();
  }
  if (databaseType === "postgres") {
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      const result = await transactionStorage.run({ pgClient: client }, fn);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Keep the original error
      }
      throw error;
    } finally {
      client.release();
    }
  }

  // The open transaction holds the queue: its statements run directly
  return runSerialized(async () => {
    database.exec("BEGIN");
    try {
      const result = await transactionStorage.run({ pgClient: null }, fn);
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  });
}

/**
 * Acquires a transaction-scoped advisory lock on PostgreSQL so concurrent
 * replicas serialize a read-check-write sequence. No-op on SQLite, whose
 * single-connection serialized transactions already provide the guarantee.
 * Must be called inside DbUtilsTransaction.
 */
export async function DbUtilsAdvisoryXactLock(key: string): Promise<void> {
  if (DbUtilsGetType() === "sqlite") {
    return;
  }
  await DbUtilsQuerySQL("SELECT pg_advisory_xact_lock(hashtext(?))", [key]);
}

export function DbUtilsExecSQL(
  sql: string,
  params: unknown[] = [],
): Promise<number> {
  queryCount++;
  if (databaseType === "postgres") {
    return new Promise((resolve, reject) => {
      getPostgresClient().query(
        convertToPostgresPlaceholders(sql),
        params,
        (error: Error, result: { rowCount: number }) => {
          if (error) {
            reject(error);
          } else {
            resolve(result.rowCount || 0);
          }
        },
      );
    });
  } else {
    return runSerialized(async () => {
      const stmt = getSqliteStatement(sql);
      const result = stmt.run(...params);
      return result.changes;
    });
  }
}

export function DbUtilsQuerySQL(
  sql: string,
  params: unknown[] = [],
  debug = false,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any[]> {
  if (debug) {
    console.log(sql);
  }
  queryCount++;
  if (databaseType === "postgres") {
    const convertedSql = convertToPostgresPlaceholders(sql);
    return new Promise((resolve, reject) => {
      getPostgresClient().query(
        convertedSql,
        params,
        (error: Error, result: { rows: unknown[] }) => {
          if (error) {
            reject(error);
          } else {
            resolve(result.rows);
          }
        },
      );
    });
  } else {
    return runSerialized(async () => {
      const stmt = getSqliteStatement(sql);
      return stmt.all(...params);
    });
  }
}

/** IN (...) placeholder list for a batch of ids ("?" style). */
export function buildInPlaceholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * Runs a query template containing ":ids" once per chunk of `items` (at most
 * `chunkSize` values per statement) and concatenates the resulting rows.
 * Returns [] for an empty list; the first failing chunk propagates.
 */
export async function DbUtilsQuerySQLIn(
  sqlTemplate: string,
  items: unknown[],
  chunkSize = 500,
): Promise<any[]> {
  if (items.length === 0) {
    return [];
  }
  const size = Math.max(1, chunkSize);
  const rows: any[] = [];
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    const sql = sqlTemplate.replace(":ids", buildInPlaceholders(chunk.length));
    rows.push(...(await DbUtilsQuerySQL(sql, chunk)));
  }
  return rows;
}

export function DbUtilsGetType(): "sqlite" | "postgres" {
  return databaseType;
}

/**
 * True when an insert/update failed because it violated a unique constraint
 * (PostgreSQL 23505, SQLite SQLITE_CONSTRAINT_UNIQUE): callers turn the race
 * between a pre-check and the write into a 409 instead of a 500.
 */
export function DbUtilsIsUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code === "23505") {
    return true;
  }
  if (
    typeof code === "string" &&
    code.startsWith("SQLITE_CONSTRAINT_UNIQUE")
  ) {
    return true;
  }
  return (
    typeof message === "string" && message.includes("UNIQUE constraint failed")
  );
}

/**
 * Number of SQL statements executed since the last reset. Used by
 * integration tests to pin query-count budgets (N+1 regressions).
 */
export function DbUtilsQueryCountGet(): number {
  return queryCount;
}

export function DbUtilsQueryCountReset(): void {
  queryCount = 0;
}
