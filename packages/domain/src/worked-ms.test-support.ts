/**
 * The milliseconds this process has worked so far, in its own code and in the system's for it
 * (`process.cpuUsage`). A test that holds code to a time budget measures with this, never with
 * the wall clock: on a machine shared with other runs the clock counts their work too, and a
 * check that takes 0.3 s was timed at 6 s.
 */
export function workedMs(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

/**
 * The timeout of a test that measures with `workedMs`. Vitest ends a test after 5 s of the wall
 * clock, which on a loaded machine comes before the work's own budget is spent: such a test is
 * held by its budget, and by this only if it never ends.
 */
export const WORKED_TEST_TIMEOUT_MS = 30_000;
