import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { Config } from "../Config";
import {
  DbUtilsClose,
  DbUtilsInit,
  DbUtilsInitGetDatabase,
} from "../utils/DbUtils";
import {
  DictationActionDataFinalize,
  DictationActionDataListByRequest,
  DictationActionDataListForJob,
  DictationActionDataReserve,
} from "./DictationActionData";
import { DictationDataCreate } from "./DictationData";

describe("DictationActionData (sqlite)", () => {
  let dataDir: string;

  const reserveInput = (overrides: Record<string, unknown> = {}) => ({
    jobId: "job-1",
    userId: "user-1",
    requestId: "req-1",
    actionIndex: 0,
    type: "create_task",
    ...overrides,
  });

  beforeAll(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "dictation-actions-"));
    const config = new Config();
    config.DATABASE_TYPE = "sqlite";
    config.DATA_DIR = dataDir;
    await DbUtilsInit(config);
    const db = DbUtilsInitGetDatabase();
    db.exec(`
      CREATE TABLE users (id VARCHAR(50) PRIMARY KEY);
      CREATE TABLE projects (id VARCHAR(50) PRIMARY KEY);
      CREATE TABLE tasks (id VARCHAR(50) PRIMARY KEY);
      CREATE TABLE task_templates (id VARCHAR(50) PRIMARY KEY);
    `);
    for (const file of [
      "init-0026.sql",
      "init-0027.sql",
      "init-0028.sql",
      "init-0029.sql",
      "init-0034.sql",
    ]) {
      db.exec(
        await fs.readFile(
          path.join(__dirname, "..", "..", "sql", "sqlite", file),
          "utf-8",
        ),
      );
    }
  });

  beforeEach(async () => {
    const db = DbUtilsInitGetDatabase();
    db.exec(
      "DELETE FROM dictation_job_actions; DELETE FROM dictation_jobs; DELETE FROM users;",
    );
    db.exec("INSERT INTO users (id) VALUES ('user-1'), ('user-2');");
    await DictationDataCreate({
      id: "job-1",
      userId: "user-1",
      source: "dictation",
      status: "done",
      stage: null,
      language: "en",
      engine: "external",
      model: "whisper-test",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  });

  afterAll(async () => {
    await DbUtilsClose();
    await fs.remove(dataDir);
  });

  it("reserves an action slot once and hides pending rows from list views", async () => {
    await expect(DictationActionDataReserve(reserveInput())).resolves.toBe(
      true,
    );
    await expect(DictationActionDataReserve(reserveInput())).resolves.toBe(
      false,
    );
    const rows = await DictationActionDataListByRequest("job-1", "req-1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      jobId: "job-1",
      requestId: "req-1",
      actionIndex: 0,
      type: "create_task",
      status: "pending",
      targetId: null,
    });
    expect(await DictationActionDataListForJob("job-1")).toEqual([]);
  });

  it("finalizes a pending row and exposes it in the job list", async () => {
    await DictationActionDataReserve(reserveInput());
    await DictationActionDataFinalize({
      ...reserveInput(),
      status: "applied",
      targetId: "task-1",
      targetType: "task",
      beforeJson: '{"kind":"created"}',
    });
    const [row] = await DictationActionDataListByRequest("job-1", "req-1");
    expect(row).toMatchObject({
      status: "applied",
      targetId: "task-1",
      targetType: "task",
      beforeJson: '{"kind":"created"}',
      error: null,
    });
    const forJob = await DictationActionDataListForJob("job-1");
    expect(forJob.map((entry) => entry.id)).toEqual([row.id]);
  });

  it("never overwrites a finalized row with a late failure or duplicate finalize", async () => {
    await DictationActionDataReserve(reserveInput());
    await DictationActionDataFinalize({
      ...reserveInput(),
      status: "applied",
      targetId: "task-1",
      targetType: "task",
    });
    await DictationActionDataFinalize({
      ...reserveInput(),
      status: "failed",
      error: "late failure",
    });
    await DictationActionDataFinalize({
      ...reserveInput(),
      status: "applied",
      targetId: "task-2",
      targetType: "task",
    });
    const [row] = await DictationActionDataListByRequest("job-1", "req-1");
    expect(row).toMatchObject({
      status: "applied",
      targetId: "task-1",
      error: null,
    });
  });

  it("finalizes a failed action only once", async () => {
    await DictationActionDataReserve(reserveInput({ actionIndex: 1 }));
    await DictationActionDataFinalize({
      ...reserveInput({ actionIndex: 1 }),
      status: "failed",
      error: "boom",
    });
    await DictationActionDataFinalize({
      ...reserveInput({ actionIndex: 1 }),
      status: "applied",
      targetId: "task-9",
    });
    const rows = await DictationActionDataListByRequest("job-1", "req-1");
    expect(rows[0]).toMatchObject({
      actionIndex: 1,
      status: "failed",
      targetId: null,
      error: "boom",
    });
  });

  it("inserts a finalized row directly when no reservation exists", async () => {
    await DictationActionDataFinalize({
      ...reserveInput({ actionIndex: 2 }),
      status: "applied",
      targetId: "task-3",
      targetType: "task",
    });
    const rows = await DictationActionDataListByRequest("job-1", "req-1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actionIndex: 2,
      status: "applied",
      targetId: "task-3",
    });
  });
});
