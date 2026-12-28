// With -verbose the pinned actionlint logs a count at discovery and a result per file on
// stderr. Require a clean exit and a distinct completion for every workflow it found.
// Parallel checks write "verbose: " separately, so a line can have several prefixes or none.
const COMPLETED =
  /^(?:verbose: )*Found total 0 errors in \d+ ms for (\.github\/workflows\/.+\.ya?ml)$/gm;

export function checkedWorkflows(status: number | null, log: string): number {
  if (status !== 0) return 0;
  const expected = Number(/^verbose: Collected (\d+) YAML files$/m.exec(log)?.[1]);
  const paths = new Set(Array.from(log.matchAll(COMPLETED), (match) => match[1]));
  return paths.size === expected ? paths.size : 0;
}
