export interface ShutdownLogger {
  info(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface ShutdownDeps {
  fastify: { close(): Promise<void> };
  stopChildren: () => void;
  closeDb: () => Promise<void>;
  logger?: ShutdownLogger;
  exit?: (code: number) => void;
  proc?: NodeJS.Process;
  timeoutMs?: number;
}

export const SHUTDOWN_FORCE_EXIT_TIMEOUT_MS = 10_000;

/**
 * Graceful shutdown sequence for a signal: stop STT child processes first so
 * in-flight transcriptions fail fast, then close the HTTP server (draining
 * in-flight requests), then close the database, then exit. Each step runs even
 * if a previous one fails; a force-exit timer bounds the whole sequence.
 */
export async function ShutdownHandle(
  signal: string,
  deps: ShutdownDeps,
): Promise<void> {
  const logger = deps.logger ?? console;
  const proc = deps.proc ?? process;
  const exit = deps.exit ?? ((code: number) => proc.exit(code));
  const timeoutMs = deps.timeoutMs ?? SHUTDOWN_FORCE_EXIT_TIMEOUT_MS;
  logger.info(`Received ${signal}, shutting down`);
  const forceExitTimer = setTimeout(() => {
    logger.error(`Shutdown timed out after ${timeoutMs} ms, forcing exit`);
    exit(1);
  }, timeoutMs);
  forceExitTimer.unref();
  let failed = false;
  try {
    deps.stopChildren();
  } catch (error) {
    failed = true;
    logger.error("Error stopping child processes during shutdown", error);
  }
  try {
    await deps.fastify.close();
  } catch (error) {
    failed = true;
    logger.error("Error closing the HTTP server during shutdown", error);
  }
  try {
    await deps.closeDb();
  } catch (error) {
    failed = true;
    logger.error("Error closing the database during shutdown", error);
  }
  clearTimeout(forceExitTimer);
  logger.info("Shutdown complete");
  exit(failed ? 1 : 0);
}

/**
 * Registers SIGTERM and SIGINT handlers. A second signal during shutdown
 * forces an immediate exit with code 1.
 */
export function ShutdownInstall(deps: ShutdownDeps): void {
  const proc = deps.proc ?? process;
  const logger = deps.logger ?? console;
  const exit = deps.exit ?? ((code: number) => proc.exit(code));
  let shuttingDown = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      logger.error(`Received ${signal} during shutdown, forcing exit`);
      exit(1);
      return;
    }
    shuttingDown = true;
    void ShutdownHandle(signal, { ...deps, logger, exit, proc });
  };
  proc.on("SIGTERM", onSignal);
  proc.on("SIGINT", onSignal);
}
