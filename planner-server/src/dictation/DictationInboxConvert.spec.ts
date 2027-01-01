/* eslint-disable @typescript-eslint/no-explicit-any */
import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import Fastify, { FastifyInstance } from "fastify";
import fastifyRateLimit from "@fastify/rate-limit";
import { Config } from "../Config";
import {
  DbUtilsClose,
  DbUtilsInit,
  DbUtilsInitGetDatabase,
} from "../utils/DbUtils";
import { DictationInboxRoutes } from "./DictationInboxRoutes";
import {
  DictationDataCreate,
  DictationDataGet,
} from "./DictationData";
import { AuthGetUserSession } from "../users/Auth";
import { TasksDataAdd } from "../tasks/TasksData";
import { ProjectsDataGet } from "../projects/ProjectsData";

jest.mock("../users/Auth", () => ({
  AuthGetUserSession: jest.fn(),
  AuthRateLimitKey: jest.fn(() => "user:convert"),
  AuthMustBeAuthenticated: jest.fn(),
}));

jest.mock("./DictationTelemetry", () => ({
  DictationTelemetryRecordConversion: jest.fn(),
}));

jest.mock("../projects/ProjectsData", () => ({
  ProjectsDataGet: jest.fn(),
}));

jest.mock("../projects/ProjectVisibility", () => ({
  isProjectVisible: jest.fn(() => true),
  hasProjectPermission: jest.fn(() => true),
  permissionDeniedMessage: jest.fn(() => "Permission denied"),
  projectMutationError: jest.fn(async () => null),
  isProjectItemVisible: jest.fn(async () => true),
}));

jest.mock("../tasks/TasksData", () => ({
  TasksDataAdd: jest.fn(async () => undefined),
  TasksDataGet: jest.fn(),
  TasksDataUpdate: jest.fn(async () => undefined),
  TasksDataTouch: jest.fn(async () => undefined),
  addComment: jest.fn(async () => undefined),
}));

jest.mock("../notes/NotesData", () => ({
  NotesDataAdd: jest.fn(async () => undefined),
}));

jest.mock("../tasks/TaskUpdates", () => ({
  recordTaskUpdate: jest.fn(async () => undefined),
}));

jest.mock("../users/UsersData", () => ({
  UsersDataGet: jest.fn(async () => ({ name: "User" })),
}));

const userSession = {
  isAuthenticated: true,
  userId: "user-1",
  userName: "User",
  role: "user" as const,
};

describe("DictationInboxRoutes conversion transaction (sqlite)", () => {
  let dataDir: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "dictation-convert-"));
    const config = new Config();
    config.DATABASE_TYPE = "sqlite";
    config.DATA_DIR = dataDir;
    await DbUtilsInit(config);
    const db = DbUtilsInitGetDatabase();
    db.exec(`
      CREATE TABLE users (id VARCHAR(50) PRIMARY KEY);
      CREATE TABLE tasks (id VARCHAR(50) PRIMARY KEY);
      CREATE TABLE projects (id VARCHAR(50) PRIMARY KEY);
    `);
    for (const file of [
      "init-0026.sql",
      "init-0027.sql",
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
    app = Fastify();
    await app.register(fastifyRateLimit, { global: false });
    await new DictationInboxRoutes(1000).getRoutes(app);
    await app.ready();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const db = DbUtilsInitGetDatabase();
    db.exec("DELETE FROM dictation_jobs; DELETE FROM users;");
    db.exec("INSERT INTO users (id) VALUES ('user-1');");
    await DictationDataCreate({
      id: "job-1",
      userId: "user-1",
      source: "dictation",
      status: "done",
      stage: null,
      language: "en",
      engine: "external",
      model: "whisper",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (ProjectsDataGet as jest.Mock).mockResolvedValue({
      id: "project-1",
      name: "Project",
      visibility: "public",
      archived: false,
      statuses: ["Todo", "Done"],
    });
    (TasksDataAdd as jest.Mock).mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await app.close();
    await DbUtilsClose();
    await fs.remove(dataDir);
  });

  it("persists the claim and target after a successful conversion", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/job-1/convert",
      payload: {
        target: "task",
        projectId: "project-1",
        text: "hello world",
      },
    });
    expect(res.statusCode).toBe(201);
    const task = (TasksDataAdd as jest.Mock).mock.calls[0][0];
    const record = await DictationDataGet("job-1");
    expect(record?.convertedAt).toBeTruthy();
    expect(record?.convertedType).toBe("task");
    expect(record?.convertedTargetId).toBe(task.id);
  });

  it("rolls back the claim when creating the target fails", async () => {
    (TasksDataAdd as jest.Mock).mockRejectedValueOnce(new Error("boom"));
    const res = await app.inject({
      method: "POST",
      url: "/job-1/convert",
      payload: {
        target: "task",
        projectId: "project-1",
        text: "hello world",
      },
    });
    expect(res.statusCode).toBe(500);
    const record = await DictationDataGet("job-1");
    expect(record).toMatchObject({
      convertedAt: null,
      convertedType: null,
      convertedTargetId: null,
    });
  });
});
