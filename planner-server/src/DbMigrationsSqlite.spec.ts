import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { Config } from "./Config";
import {
  DbUtilsClose,
  DbUtilsExecSQL,
  DbUtilsInit,
  DbUtilsQuerySQL,
} from "./utils/DbUtils";
import { RunMigrations } from "./DbMigrations";

async function appliedFiles(): Promise<string[]> {
  const rows = await DbUtilsQuerySQL(
    "SELECT value FROM metadata WHERE key = 'migrations'",
    [],
  );
  return rows.length > 0 && rows[0].value ? JSON.parse(rows[0].value) : [];
}

function makeConfig(dataDir: string): Config {
  const config = new Config();
  config.DATA_DIR = dataDir;
  return config;
}

describe("RunMigrations (SQLite transactional execution)", () => {
  const rootDir = path.join(os.tmpdir(), `planner-mig-sqlite-${Date.now()}`);

  afterEach(async () => {
    await DbUtilsClose();
    await fs.remove(rootDir);
  });

  it("should roll back all statements of a failing file and not record it", async () => {
    const dataDir = path.join(rootDir, "rollback");
    const migrationsDir = path.join(rootDir, "rollback-migrations");
    await fs.ensureDir(dataDir);
    await fs.ensureDir(migrationsDir);
    await DbUtilsInit(makeConfig(dataDir));
    await fs.writeFile(
      path.join(migrationsDir, "001-bad.sql"),
      [
        "CREATE TABLE a (id INTEGER PRIMARY KEY);",
        "CREATE TABLE b (id INTEGER PRIMARY KEY);",
        "INSERT INTO missing_table (id) VALUES (1);",
      ].join("\n"),
    );

    await expect(RunMigrations(migrationsDir)).rejects.toThrow();
    const tables = (
      await DbUtilsQuerySQL(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('a', 'b')",
      )
    ).map((row) => row.name as string);
    expect(tables).toEqual([]);
    expect(await appliedFiles()).toEqual([]);
  });

  it("should apply and record the fixed file once on rerun", async () => {
    const dataDir = path.join(rootDir, "resume");
    const migrationsDir = path.join(rootDir, "resume-migrations");
    await fs.ensureDir(dataDir);
    await fs.ensureDir(migrationsDir);
    await DbUtilsInit(makeConfig(dataDir));
    await fs.writeFile(
      path.join(migrationsDir, "001-fixed.sql"),
      [
        "CREATE TABLE a (id INTEGER PRIMARY KEY);",
        "CREATE TABLE b (id INTEGER PRIMARY KEY);",
      ].join("\n"),
    );

    await RunMigrations(migrationsDir);
    await RunMigrations(migrationsDir);
    expect(await appliedFiles()).toEqual(["001-fixed.sql"]);
    const tables = (
      await DbUtilsQuerySQL(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('a', 'b') ORDER BY name",
      )
    ).map((row) => row.name as string);
    expect(tables).toEqual(["a", "b"]);
  });

  it("should run PRAGMA statements outside transactions and keep foreign key enforcement on", async () => {
    const dataDir = path.join(rootDir, "pragma");
    const migrationsDir = path.join(rootDir, "pragma-migrations");
    await fs.ensureDir(dataDir);
    await fs.ensureDir(migrationsDir);
    await DbUtilsInit(makeConfig(dataDir));
    await DbUtilsExecSQL("CREATE TABLE parent (id INTEGER PRIMARY KEY)");
    await DbUtilsExecSQL(
      "CREATE TABLE child (id INTEGER PRIMARY KEY, parentId INTEGER REFERENCES parent(id))",
    );
    await fs.writeFile(
      path.join(migrationsDir, "001-orphan.sql"),
      [
        "PRAGMA foreign_keys = OFF;",
        "INSERT INTO child (id, parentId) VALUES (1, 999);",
        "PRAGMA foreign_keys = ON;",
      ].join("\n"),
    );

    await RunMigrations(migrationsDir);

    const children = await DbUtilsQuerySQL("SELECT * FROM child");
    expect(children).toHaveLength(1);
    const fk = await DbUtilsQuerySQL("PRAGMA foreign_keys");
    expect(Number(fk[0].foreign_keys)).toBe(1);
    expect(await appliedFiles()).toEqual(["001-orphan.sql"]);
  });

  it("should restore foreign key enforcement after a failing PRAGMA-disabled migration", async () => {
    const dataDir = path.join(rootDir, "pragma-fail");
    const migrationsDir = path.join(rootDir, "pragma-fail-migrations");
    await fs.ensureDir(dataDir);
    await fs.ensureDir(migrationsDir);
    await DbUtilsInit(makeConfig(dataDir));
    await DbUtilsExecSQL("CREATE TABLE parent (id INTEGER PRIMARY KEY)");
    await DbUtilsExecSQL(
      "CREATE TABLE child (id INTEGER PRIMARY KEY, parentId INTEGER REFERENCES parent(id))",
    );
    await fs.writeFile(
      path.join(migrationsDir, "001-orphan-fail.sql"),
      [
        "PRAGMA foreign_keys = OFF;",
        "INSERT INTO child (id, parentId) VALUES (1, 999);",
        "INSERT INTO missing_table (id) VALUES (1);",
        "PRAGMA foreign_keys = ON;",
      ].join("\n"),
    );

    await expect(RunMigrations(migrationsDir)).rejects.toThrow();

    const children = await DbUtilsQuerySQL("SELECT * FROM child");
    expect(children).toHaveLength(0);
    const fk = await DbUtilsQuerySQL("PRAGMA foreign_keys");
    expect(Number(fk[0].foreign_keys)).toBe(1);
    expect(await appliedFiles()).toEqual([]);
  });
});
