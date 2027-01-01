import { promises as fs } from "fs-extra";
import * as path from "path";
import {
  DbUtilsExecSQL,
  DbUtilsGetType,
  DbUtilsInitGetDatabase,
  DbUtilsQuerySQL,
  DbUtilsTransaction,
} from "./utils/DbUtils";

/**
 * Splits a SQL script into individual statements on the semicolons that are
 * outside single-quoted strings, double-quoted identifiers, dollar-quoted
 * blocks ($$...$$ / $tag$...$tag$), "--" line comments and nested "/* *\/"
 * block comments. Comments are dropped from the emitted statements (a
 * comment-only statement is never emitted); a space is kept in their place so
 * surrounding tokens never get concatenated.
 */
export function SplitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];

    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        i++;
      }
      current += "\n";
      continue;
    }

    if (ch === "/" && sql[i + 1] === "*") {
      // Block comments nest (PostgreSQL allows it); "--" inside is literal.
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (sql[i] === "*" && sql[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      current += " ";
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      current += ch;
      i++;
      while (i < sql.length) {
        if (sql[i] === quote && sql[i + 1] === quote) {
          current += quote + quote;
          i += 2;
          continue;
        }
        current += sql[i];
        i++;
        if (sql[i - 1] === quote) {
          break;
        }
      }
      continue;
    }

    if (ch === "$") {
      const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        current += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }

    if (ch === ";") {
      if (current.trim().length > 0) {
        statements.push(current.trim());
      }
      current = "";
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  if (current.trim().length > 0) {
    statements.push(current.trim());
  }
  return statements;
}

async function RecordAppliedMigration(
  applied: string[],
  file: string,
): Promise<void> {
  await DbUtilsExecSQL(
    "INSERT INTO metadata (key, value) VALUES ('migrations', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [JSON.stringify([...applied, file])],
  );
}

/** Advisory lock key (two-int form of pg_advisory_lock) serializing runners. */
export const MIGRATIONS_ADVISORY_LOCK = { classId: 727701, objId: 1 };

const PRAGMA_STATEMENT = /^\s*PRAGMA\b/i;
const PRAGMA_FOREIGN_KEYS_OFF =
  /^\s*PRAGMA\s+foreign_keys\s*=\s*(off|0|false)\s*;?\s*$/i;
const PRAGMA_FOREIGN_KEYS_ON =
  /^\s*PRAGMA\s+foreign_keys\s*=\s*(on|1|true)\s*;?\s*$/i;

interface StatementRun {
  kind: "pragma" | "sql";
  statements: string[];
}

function groupSqliteRuns(statements: string[]): StatementRun[] {
  const runs: StatementRun[] = [];
  for (const statement of statements) {
    const kind = PRAGMA_STATEMENT.test(statement) ? "pragma" : "sql";
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) {
      last.statements.push(statement);
    } else {
      runs.push({ kind, statements: [statement] });
    }
  }
  return runs;
}

/**
 * Applies a SQLite migration file: PRAGMA statements run outside any
 * transaction (a PRAGMA inside a transaction is a no-op), while contiguous
 * runs of other statements each run in one transaction; the file is recorded
 * in the transaction of the last non-PRAGMA run so a failure rolls back both
 * the schema changes and the record. If foreign keys were disabled and the
 * file fails, foreign key enforcement is restored before the error escapes.
 */
async function ApplySqliteMigrationFile(
  statements: string[],
  applied: string[],
  file: string,
): Promise<void> {
  const runs = groupSqliteRuns(statements);
  const lastSqlRunIndex = runs.reduce(
    (last, run, index) => (run.kind === "sql" ? index : last),
    -1,
  );
  let foreignKeysDisabled = false;
  try {
    for (let index = 0; index < runs.length; index++) {
      const run = runs[index];
      if (run.kind === "pragma") {
        for (const statement of run.statements) {
          await DbUtilsExecSQL(statement, []);
          if (PRAGMA_FOREIGN_KEYS_OFF.test(statement)) {
            foreignKeysDisabled = true;
          } else if (PRAGMA_FOREIGN_KEYS_ON.test(statement)) {
            foreignKeysDisabled = false;
          }
        }
        continue;
      }
      await DbUtilsTransaction(async () => {
        for (const statement of run.statements) {
          await DbUtilsExecSQL(statement, []);
        }
        if (index === lastSqlRunIndex) {
          await RecordAppliedMigration(applied, file);
        }
      });
    }
    if (lastSqlRunIndex === -1) {
      await DbUtilsTransaction(async () => {
        await RecordAppliedMigration(applied, file);
      });
    }
  } finally {
    if (foreignKeysDisabled) {
      try {
        await DbUtilsExecSQL("PRAGMA foreign_keys = ON", []);
      } catch (error) {
        console.error(
          `[DbMigrations] Failed to restore PRAGMA foreign_keys: ${(error as Error).message}`,
        );
      }
    }
  }
}

/**
 * Applies the SQL migrations of the configured engine (sql/${type}/*.sql)
 * that were not applied yet, in file order, and records each one right after
 * it succeeds so a failure never replays already-applied files.
 *
 * On PostgreSQL each file runs in a transaction that also covers its metadata
 * record, and the whole run is serialized across replicas with a session
 * advisory lock held on a dedicated connection until the run finishes (the
 * lock is released automatically if the process dies). On SQLite,
 * PRAGMA statements run outside transactions while the other statements run
 * in transactional runs and the record is committed with the last one.
 */
export async function RunMigrations(
  migrationsDir = path.join(__dirname, `../sql/${DbUtilsGetType()}`),
): Promise<void> {
  const dbType = DbUtilsGetType();
  const files = (await fs.readdir(migrationsDir))
    .filter((f: string) => f.endsWith(".sql"))
    .sort();

  if (dbType === "postgres") {
    const lockClient = DbUtilsInitGetDatabase().connect();
    const client = await lockClient;
    try {
      await client.query("SELECT pg_advisory_lock($1, $2)", [
        MIGRATIONS_ADVISORY_LOCK.classId,
        MIGRATIONS_ADVISORY_LOCK.objId,
      ]);
      // Metadata creation itself races when two fresh runners start at once:
      // do it only after the advisory lock is held.
      await DbUtilsExecSQL(
        `CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT)`,
        [],
      );
      // Read the applied list only after holding the lock so a concurrent
      // runner's freshly recorded files are seen
      const appliedRows = await DbUtilsQuerySQL(
        "SELECT value FROM metadata WHERE key = 'migrations'",
        [],
      );
      const applied: string[] =
        appliedRows.length > 0 && appliedRows[0].value
          ? JSON.parse(appliedRows[0].value)
          : [];
      for (const file of files) {
        if (applied.includes(file)) {
          continue;
        }
        const sql = await fs.readFile(path.join(migrationsDir, file), "utf-8");
        console.log(`Running migration: ${file}`);
        const statements = SplitSqlStatements(sql);
        // PostgreSQL supports transactional DDL: a failing file rolls back
        // completely, including its "migrations" metadata record.
        await DbUtilsTransaction(async () => {
          for (const stmt of statements) {
            await DbUtilsExecSQL(stmt, []);
          }
          await RecordAppliedMigration(applied, file);
        });
        applied.push(file);
      }
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock($1, $2)", [
          MIGRATIONS_ADVISORY_LOCK.classId,
          MIGRATIONS_ADVISORY_LOCK.objId,
        ]);
      } catch (error) {
        console.error(
          `[DbMigrations] Failed to release advisory lock: ${(error as Error).message}`,
        );
      }
      client.release();
    }
    return;
  }

  // Ensure metadata table exists for tracking migrations
  await DbUtilsExecSQL(
    `CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT)`,
    [],
  );
  const rows = await DbUtilsQuerySQL(
    "SELECT value FROM metadata WHERE key = 'migrations'",
    [],
  );
  const applied: string[] =
    rows.length > 0 && rows[0].value ? JSON.parse(rows[0].value) : [];

  for (const file of files) {
    if (applied.includes(file)) {
      continue;
    }
    const sql = await fs.readFile(path.join(migrationsDir, file), "utf-8");
    console.log(`Running migration: ${file}`);
    const statements = SplitSqlStatements(sql);
    await ApplySqliteMigrationFile(statements, applied, file);
    applied.push(file);
  }
}
