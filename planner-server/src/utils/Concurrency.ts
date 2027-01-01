/**
 * Maps items through an async worker pool of at most `limit` concurrent
 * calls, preserving input order in the result. Rejects on the first error
 * (after stopping to pull new work; in-flight workers finish their item).
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length });
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed) {
      const index = nextIndex++;
      if (index >= items.length) {
        return;
      }
      try {
        results[index] = await fn(items[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const workers: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}
