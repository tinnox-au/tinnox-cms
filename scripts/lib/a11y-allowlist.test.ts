// The accessibility scan's dated allow-list (adoption plan section 4.5, item 5): the list in
// the repository is valid today, and the rules that make an entry invalid or a violation fail.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALLOWLIST_FILE,
  COMPONENT_SCAN_PREFIX,
  type AllowEntry,
  type AxeViolation,
  MAX_AGE_DAYS,
  allowlistProblems,
  describeViolation,
  SCAN_ANNOTATION,
  parseAllowlist,
  scannedIn,
  splitViolations,
  unscannedEntries,
} from './a11y-allowlist.ts';
import { repoRoot } from './env.ts';

const today = new Date().toISOString().slice(0, 10);

function entry(overrides: Partial<AllowEntry> = {}): AllowEntry {
  return {
    rule: 'color-contrast',
    where: ['push dialog (dark)'],
    reason: 'The owner chooses the new grey; card CMS-0.',
    added: '2026-11-29',
    ...overrides,
  };
}

function violation(id: string): AxeViolation {
  return {
    id,
    impact: 'moderate',
    help: `${id} help`,
    nodes: [{ target: ['#main'], failureSummary: 'Fix this:\n  one thing' }],
  };
}

describe('the accessibility allow-list in the repository', () => {
  it(`${ALLOWLIST_FILE} has no entry without a reason or older than ${String(MAX_AGE_DAYS)} days`, () => {
    const entries = parseAllowlist(
      JSON.parse(readFileSync(join(repoRoot, ALLOWLIST_FILE), 'utf8')) as unknown,
    );
    expect(allowlistProblems(entries, today)).toEqual([]);
  });
});

describe('allowlistProblems', () => {
  it('accepts a complete entry added today or on the last day of its window', () => {
    expect(allowlistProblems([entry({ added: '2026-11-29' })], '2026-11-29')).toEqual([]);
    expect(allowlistProblems([entry({ added: '2026-09-01' })], '2026-11-30')).toEqual([]);
  });

  it(`fails an entry older than ${String(MAX_AGE_DAYS)} days`, () => {
    expect(allowlistProblems([entry({ added: '2026-09-01' })], '2026-12-01')).toEqual([
      `${ALLOWLIST_FILE} entry "color-contrast" was added on 2026-09-01, more than 90 days ago: fix the page and remove the entry, or have its owner decide again and re-date it with a new reason`,
    ]);
  });

  it('fails an entry with no reason, or one of only spaces', () => {
    const message = `${ALLOWLIST_FILE} entry "color-contrast": "reason" is required: say why it cannot be fixed in this change and who decides`;
    expect(allowlistProblems([entry({ reason: '' })], '2026-11-29')).toEqual([message]);
    expect(allowlistProblems([entry({ reason: '  ' })], '2026-11-29')).toEqual([message]);
  });

  it('fails an entry with no date, a malformed or impossible date, or a date over a day ahead', () => {
    const malformed = `${ALLOWLIST_FILE} entry "color-contrast": "added" must be the day it was added, as YYYY-MM-DD`;
    expect(allowlistProblems([entry({ added: '' })], '2026-11-29')).toEqual([malformed]);
    expect(allowlistProblems([entry({ added: '29/11/2026' })], '2026-11-29')).toEqual([malformed]);
    expect(allowlistProblems([entry({ added: '2026-02-30' })], '2026-11-29')).toEqual([malformed]);
    expect(allowlistProblems([entry({ added: '2026-12-01' })], '2026-11-29')).toEqual([
      `${ALLOWLIST_FILE} entry "color-contrast": "added" 2026-12-01 is more than a day after today (UTC), 2026-11-29: date it the day you add it`,
    ]);
  });

  it("accepts an entry dated one day ahead of the UTC date: the author's own day east of UTC", () => {
    // 06:21 on 29 November in Sydney is still 28 November in UTC.
    expect(allowlistProblems([entry({ added: '2026-11-29' })], '2026-11-28')).toEqual([]);
  });

  it('fails an entry with no rule id or no scan, and a scan listed twice for one rule', () => {
    expect(allowlistProblems([entry({ rule: '' })], '2026-11-29')).toEqual([
      `${ALLOWLIST_FILE} entry "(no rule)": "rule" must be an axe rule id, such as "color-contrast"`,
    ]);
    const noScan = `${ALLOWLIST_FILE} entry "color-contrast": "where" must list the scans it covers, each as the spec names it to expectAccessible, such as "push dialog (dark)"`;
    expect(allowlistProblems([entry({ where: [] })], '2026-11-29')).toEqual([noScan]);
    expect(allowlistProblems([entry({ where: [''] })], '2026-11-29')).toEqual([noScan]);
    expect(
      allowlistProblems([entry(), entry({ where: ['push dialog (dark)', 'a'] })], '2026-11-29'),
    ).toEqual([
      `${ALLOWLIST_FILE} entry "color-contrast": lists "push dialog (dark)" twice for one rule`,
    ]);
  });

  it('reads a missing or mistyped field as empty, so it is reported, not trusted', () => {
    const entries = parseAllowlist({ entries: [{ rule: 'region', where: 'dashboard (light)' }] });
    expect(entries).toEqual([{ rule: 'region', where: [], reason: '', added: '' }]);
    expect(allowlistProblems(entries, '2026-11-29')).toHaveLength(1);
    expect(() => parseAllowlist({})).toThrow('must be an object with an "entries" array');
  });
});

describe('splitViolations', () => {
  it('fails every violation at any impact unless an entry names its rule and this scan', () => {
    const minor = { ...violation('region'), impact: 'minor' };
    const split = splitViolations([minor, violation('color-contrast')], 'push dialog (dark)', [
      entry(),
    ]);
    expect(split.blocking).toEqual([minor]);
    expect(split.allowed).toEqual([{ violation: violation('color-contrast'), entry: entry() }]);
    expect(split.unused).toEqual([]);
  });

  it('does not let an entry for one scan cover another, even the same page in the other theme', () => {
    const split = splitViolations([violation('color-contrast')], 'push dialog (light)', [entry()]);
    expect(split.blocking).toEqual([violation('color-contrast')]);
    expect(split.unused).toEqual([]);
  });

  it('reports an entry that names this scan for a rule the scan no longer breaks', () => {
    expect(splitViolations([], 'push dialog (dark)', [entry()]).unused).toEqual([entry()]);
  });
});

describe('scannedIn and unscannedEntries', () => {
  // The shape of a Playwright JSON report: spec files hold suites, suites hold specs and suites.
  const report = {
    suites: [
      {
        title: '11-accessibility.spec.ts',
        specs: [],
        suites: [
          {
            title: 'dark mode',
            specs: [
              {
                title: 'the push dialog',
                tests: [
                  {
                    annotations: [
                      { type: 'serial' },
                      { type: SCAN_ANNOTATION, description: 'push dialog (dark)' },
                      { type: 'axe-incomplete', description: 'dashboard (dark): color-contrast' },
                    ],
                  },
                ],
              },
            ],
            suites: [],
          },
        ],
      },
    ],
  };

  it('reads the scans a report says ran from their annotations, and nothing else', () => {
    expect(scannedIn(report)).toEqual(new Set(['push dialog (dark)']));
    expect(scannedIn({})).toEqual(new Set());
  });

  it('fails an entry that names a scan the run did not make, such as a typo', () => {
    const scanned = scannedIn(report);
    expect(unscannedEntries([entry()], scanned)).toEqual([]);
    expect(
      unscannedEntries([entry({ where: ['push dialog (dark)', 'push dailog (dark)'] })], scanned),
    ).toEqual([
      `${ALLOWLIST_FILE} entry "color-contrast" lists "push dailog (dark)", which no accessibility scan of this run is named: use the name the spec passes to expectAccessible, or remove it`,
    ]);
  });

  it('leaves the component scans to the component project, and the e2e scans to the e2e run', () => {
    const both = entry({
      where: ['push dialog (dark)', `${COMPONENT_SCAN_PREFIX}sign-in (dark)`],
    });
    // The e2e run makes no component scan, and the component project no e2e scan.
    expect(unscannedEntries([both], scannedIn(report))).toEqual([]);
    expect(
      unscannedEntries([both], new Set([`${COMPONENT_SCAN_PREFIX}sign-in (dark)`]), 'component'),
    ).toEqual([]);
    expect(
      unscannedEntries([both], new Set([`${COMPONENT_SCAN_PREFIX}sign-in (light)`]), 'component'),
    ).toEqual([
      `${ALLOWLIST_FILE} entry "color-contrast" lists "${COMPONENT_SCAN_PREFIX}sign-in (dark)", which no accessibility scan of this run is named: use the name the component test passes to expectAccessible (apps/portal/src/a11y.test-support.ts), or remove it`,
    ]);
  });
});

describe('describeViolation', () => {
  it('names the rule, its impact and the nodes on one line each', () => {
    expect(describeViolation(violation('landmark-one-main'))).toBe(
      'landmark-one-main (moderate): landmark-one-main help\n    #main — Fix this:   one thing',
    );
  });
});
