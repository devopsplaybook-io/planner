import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import {
  convertToPostgresPlaceholders,
  DbUtilsClose,
  DbUtilsExecSQL,
  DbUtilsGetType,
  DbUtilsInit,
  DbUtilsIsUniqueViolation,
  DbUtilsQueryCountGet,
  DbUtilsQueryCountReset,
  DbUtilsQuerySQLIn,
} from "../utils/DbUtils";
import { Config } from "../Config";

describe("DbUtils", () => {
  describe("convertToPostgresPlaceholders", () => {
    it("should convert a single ? to $1", () => {
      expect(
        convertToPostgresPlaceholders("SELECT * FROM t WHERE id = ?"),
      ).toBe("SELECT * FROM t WHERE id = $1");
    });

    it("should convert multiple ? to sequential $1, $2, ...", () => {
      expect(
        convertToPostgresPlaceholders(
          "INSERT INTO t (a, b, c) VALUES (?, ?, ?)",
        ),
      ).toBe("INSERT INTO t (a, b, c) VALUES ($1, $2, $3)");
    });

    it("should leave SQL with no placeholders unchanged", () => {
      const sql = "SELECT * FROM t";
      expect(convertToPostgresPlaceholders(sql)).toBe(sql);
    });

    it("should handle a query with 5 placeholders", () => {
      const result = convertToPostgresPlaceholders("VALUES (?, ?, ?, ?, ?)");
      expect(result).toBe("VALUES ($1, $2, $3, $4, $5)");
    });

    it("should treat a literal ? inside SQL as a placeholder (documented constraint)", () => {
      // The helper is not string-literal aware: SQL passed through it must
      // never contain a literal "?" (here in a string literal and the
      // PostgreSQL JSON "?" operator) because both get rewritten as $n.
      expect(
        convertToPostgresPlaceholders(
          "SELECT '?' AS q WHERE data ? 'k' AND id = ?",
        ),
      ).toBe("SELECT '$1' AS q WHERE data $2 'k' AND id = $3");
    });
  });

  describe("DbUtilsGetType", () => {
    it("should default to 'sqlite'", () => {
      expect(DbUtilsGetType()).toBe("sqlite");
    });
  });

  describe("DbUtilsIsUniqueViolation", () => {
    it("should detect PostgreSQL unique violations", () => {
      expect(DbUtilsIsUniqueViolation({ code: "23505" })).toBe(true);
    });

    it("should detect SQLite unique constraint errors", () => {
      expect(
        DbUtilsIsUniqueViolation({ code: "SQLITE_CONSTRAINT_UNIQUE" }),
      ).toBe(true);
      expect(
        DbUtilsIsUniqueViolation({
          code: "SQLITE_CONSTRAINT",
          message: "UNIQUE constraint failed: users.name",
        }),
      ).toBe(true);
    });

    it("should ignore unrelated errors", () => {
      expect(DbUtilsIsUniqueViolation({ code: "SQLITE_BUSY" })).toBe(false);
      expect(DbUtilsIsUniqueViolation(new Error("boom"))).toBe(false);
      expect(DbUtilsIsUniqueViolation(null)).toBe(false);
      expect(DbUtilsIsUniqueViolation(undefined)).toBe(false);
      expect(DbUtilsIsUniqueViolation({})).toBe(false);
      expect(DbUtilsIsUniqueViolation("23505")).toBe(false);
    });
  });

  describe("DbUtilsQuerySQLIn", () => {
    const dir = path.join(
      os.tmpdir(),
      `planner-dbutils-in-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );

    beforeAll(async () => {
      await fs.ensureDir(dir);
      const config = new Config();
      config.DATA_DIR = dir;
      await DbUtilsInit(config);
      await DbUtilsExecSQL(
        "CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT)",
      );
      for (let i = 0; i < 5; i++) {
        await DbUtilsExecSQL("INSERT INTO items (id, name) VALUES (?, ?)", [
          `item-${i}`,
          `name-${i}`,
        ]);
      }
    });

    afterAll(async () => {
      await DbUtilsClose();
      await fs.remove(dir);
    });

    it("should return [] for an empty list without querying", async () => {
      DbUtilsQueryCountReset();
      expect(await DbUtilsQuerySQLIn("SELECT * FROM items WHERE id IN (:ids)", [])).toEqual([]);
      expect(DbUtilsQueryCountGet()).toBe(0);
    });

    it("should chunk the IN list and concatenate the rows", async () => {
      const ids = ["item-0", "item-1", "item-2", "item-3", "item-4"];
      DbUtilsQueryCountReset();
      const rows = await DbUtilsQuerySQLIn(
        "SELECT id, name FROM items WHERE id IN (:ids)",
        ids,
        2,
      );
      expect(DbUtilsQueryCountGet()).toBe(3);
      expect(rows.map((row) => row.id).sort()).toEqual([...ids].sort());
      expect(rows).toHaveLength(5);
    });

    it("should use 500 items per chunk by default", async () => {
      const ids = Array.from({ length: 501 }, (_, i) => `item-${i}`);
      DbUtilsQueryCountReset();
      const rows = await DbUtilsQuerySQLIn(
        "SELECT id FROM items WHERE id IN (:ids)",
        ids,
      );
      expect(DbUtilsQueryCountGet()).toBe(2);
      expect(rows.map((row) => row.id).sort()).toEqual([
        "item-0",
        "item-1",
        "item-2",
        "item-3",
        "item-4",
      ]);
    });
  });
});
