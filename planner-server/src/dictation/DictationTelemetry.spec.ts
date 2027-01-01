import { StandardMeter, StandardTracer } from "@devopsplaybook.io/otel-utils";
import * as telemetry from "./DictationTelemetry";
import {
  DictationTelemetryInit,
  DictationTelemetryStartSpan,
} from "./DictationTelemetry";

const REMOVED_INSTRUMENTS = [
  "dictation.jobs",
  "dictation.job.duration",
  "dictation.stage.duration",
  "dictation.queue.duration",
  "dictation.errors",
  "dictation.actions.proposed",
  "dictation.actions.resolution",
  "dictation.actions.applied",
  "dictation.notifications.sent",
  "stt.model.prepare",
  "stt.model.prepare.duration",
  "stt.no_speech",
];

const REMOVED_HELPERS = [
  "DictationTelemetryRecordJob",
  "DictationTelemetryRecordStage",
  "DictationTelemetryRecordQueue",
  "DictationTelemetryRecordError",
  "DictationTelemetryRecordModelPrepare",
  "DictationTelemetryRecordNoSpeech",
  "DictationTelemetryRecordActionProposed",
  "DictationTelemetryRecordActionResolution",
  "DictationTelemetryRecordActionApplied",
  "DictationTelemetryRecordNotification",
];

describe("DictationTelemetryInit", () => {
  it("creates only the retained metrics", () => {
    const createCounter = jest.fn();
    const createHistogram = jest.fn();
    const tracer = {} as StandardTracer;
    const meter = {
      createCounter,
      createHistogram,
    } as unknown as StandardMeter;

    DictationTelemetryInit(tracer, meter);

    expect(createCounter.mock.calls.map((call) => call[0])).toEqual([
      "dictation.actions.undo",
      "dictation.ask",
      "dictation.import.jobs",
      "dictation.chunks",
      "dictation.inbox.conversions",
    ]);
    expect(createHistogram.mock.calls.map((call) => call[0])).toEqual([
      "dictation.import.duration",
      "dictation.chunk.duration",
      "dictation.summary.duration",
    ]);

    const created = [
      ...createCounter.mock.calls.map((call) => call[0]),
      ...createHistogram.mock.calls.map((call) => call[0]),
    ];
    for (const name of REMOVED_INSTRUMENTS) {
      expect(created).not.toContain(name);
    }
  });

  it("does not export helpers for the removed metrics", () => {
    const exported = Object.keys(telemetry);
    for (const helper of REMOVED_HELPERS) {
      expect(exported).not.toContain(helper);
    }
  });
});

describe("DictationTelemetryStartSpan", () => {
  function fakeSpan() {
    return {
      setAttribute: jest.fn(),
      setStatus: jest.fn(),
      recordException: jest.fn(),
      end: jest.fn(),
    };
  }

  it("forwards the parent span and scalar attributes to the tracer", () => {
    const span = fakeSpan();
    const startSpan = jest.fn().mockReturnValue(span);
    const tracer = { startSpan } as unknown as StandardTracer;
    const meter = {
      createCounter: jest.fn(),
      createHistogram: jest.fn(),
    } as unknown as StandardMeter;
    DictationTelemetryInit(tracer, meter);
    const parent = { spanId: "parent" } as never;

    const handle = DictationTelemetryStartSpan("dictation.polish", parent, {
      "dictation.transcript_chars": 42,
      "dictation.target_language": true,
      "dictation.polished": false,
      "ignored.undefined": undefined as unknown as string,
    });

    expect(startSpan).toHaveBeenCalledTimes(1);
    expect(startSpan.mock.calls[0][0]).toBe("dictation.polish");
    expect(startSpan.mock.calls[0][1]).toBe(parent);
    expect(span.setAttribute.mock.calls).toEqual([
      ["dictation.transcript_chars", 42],
      ["dictation.target_language", true],
      ["dictation.polished", false],
    ]);
    expect(handle.span).toBe(span);

    handle.setAttribute("dictation.polished", true);
    expect(span.setAttribute).toHaveBeenLastCalledWith(
      "dictation.polished",
      true,
    );
    handle.fail(new Error("boom"));
    expect(span.setStatus).toHaveBeenCalledWith({ code: 2 });
    expect(span.recordException).toHaveBeenCalledWith(expect.any(Error));
    handle.end();
    expect(span.end).toHaveBeenCalledTimes(1);
  });

  it("is inert when the tracer throws", () => {
    const tracer = {
      startSpan: jest.fn(() => {
        throw new Error("no provider");
      }),
    } as unknown as StandardTracer;
    const meter = {
      createCounter: jest.fn(),
      createHistogram: jest.fn(),
    } as unknown as StandardMeter;
    DictationTelemetryInit(tracer, meter);

    const handle = DictationTelemetryStartSpan("dictation.stt");
    expect(handle.span).toBeNull();
    expect(() => handle.setAttribute("a", 1)).not.toThrow();
    expect(() => handle.fail(new Error("x"))).not.toThrow();
    expect(() => handle.end()).not.toThrow();
  });
});
