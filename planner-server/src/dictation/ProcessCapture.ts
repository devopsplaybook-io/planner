import * as childProcess from "child_process";

export const PROCESS_OUTPUT_MAX_BYTES = 1024 * 1024;

export interface RunBoundedProcessOptions {
  maxBytes?: number;
  onSpawn?: (child: childProcess.ChildProcessWithoutNullStreams) => void;
}

export interface BoundedProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface BoundedCollector {
  push(chunk: Buffer | string): void;
  text(): string;
}

/**
 * Collects raw bytes up to a cap, keeps draining (discarding) after the cap
 * and decodes once so multibyte UTF-8 characters split across chunks are
 * never corrupted. Chunks are copied so a large upstream buffer is not
 * retained by a small slice.
 */
function createCollector(maxBytes: number): BoundedCollector {
  const limit = Math.max(0, Math.floor(maxBytes));
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    push(chunk: Buffer | string) {
      if (size >= limit) {
        return;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      const remaining = limit - size;
      const slice =
        buffer.length > remaining ? buffer.subarray(0, remaining) : buffer;
      if (slice.length === 0) {
        return;
      }
      chunks.push(Buffer.from(slice));
      size += slice.length;
    },
    text() {
      return Buffer.concat(chunks, size).toString("utf8");
    },
  };
}

/**
 * Runs a child process and captures its stdout/stderr with a hard byte cap
 * per stream. The process is killed after `timeoutMs` and the promise then
 * rejects with a timeout error.
 */
export function RunBoundedProcess(
  command: string,
  args: string[],
  timeoutMs: number,
  options: RunBoundedProcessOptions = {},
): Promise<BoundedProcessResult> {
  const maxBytes = options.maxBytes ?? PROCESS_OUTPUT_MAX_BYTES;
  return new Promise((resolve, reject) => {
    const stdout = createCollector(maxBytes);
    const stderr = createCollector(maxBytes);
    let timedOut = false;
    const child = childProcess.spawn(command, args);
    options.onSpawn?.(child);
    child.stdout.on("data", (chunk: Buffer | string) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer | string) => stderr.push(chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`${command} timed out after ${timeoutMs} ms`));
        return;
      }
      resolve({ code, stdout: stdout.text(), stderr: stderr.text() });
    });
  });
}
