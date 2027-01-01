import { EventEmitter } from "events";
import { ShutdownDeps, ShutdownHandle, ShutdownInstall } from "./Shutdown";

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const waitFor = async (condition: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createDeps(overrides: Partial<ShutdownDeps> = {}) {
  const calls: string[] = [];
  const proc = new EventEmitter() as unknown as NodeJS.Process;
  const deps: ShutdownDeps = {
    fastify: {
      close: jest.fn(async () => {
        calls.push("fastify.close");
      }),
    },
    stopChildren: jest.fn(() => {
      calls.push("stopChildren");
    }),
    closeDb: jest.fn(async () => {
      calls.push("closeDb");
    }),
    logger: { info: jest.fn(), error: jest.fn() },
    exit: jest.fn(),
    proc,
    ...overrides,
  };
  return { deps, calls, proc };
}

describe("Shutdown", () => {
  it("should stop children, close fastify and the database, then exit 0 on SIGTERM", async () => {
    const { deps, calls, proc } = createDeps();
    ShutdownInstall(deps);

    proc.emit("SIGTERM", "SIGTERM");
    await waitFor(() => (deps.exit as jest.Mock).mock.calls.length > 0);

    expect(calls).toEqual(["stopChildren", "fastify.close", "closeDb"]);
    expect(deps.exit).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  it("should behave the same on SIGINT", async () => {
    const { deps, calls, proc } = createDeps();
    ShutdownInstall(deps);

    proc.emit("SIGINT", "SIGINT");
    await waitFor(() => (deps.exit as jest.Mock).mock.calls.length > 0);

    expect(calls).toEqual(["stopChildren", "fastify.close", "closeDb"]);
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  it("should force exit 1 when a second signal arrives during shutdown", async () => {
    const gate = deferred<void>();
    const { deps, proc } = createDeps({
      fastify: { close: jest.fn(() => gate.promise) },
    });
    ShutdownInstall(deps);

    proc.emit("SIGTERM", "SIGTERM");
    await flush();
    expect(deps.exit).not.toHaveBeenCalled();
    expect(deps.stopChildren).toHaveBeenCalledTimes(1);

    proc.emit("SIGINT", "SIGINT");
    expect(deps.exit).toHaveBeenCalledWith(1);
    expect(deps.stopChildren).toHaveBeenCalledTimes(1);

    gate.resolve(undefined);
    await flush();
  });

  it("should still close the database and exit 1 when fastify.close fails", async () => {
    const { deps, calls, proc } = createDeps({
      fastify: {
        close: jest.fn(async () => {
          calls.push("fastify.close");
          throw new Error("close failed");
        }),
      },
    });
    ShutdownInstall(deps);

    proc.emit("SIGTERM", "SIGTERM");
    await waitFor(() => (deps.exit as jest.Mock).mock.calls.length > 0);

    expect(calls).toEqual(["stopChildren", "fastify.close", "closeDb"]);
    expect(deps.exit).toHaveBeenCalledWith(1);
    expect(deps.logger.error).toHaveBeenCalled();
  });

  it("should still close the database and exit 1 when stopping children throws", async () => {
    const { deps, calls, proc } = createDeps({
      stopChildren: jest.fn(() => {
        calls.push("stopChildren");
        throw new Error("kill failed");
      }),
    });
    ShutdownInstall(deps);

    proc.emit("SIGTERM", "SIGTERM");
    await waitFor(() => (deps.exit as jest.Mock).mock.calls.length > 0);

    expect(calls).toEqual(["stopChildren", "fastify.close", "closeDb"]);
    expect(deps.exit).toHaveBeenCalledWith(1);
  });

  it("should force exit 1 when shutdown hangs past the timeout", async () => {
    const { deps } = createDeps({
      fastify: { close: jest.fn(() => new Promise<void>(() => undefined)) },
      timeoutMs: 10,
    });
    void ShutdownHandle("SIGTERM", deps);

    await waitFor(() => (deps.exit as jest.Mock).mock.calls.length > 0);
    expect(deps.exit).toHaveBeenCalledWith(1);
    expect(deps.closeDb).not.toHaveBeenCalled();
  });
});
