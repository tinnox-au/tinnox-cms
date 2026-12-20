// The parts of the browser suite (tests/e2e-parts.json). .github/workflows/e2e.yml runs each part
// on a runner of its own against its own stack, and the End-to-end job merges their result files
// into the one the results gate reads (scripts/merge-e2e-parts.ts, then
// scripts/check-test-results.ts; D14 as amended on 19 December 2026). Held here:
//   - every spec file of tests/e2e is in exactly one part, and every name a part lists is a spec
//     file there (npm run check:docs): a file in no part runs in no job, which the gate reports
//     only after the whole run, and a file in two parts runs twice;
//   - the merge takes one result file per part, each naming its part in its metadata (the config
//     writes `e2ePart` under E2E_PART), and fails a part that is missing or reported twice, after
//     writing what it has, so the gate can still name the tests that did not run.
// Not held: how long each part takes. The balance was set from the run times of one scheduled run;
// a part that grows past D14's 30 minutes shows in the job times the readiness loop prints.

export const PARTS_FILE = 'tests/e2e-parts.json';
export const SPEC_DIR = 'tests/e2e';
/** Where the End-to-end job puts the parts' result files, one directory per artifact. */
export const PARTS_DIR = 'tests/.run/parts';

const SPEC_FILE = /\.spec\.ts$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The parts, each a list of spec file names, or a reason the file does not hold them.
 * @param json tests/e2e-parts.json, parsed
 */
export function readParts(json: unknown): string[][] | string {
  const parts = isObject(json) ? json['parts'] : undefined;
  if (
    !Array.isArray(parts) ||
    parts.length === 0 ||
    !parts.every(
      (part) =>
        Array.isArray(part) && part.length > 0 && part.every((name) => typeof name === 'string'),
    )
  ) {
    return 'must hold "parts": a list of parts, each a non-empty list of spec file names of tests/e2e';
  }
  return parts as string[][];
}

/**
 * Findings for tests/e2e-parts.json, each "path: message" with what to do instead, and the number
 * of parts it holds (0 when it holds none).
 * @param text the file, or undefined when it is missing
 * @param files the names of the files in tests/e2e
 */
export function checkE2eParts(
  text: string | undefined,
  files: readonly string[],
): { findings: string[]; count: number } {
  const at = (message: string): string => `${PARTS_FILE}: ${message}`;
  if (text === undefined) {
    return {
      findings: [
        at(
          'is missing: .github/workflows/e2e.yml runs the browser suite in the parts it lists. Restore it.',
        ),
      ],
      count: 0,
    };
  }
  let parts: string[][] | string;
  try {
    parts = readParts(JSON.parse(text) as unknown);
  } catch (error) {
    parts = `is not JSON (${error instanceof Error ? error.message : String(error)})`;
  }
  if (typeof parts === 'string') return { findings: [at(parts)], count: 0 };

  const findings: string[] = [];
  const specs = new Set(files.filter((name) => SPEC_FILE.test(name)));
  const partsOf = new Map<string, number[]>();
  parts.forEach((part, index) => {
    for (const name of part) {
      partsOf.set(name, [...(partsOf.get(name) ?? []), index + 1]);
      if (!specs.has(name)) {
        findings.push(
          at(
            `part ${index + 1} lists "${name}", which is not a spec file of ${SPEC_DIR}: correct the name, or remove it if the file was deleted or renamed.`,
          ),
        );
      }
    }
  });
  for (const [name, numbers] of partsOf) {
    if (numbers.length > 1) {
      findings.push(
        at(
          `"${name}" is in parts ${numbers.join(' and ')}: a spec file belongs to exactly one part, or it runs twice and the results gate fails it. Keep it in one.`,
        ),
      );
    }
  }
  for (const name of [...specs].sort()) {
    if (!partsOf.has(name)) {
      findings.push(
        at(
          `${SPEC_DIR}/${name} is in no part, so no job of .github/workflows/e2e.yml runs it and the End-to-end check fails it as not run. Add it to the part whose jobs end soonest (the workflow's runs show each part's time).`,
        ),
      );
    }
  }
  return { findings, count: parts.length };
}

/** A part's result file, by where it was read. */
export interface PartReport {
  source: string;
  report: unknown;
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (stats: Record<string, unknown>, key: string): number =>
  typeof stats[key] === 'number' ? stats[key] : 0;

/**
 * The parts' Playwright JSON reports as one report of the whole suite: the spec files' suites in
 * name order, every error outside a test with its part, and the counts summed over the time from
 * the first part's start to the last part's end. Also what is wrong with the set: a file that is
 * not a part's report, a part reported twice (the first is kept) and a part with no report.
 * @param partCount how many parts tests/e2e-parts.json holds
 */
export function mergePartReports(
  reports: readonly PartReport[],
  partCount: number,
): { merged: Record<string, unknown> | undefined; problems: string[] } {
  const problems: string[] = [];
  const byPart = new Map<number, { source: string; report: Record<string, unknown> }>();
  for (const { source, report } of reports) {
    const config = isObject(report) && isObject(report['config']) ? report['config'] : {};
    const metadata = isObject(config['metadata']) ? config['metadata'] : {};
    const part = metadata['e2ePart'];
    if (
      !isObject(report) ||
      !Array.isArray(report['suites']) ||
      !isObject(report['stats']) ||
      typeof part !== 'number' ||
      !Number.isInteger(part) ||
      part < 1 ||
      part > partCount
    ) {
      problems.push(
        `${source} is not the Playwright report of a part from 1 to ${partCount} (config.metadata.e2ePart, written under E2E_PART): it is left out.`,
      );
      continue;
    }
    const earlier = byPart.get(part);
    if (earlier !== undefined) {
      problems.push(
        `${source} and ${earlier.source} both report part ${part}: only the first is merged. Each part's job uploads one result file under its own name.`,
      );
      continue;
    }
    byPart.set(part, { source, report });
  }
  for (let part = 1; part <= partCount; part += 1) {
    if (!byPart.has(part)) {
      problems.push(
        `part ${part} has no result file: its job did not get as far as the suite, or its upload failed. See the job "End-to-end, part ${part}" of this run; the results gate names its tests as not run.`,
      );
    }
  }
  const found = [...byPart.entries()].sort(([a], [b]) => a - b);
  const first = found[0];
  if (first === undefined) return { merged: undefined, problems };

  const config = isObject(first[1].report['config']) ? first[1].report['config'] : {};
  const metadata = isObject(config['metadata']) ? { ...config['metadata'] } : {};
  delete metadata['e2ePart'];
  const title = (suite: unknown): string => {
    const name = isObject(suite) ? (suite['file'] ?? suite['title']) : undefined;
    return typeof name === 'string' ? name : '';
  };
  const starts: number[] = [];
  const ends: number[] = [];
  const stats = { expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  for (const [, { report }] of found) {
    const own = isObject(report['stats']) ? report['stats'] : {};
    const start = Date.parse(String(own['startTime']));
    const duration = count(own, 'duration');
    if (Number.isFinite(start)) {
      starts.push(start);
      ends.push(start + duration);
    }
    for (const key of Object.keys(stats) as (keyof typeof stats)[]) stats[key] += count(own, key);
  }
  const startTime = starts.length > 0 ? Math.min(...starts) : undefined;
  return {
    merged: {
      config: { ...config, metadata: { ...metadata, e2eMergedParts: found.map(([part]) => part) } },
      suites: found
        .flatMap(([, { report }]) => list(report['suites']))
        .sort((a, b) => title(a).localeCompare(title(b))),
      errors: found.flatMap(([part, { report }]) =>
        list(report['errors']).map((error) =>
          isObject(error) && typeof error['message'] === 'string'
            ? { ...error, message: `part ${part}: ${error['message']}` }
            : error,
        ),
      ),
      stats: {
        ...(startTime === undefined ? {} : { startTime: new Date(startTime).toISOString() }),
        duration: startTime === undefined ? 0 : Math.max(...ends) - startTime,
        ...stats,
      },
    },
    problems,
  };
}
