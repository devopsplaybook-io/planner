import * as fs from "fs-extra";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Raised when an upload exceeds the configured size cap. */
export class UploadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Upload exceeds the maximum of ${maxBytes} bytes`);
    this.name = "UploadTooLargeError";
  }
}

export interface SaveUploadResult {
  tooLarge: boolean;
  size: number;
}

function isTooLargeError(error: unknown): boolean {
  if (error instanceof UploadTooLargeError) {
    return true;
  }
  const code = (error as { code?: unknown } | null)?.code;
  return code === "FST_REQ_FILE_TOO_LARGE";
}

/**
 * Streams an upload to `destPath` with a hard size cap. `pipeline` destroys
 * both the source and the destination on every rejection path, and this
 * promise only settles after the destination stream has closed, so callers
 * can safely unlink `destPath` afterwards. Oversized uploads reject with
 * `UploadTooLargeError`; a multipart stream flagged `truncated` after the cap
 * resolves with `tooLarge: true`.
 */
export async function SaveUploadToFile(
  readable: NodeJS.ReadableStream,
  destPath: string,
  maxBytes: number,
  createWriteStream: (path: string) => Writable = (target) =>
    fs.createWriteStream(target),
): Promise<SaveUploadResult> {
  const limit = Math.max(0, Math.floor(maxBytes));
  const destination = createWriteStream(destPath);
  const closed = new Promise<void>((resolve) => {
    if ((destination as Writable & { closed?: boolean }).closed) {
      resolve();
      return;
    }
    destination.once("close", () => resolve());
  });
  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer | string, _encoding, callback) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (size + buffer.length > limit) {
        callback(new UploadTooLargeError(limit));
        return;
      }
      size += buffer.length;
      callback(null, buffer);
    },
  });
  try {
    await pipeline(readable as Readable, limiter, destination);
  } catch (error) {
    await closed;
    if (isTooLargeError(error)) {
      throw error instanceof UploadTooLargeError
        ? error
        : new UploadTooLargeError(limit);
    }
    throw error;
  }
  await closed;
  if ((readable as { truncated?: boolean }).truncated) {
    return { tooLarge: true, size };
  }
  return { tooLarge: false, size };
}
