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
