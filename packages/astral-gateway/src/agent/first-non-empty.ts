/**
 * Start every task at once and return the first non-null result in PRIORITY
 * (array) order — not completion order. A later, faster task never beats an
 * earlier one that also produces a result; we only wait on an earlier task
 * while it is still pending.
 *
 * Tasks must not reject (the executor's `tryFetch` already maps every failure
 * to null); a rejection is treated as "no result" so it can never leak as an
 * unhandled rejection from a task nobody awaited.
 */
export async function firstNonEmptyInOrder<T>(
  tasks: ReadonlyArray<() => Promise<T | null>>
): Promise<T | null> {
  const running = tasks.map((run) => run().catch(() => null));
  for (const p of running) {
    const result = await p;
    if (result !== null) return result;
  }
  return null;
}
