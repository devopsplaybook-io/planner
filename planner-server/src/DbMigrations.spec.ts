import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import {
  DbUtilsInit,
  DbUtilsClose,
  DbUtilsQuerySQL,
  DbUtilsExecSQL,
} from "./utils/DbUtils";
import { RunMigrations } from "./DbMigrations";
import { Config } from "./Config";

/**
 * Migration integration tests against a real SQLite database (no mocks):
 * a fresh bootstrap and an in-place upgrade of a database created before
 * init-0013 (token versions, API key hashing, cascading foreign keys).
 */

async function freshConfig(dir: string): Promise<Config> {
  await fs.remove(dir);
  await fs.ensureDir(dir);
  const config = new Config();
  config.DATA_DIR = dir;
  return config;
}

describe("RunMigrations (fresh database)", () => {
  const dir = path.join(os.tmpdir(), `planner-mig-fresh-${Date.now()}`);

  beforeAll(async () => {
    await DbUtilsInit(await freshConfig(dir));
    await RunMigrations();
  });

  afterAll(async () => {
    await DbUtilsClose();
    await fs.remove(dir);
  });

  it("should create every table", async () => {
    const tables = (
      await DbUtilsQuerySQL(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
      )
    ).map((r) => r.name as string);
    for (const table of [
      "api_keys",
      "dictation_job_actions",
      "dictation_jobs",
      "dictation_phrases",
      "dictation_vocabulary",
      "metadata",
      "note_attachments",
      "note_comments",
      "note_labels",
      "notes",
      "projects",
      "push_subscriptions",
      "statuses",
      "task_assignees",
      "task_attachments",
      "task_comments",
      "task_dependencies",
      "task_labels",
      "task_template_assignees",
      "task_template_attachments",
      "task_template_comments",
      "task_template_labels",
      "task_template_runs",
      "task_templates",
      "tasks",
      "users",
    ]) {
      expect(tables).toContain(table);
    }
  });

  it("should create cascading foreign keys for the child tables", async () => {
    const projectFks = await DbUtilsQuerySQL(
      "PRAGMA foreign_key_list(tasks)",
    );
    expect(
      projectFks.some(
        (fk) => fk.table === "projects" && fk.on_delete === "CASCADE",
      ),
    ).toBe(true);

    const userFks = await DbUtilsQuerySQL(
      "PRAGMA foreign_key_list(project_users)",
    );
    expect(userFks).toHaveLength(2);
    expect(userFks.every((fk) => fk.on_delete === "CASCADE")).toBe(true);

    const apiKeyFks = await DbUtilsQuerySQL(
      "PRAGMA foreign_key_list(api_keys)",
    );
    expect(
      apiKeyFks.some(
        (fk) => fk.table === "users" && fk.on_delete === "CASCADE",
      ),
    ).toBe(true);

    const dependencyFks = await DbUtilsQuerySQL(
      "PRAGMA foreign_key_list(task_dependencies)",
    );
    expect(dependencyFks).toHaveLength(2);
    expect(dependencyFks.every((fk) => fk.table === "tasks")).toBe(true);
    expect(dependencyFks.every((fk) => fk.on_delete === "CASCADE")).toBe(true);

    const templateFks = await DbUtilsQuerySQL(
      "PRAGMA foreign_key_list(task_templates)",
    );
    expect(
      templateFks.some(
        (fk) => fk.table === "projects" && fk.on_delete === "CASCADE",
      ),
    ).toBe(true);
    const templateRunFks = await DbUtilsQuerySQL(
      "PRAGMA foreign_key_list(task_template_runs)",
    );
    expect(
      templateRunFks.some(
        (fk) => fk.table === "task_templates" && fk.on_delete === "CASCADE",
      ),
    ).toBe(true);
  });

  it("should create the query indexes", async () => {
    const indexes = (
      await DbUtilsQuerySQL(
        "SELECT name FROM sqlite_master WHERE type='index' ORDER BY name",
      )
    ).map((r) => r.name as string);
    expect(indexes).toContain("idx_tasks_projectId");
    expect(indexes).toContain("idx_task_labels_taskId");
    expect(indexes).toContain("idx_task_labels_taskId_name");
    expect(indexes).toContain("idx_project_users_userId");
    expect(indexes).toContain("idx_api_keys_userId");
    expect(indexes).toContain("idx_task_dependencies_taskId");
    expect(indexes).toContain("idx_task_dependencies_dependsOnTaskId");
    expect(indexes).toContain("idx_task_templates_projectId");
    expect(indexes).toContain("idx_task_template_runs_templateId");
    expect(indexes).toContain("idx_users_name");
    expect(indexes).toContain("idx_settings_category");
    expect(indexes).toContain("idx_note_labels_noteId_name");
    expect(indexes).toContain("idx_task_template_labels_templateId_name");
    expect(indexes).toContain("idx_tasks_dateCreated");
    expect(indexes).toContain("idx_tasks_projectId_dateCreated");
    expect(indexes).toContain("idx_notes_dateCreated");
    expect(indexes).toContain("idx_notes_projectId_dateCreated");
    expect(indexes).toContain("idx_task_templates_dateCreated");
    expect(indexes).toContain("idx_task_templates_projectId_dateCreated");
  });

  it("should enable foreign key enforcement and WAL mode", async () => {
    const fk = await DbUtilsQuerySQL("PRAGMA foreign_keys");
    expect(fk[0].foreign_keys).toBe(1);
    const journal = await DbUtilsQuerySQL("PRAGMA journal_mode");
    expect(journal[0].journal_mode).toBe("wal");
  });

  it("should cascade a project delete to its tasks", async () => {
    const now = new Date().toISOString();
    await DbUtilsExecSQL(
      "INSERT INTO projects (id, name, description, isDefault, statuses, dateCreated, visibility) VALUES (?,?,?,?,?,?,?)",
      ["p1", "P", "", 0, '["To Do"]', now, "public"],
    );
    await DbUtilsExecSQL(
      "INSERT INTO tasks (id, projectId, title, description, status, priority, checklist, dateCreated, dateUpdated) VALUES (?,?,?,?,?,?,?,?,?)",
      ["t1", "p1", "T", "", "To Do", "medium", "[]", now, now],
    );
    await DbUtilsExecSQL("DELETE FROM projects WHERE id = ?", ["p1"]);
    const remaining = await DbUtilsQuerySQL(
      "SELECT id FROM tasks WHERE projectId = 'p1'",
    );
    expect(remaining).toHaveLength(0);
  });

  it("should be idempotent when run twice", async () => {
    await RunMigrations();
    const applied = JSON.parse(
      (
        await DbUtilsQuerySQL(
          "SELECT value FROM metadata WHERE key = 'migrations'",
        )
      )[0].value,
    );
    expect(applied).toContain("init-0015.sql");
    expect(applied.filter((f: string) => f === "init-0015.sql")).toHaveLength(1);
    expect(applied).toContain("init-0020.sql");
    expect(applied.filter((f: string) => f === "init-0020.sql")).toHaveLength(1);
    expect(applied).toContain("init-0024.sql");
    expect(applied.filter((f: string) => f === "init-0024.sql")).toHaveLength(1);
    expect(applied).toContain("init-0025.sql");
    expect(applied.filter((f: string) => f === "init-0025.sql")).toHaveLength(1);
    expect(applied).toContain("init-0026.sql");
    expect(applied.filter((f: string) => f === "init-0026.sql")).toHaveLength(1);
    expect(applied).toContain("init-0027.sql");
    expect(applied.filter((f: string) => f === "init-0027.sql")).toHaveLength(1);
    expect(applied).toContain("init-0029.sql");
    expect(applied.filter((f: string) => f === "init-0029.sql")).toHaveLength(1);
    expect(applied).toContain("init-0031.sql");
    expect(applied.filter((f: string) => f === "init-0031.sql")).toHaveLength(1);
    expect(applied).toContain("init-0034.sql");
    expect(applied.filter((f: string) => f === "init-0034.sql")).toHaveLength(1);
  });

  it("should add the partial unique processing meeting index of init-0034", async () => {
    const index = await DbUtilsQuerySQL(
      "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_dictation_jobs_user_processing_meeting'",
    );
    expect(index).toHaveLength(1);
    expect(index[0].sql).toContain("UNIQUE INDEX");
    expect(index[0].sql).toContain("jobKind");
    expect(index[0].sql).toContain("meeting");
    expect(index[0].sql).toContain("processing");
  });

  it("should add the auth finder indexes of init-0031", async () => {
    const apiKeyIndexes = (
      await DbUtilsQuerySQL("PRAGMA index_list(api_keys)")
    ).map((i) => i.name as string);
    expect(apiKeyIndexes).toContain("idx_api_keys_keyHash");
    const loginCodeIndexes = (
      await DbUtilsQuerySQL("PRAGMA index_list(users_login_codes)")
    ).map((i) => i.name as string);
    expect(loginCodeIndexes).toContain("users_login_codes_previous_code_hash");
  });

  it("should add the voice inbox and long-form schema of init-0029", async () => {
    const jobColumns = (
      await DbUtilsQuerySQL("PRAGMA table_info(dictation_jobs)")
    ).map((c) => c.name as string);
    expect(jobColumns).toEqual(
      expect.arrayContaining([
        "jobKind",
        "clientId",
        "projectId",
        "archivedAt",
        "transcriptSegments",
        "summary",
        "decisionsJson",
        "chunkPlan",
        "segmentsDone",
        "segmentsTotal",
        "audioPath",
        "audioRetained",
        "audioDeletedAt",
        "convertedAt",
        "convertedType",
        "convertedTargetId",
      ]),
    );
    const userColumns = (
      await DbUtilsQuerySQL("PRAGMA table_info(users)")
    ).map((c) => c.name as string);
    expect(userColumns).toEqual(
      expect.arrayContaining(["notificationDictation", "dictationKeepAudio"]),
    );
    const indexes = (
      await DbUtilsQuerySQL("PRAGMA index_list(dictation_jobs)")
    ).map((i) => i.name as string);
    expect(indexes).toEqual(
      expect.arrayContaining([
        "idx_dictation_jobs_user_archived",
        "idx_dictation_jobs_user_client",
        "idx_dictation_jobs_kind_status",
      ]),
    );
  });

  it("should add the dictation vocabulary schema of init-0027", async () => {
    const userColumns = (
      await DbUtilsQuerySQL("PRAGMA table_info(users)")
    ).map((c) => c.name as string);
    expect(userColumns).toContain("dictationTargetLanguage");
    const jobColumns = (
      await DbUtilsQuerySQL("PRAGMA table_info(dictation_jobs)")
    ).map((c) => c.name as string);
    expect(jobColumns).toEqual(
      expect.arrayContaining(["segments", "targetLanguage"]),
    );
    const indexes = (
      await DbUtilsQuerySQL("PRAGMA index_list(dictation_vocabulary)")
    ).map((i) => i.name as string);
    expect(indexes).toEqual(
      expect.arrayContaining([
        "idx_dictation_vocabulary_user",
        "idx_dictation_vocabulary_user_term",
        "idx_dictation_vocabulary_project_term",
      ]),
    );
  });

  it("should add the structured actions schema of init-0028", async () => {
    const actionColumns = (
      await DbUtilsQuerySQL("PRAGMA table_info(dictation_job_actions)")
    ).map((c) => c.name as string);
    expect(actionColumns).toEqual(
      expect.arrayContaining([
        "jobId",
        "userId",
        "requestId",
        "actionIndex",
        "type",
        "status",
        "beforeJson",
        "undoneAt",
      ]),
    );
    const actionIndexes = (
      await DbUtilsQuerySQL("PRAGMA index_list(dictation_job_actions)")
    ).map((i) => i.name as string);
    expect(actionIndexes).toEqual(
      expect.arrayContaining([
        "idx_dictation_job_actions_job",
        "idx_dictation_job_actions_request",
      ]),
    );
    const phraseColumns = (
      await DbUtilsQuerySQL("PRAGMA table_info(dictation_phrases)")
    ).map((c) => c.name as string);
    expect(phraseColumns).toEqual(
      expect.arrayContaining([
        "userId",
        "phrase",
        "normalizedPhrase",
        "projectId",
        "templateId",
        "labels",
      ]),
    );
    const phraseIndexes = (
      await DbUtilsQuerySQL("PRAGMA index_list(dictation_phrases)")
    ).map((i) => i.name as string);
    expect(phraseIndexes).toEqual(
      expect.arrayContaining([
        "idx_dictation_phrases_user",
        "idx_dictation_phrases_user_phrase",
      ]),
    );
  });

  it("should add the permission column with an all default", async () => {
    const columns = (
      await DbUtilsQuerySQL("PRAGMA table_info(project_users)")
    ).map((c) => c.name as string);
    expect(columns).toContain("permission");
    const now = new Date().toISOString();
    await DbUtilsExecSQL(
      "INSERT INTO projects (id, name, description, isDefault, statuses, dateCreated, visibility) VALUES (?,?,?,?,?,?,?)",
      ["p-perm", "P", "", 0, '["To Do"]', now, "restricted"],
    );
    await DbUtilsExecSQL(
      "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated) VALUES (?,?,?,?,?)",
      ["u-perm", "User", "x", "user", now],
    );
    // A membership written without the permission column (pre-migration)
    await DbUtilsExecSQL(
      "INSERT INTO project_users (projectId, userId) VALUES (?,?)",
      ["p-perm", "u-perm"],
    );
    const rows = await DbUtilsQuerySQL(
      "SELECT permission FROM project_users WHERE projectId = 'p-perm'",
    );
    expect(rows[0].permission).toBe("all");
  });
});

describe("RunMigrations (legacy database upgrade)", () => {
  const dir = path.join(os.tmpdir(), `planner-mig-legacy-${Date.now()}`);
  const now = new Date().toISOString();

  beforeAll(async () => {
    await fs.remove(dir);
    await fs.ensureDir(dir);
    const config = new Config();
    config.DATA_DIR = dir;
    await DbUtilsInit(config);

    // Simulate a database migrated before init-0013 existed: apply
    // init-0000..init-0012 exactly like RunMigrations does, record them as
    // applied, then seed data — including orphan rows, which were possible
    // because foreign keys were declared but not enforced.
    await DbUtilsExecSQL(
      "CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT)",
    );
    const sqlDir = path.join(__dirname, "../sql/sqlite");
    const files = (await fs.readdir(sqlDir))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const legacyFiles = files.filter((f) => f <= "init-0012.sql");
    for (const file of legacyFiles) {
      const sql = await fs.readFile(path.join(sqlDir, file), "utf-8");
      const statements = sql
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .split(";")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const stmt of statements) {
        await DbUtilsExecSQL(stmt, []);
      }
    }
    await DbUtilsExecSQL(
      "INSERT INTO metadata (key, value) VALUES ('migrations', ?)",
      [JSON.stringify(legacyFiles)],
    );

    await DbUtilsExecSQL(
      "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated) VALUES (?,?,?,?,?)",
      ["u1", "User", "x", "admin", now],
    );
    // Duplicate usernames and settings categories written before the unique
    // indexes existed
    await DbUtilsExecSQL(
      "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated) VALUES (?,?,?,?,?)",
      ["u-dup-1", "Dup", "x", "user", now],
    );
    await DbUtilsExecSQL(
      "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated) VALUES (?,?,?,?,?)",
      ["u-dup-2", "Dup", "x", "user", now],
    );
    await DbUtilsExecSQL(
      "INSERT INTO settings (category, content) VALUES (?,?)",
      ["legacy-settings", '{"first":true}'],
    );
    await DbUtilsExecSQL(
      "INSERT INTO settings (category, content) VALUES (?,?)",
      ["legacy-settings", '{"second":true}'],
    );
    await DbUtilsExecSQL(
      "INSERT INTO projects (id, name, description, isDefault, statuses, dateCreated, visibility) VALUES (?,?,?,?,?,?,?)",
      ["p1", "P", "", 1, '["To Do"]', now, "public"],
    );
    await DbUtilsExecSQL(
      "INSERT INTO tasks (id, projectId, title, description, status, priority, checklist, dateCreated, dateUpdated) VALUES (?,?,?,?,?,?,?,?,?)",
      ["t1", "p1", "T", "", "To Do", "medium", "[]", now, now],
    );
    await DbUtilsExecSQL(
      "INSERT INTO task_labels (id, taskId, name) VALUES (?,?,?)",
      ["l1", "t1", "bug"],
    );
    // A duplicate pair written before the unique index existed
    await DbUtilsExecSQL(
      "INSERT INTO task_labels (id, taskId, name) VALUES (?,?,?)",
      ["l2", "t1", "bug"],
    );
    await DbUtilsExecSQL(
      "INSERT INTO api_keys (id, userId, key, dateCreated) VALUES (?,?,?,?)",
      ["k1", "u1", "pk_legacyplaintextkey", now],
    );
    await DbUtilsExecSQL(
      "INSERT INTO push_subscriptions (userId, endpoint, keys, dateCreated) VALUES (?,?,?,?)",
      ["u1", "https://example.com/sub", "{}", now],
    );
    await DbUtilsExecSQL("PRAGMA foreign_keys = OFF", []);
    await DbUtilsExecSQL(
      "INSERT INTO task_labels (id, taskId, name) VALUES (?,?,?)",
      ["l-orphan", "missing-task", "orphan"],
    );
    await DbUtilsExecSQL(
      "INSERT INTO project_users (projectId, userId) VALUES (?,?)",
      ["p1", "u1"],
    );
    await DbUtilsExecSQL(
      "INSERT INTO project_users (projectId, userId) VALUES (?,?)",
      ["missing-project", "u1"],
    );
    await DbUtilsExecSQL("PRAGMA foreign_keys = ON", []);

    await RunMigrations();
  });

  afterAll(async () => {
    await DbUtilsClose();
    await fs.remove(dir);
  });

  it("should record the upgrade migrations as applied", async () => {
    const applied = JSON.parse(
      (
        await DbUtilsQuerySQL(
          "SELECT value FROM metadata WHERE key = 'migrations'",
        )
      )[0].value,
    );
    for (const file of [
      "init-0013.sql",
      "init-0014.sql",
      "init-0015.sql",
      "init-0020.sql",
    ]) {
      expect(applied).toContain(file);
    }
  });

  it("should remove child rows whose parent is missing", async () => {
    const labels = await DbUtilsQuerySQL("SELECT id FROM task_labels ORDER BY id");
    expect(labels.map((r) => r.id)).toEqual(["l1"]);
    const projectUsers = await DbUtilsQuerySQL("SELECT * FROM project_users");
    expect(projectUsers).toHaveLength(1);
    expect(projectUsers[0].projectId).toBe("p1");
  });

  it("should deduplicate (taskId, name) rows and enforce the unique index", async () => {
    const duplicates = await DbUtilsQuerySQL(
      "SELECT id FROM task_labels WHERE taskId = 't1' AND name = 'bug'",
    );
    expect(duplicates.map((r) => r.id)).toEqual(["l1"]);

    let error: Error | undefined;
    try {
      await DbUtilsExecSQL(
        "INSERT INTO task_labels (id, taskId, name) VALUES (?,?,?)",
        ["l3", "t1", "bug"],
      );
    } catch (caught) {
      error = caught as Error;
    }
    expect(error).toBeDefined();
  });

  it("should add the tokenVersion column to users", async () => {
    const users = await DbUtilsQuerySQL(
      "SELECT tokenVersion FROM users WHERE id = 'u1'",
    );
    expect(users[0].tokenVersion).toBe(0);
  });

  it("should add the API key hashing columns", async () => {
    const keys = await DbUtilsQuerySQL(
      "SELECT * FROM api_keys WHERE id = 'k1'",
    );
    expect(keys[0]).toHaveProperty("keyHash");
    expect(keys[0]).toHaveProperty("keyPrefix");
    expect(keys[0]).toHaveProperty("expiresAt");
  });

  it("should default seeded memberships to the all permission", async () => {
    const rows = await DbUtilsQuerySQL(
      "SELECT permission FROM project_users WHERE projectId = 'p1'",
    );
    expect(rows[0].permission).toBe("all");
  });

  it("should keep every task column through the table rebuild", async () => {
    const columns = (
      await DbUtilsQuerySQL("PRAGMA table_info(tasks)")
    ).map((c) => c.name as string);
    for (const column of [
      "id",
      "projectId",
      "title",
      "status",
      "checklist",
      "dateUpdated",
    ]) {
      expect(columns).toContain(column);
    }
  });

  it("should rename duplicate usernames and enforce the unique index", async () => {
    const users = await DbUtilsQuerySQL(
      "SELECT id, name FROM users WHERE name LIKE 'Dup%' ORDER BY id",
    );
    expect(users).toEqual([
      { id: "u-dup-1", name: "Dup" },
      { id: "u-dup-2", name: "Dup#u-dup-2" },
    ]);

    await expect(
      DbUtilsExecSQL(
        "INSERT INTO users (id, name, passwordEncrypted, role, dateCreated) VALUES (?,?,?,?,?)",
        ["u-dup-3", "Dup", "x", "user", now],
      ),
    ).rejects.toThrow();
  });

  it("should keep one settings row per category and enforce the unique index", async () => {
    const rows = await DbUtilsQuerySQL(
      "SELECT category, content FROM settings WHERE category = 'legacy-settings'",
    );
    expect(rows).toEqual([
      { category: "legacy-settings", content: '{"second":true}' },
    ]);

    await expect(
      DbUtilsExecSQL("INSERT INTO settings (category, content) VALUES (?,?)", [
        "legacy-settings",
        '{"third":true}',
      ]),
    ).rejects.toThrow();
  });

  it("should attach cascading foreign keys after the rebuild", async () => {
    const fks = await DbUtilsQuerySQL("PRAGMA foreign_key_list(task_labels)");
    expect(
      fks.some((fk) => fk.table === "tasks" && fk.on_delete === "CASCADE"),
    ).toBe(true);
  });

  it("should cascade a user delete to api_keys, push subscriptions and project access", async () => {
    await DbUtilsExecSQL("DELETE FROM users WHERE id = 'u1'");
    const counts = await DbUtilsQuerySQL(
      "SELECT (SELECT COUNT(*) FROM api_keys) AS apiKeys, (SELECT COUNT(*) FROM push_subscriptions) AS pushSubs, (SELECT COUNT(*) FROM project_users) AS projectUsers",
    );
    expect(counts[0].apiKeys).toBe(0);
    expect(counts[0].pushSubs).toBe(0);
    expect(counts[0].projectUsers).toBe(0);
  });
});
