// The accessibility scan's allow-list (adoption plan section 4.5, item 5). Every violation of
// every rule the scan runs fails it, at any impact, unless tests/a11y-allowlist.json lists that
// rule for that scan: a closed list of entries, each with a reason, the day it was added and
// the scans it covers. An entry lives at most MAX_AGE_DAYS: past that it is a finding nobody
// is fixing, and the unit test of this file fails until it is fixed or re-justified.
// Used through scripts/lib/a11y-rules.ts (judgeScan) by every scan: tests/e2e/support/a11y.ts
// (expectAccessible) and tests/support/component-axe.ts (the component project's axeScan).
// axe-core's own types are not imported: the root unit, which holds scripts/, does not declare
// axe-core, so the shapes below are the few fields read here.

export const ALLOWLIST_FILE = 'tests/a11y-allowlist.json';

/**
 * How long an entry may stay. The plan names no age; 90 days is the window of the repository's
 * other dated lists (tests/skip-allowlist.json, scripts/audit-exceptions.json).
 */
export const MAX_AGE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The report annotation expectAccessible records for each scan, with the scan's name: how
 * npm run check:test-results knows which scans ran (unscannedEntries).
 */
export const SCAN_ANNOTATION = 'axe-scan';

export interface AllowEntry {
  /** An axe rule id, such as "color-contrast". */
  rule: string;
  /**
   * The scans it covers, each exactly as the spec names it to expectAccessible ("push dialog
   * (dark)"); a component scan with its prefix ("component: sign-in (dark)").
   */
  where: string[];
  /** Why it cannot be fixed yet, and who decides. */
  reason: string;
  /** The day it was added, YYYY-MM-DD. */
  added: string;
}

/** The fields of an axe result read here. */
export interface AxeViolation {
  id: string;
  impact?: string | null;
  help: string;
  nodes: readonly { target: readonly unknown[]; failureSummary?: string }[];
}

export interface Split {
  /** Violations no entry covers: each fails the scan. */
  blocking: AxeViolation[];
  /** Violations an entry covers, with that entry. */
  allowed: { violation: AxeViolation; entry: AllowEntry }[];
  /** Entries that name this scan for a rule it no longer breaks: each fails the scan. */
  unused: AllowEntry[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The entries of tests/a11y-allowlist.json (parsed JSON). A field that is missing or of the
 * wrong type reads as empty, which allowlistProblems() reports with the message for that field.
 */
export function parseAllowlist(file: unknown): AllowEntry[] {
  if (!isObject(file) || !Array.isArray(file['entries'])) {
    throw new Error(`${ALLOWLIST_FILE} must be an object with an "entries" array`);
  }
  return file['entries'].map((entry: unknown) => {
    const field = (name: string): unknown => (isObject(entry) ? entry[name] : undefined);
    const where = field('where');
    return {
      rule: text(field('rule')),
      where: Array.isArray(where) ? where.map(text) : [],
      reason: text(field('reason')),
      added: text(field('added')),
    };
  });
}

function parseDay(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value
    ? undefined
    : time;
}

/**
 * What is wrong with the list on `today` (YYYY-MM-DD, UTC): an entry with no rule, no scan, no
 * reason, no valid date, a date more than one day ahead of today or older than MAX_AGE_DAYS,
 * or listed twice. One day ahead is allowed because the author dates an entry by their own
 * calendar, which east of UTC (Australia) is a day ahead of the UTC date for part of each day.
 * Empty when the list is valid.
 */
export function allowlistProblems(entries: readonly AllowEntry[], today: string): string[] {
  const todayTime = parseDay(today);
  if (todayTime === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const label = `${ALLOWLIST_FILE} entry "${entry.rule || '(no rule)'}"`;
    const addedTime = parseDay(entry.added);
    if (!/^[a-z0-9-]+$/.test(entry.rule)) {
      problems.push(`${label}: "rule" must be an axe rule id, such as "color-contrast"`);
    } else if (entry.where.length === 0 || entry.where.some((where) => !where.trim())) {
      problems.push(
        `${label}: "where" must list the scans it covers, each as the spec names it to expectAccessible, such as "push dialog (dark)"`,
      );
    } else if (!entry.reason.trim()) {
      problems.push(
        `${label}: "reason" is required: say why it cannot be fixed in this change and who decides`,
      );
    } else if (addedTime === undefined) {
      problems.push(`${label}: "added" must be the day it was added, as YYYY-MM-DD`);
    } else if (addedTime > todayTime + DAY_MS) {
      problems.push(
        `${label}: "added" ${entry.added} is more than a day after today (UTC), ${today}: date it the day you add it`,
      );
    } else if (todayTime - addedTime > MAX_AGE_DAYS * DAY_MS) {
      problems.push(
        `${label} was added on ${entry.added}, more than ${String(MAX_AGE_DAYS)} days ago: fix the page and remove the entry, or have its owner decide again and re-date it with a new reason`,
      );
    }
    for (const where of entry.where) {
      const key = `${entry.rule} @ ${where}`;
      if (seen.has(key)) problems.push(`${label}: lists "${where}" twice for one rule`);
      seen.add(key);
    }
  }
  return problems;
}

/** Sorts one scan's violations into those that fail it and those the list covers. */
export function splitViolations(
  violations: readonly AxeViolation[],
  where: string,
  entries: readonly AllowEntry[],
): Split {
  const here = entries.filter((entry) => entry.where.includes(where));
  const blocking: AxeViolation[] = [];
  const allowed: Split['allowed'] = [];
  for (const violation of violations) {
    const entry = here.find((candidate) => candidate.rule === violation.id);
    if (entry) allowed.push({ violation, entry });
    else blocking.push(violation);
  }
  const unused = here.filter((entry) => !violations.some((v) => v.id === entry.rule));
  return { blocking, allowed, unused };
}

/**
 * The scans a Playwright JSON report says ran: the SCAN_ANNOTATION annotations of its tests.
 */
export function scannedIn(report: unknown): Set<string> {
  const scans = new Set<string>();
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const walk = (suite: unknown): void => {
    if (!isObject(suite)) return;
    for (const spec of list(suite['specs'])) {
      for (const run of list(isObject(spec) ? spec['tests'] : undefined)) {
        for (const note of list(isObject(run) ? run['annotations'] : undefined)) {
          if (isObject(note) && note['type'] === SCAN_ANNOTATION) {
            scans.add(text(note['description']));
          }
        }
      }
    }
    for (const child of list(suite['suites'])) walk(child);
  };
  for (const suite of list(isObject(report) ? report['suites'] : undefined)) walk(suite);
  return scans;
}

/**
 * How the name of every scan of the Vitest component project begins (the shell screens of
 * apps/portal/src/shellScreens.a11y.test.tsx and the dialogs in DIALOG_SCANS of
 * apps/portal/src/dialogScans.test-support.tsx). The e2e run never makes those scans and the
 * component project never makes the others, so each checks only the entries of its own.
 */
export const COMPONENT_SCAN_PREFIX = 'component: ';

/**
 * The entries that name a scan the run did not make, a typo or a renamed scan: such an entry
 * excuses nothing, but it would stay silent until it is MAX_AGE_DAYS old. With `scope` 'e2e',
 * checked on the report of a full run (npm run check:test-results), where every e2e scan has
 * run; with 'component', by the component project's shell-screen test against its scan table.
 */
export function unscannedEntries(
  entries: readonly AllowEntry[],
  scanned: ReadonlySet<string>,
  scope: 'e2e' | 'component' = 'e2e',
): string[] {
  const inScope = (where: string): boolean =>
    where.startsWith(COMPONENT_SCAN_PREFIX) === (scope === 'component');
  const scanner =
    scope === 'component'
      ? 'the component test passes to expectAccessible (apps/portal/src/a11y.test-support.ts)'
      : 'the spec passes to expectAccessible';
  return entries.flatMap((entry) =>
    entry.where
      .filter((where) => inScope(where) && !scanned.has(where))
      .map(
        (where) =>
          `${ALLOWLIST_FILE} entry "${entry.rule}" lists "${where}", which no accessibility scan of this run is named: use the name ${scanner}, or remove it`,
      ),
  );
}

/** One violation as the failure message shows it: rule, impact, help and up to five nodes. */
export function describeViolation(violation: AxeViolation): string {
  return (
    `${violation.id} (${violation.impact ?? 'unknown'}): ${violation.help}\n` +
    violation.nodes
      .slice(0, 5)
      .map(
        (node) =>
          `    ${node.target.map(String).join(' ')} — ${node.failureSummary?.split('\n').join(' ') ?? ''}`,
      )
      .join('\n')
  );
}
