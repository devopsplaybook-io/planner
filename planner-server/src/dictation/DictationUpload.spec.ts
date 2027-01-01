import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { Readable, Writable } from "node:stream";
import {
  SaveUploadToFile,
  UploadTooLargeError,
} from "./DictationUpload";

describe("SaveUploadToFile", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "dictation-upload-"));
  });

  afterAll(async () => {
    await fs.remove(dir);
  });

  it("writes a valid upload to the destination file", async () => {
    const dest = path.join(dir, "valid.bin");
    const result = await SaveUploadToFile(
      Readable.from([Buffer.from("hello "), Buffer.from("world")]),
      dest,
      100,
    );
    expect(result).toEqual({ tooLarge: false, size: 11 });
    expect(await fs.readFile(dest, "utf8")).toBe("hello world");
  });

  it("rejects an oversized upload and waits for the destination to close", async () => {
    const order: string[] = [];
    const dest = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
      destroy(error, callback) {
        setTimeout(() => {
          order.push("destroy-callback");
          callback(error);
        }, 20);
      },
    });
    dest.on("close", () => order.push("dest-close"));
    const pending = SaveUploadToFile(
      Readable.from([Buffer.alloc(64, 1)]),
      path.join(dir, "oversize.bin"),
      10,
      () => dest,
    ).catch((error) => {
      order.push("promise-rejected");
      throw error;
    });
    await expect(pending).rejects.toBeInstanceOf(UploadTooLargeError);
    expect(dest.destroyed).toBe(true);
    expect(order).toContain("dest-close");
    expect(order.indexOf("dest-close")).toBeLessThan(
      order.indexOf("promise-rejected"),
    );
  });

  it("closes a real destination file before settling on oversize", async () => {
    const dest = path.join(dir, "partial.bin");
    const order: string[] = [];
    const stream = fs.createWriteStream(dest);
    stream.on("close", () => order.push("dest-close"));
    const pending = SaveUploadToFile(
      Readable.from([Buffer.alloc(8, 2), Buffer.alloc(8, 3)]),
      dest,
      10,
      () => stream,
    ).catch((error) => {
      order.push("promise-rejected");
      throw error;
    });
    await expect(pending).rejects.toBeInstanceOf(UploadTooLargeError);
    expect(stream.destroyed).toBe(true);
    expect(order.indexOf("dest-close")).toBeLessThan(
      order.indexOf("promise-rejected"),
    );
    await fs.remove(dest);
  });

  it("propagates source errors after closing the destination", async () => {
    const dest = path.join(dir, "source-error.bin");
    const order: string[] = [];
    const stream = fs.createWriteStream(dest);
    stream.on("close", () => order.push("dest-close"));
    const source = new Readable({
      read() {
        this.destroy(new Error("source failed"));
      },
    });
    const pending = SaveUploadToFile(
      source,
      dest,
      100,
      () => stream,
    ).catch((error) => {
      order.push("promise-rejected");
      throw error;
    });
    await expect(pending).rejects.toThrow("source failed");
    expect(stream.destroyed).toBe(true);
    expect(order.indexOf("dest-close")).toBeLessThan(
      order.indexOf("promise-rejected"),
    );
    await fs.remove(dest);
  });

  it("maps a multipart too-large error to UploadTooLargeError", async () => {
    const source = new Readable({
      read() {
        this.destroy(
          Object.assign(new Error("too large"), {
            code: "FST_REQ_FILE_TOO_LARGE",
          }),
        );
      },
    });
    await expect(
      SaveUploadToFile(
        source,
        path.join(dir, "multipart-too-large.bin"),
        100,
      ),
    ).rejects.toBeInstanceOf(UploadTooLargeError);
  });

  it("reports a truncated multipart stream as too large", async () => {
    const source = Readable.from([Buffer.from("abc")]);
    (source as Readable & { truncated?: boolean }).truncated = true;
    const result = await SaveUploadToFile(
      source,
      path.join(dir, "truncated.bin"),
      100,
    );
    expect(result).toEqual({ tooLarge: true, size: 3 });
  });
});
