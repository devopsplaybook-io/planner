import { SplitSqlStatements } from "./DbMigrations";

describe("SplitSqlStatements", () => {
  it("should keep a DO block with internal semicolons as one statement", () => {
    const statements = SplitSqlStatements(
      "DO $$\nBEGIN\n  IF true THEN\n    ALTER TABLE users ADD PRIMARY KEY (id);\n  END IF;\nEND\n$$;\nSELECT 1;",
    );
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("ADD PRIMARY KEY (id);");
    expect(statements[1]).toBe("SELECT 1");
  });

  it("should keep semicolons inside single-quoted strings", () => {
    const statements = SplitSqlStatements(
      "INSERT INTO t (v) VALUES ('a;b'); INSERT INTO t (v) VALUES ('it''s; ok');",
    );
    expect(statements).toEqual([
      "INSERT INTO t (v) VALUES ('a;b')",
      "INSERT INTO t (v) VALUES ('it''s; ok')",
    ]);
  });

  it("should keep semicolons inside double-quoted identifiers", () => {
    const statements = SplitSqlStatements(
      'ALTER TABLE "we;ird" ADD COLUMN "a;b" TEXT;',
    );
    expect(statements).toEqual([
      'ALTER TABLE "we;ird" ADD COLUMN "a;b" TEXT',
    ]);
  });

  it("should ignore line comments and semicolons inside them", () => {
    const statements = SplitSqlStatements(
      "-- a comment; with a semicolon\nSELECT 1;\n-- trailing comment;\nSELECT 2 -- inline; comment\n;",
    );
    expect(statements).toHaveLength(2);
    expect(statements[0]).toBe("SELECT 1");
    expect(statements[1].replace(/\s+/g, " ").trim()).toBe("SELECT 2");
  });

  it("should split multiple statements and keep a trailing one without semicolon", () => {
    const statements = SplitSqlStatements(
      "CREATE TABLE a (id INTEGER);\n\nCREATE TABLE b (id INTEGER);\n\nSELECT 1",
    );
    expect(statements).toEqual([
      "CREATE TABLE a (id INTEGER)",
      "CREATE TABLE b (id INTEGER)",
      "SELECT 1",
    ]);
  });

  it("should handle named dollar-quoted bodies", () => {
    const statements = SplitSqlStatements(
      "DO $body$ BEGIN PERFORM 1; END $body$;\nSELECT 2;",
    );
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("PERFORM 1;");
    expect(statements[1]).toBe("SELECT 2");
  });

  it("should return no statements for comment-only or empty input", () => {
    expect(SplitSqlStatements("")).toEqual([]);
    expect(SplitSqlStatements("-- only a comment;\n")).toEqual([]);
  });

  it("should not split on a semicolon inside a block comment", () => {
    const statements = SplitSqlStatements(
      "SELECT 1 /* a; b; c */; SELECT 2;",
    );
    expect(statements).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("should handle nested block comments", () => {
    const statements = SplitSqlStatements(
      "SELECT 1 /* outer /* inner ; */ still outer ; */; SELECT 2;",
    );
    expect(statements).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("should drop multi-line block comments between statements", () => {
    const statements = SplitSqlStatements(
      "CREATE TABLE a (id INTEGER);\n/*\n multi;\n line;\n*/\nCREATE TABLE b (id INTEGER);",
    );
    expect(statements).toEqual([
      "CREATE TABLE a (id INTEGER)",
      "CREATE TABLE b (id INTEGER)",
    ]);
  });

  it("should keep a line comment marker inside a block comment literal", () => {
    const statements = SplitSqlStatements(
      "/* -- not a line comment; */ SELECT 1;",
    );
    expect(statements).toEqual(["SELECT 1"]);
  });

  it("should keep block comment markers inside a string literal", () => {
    const statements = SplitSqlStatements(
      "INSERT INTO t (v) VALUES ('/* not a comment; */'); SELECT 2;",
    );
    expect(statements).toEqual([
      "INSERT INTO t (v) VALUES ('/* not a comment; */')",
      "SELECT 2",
    ]);
  });

  it("should handle a block comment and a statement on the same line", () => {
    const statements = SplitSqlStatements(
      "/* leading; */ SELECT 1 /* trailing; */; SELECT 2;",
    );
    expect(statements).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("should not emit comment-only statements", () => {
    expect(SplitSqlStatements("/* only; a comment */")).toEqual([]);
    expect(SplitSqlStatements("/* a; */ ; /* b; */")).toEqual([]);
  });
});
