/* eslint-disable @typescript-eslint/no-explicit-any */
import Fastify from "fastify";
import * as http from "node:http";
import { Writable } from "stream";
import fastifyMultipart from "@fastify/multipart";
import fastifyRateLimit from "@fastify/rate-limit";
import { FastifyInstance } from "fastify";
import { Config } from "../Config";
import * as fs from "fs-extra";
import { DictationRoutes, NormalizeLanguage } from "./DictationRoutes";
import {
  AuthGetUserSession,
  AuthMustBeAuthenticated,
  AuthRateLimitKey,
} from "../users/Auth";
import {
  DictationGetInFlightJobId,
  DictationGetJob,
  DictationGetRecentJobs,
  DictationStartJob,
  DictationWaitForJob,
} from "./Dictation";
import {
  UsersDataGet,
  UsersDataSetDictationTargetLanguage,
} from "../users/UsersData";
import { ProjectsDataGet } from "../projects/ProjectsData";
import { isProjectVisible } from "../projects/ProjectVisibility";
import { DictationVocabularyResolveForPrompt } from "./DictationVocabularyData";

jest.mock("../users/Auth", () => ({
  AuthGetUserSession: jest.fn(),
  AuthMustBeAuthenticated: jest.fn(),
  AuthRateLimitKey: jest.fn(() => "user:test"),
}));

jest.mock("./Dictation", () => ({
  DictationStartJob: jest.fn(() => "job-abc"),
  DictationGetJob: jest.fn(),
  DictationGetInFlightJobId: jest.fn(() => null),
  DictationGetRecentJobs: jest.fn(async () => []),
  DictationWaitForJob: jest.fn(),
}));

jest.mock("../users/UsersData", () => ({
  UsersDataGet: jest.fn(),
  UsersDataSetDictationTargetLanguage: jest.fn(),
}));

jest.mock("../projects/ProjectsData", () => ({
  ProjectsDataGet: jest.fn(),
}));

jest.mock("../projects/ProjectVisibility", () => ({
  isProjectVisible: jest.fn(() => true),
}));

jest.mock("./DictationVocabularyData", () => ({
  DictationVocabularyResolveForPrompt: jest.fn(async () => []),
  NormalizeVocabularyTerm: jest.fn(),
  DictationVocabularyAdd: jest.fn(),
}));

jest.mock("fs-extra", () => {
  const { Writable } = require("stream");
  return {
    ensureDir: jest.fn(async () => undefined),
    remove: jest.fn(async () => undefined),
    createWriteStream: jest.fn(
      () =>
        new Writable({
          write(_chunk, _encoding, callback) {
            callback();
          },
        }),
    ),
  };
});

const userSession = {
  isAuthenticated: true,
  userId: "user-1",
  userName: "User",
  role: "user" as const,
};

function buildMultipart(options: {
  fields?: Record<string, string>;
  file?: { filename: string; contentType: string; content: Buffer };
}) {
  const boundary = "testboundary123";
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(options.fields || {})) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  if (options.file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${options.file.filename}"\r\nContent-Type: ${options.file.contentType}\r\n\r\n`,
      ),
    );
    chunks.push(options.file.content);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("DictationRoutes", () => {
  let app: FastifyInstance;
  let config: Config;
  const closeListenerCounts: Record<string, number> = {};

  beforeAll(async () => {
    config = new Config();
    config.DICTATION_ENABLED = true;
    config.STT_MODE = "external";
    config.STT_API_URL = "https://stt.test";
    config.STT_API_KEY = "stt-key";
    config.STT_MODEL = "whisper-test";
    config.RATE_LIMIT_DICTATION_MAX = 100;
    app = Fastify();
    await app.register(fastifyMultipart, {
      limits: { fileSize: config.ATTACHMENT_MAX_SIZE * 1024 * 1024 },
    });
    await app.register(fastifyRateLimit, { global: false });
    app.addHook("onResponse", async (req, reply) => {
      closeListenerCounts[req.url] = reply.raw.listenerCount("close");
    });
    await new DictationRoutes(config).getRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (AuthMustBeAuthenticated as jest.Mock).mockResolvedValue(undefined);
    (AuthRateLimitKey as jest.Mock).mockReturnValue("user:test");
    (DictationGetInFlightJobId as jest.Mock).mockReturnValue(null);
    (UsersDataGet as jest.Mock).mockResolvedValue(null);
    (ProjectsDataGet as jest.Mock).mockResolvedValue(null);
    (isProjectVisible as jest.Mock).mockReturnValue(true);
    (DictationVocabularyResolveForPrompt as jest.Mock).mockResolvedValue([]);
  });

  afterAll(async () => {
    await app.close();
  });

  it("should answer 401 when not authenticated", async () => {
    (AuthMustBeAuthenticated as jest.Mock).mockImplementation(
      async (_req: any, res: any) => {
        res.status(401).send({ error: "Access Denied" });
        throw new Error("Access Denied");
      },
    );
    const res = await app.inject({ method: "POST", url: "/", payload: {} });
    expect(res.statusCode).toBe(401);
    expect(DictationStartJob).not.toHaveBeenCalled();
  });

  it("should answer 404 when dictation is disabled", async () => {
    config.DICTATION_ENABLED = false;
    try {
      const res = await app.inject({
        method: "POST",
        url: "/",
        payload: {},
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Dictation Not Available" });
      expect(DictationGetInFlightJobId).not.toHaveBeenCalled();
      expect(DictationStartJob).not.toHaveBeenCalled();
    } finally {
      config.DICTATION_ENABLED = true;
    }
  });

  it("should answer 404 when STT is not configured", async () => {
    config.STT_API_URL = "";
    try {
      const res = await app.inject({
        method: "POST",
        url: "/",
        payload: {},
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Dictation Not Available" });
      expect(DictationStartJob).not.toHaveBeenCalled();
    } finally {
      config.STT_API_URL = "https://stt.test";
    }
  });

  it("should accept an audio upload with 202 and start a job", async () => {
    const body = buildMultipart({
      fields: { language: "fr" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm;codecs=opus",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ jobId: "job-abc" });
    expect(DictationStartJob).toHaveBeenCalledWith(
      "user-1",
      expect.stringContaining("dictation"),
      "audio/webm",
      "fr",
      "dictation",
      { prompt: null, hotwordsCount: 0, targetLanguage: null, clientId: null },
    );
  });

  it("should forward the inline source for inline dictation jobs", async () => {
    const body = buildMultipart({
      fields: { source: "inline", language: "en" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationStartJob).toHaveBeenCalledWith(
      "user-1",
      expect.any(String),
      "audio/webm",
      "en",
      "inline",
      { prompt: null, hotwordsCount: 0, targetLanguage: null, clientId: null },
    );
  });

  it("should fall back to the dictation source for an unknown source", async () => {
    const body = buildMultipart({
      fields: { source: "something-else" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationStartJob).toHaveBeenCalledWith(
      "user-1",
      expect.any(String),
      "audio/webm",
      null,
      "dictation",
      { prompt: null, hotwordsCount: 0, targetLanguage: null, clientId: null },
    );
  });

  it("should default the language to the server configuration", async () => {
    config.DICTATION_LANGUAGE = "en";
    const body = buildMultipart({
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationStartJob).toHaveBeenCalledWith(
      "user-1",
      expect.any(String),
      "audio/webm",
      "en",
      "dictation",
      { prompt: null, hotwordsCount: 0, targetLanguage: null, clientId: null },
    );
    config.DICTATION_LANGUAGE = "auto";
  });

  it("should bias the engine with the user's vocabulary", async () => {
    (DictationVocabularyResolveForPrompt as jest.Mock).mockResolvedValue([
      "Planner",
      "Kubernetes",
    ]);
    const body = buildMultipart({
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationVocabularyResolveForPrompt).toHaveBeenCalledWith(
      "user-1",
      null,
      config.DICTATION_HOTWORDS_MAX,
    );
    const options = (DictationStartJob as jest.Mock).mock.calls[0][5];
    expect(options.hotwordsCount).toBe(2);
    expect(options.prompt).toContain("Planner");
    expect(options.prompt).toContain("Kubernetes");
  });

  it("should scope the vocabulary to a visible project", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue({ id: "proj-1" });
    const body = buildMultipart({
      fields: { projectId: "proj-1" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationVocabularyResolveForPrompt).toHaveBeenCalledWith(
      "user-1",
      "proj-1",
      config.DICTATION_HOTWORDS_MAX,
    );
  });

  it("should answer 404 for a project the caller cannot see", async () => {
    (ProjectsDataGet as jest.Mock).mockResolvedValue({ id: "proj-1" });
    (isProjectVisible as jest.Mock).mockReturnValue(false);
    const body = buildMultipart({
      fields: { projectId: "proj-1" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(404);
    expect(DictationStartJob).not.toHaveBeenCalled();
  });

  it("should use the explicit target language of the upload", async () => {
    const body = buildMultipart({
      fields: { targetLanguage: "fr" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect((DictationStartJob as jest.Mock).mock.calls[0][5]).toMatchObject({
      targetLanguage: "fr",
    });
    expect(UsersDataGet).not.toHaveBeenCalled();
  });

  it("should fall back to the stored translation preference", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue({
      dictationTargetLanguage: "de",
    });
    const body = buildMultipart({
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect((DictationStartJob as jest.Mock).mock.calls[0][5]).toMatchObject({
      targetLanguage: "de",
    });
  });

  it("should treat an off value as disabling translation", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue({
      dictationTargetLanguage: "de",
    });
    const body = buildMultipart({
      fields: { targetLanguage: "none" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect((DictationStartJob as jest.Mock).mock.calls[0][5]).toMatchObject({
      targetLanguage: null,
    });
  });

  it("should answer 400 for an unsupported target language", async () => {
    const body = buildMultipart({
      fields: { targetLanguage: "xx" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Invalid: targetLanguage" });
    expect(DictationStartJob).not.toHaveBeenCalled();
  });

  it("should read the stored translation preference", async () => {
    (UsersDataGet as jest.Mock).mockResolvedValue({
      dictationTargetLanguage: "de",
    });
    const res = await app.inject({ method: "GET", url: "/preferences" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ targetLanguage: "de", keepAudio: false });
  });

  it("should default the translation preference to off", async () => {
    const res = await app.inject({ method: "GET", url: "/preferences" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ targetLanguage: null, keepAudio: false });
  });

  it("should store the translation preference", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/preferences",
      payload: { targetLanguage: "es" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ targetLanguage: "es" });
    expect(UsersDataSetDictationTargetLanguage).toHaveBeenCalledWith(
      "user-1",
      "es",
    );
  });

  it("should clear the translation preference with an off value", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/preferences",
      payload: { targetLanguage: "off" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ targetLanguage: null });
    expect(UsersDataSetDictationTargetLanguage).toHaveBeenCalledWith(
      "user-1",
      null,
    );
  });

  it("should reject an unsupported translation preference", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/preferences",
      payload: { targetLanguage: "xx" },
    });
    expect(res.statusCode).toBe(400);
    expect(UsersDataSetDictationTargetLanguage).not.toHaveBeenCalled();
  });

  it("should answer 401 on the preferences without a session", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    expect(
      (await app.inject({ method: "GET", url: "/preferences" })).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/preferences",
          payload: { targetLanguage: "es" },
        })
      ).statusCode,
    ).toBe(401);
    expect(UsersDataSetDictationTargetLanguage).not.toHaveBeenCalled();
  });

  it("should answer 400 when no file is uploaded", async () => {
    const body = buildMultipart({ fields: { language: "fr" } });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(400);
    expect(DictationStartJob).not.toHaveBeenCalled();
  });

  it("should answer 400 when the uploaded file is not audio", async () => {
    const body = buildMultipart({
      file: {
        filename: "notes.txt",
        contentType: "text/plain",
        content: Buffer.from("hello"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Invalid: an audio file is expected" });
    expect(DictationStartJob).not.toHaveBeenCalled();
  });

  it("should answer 413 when the audio exceeds the configured size cap", async () => {
    config.DICTATION_MAX_UPLOAD_MB = 0;
    const body = buildMultipart({
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(413);
    expect(DictationStartJob).not.toHaveBeenCalled();
    config.DICTATION_MAX_UPLOAD_MB = 10;
  });

  it("should answer 409 when a job is already in flight", async () => {
    (DictationGetInFlightJobId as jest.Mock).mockReturnValue("job-running");
    const res = await app.inject({ method: "POST", url: "/", payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: "A dictation job is already in progress",
      jobId: "job-running",
    });
    expect(DictationStartJob).not.toHaveBeenCalled();
  });

  it("should return the job view for its owner", async () => {
    (DictationGetJob as jest.Mock).mockReturnValue({
      jobId: "job-abc",
      status: "processing",
      stage: "transcribing",
      result: null,
      error: null,
    });
    const res = await app.inject({ method: "GET", url: "/job-abc" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ jobId: "job-abc", stage: "transcribing" });
    expect(DictationGetJob).toHaveBeenCalledWith("user-1", "job-abc");
  });

  it("should answer 404 for an unknown job", async () => {
    (DictationGetJob as jest.Mock).mockReturnValue(null);
    const res = await app.inject({ method: "GET", url: "/missing" });
    expect(res.statusCode).toBe(404);
  });

  it("should answer 401 for the job poll without a session", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    const res = await app.inject({ method: "GET", url: "/job-abc" });
    expect(res.statusCode).toBe(401);
    expect(DictationGetJob).not.toHaveBeenCalled();
  });

  it("should long-poll a job when wait and since are given", async () => {
    (DictationWaitForJob as jest.Mock).mockResolvedValue({
      jobId: "job-abc",
      status: "processing",
      stage: "polishing",
      revision: 4,
    });
    const res = await app.inject({
      method: "GET",
      url: "/job-abc?wait=1&since=3",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ revision: 4, stage: "polishing" });
    expect(DictationWaitForJob).toHaveBeenCalledWith(
      "user-1",
      "job-abc",
      3,
      undefined,
      expect.any(AbortSignal),
    );
    expect(DictationGetJob).not.toHaveBeenCalled();
  });

  it("should list the recent dictation jobs of the caller", async () => {
    (DictationGetRecentJobs as jest.Mock).mockResolvedValue([
      { jobId: "job-abc", status: "done" },
    ]);
    const res = await app.inject({ method: "GET", url: "/jobs" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ jobs: [{ jobId: "job-abc", status: "done" }] });
    expect(DictationGetRecentJobs).toHaveBeenCalledWith(
      "user-1",
      20,
      undefined,
    );
  });

  it("should clamp the recent jobs limit and accept the voice source", async () => {
    (DictationGetRecentJobs as jest.Mock).mockResolvedValue([]);
    await app.inject({ method: "GET", url: "/jobs?limit=500&source=voice_comment" });
    expect(DictationGetRecentJobs).toHaveBeenCalledWith(
      "user-1",
      50,
      "voice_comment",
    );
  });

  it("should answer 401 when listing jobs without a session", async () => {
    (AuthGetUserSession as jest.Mock).mockResolvedValue({
      isAuthenticated: false,
    });
    const res = await app.inject({ method: "GET", url: "/jobs" });
    expect(res.statusCode).toBe(401);
    expect(DictationGetRecentJobs).not.toHaveBeenCalled();
  });

  it("should accept every documented source filter and reject an unknown one", async () => {
    for (const source of [
      "dictation",
      "voice_comment",
      "inline",
      "quick_capture",
      "import",
    ]) {
      const res = await app.inject({
        method: "GET",
        url: `/jobs?source=${source}`,
      });
      expect(res.statusCode).toBe(200);
      expect(DictationGetRecentJobs).toHaveBeenLastCalledWith(
        "user-1",
        20,
        source,
      );
    }
    const invalid = await app.inject({ method: "GET", url: "/jobs?source=nope" });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: "Invalid: source" });
  });

  it("should treat source=import on POST as plain dictation", async () => {
    const body = buildMultipart({
      fields: { source: "import", language: "fr" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationStartJob).toHaveBeenCalledWith(
      "user-1",
      expect.any(String),
      "audio/webm",
      "fr",
      "dictation",
      { prompt: null, hotwordsCount: 0, targetLanguage: null, clientId: null },
    );
  });

  it("should reject an unsupported upload language and remove the temp file", async () => {
    const body = buildMultipart({
      fields: { language: "xx" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Invalid: language" });
    expect(DictationStartJob).not.toHaveBeenCalled();
    expect(fs.remove).toHaveBeenCalledWith(
      expect.stringContaining("dictation"),
    );
  });

  it("should accept the auto language on upload", async () => {
    const body = buildMultipart({
      fields: { language: "auto" },
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(202);
    expect(DictationStartJob).toHaveBeenCalledWith(
      "user-1",
      expect.any(String),
      "audio/webm",
      null,
      "dictation",
      { prompt: null, hotwordsCount: 0, targetLanguage: null, clientId: null },
    );
  });

  it("should close the write stream before removing temp audio on oversize", async () => {
    const fsMock = fs as jest.Mocked<typeof fs>;
    const events: string[] = [];
    let closed = false;
    const defaultCreate = (fsMock.createWriteStream as jest.Mock).getMockImplementation();
    const defaultRemove = (fsMock.remove as jest.Mock).getMockImplementation();
    (fsMock.createWriteStream as jest.Mock).mockImplementationOnce(() => {
      const stream = new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
      });
      stream.on("close", () => {
        closed = true;
        events.push("close");
      });
      return stream;
    });
    (fsMock.remove as jest.Mock).mockImplementationOnce(async () => {
      events.push(closed ? "remove-after-close" : "remove-before-close");
    });
    config.DICTATION_MAX_UPLOAD_MB = 0;
    try {
      const body = buildMultipart({
        file: {
          filename: "speech.webm",
          contentType: "audio/webm",
          content: Buffer.from("fake audio bytes"),
        },
      });
      const res = await app.inject({
        method: "POST",
        url: "/",
        headers: { "content-type": body.contentType },
        payload: body.body,
      });
      expect(res.statusCode).toBe(413);
      expect(events).toContain("close");
      expect(events).toContain("remove-after-close");
    } finally {
      config.DICTATION_MAX_UPLOAD_MB = 10;
      if (defaultCreate) {
        (fsMock.createWriteStream as jest.Mock).mockImplementation(defaultCreate);
      }
      if (defaultRemove) {
        (fsMock.remove as jest.Mock).mockImplementation(defaultRemove);
      }
    }
  });

  it("should remove the temp file when starting the job fails", async () => {
    (DictationStartJob as jest.Mock).mockRejectedValueOnce(new Error("boom"));
    const body = buildMultipart({
      file: {
        filename: "speech.webm",
        contentType: "audio/webm",
        content: Buffer.from("fake audio bytes"),
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/",
      headers: { "content-type": body.contentType },
      payload: body.body,
    });
    expect(res.statusCode).toBe(500);
    expect(fs.remove).toHaveBeenCalledWith(
      expect.stringContaining("dictation"),
    );
  });

  it("should abort the long-poll promptly when the client disconnects", async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    let captured: AbortSignal | undefined;
    let waitStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      waitStarted = resolve;
    });
    (DictationWaitForJob as jest.Mock).mockImplementation(
      async (
        _userId: string,
        _jobId: string,
        _since: number,
        _timeout: number | undefined,
        signal?: AbortSignal,
      ) => {
        captured = signal;
        waitStarted();
        await new Promise<void>((resolve) => {
          if (!signal || signal.aborted) {
            resolve();
            return;
          }
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        return null;
      },
    );
    const address = app.server.address();
    const port =
      typeof address === "object" && address ? address.port : 0;
    try {
      const req = http.get({
        host: "127.0.0.1",
        port,
        path: "/job-abc?wait=1&since=0",
      });
      req.on("error", () => undefined);
      await started;
      expect(captured).toBeInstanceOf(AbortSignal);
      expect(captured?.aborted).toBe(false);
      const aborted = new Promise<void>((resolve) => {
        if (captured?.aborted) {
          resolve();
          return;
        }
        captured?.addEventListener("abort", () => resolve(), { once: true });
      });
      req.destroy();
      await Promise.race([
        aborted,
        new Promise<void>((resolve) => setTimeout(resolve, 1000)),
      ]);
      expect(captured?.aborted).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(closeListenerCounts).toBeDefined();
    } finally {
      (DictationWaitForJob as jest.Mock).mockReset();
    }
  });
});



describe("DictationRoutes rate limiting", () => {
  it("should answer 429 once the hourly dictation budget is exhausted", async () => {
    const app = Fastify();
    const config = new Config();
    config.DICTATION_ENABLED = true;
    config.STT_MODE = "external";
    config.STT_API_URL = "https://stt.test";
    config.STT_API_KEY = "stt-key";
    config.STT_MODEL = "whisper-test";
    config.RATE_LIMIT_DICTATION_MAX = 2;
    await app.register(fastifyMultipart, {
      limits: { fileSize: config.ATTACHMENT_MAX_SIZE * 1024 * 1024 },
    });
    await app.register(fastifyRateLimit, { global: false });
    await new DictationRoutes(config).getRoutes(app);
    await app.ready();

    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (AuthMustBeAuthenticated as jest.Mock).mockResolvedValue(undefined);
    (AuthRateLimitKey as jest.Mock).mockReturnValue("user:test");
    (DictationGetInFlightJobId as jest.Mock).mockReturnValue(null);

    try {
      const body = buildMultipart({
        file: {
          filename: "speech.webm",
          contentType: "audio/webm",
          content: Buffer.from("fake audio bytes"),
        },
      });
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/",
            headers: { "content-type": body.contentType },
            payload: body.body,
          })
        ).statusCode,
      ).toBe(202);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/",
            headers: { "content-type": body.contentType },
            payload: body.body,
          })
        ).statusCode,
      ).toBe(202);
      const blocked = await app.inject({
        method: "POST",
        url: "/",
        headers: { "content-type": body.contentType },
        payload: body.body,
      });
      expect(blocked.statusCode).toBe(429);
      expect(DictationStartJob).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it("should answer 429 once the job poll budget is exhausted", async () => {
    const pollApp = Fastify();
    const pollConfig = new Config();
    pollConfig.DICTATION_ENABLED = true;
    pollConfig.STT_MODE = "external";
    pollConfig.STT_API_URL = "https://stt.test";
    pollConfig.STT_API_KEY = "stt-key";
    pollConfig.RATE_LIMIT_DICTATION_JOB_MAX = 2;
    await pollApp.register(fastifyRateLimit, { global: false });
    await new DictationRoutes(pollConfig).getRoutes(pollApp);
    await pollApp.ready();
    (AuthGetUserSession as jest.Mock).mockResolvedValue(userSession);
    (AuthRateLimitKey as jest.Mock).mockReturnValue("user:poll-limit");
    (DictationGetJob as jest.Mock).mockResolvedValue({
      jobId: "job-abc",
      status: "done",
    });
    try {
      expect(
        (await pollApp.inject({ method: "GET", url: "/job-abc" })).statusCode,
      ).toBe(200);
      expect(
        (await pollApp.inject({ method: "GET", url: "/job-abc" })).statusCode,
      ).toBe(200);
      const limited = await pollApp.inject({
        method: "GET",
        url: "/job-abc",
      });
      expect(limited.statusCode).toBe(429);
    } finally {
      await pollApp.close();
    }
  });
});

describe("NormalizeLanguage", () => {
  it("should prefer the requested language over the fallback", () => {
    expect(NormalizeLanguage("fr", "en")).toBe("fr");
  });

  it("should use the fallback when no language is requested", () => {
    expect(NormalizeLanguage(undefined, "en")).toBe("en");
    expect(NormalizeLanguage("", "en")).toBe("en");
    expect(NormalizeLanguage("  ", "en")).toBe("en");
  });

  it("should return null in auto mode", () => {
    expect(NormalizeLanguage("auto", "auto")).toBeNull();
    expect(NormalizeLanguage(undefined, "auto")).toBeNull();
    expect(NormalizeLanguage("", "auto")).toBeNull();
  });
});
