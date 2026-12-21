import { StandardMeter, StandardTracer } from "@devopsplaybook.io/otel-utils";
import * as telemetry from "./DictationTelemetry";
import { DictationTelemetryInit } from "./DictationTelemetry";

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
