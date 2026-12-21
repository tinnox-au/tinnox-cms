// The expiring baseline of Semantic SAST (SAST plan Phase 0 step 2). After the targeted CodeQL
// run of .github/workflows/sast.yml, scripts/check-sast.ts holds its SARIF file against
// docs/security/sast-baseline.json. The run is green only when CodeQL reports a clean run (the
// run successful, no notification at warning or error level, and exactly the rules of
// .github/codeql/targeted.yml ran), every result has an entry, and every entry is complete,
// within its review date and still matches a result. A missing SARIF file fails as well, so a
// broken scan never reads as green.
//
// A result is identified as code scanning identifies an alert: by its rule, the path of its
// primary location, and that location's primaryLocationLineHash. The hash covers the source
// text at that line (whitespace aside) and is numbered by occurrence within the file. Moving
// the line keeps the identity. Editing the line, renaming the file or adding a second sink for
// the same rule makes a new result. A second source reaching a sink already listed is the same
// result, as it is to code scanning. A dismissal in the Security tab does not count; only an
// entry in the baseline does.
import { existsSync, readFileSync } from 'node:fs';
import { parseDay } from './controls-check.ts';

export const BASELINE_FILE = 'docs/security/sast-baseline.json';
export const TARGETED_CONFIG = '.github/codeql/targeted.yml';

/** One accepted result of docs/security/sast-baseline.json. */
export interface BaselineEntry {
  rule: string;
  path: string;
  fingerprint: string;
  reason: string;
  owner: string;
  signedOffBy: string;
  reviewBy: string;
}

/** One result of the SARIF file, by the identity code scanning gives its alert. */
export interface SarifFinding {
  rule: string;
  path: string;
  line: number | undefined;
  fingerprint: string;
}

/** What a SARIF file says: the rules that ran, the results, and what makes the run unusable. */
export interface SarifRead {
  rules: string[];
  findings: SarifFinding[];
  problems: string[];
}

export interface Verdict {
  /** The results an entry accepts, one line each. */
  baselined: string[];
  blocking: string[];
}

const MAX_WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const at = (value: unknown, ...keys: (string | number)[]): unknown =>
  keys.reduce<unknown>(
    (node, key) =>
      typeof key === 'number' ? array(node)[key] : isObject(node) ? node[key] : undefined,
    value,
  );

/**
 * The rule ids of the include filter in .github/codeql/targeted.yml: its list items that are a
 * bare query id ("- js/sql-injection"). The paths are quoted and the suite is a key, so neither
 * reads as one.
 */
export function targetedRules(configText: string): string[] {
  return [...configText.matchAll(/^\s+-\s+([a-z]+\/[a-z0-9-]+)\s*(?:#.*)?$/gm)].map(
    (match) => match[1] ?? '',
  );
}

/** The parts of a SARIF file the baseline needs, and every reason the run cannot be trusted. */
export function readSarif(sarif: unknown): SarifRead {
  const problems: string[] = [];
  const rules = new Set<string>();
  const findings: SarifFinding[] = [];
  if (at(sarif, 'version') !== '2.1.0') {
    problems.push(`not a SARIF 2.1.0 file (version ${JSON.stringify(at(sarif, 'version'))})`);
  }
  const runs = array(at(sarif, 'runs'));
  if (runs.length === 0) problems.push('the SARIF file holds no run');
  runs.forEach((run, r) => {
    const invocations = array(at(run, 'invocations'));
    if (invocations.length === 0) problems.push(`run ${r}: no invocation, so no proof it finished`);
    for (const invocation of invocations) {
      if (at(invocation, 'executionSuccessful') !== true) {
        problems.push(`run ${r}: CodeQL did not report the run successful`);
      }
      for (const kind of ['toolExecutionNotifications', 'toolConfigurationNotifications']) {
        for (const note of array(at(invocation, kind))) {
          // SARIF reads a notification without a level as a warning. CodeQL's parse errors
          // (js/parse-error, a file it could not extract) come that way.
          const level = text(at(note, 'level')) || 'warning';
          if (level === 'warning' || level === 'error') {
            const id = text(at(note, 'descriptor', 'id')) || '(no id)';
            const message = text(at(note, 'message', 'text')).slice(0, 300);
            const place = at(note, 'locations', 0, 'physicalLocation');
            const file = text(at(place, 'artifactLocation', 'uri'));
            const line = at(place, 'region', 'startLine');
            const where = file ? ` at ${file}${typeof line === 'number' ? `:${line}` : ''}` : '';
            problems.push(`run ${r}: CodeQL ${level} ${id}${where}: ${message}`);
          }
        }
      }
    }
    const components = [at(run, 'tool', 'driver'), ...array(at(run, 'tool', 'extensions'))];
    for (const component of components) {
      for (const rule of array(at(component, 'rules'))) {
        const id = text(at(rule, 'id'));
        if (id) rules.add(id);
      }
    }
    array(at(run, 'results')).forEach((result, i) => {
      const rule = text(at(result, 'ruleId')) || text(at(result, 'rule', 'id'));
      const location = at(result, 'locations', 0, 'physicalLocation');
      const path = text(at(location, 'artifactLocation', 'uri'));
      const fingerprint = text(at(result, 'partialFingerprints', 'primaryLocationLineHash'));
      const startLine = at(location, 'region', 'startLine');
      if (!rule || !path || !fingerprint) {
        problems.push(
          `run ${r}, result ${i} (${rule || 'no rule'} at ${path || 'no path'}): no rule, path or primaryLocationLineHash, so it cannot be held against the baseline`,
        );
        return;
      }
      findings.push({
        rule,
        path,
        line: typeof startLine === 'number' ? startLine : undefined,
        fingerprint,
      });
    });
  });
  return { rules: [...rules].sort(), findings, problems };
}

/**
 * readSarif() of the file at the path. A missing file, or one that is not JSON, is a problem of
 * its own: a scan that wrote no results is not a pass.
 */
export function readSarifFile(path: string): SarifRead {
  const unusable = (problem: string): SarifRead => ({
    rules: [],
    findings: [],
    problems: [problem],
  });
  if (!existsSync(path)) {
    return unusable(
      `no SARIF file at ${path}: the analysis did not finish, or wrote its results elsewhere`,
    );
  }
  let sarif: unknown;
  try {
    sarif = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (error) {
    return unusable(
      `${path} is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return readSarif(sarif);
}

/** The entries of docs/security/sast-baseline.json; a missing or non-string field reads as ''. */
export function parseBaseline(file: unknown): BaselineEntry[] {
  if (!isObject(file) || !Array.isArray(file['entries'])) {
    throw new Error(`${BASELINE_FILE} must be an object with an "entries" array`);
  }
  return file['entries'].map((entry: unknown) => {
    const field = (name: keyof BaselineEntry): string => text(isObject(entry) ? entry[name] : '');
    return {
      rule: field('rule'),
      path: field('path'),
      fingerprint: field('fingerprint'),
      reason: field('reason'),
      owner: field('owner'),
      signedOffBy: field('signedOffBy'),
      reviewBy: field('reviewBy'),
    };
  });
}

const key = (item: { rule: string; path: string; fingerprint: string }): string =>
  `${item.rule} ${item.path} ${item.fingerprint}`;
const where = (finding: SarifFinding): string =>
  `${finding.rule} at ${finding.path}${finding.line === undefined ? '' : `:${finding.line}`} (fingerprint ${finding.fingerprint})`;

/**
 * Holds a run against the baseline.
 * @param expectedRules the rules .github/codeql/targeted.yml lists
 * @param today YYYY-MM-DD in UTC
 */
export function baselineVerdict(
  read: SarifRead,
  expectedRules: readonly string[],
  entries: readonly BaselineEntry[],
  today: string,
): Verdict {
  const todayTime = parseDay(today);
  if (todayTime === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const blocking = [...read.problems];
  if (expectedRules.length === 0) {
    blocking.push(`${TARGETED_CONFIG} lists no rule, so there is nothing to hold the run to`);
  }
  for (const rule of expectedRules) {
    if (!read.rules.includes(rule)) blocking.push(`${rule} did not run`);
  }
  for (const rule of read.rules) {
    if (!expectedRules.includes(rule)) {
      blocking.push(`${rule} ran, but ${TARGETED_CONFIG} does not list it`);
    }
  }

  const found = new Set(read.findings.map(key));
  const accepted = new Map<string, BaselineEntry>();
  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    const label = `${BASELINE_FILE} entry ${i} (${entry.rule || 'no rule'} at ${entry.path || 'no path'})`;
    const reviewTime = parseDay(entry.reviewBy);
    const duplicate = seen.has(key(entry));
    seen.add(key(entry));
    const missing = (
      ['rule', 'path', 'fingerprint', 'reason', 'owner', 'signedOffBy'] as const
    ).filter((name) => !entry[name].trim());
    if (missing.length > 0) {
      blocking.push(`${label}: ${missing.join(', ')} required`);
    } else if (reviewTime === undefined) {
      blocking.push(`${label}: reviewBy must be a date as YYYY-MM-DD, got "${entry.reviewBy}"`);
    } else if (duplicate) {
      blocking.push(`${label}: listed twice`);
    } else if (reviewTime < todayTime) {
      blocking.push(
        `${label} passed its review date ${entry.reviewBy}: fix the flow and remove the entry, or renew it with a new date and sign-off`,
      );
    } else if (reviewTime - todayTime > MAX_WINDOW_DAYS * DAY_MS) {
      blocking.push(
        `${label}: reviewBy ${entry.reviewBy} is more than ${MAX_WINDOW_DAYS} days ahead`,
      );
    } else if (!found.has(key(entry))) {
      blocking.push(
        `${label} matches no result of this run: the flow is gone or its line changed; remove the entry, or record the new fingerprint`,
      );
    } else {
      accepted.set(key(entry), entry);
    }
  });

  const baselined: string[] = [];
  for (const finding of read.findings) {
    const entry = accepted.get(key(finding));
    if (entry === undefined) {
      blocking.push(
        `${where(finding)}: a new result. Fix the flow, or add an entry to ${BASELINE_FILE} with a reason, an owner, a sign-off and a reviewBy at most ${MAX_WINDOW_DAYS} days ahead`,
      );
    } else {
      baselined.push(
        `${where(finding)}: until ${entry.reviewBy}, owner ${entry.owner}, signed off by ${entry.signedOffBy}: ${entry.reason}`,
      );
    }
  }
  return { baselined, blocking };
}
