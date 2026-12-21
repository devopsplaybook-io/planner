import {
  SpanStatusCode,
  type Attributes,
  type Counter,
  type Histogram,
  type Span,
} from "@opentelemetry/api";
import { StandardMeter, StandardTracer } from "@devopsplaybook.io/otel-utils";
import type { DictationJobSource } from "./DictationTypes";

export type { DictationJobSource };

/**
 * Telemetry for the dictation pipeline. Spans and metrics never carry audio
 * or transcript content: only ids, engine/model metadata, durations and
 * character counts. Every helper is inert when OpenTelemetry is not
 * configured (the StandardTracer/StandardMeter then use a no-op provider).
 */

let tracer: StandardTracer | null = null;
let actionsUndoCounter: Counter | null = null;
let askCounter: Counter | null = null;
let importJobsCounter: Counter | null = null;
let importDuration: Histogram | null = null;
let chunksCounter: Counter | null = null;
let chunkDuration: Histogram | null = null;
let summaryDuration: Histogram | null = null;
let inboxConversionsCounter: Counter | null = null;

export function DictationTelemetryInit(
  tracerIn: StandardTracer,
  meterIn: StandardMeter,
): void {
  tracer = tracerIn;
  actionsUndoCounter = meterIn.createCounter("dictation.actions.undo", {
    description: "Action undo outcomes, by type",
  });
  askCounter = meterIn.createCounter("dictation.ask", {
    description: "Read-only question outcomes, by intent",
  });
  importJobsCounter = meterIn.createCounter("dictation.import.jobs", {
    description: "Long-form import jobs by final status",
  });
  importDuration = meterIn.createHistogram("dictation.import.duration", {
    description: "Long-form import duration",
    unit: "ms",
  });
  chunksCounter = meterIn.createCounter("dictation.chunks", {
    description: "Long-form chunks processed, by priority and result",
  });
  chunkDuration = meterIn.createHistogram("dictation.chunk.duration", {
    description: "Long-form chunk transcription duration",
    unit: "ms",
  });
  summaryDuration = meterIn.createHistogram("dictation.summary.duration", {
    description: "Long-form map-reduce summarization duration",
    unit: "ms",
  });
  inboxConversionsCounter = meterIn.createCounter(
    "dictation.inbox.conversions",
    { description: "Inbox conversions, by target and result" },
  );
}

export interface DictationSpan {
  setAttribute(key: string, value: string | number | boolean): void;
  fail(error: unknown): void;
  end(): void;
}

const NOOP_SPAN: DictationSpan = {
  setAttribute: () => undefined,
  fail: () => undefined,
  end: () => undefined,
};

/**
 * Starts a telemetry span. Returns a no-op handle when no tracer is
 * configured, so callers never need to branch.
 */
export function DictationTelemetryStartSpan(
  name: string,
  parentSpan?: Span,
  attributes?: Attributes,
): DictationSpan & { span: Span | null } {
  if (!tracer) {
    return { ...NOOP_SPAN, span: null };
  }
  let span: Span;
  try {
    span = tracer.startSpan(name, parentSpan, {
      kind: undefined,
    }) as unknown as Span;
  } catch {
    return { ...NOOP_SPAN, span: null };
  }
  if (attributes) {
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) {
        span.setAttribute(key, value as string | number | boolean);
      }
    }
  }
  return {
    span,
    setAttribute(key, value) {
      span.setAttribute(key, value);
    },
    fail(error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      try {
        span.recordException(error as Error);
      } catch {
        // Telemetry must never break the pipeline
      }
    },
    end() {
      span.end();
    },
  };
}

function safe<T>(fn: () => T): void {
  try {
    fn();
  } catch {
    // Telemetry must never break the pipeline
  }
}

// Action and question metrics carry type/intent/outcome attributes only:
// never titles, names, transcripts, questions or answers.
export function DictationTelemetryRecordActionUndo(
  type: string,
  outcome: string,
): void {
  safe(() => actionsUndoCounter?.add(1, { type, outcome }));
}

export function DictationTelemetryRecordAsk(
  intent: string,
  outcome: string,
): void {
  safe(() => askCounter?.add(1, { intent, outcome }));
}

// Long-form and inbox metrics: ids, kinds, counts, durations and statuses
// only. Never transcripts, summaries, titles or file names.
export function DictationTelemetryRecordImport(
  status: string,
  durationMs: number,
  jobKind: string,
): void {
  safe(() => {
    importJobsCounter?.add(1, { status, kind: jobKind });
    importDuration?.record(durationMs, { status, kind: jobKind });
  });
}

export function DictationTelemetryRecordChunk(
  priority: string,
  durationMs: number,
  outcome: "ok" | "error",
): void {
  safe(() => {
    chunksCounter?.add(1, { priority, outcome });
    chunkDuration?.record(durationMs, { priority, outcome });
  });
}

export function DictationTelemetryRecordSummary(durationMs: number): void {
  safe(() => summaryDuration?.record(durationMs));
}

export function DictationTelemetryRecordConversion(
  target: string,
  result: "ok" | "error",
): void {
  safe(() => inboxConversionsCounter?.add(1, { target, result }));
}
