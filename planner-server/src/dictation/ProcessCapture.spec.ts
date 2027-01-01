import * as childProcess from "child_process";
import { EventEmitter } from "events";
import { RunBoundedProcess } from "./ProcessCapture";

jest.mock("child_process", () => ({
  spawn: jest.fn(),
}));

const mockSpawn = childProcess.spawn as jest.Mock;

interface FakeChild extends EventEmitter {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: jest.Mock;
}

function createFakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = jest.fn();
  return child;
}

describe("RunBoundedProcess", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("decodes multibyte UTF-8 characters split across chunks", async () => {
    const child = createFakeChild();
    mockSpawn.mockReturnValueOnce(child);
    const promise = RunBoundedProcess("tool", ["--flag"], 1000);
    const bytes = Buffer.from("héllo 😀", "utf8");
    for (let index = 0; index < bytes.length; index += 1) {
      child.stdout.emit("data", bytes.subarray(index, index + 1));
    }
    child.stderr.emit("data", Buffer.from("warn", "utf8"));
    child.emit("close", 0);
    await expect(promise).resolves.toEqual({
      code: 0,
      stdout: "héllo 😀",
      stderr: "warn",
    });
    expect(mockSpawn).toHaveBeenCalledWith("tool", ["--flag"]);
  });

  it("bounds each output stream while draining the rest of the process output", async () => {
    const child = createFakeChild();
    mockSpawn.mockReturnValueOnce(child);
    const promise = RunBoundedProcess("tool", [], 1000, { maxBytes: 5 });
    child.stdout.emit("data", Buffer.from("abc"));
    child.stdout.emit("data", Buffer.from("defghij"));
    child.stdout.emit("data", Buffer.from("klm"));
    child.stderr.emit("data", Buffer.from("123456789"));
    child.emit("close", 3);
    await expect(promise).resolves.toEqual({
      code: 3,
      stdout: "abcde",
      stderr: "12345",
    });
  });

  it("kills the child and rejects on timeout", async () => {
    jest.useFakeTimers();
    const child = createFakeChild();
    mockSpawn.mockReturnValueOnce(child);
    const promise = RunBoundedProcess("tool", [], 250);
    jest.advanceTimersByTime(250);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    child.emit("close", null);
    await expect(promise).rejects.toThrow("tool timed out after 250 ms");
  });

  it("propagates spawn errors", async () => {
    const child = createFakeChild();
    mockSpawn.mockReturnValueOnce(child);
    const promise = RunBoundedProcess("tool", [], 1000);
    child.emit("error", new Error("spawn failed"));
    await expect(promise).rejects.toThrow("spawn failed");
  });

  it("calls onSpawn with the spawned child", async () => {
    const child = createFakeChild();
    mockSpawn.mockReturnValueOnce(child);
    const onSpawn = jest.fn();
    const promise = RunBoundedProcess("tool", [], 1000, { onSpawn });
    expect(onSpawn).toHaveBeenCalledWith(child);
    child.emit("close", 0);
    await promise;
  });
});
