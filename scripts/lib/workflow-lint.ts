// Both checks use this multi-platform index. The image includes ShellCheck 0.11.0.
export const ACTIONLINT_IMAGE =
  'docker.io/rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667';

// With -verbose the pinned actionlint logs a count at discovery and a result per file on
// stderr. Require a clean exit and a distinct completion for every workflow it found.
// Parallel checks write "verbose: " separately, so a line can have several prefixes or none.
const COMPLETED =
  /^(?:verbose: )*Found total 0 errors in \d+ ms for (\.github\/workflows\/.+\.ya?ml)$/gm;

export function checkedWorkflows(status: number | null, log: string): number {
  // actionlint can exit zero even when it couldn't find ShellCheck.
  if (status !== 0 || log.includes('Rule "shellcheck" was disabled')) return 0;
  const expected = Number(/^verbose: Collected (\d+) YAML files$/m.exec(log)?.[1]);
  const paths = new Set(Array.from(log.matchAll(COMPLETED), (match) => match[1]));
  return paths.size === expected ? paths.size : 0;
}
