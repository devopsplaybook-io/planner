jest.mock("fs-extra");
jest.mock("./ProcessCapture", () => ({ RunBoundedProcess: jest.fn() }));
jest.mock("./SttWhisperCpp", () => ({
  SttWhisperCppScheduleBatch: jest.fn(),
}));
jest.mock("./DictationData", () => ({
  DictationDataGet: jest.fn(),
  DictationDataSetAudioState: jest.fn(),
  DictationDataSetSummaryResult: jest.fn(),
  DictationDataUpdate: jest.fn(),
  DictationDataUpdateProgress: jest.fn(),
  DictationDataListResumableMeeting: jest.fn(),
}));
jest.mock("./Dictation", () => ({
  DictationIsLlmConfigured: jest.fn(),
  DictationLlmComplete: jest.fn(),
  DictationNotifyJobChange: jest.fn(),
  DictationNotifyReady: jest.fn(),
  DictationTranscribeAudio: jest.fn(),
}));

import * as fs from "fs-extra";
import { Config } from "../Config";
import { DictationTelemetryInit } from "./DictationTelemetry";
import {
  BuildChunkPlan,
  BuildMeetingActions,
  DictationLongformInit,
  ParseMeetingSummary,
  ParseSilenceDetectOutput,
  RunMeetingJob,
  SplitSummaryChunks,
  SummarizeMeeting,
} from "./DictationLongform";

const mockData = jest.requireMock("./DictationData") as Record<
  string,
  jest.Mock
>;
const mockDictation = jest.requireMock("./Dictation") as Record<
  string,
  jest.Mock
>;
const mockSchedule = (
  jest.requireMock("./SttWhisperCpp") as Record<string, jest.Mock>
).SttWhisperCppScheduleBatch;
const mockRunBounded = (
  jest.requireMock("./ProcessCapture") as Record<string, jest.Mock>
).RunBoundedProcess;
const mockFs = fs as unknown as Record<string, jest.Mock>;

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

describe("BuildChunkPlan", () => {
  it("returns no chunk for an empty recording", () => {
    expect(BuildChunkPlan(0, [])).toEqual([]);
    expect(BuildChunkPlan(-5, [])).toEqual([]);
  });

  it("keeps a short recording in one chunk", () => {
    expect(BuildChunkPlan(12000, [])).toEqual([{ fromMs: 0, toMs: 12000 }]);
  });

  it("cuts near silences close to the target and covers the recording", () => {
    const chunks = BuildChunkPlan(
      120000,
      [
        { fromMs: 28000, toMs: 29500 },
        { fromMs: 58000, toMs: 59500 },
        { fromMs: 86000, toMs: 88000 },
      ],
      { targetMs: 30000, maxMs: 45000 },
    );

    expect(chunks.map((chunk) => [chunk.fromMs, chunk.toMs])).toEqual([
      [0, 28750],
      [28750, 58750],
      [58750, 87000],
      [87000, 120000],
    ]);
    expect(chunks[0].fromMs).toBe(0);
    expect(chunks[chunks.length - 1].toMs).toBe(120000);
    for (let index = 1; index < chunks.length; index++) {
      expect(chunks[index].fromMs).toBe(chunks[index - 1].toMs);
    }
  });

  it("never exceeds the maximum chunk length without a usable silence", () => {
    const chunks = BuildChunkPlan(100000, [], { targetMs: 30000, maxMs: 45000 });
    for (const chunk of chunks) {
      expect(chunk.toMs - chunk.fromMs).toBeLessThanOrEqual(45000);
    }
    expect(chunks.map((chunk) => chunk.toMs)).toEqual([45000, 90000, 100000]);
  });

  it("merges a tiny tail into the previous chunk", () => {
    const chunks = BuildChunkPlan(61000, [], {
      targetMs: 30000,
      maxMs: 45000,
    });
    expect(chunks).toEqual([{ fromMs: 0, toMs: 45000 }, { fromMs: 45000, toMs: 61000 }]);
  });

  it("ignores silences outside the recording", () => {
    const chunks = BuildChunkPlan(
      60000,
      [
        { fromMs: -1000, toMs: 0 },
        { fromMs: 60000, toMs: 61000 },
      ],
      { targetMs: 30000, maxMs: 45000 },
    );
    expect(chunks.map((chunk) => chunk.toMs)).toEqual([45000, 60000]);
  });
});

describe("ParseSilenceDetectOutput", () => {
  it("parses silence ranges from ffmpeg stderr", () => {
    const output = [
      "[silencedetect @ 0x1] silence_start: 12.5",
      "[silencedetect @ 0x1] silence_end: 13.75 | silence_duration: 1.25",
      "junk line",
      "[silencedetect @ 0x1] silence_start: 40",
      "[silencedetect @ 0x1] silence_end: 41.2",
    ].join("\n");
    expect(ParseSilenceDetectOutput(output)).toEqual([
      { fromMs: 12500, toMs: 13750 },
      { fromMs: 40000, toMs: 41200 },
    ]);
  });

  it("drops incomplete and inverted ranges", () => {
    const output =
      "silence_start: 5\nsilence_end: 4\nsilence_start: 10\nsilence_end: 12";
    expect(ParseSilenceDetectOutput(output)).toEqual([
      { fromMs: 5000, toMs: 4000 },
      { fromMs: 10000, toMs: 12000 },
    ].filter((silence) => silence.toMs > silence.fromMs));
  });

  it("returns nothing when the output has no markers", () => {
    expect(ParseSilenceDetectOutput("nothing here")).toEqual([]);
  });
});

describe("SplitSummaryChunks", () => {
  it("splits at paragraph boundaries within the limit", () => {
    expect(SplitSummaryChunks("aaa\nbbbb\ncc", 8)).toEqual(["aaa\nbbbb", "cc"]);
  });

  it("hard-slices a paragraph longer than the limit", () => {
    expect(SplitSummaryChunks("x".repeat(25), 10)).toEqual([
      "x".repeat(10),
      "x".repeat(10),
      "x".repeat(5),
    ]);
  });

  it("returns nothing for an empty transcript", () => {
    expect(SplitSummaryChunks("  \n ")).toEqual([]);
  });
});

describe("ParseMeetingSummary", () => {
  it("parses a strict JSON answer and strips code fences", () => {
    const summary = ParseMeetingSummary(
      '```json\n{"summary":"We met.","decisions":["Ship"],"actionItems":[{"title":"Do it","description":"Soon"}]}\n```',
    );
    expect(summary).toEqual({
      summary: "We met.",
      decisions: ["Ship"],
      actionItems: [{ title: "Do it", description: "Soon" }],
    });
  });

  it("extracts JSON surrounded by prose", () => {
    expect(
      ParseMeetingSummary('Here: {"summary":"S","decisions":[],"actionItems":[]} done'),
    ).toEqual({ summary: "S", decisions: [], actionItems: [] });
  });

  it("returns null for malformed answers", () => {
    expect(ParseMeetingSummary("not json")).toBeNull();
    expect(ParseMeetingSummary('{"summary":')).toBeNull();
  });

  it("drops incomplete action items and bounds arrays", () => {
    const items = Array.from({ length: 40 }, (_, index) => ({
      title: `Task ${index}`,
      description: "",
    }));
    const parsed = ParseMeetingSummary(
      JSON.stringify({
        summary: "S",
        decisions: [...Array.from({ length: 60 }, (_, i) => `D${i}`), 42],
        actionItems: [{ title: "" }, ...items],
      }),
    );
    expect(parsed?.decisions).toHaveLength(50);
    expect(parsed?.actionItems).toHaveLength(25);
    expect(parsed?.actionItems[0].title).toBe("Task 0");
  });
});

describe("BuildMeetingActions", () => {
  it("maps action items to create_task proposals with the project", () => {
    expect(
      BuildMeetingActions(
        [
          { title: "Write the spec", description: "By Friday" },
          { title: "Call the vendor", description: "" },
        ],
        "project-1",
      ),
    ).toEqual([
      {
        type: "create_task",
        title: "Write the spec",
        description: "By Friday",
        project: "project-1",
      },
      { type: "create_task", title: "Call the vendor", project: "project-1" },
    ]);
  });

  it("omits the project when the import had none", () => {
    expect(
      BuildMeetingActions([{ title: "Follow up", description: "" }], null),
    ).toEqual([{ type: "create_task", title: "Follow up" }]);
  });

  it("bounds the number of proposals", () => {
    const actions = BuildMeetingActions(
      Array.from({ length: 40 }, (_, index) => ({
        title: `Task ${index}`,
        description: "",
      })),
      null,
    );
    expect(actions).toHaveLength(25);
  });
});

describe("SummarizeMeeting", () => {
  const summaryJson = (
    summary: string,
    decisions: string[] = [],
    actionItems: { title: string; description: string }[] = [],
  ) => JSON.stringify({ summary, decisions, actionItems });

  beforeEach(() => {
    mockDictation.DictationIsLlmConfigured.mockReset();
    mockDictation.DictationLlmComplete.mockReset();
    mockDictation.DictationIsLlmConfigured.mockReturnValue(true);
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns an empty summary without calling the LLM when none is configured", async () => {
    mockDictation.DictationIsLlmConfigured.mockReturnValue(false);

    await expect(SummarizeMeeting("some transcript", "en")).resolves.toEqual({
      summary: "",
      decisions: [],
      actionItems: [],
    });
    expect(mockDictation.DictationLlmComplete).not.toHaveBeenCalled();
  });

  it("rejects when every chunk summarization throws", async () => {
    mockDictation.DictationLlmComplete.mockRejectedValue(new Error("down"));
    const transcript = `${"a".repeat(10000)}\n${"b".repeat(10000)}`;

    await expect(SummarizeMeeting(transcript, "en")).rejects.toThrow(
      "Meeting summary failed",
    );
    expect(mockDictation.DictationLlmComplete).toHaveBeenCalledTimes(2);
  });

  it("rejects when every chunk summary is unparseable", async () => {
    mockDictation.DictationLlmComplete.mockResolvedValue("not json");
    const transcript = `${"a".repeat(10000)}\n${"b".repeat(10000)}`;

    await expect(SummarizeMeeting(transcript, "en")).rejects.toThrow(
      "Meeting summary failed",
    );
    expect(mockDictation.DictationLlmComplete).toHaveBeenCalledTimes(2);
  });

  it("returns the surviving partial summary when one chunk fails", async () => {
    mockDictation.DictationLlmComplete.mockImplementation(
      (_system: string, prompt: string) =>
        prompt.includes("aaaa")
          ? Promise.reject(new Error("chunk failed"))
          : Promise.resolve(summaryJson("Second", ["D"])),
    );
    const transcript = `${"a".repeat(10000)}\n${"b".repeat(10000)}`;

    await expect(SummarizeMeeting(transcript, "en")).resolves.toEqual({
      summary: "Second",
      decisions: ["D"],
      actionItems: [],
    });
    // One surviving partial is returned directly, without a reduce call
    expect(mockDictation.DictationLlmComplete).toHaveBeenCalledTimes(2);
  });

  it("summarizes chunks in bounded parallel groups, isolates a failure and preserves order", async () => {
    const transcript = Array.from(
      { length: 5 },
      (_, index) => `chunk-${index}-${"x".repeat(10000)}`,
    ).join("\n");
    const started: number[] = [];
    const gates = new Map<number, ReturnType<typeof deferred<string>>>();
    const prompts: string[] = [];
    let current = 0;
    let maxConcurrent = 0;
    mockDictation.DictationLlmComplete.mockImplementation(
      (_system: string, prompt: string) => {
        prompts.push(prompt);
        if (prompt.includes("Merge these partial summaries")) {
          return Promise.resolve(
            summaryJson("Merged", ["All decisions"]),
          );
        }
        const match = prompt.match(/chunk-(\d+)-/);
        const index = match ? Number(match[1]) : -1;
        started.push(index);
        current++;
        maxConcurrent = Math.max(maxConcurrent, current);
        const gate = deferred<string>();
        gates.set(index, gate);
        return gate.promise.finally(() => {
          current--;
        });
      },
    );

    const pending = SummarizeMeeting(transcript, "en");
    await flush();
    expect(started).toEqual([0, 1, 2, 3]);
    expect(maxConcurrent).toBe(4);
    expect(gates.has(4)).toBe(false);

    gates.get(2)!.resolve(summaryJson("S2", ["D2"]));
    gates.get(0)!.resolve(summaryJson("S0", ["D0"]));
    gates.get(1)!.reject(new Error("chunk 1 failed"));
    gates.get(3)!.resolve(summaryJson("S3", ["D3"]));
    await flush();
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(gates.has(4)).toBe(true);

    gates.get(4)!.resolve(summaryJson("S4", ["D4"]));
    await expect(pending).resolves.toEqual({
      summary: "Merged",
      decisions: ["All decisions"],
      actionItems: [],
    });

    const reducePrompt = prompts.find((prompt) =>
      prompt.includes("Merge these partial summaries"),
    );
    expect(reducePrompt).toBeDefined();
    const positions = ["S0", "S2", "S3", "S4"].map((title) =>
      reducePrompt!.indexOf(`"${title}"`),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});

describe("RunMeetingJob", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  let config: Config;
  let record: Record<string, unknown>;
  let capturedSpans: { name: string; parent: unknown; span: unknown }[];
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    for (const group of [mockData, mockDictation]) {
      for (const fn of Object.values(group)) {
        fn.mockReset();
      }
    }
    mockSchedule.mockReset();
    mockRunBounded.mockReset();
    mockFs.pathExists.mockReset();
    mockFs.ensureDir.mockReset();
    mockFs.remove.mockReset();

    config = new Config();
    config.TMP_DIR = "/tmp/longform-test";
    config.DICTATION_IMPORT_SEGMENT_SECONDS = 30;
    config.DICTATION_AUDIO_KEEP_MAX_MB = 500;
    config.DICTATION_AUDIO_RETENTION_DAYS = 30;
    DictationLongformInit(config);

    capturedSpans = [];
    const tracer = {
      startSpan: jest.fn((name: string, parent?: unknown) => {
        const span = {
          setAttribute: jest.fn(),
          setStatus: jest.fn(),
          recordException: jest.fn(),
          end: jest.fn(),
        };
        capturedSpans.push({ name, parent, span });
        return span;
      }),
    };
    const meter = {
      createCounter: jest.fn(() => ({ add: jest.fn() })),
      createHistogram: jest.fn(() => ({ record: jest.fn() })),
    };
    DictationTelemetryInit(tracer as never, meter as never);

    mockRunBounded.mockResolvedValue({ code: 0, stdout: "", stderr: "" });
    mockSchedule.mockImplementation(async (run: () => Promise<unknown>) =>
      run(),
    );
    mockDictation.DictationIsLlmConfigured.mockReturnValue(true);
    mockDictation.DictationNotifyJobChange.mockReturnValue(undefined);
    mockDictation.DictationNotifyReady.mockResolvedValue(undefined);
    mockDictation.DictationTranscribeAudio.mockResolvedValue({
      text: "hello transcript",
      audioDurationMs: 1000,
      threads: 0,
      sttMs: 5,
      segments: null,
    });
    mockData.DictationDataListResumableMeeting.mockResolvedValue([]);
    mockData.DictationDataUpdate.mockResolvedValue(undefined);
    mockData.DictationDataUpdateProgress.mockResolvedValue(undefined);
    mockData.DictationDataSetSummaryResult.mockResolvedValue(undefined);
    mockData.DictationDataSetAudioState.mockResolvedValue(undefined);
    mockFs.pathExists.mockResolvedValue(true);
    mockFs.ensureDir.mockResolvedValue(undefined);
    mockFs.remove.mockResolvedValue(undefined);

    const now = Date.parse("2027-01-01T00:00:00.000Z");
    record = {
      id: "meeting-1",
      userId: "user-1",
      source: "import",
      jobKind: "meeting",
      status: "processing",
      audioPath: "/tmp/longform-test/input.m4a",
      audioRetained: true,
      audioDeletedAt: null,
      chunkPlan: [{ fromMs: 0, toMs: 30000 }],
      segmentsDone: 0,
      segmentsTotal: 1,
      transcriptSegments: null,
      language: "en",
      projectId: null,
      rawTranscript: null,
      error: null,
      expiresAt: new Date(now + 7 * DAY_MS).toISOString(),
      dateCreated: new Date(now).toISOString(),
      dateUpdated: new Date(now).toISOString(),
    };
    mockData.DictationDataGet.mockResolvedValue(record);
    jest.spyOn(console, "warn").mockImplementation(() => {});
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("marks the job as error while keeping the transcript and retained audio when summarization fails", async () => {
    mockDictation.DictationLlmComplete.mockRejectedValue(
      new Error("llm down"),
    );

    await RunMeetingJob("meeting-1");

    expect(mockData.DictationDataUpdate).toHaveBeenCalledWith(
      "meeting-1",
      expect.objectContaining({
        rawTranscript: "hello transcript",
        stage: "summarizing",
      }),
    );
    expect(mockData.DictationDataUpdateProgress).toHaveBeenCalledWith(
      "meeting-1",
      expect.objectContaining({
        segmentsDone: 1,
        transcriptSegments: expect.any(Array),
        stage: "transcribing",
      }),
    );
    expect(mockData.DictationDataSetSummaryResult).not.toHaveBeenCalled();
    const statusUpdates = mockData.DictationDataUpdate.mock.calls.filter(
      (call) => call[1]?.status !== undefined,
    );
    expect(statusUpdates).toEqual([
      [
        "meeting-1",
        expect.objectContaining({
          status: "error",
          stage: null,
          error: "Meeting import failed, please try again",
          totalMs: expect.any(Number),
        }),
      ],
    ]);
    expect(mockFs.remove).not.toHaveBeenCalledWith(
      "/tmp/longform-test/input.m4a",
    );
    expect(mockData.DictationDataSetAudioState).not.toHaveBeenCalledWith(
      "meeting-1",
      expect.anything(),
    );
    expect(errorSpy).toHaveBeenCalled();
  });

  it("keeps retained audio on success and links child STT to the import root span", async () => {
    mockDictation.DictationLlmComplete.mockResolvedValue(
      JSON.stringify({
        summary: "Summary",
        decisions: ["Ship"],
        actionItems: [{ title: "Do it", description: "Soon" }],
      }),
    );

    await RunMeetingJob("meeting-1");

    expect(mockData.DictationDataSetSummaryResult).toHaveBeenCalledWith(
      "meeting-1",
      {
        summary: "Summary",
        decisions: ["Ship"],
        actions: [
          { type: "create_task", title: "Do it", description: "Soon" },
        ],
      },
    );
    expect(mockData.DictationDataUpdate).toHaveBeenLastCalledWith(
      "meeting-1",
      expect.objectContaining({ status: "done", stage: null }),
    );
    expect(mockFs.remove).not.toHaveBeenCalledWith(
      "/tmp/longform-test/input.m4a",
    );
    expect(mockData.DictationDataSetAudioState).not.toHaveBeenCalledWith(
      "meeting-1",
      expect.anything(),
    );
    const rootSpan = capturedSpans.find(
      (entry) => entry.name === "dictation.import",
    );
    expect(rootSpan).toBeDefined();
    expect(mockDictation.DictationTranscribeAudio).toHaveBeenCalledWith(
      "/tmp/longform-test/dictation-work/meeting-1/0.wav",
      "audio/wav",
      "en",
      { priority: "batch", parentSpan: rootSpan!.span },
    );
  });

  it("deletes retained audio on success when the keep cap is disabled", async () => {
    config.DICTATION_AUDIO_KEEP_MAX_MB = 0;
    DictationLongformInit(config);
    mockDictation.DictationLlmComplete.mockResolvedValue(
      JSON.stringify({ summary: "Summary", decisions: [], actionItems: [] }),
    );

    await RunMeetingJob("meeting-1");

    expect(mockData.DictationDataUpdate).toHaveBeenLastCalledWith(
      "meeting-1",
      expect.objectContaining({ status: "done", stage: null }),
    );
    expect(mockFs.remove).toHaveBeenCalledWith(
      "/tmp/longform-test/input.m4a",
    );
    expect(mockData.DictationDataSetAudioState).toHaveBeenCalledWith(
      "meeting-1",
      { audioPath: null, audioDeletedAt: expect.any(String) },
    );
  });

  it("deletes retained audio on failure when the keep cap is disabled", async () => {
    config.DICTATION_AUDIO_KEEP_MAX_MB = 0;
    DictationLongformInit(config);
    mockDictation.DictationTranscribeAudio.mockRejectedValue(
      new Error("stt failed"),
    );

    await RunMeetingJob("meeting-1");

    expect(mockData.DictationDataUpdate).toHaveBeenLastCalledWith(
      "meeting-1",
      expect.objectContaining({
        status: "error",
        stage: null,
        error: "Meeting import failed, please try again",
      }),
    );
    expect(mockFs.remove).toHaveBeenCalledWith(
      "/tmp/longform-test/input.m4a",
    );
    expect(mockData.DictationDataSetAudioState).toHaveBeenCalledWith(
      "meeting-1",
      { audioPath: null, audioDeletedAt: expect.any(String) },
    );
  });

  it("routes silence detection through the batch scheduler when building the chunk plan", async () => {
    record.chunkPlan = null;
    record.audioDurationMs = 12000;
    record.segmentsTotal = 0;
    mockRunBounded.mockImplementation(
      async (command: string, args: string[]) => {
        const isSilenceDetect =
          command === "ffmpeg" &&
          args.some((arg) => String(arg).includes("silencedetect"));
        if (isSilenceDetect) {
          return {
            code: 0,
            stdout: "",
            stderr:
              "[silencedetect] silence_start: 5\n[silencedetect] silence_end: 5.5",
          };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    );
    mockDictation.DictationLlmComplete.mockResolvedValue(
      JSON.stringify({ summary: "Summary", decisions: [], actionItems: [] }),
    );

    await RunMeetingJob("meeting-1");

    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule).toHaveBeenCalledWith(expect.any(Function));
    const silenceCall = mockRunBounded.mock.calls.find(
      ([command, args]) =>
        command === "ffmpeg" &&
        (args as string[]).some((arg) => String(arg).includes("silencedetect")),
    );
    expect(silenceCall).toBeDefined();
    expect(mockData.DictationDataUpdate).toHaveBeenCalledWith(
      "meeting-1",
      expect.objectContaining({
        chunkPlan: [{ fromMs: 0, toMs: 12000 }],
        segmentsTotal: 1,
      }),
    );
    expect(mockDictation.DictationTranscribeAudio).toHaveBeenCalledTimes(1);
  });
});
