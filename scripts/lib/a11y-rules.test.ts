// The one axe rule set and verdict of every accessibility scan (adoption plan section 4.5): the
// options each profile gives axe, the reasons a profile must carry, and judgeScan.
import { describe, expect, it } from 'vitest';
import { ALLOWLIST_FILE, type AllowEntry, type AxeViolation } from './a11y-allowlist.ts';
import {
  EXTRA_RULES,
  PROFILES,
  WCAG_TAGS,
  axeRunOptions,
  dialogNameProblems,
  judgeScan,
  requiredRules,
  type AxeRun,
  type DialogLocator,
  type DialogScope,
  type ProfileName,
} from './a11y-rules.ts';

function violation(id: string): AxeViolation {
  return {
    id,
    impact: 'serious',
    help: `${id} help`,
    nodes: [{ target: ['.card p'], failureSummary: 'Fix this' }],
  };
}

/** A result in which `ran` passed and `violations` failed. */
function run(ran: readonly string[], violations: readonly AxeViolation[] = []): AxeRun {
  return {
    passes: ran.map((id) => ({ id })),
    violations,
    incomplete: [],
    inapplicable: [],
  };
}

const entry = (overrides: Partial<AllowEntry> = {}): AllowEntry => ({
  rule: 'color-contrast',
  where: ['player slate screen'],
  reason: 'The owner chooses the new grey.',
  added: '2026-11-29',
  ...overrides,
});

describe('the profiles of the shared rule set', () => {
  it('every rule a profile disables is named by its axe id and carries its reason', () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      for (const [rule, reason] of Object.entries(profile.disabled as Record<string, string>)) {
        expect(rule, `${name}: ${rule}`).toMatch(/^[a-z0-9-]+$/);
        expect(reason.trim().length, `${name}: ${rule} needs its reason`).toBeGreaterThan(40);
      }
    }
  });

  it('the portal runs the whole set: WCAG 2.2 A and AA and every extra rule', () => {
    expect(axeRunOptions('portal')).toEqual({
      runOnly: { type: 'tag', values: [...WCAG_TAGS] },
      rules: Object.fromEntries(EXTRA_RULES.map((rule) => [rule, { enabled: true }])),
    });
  });

  it('the player leaves out the landmark rules, by turning them off, and keeps the rest', () => {
    expect(axeRunOptions('player')).toEqual({
      runOnly: { type: 'tag', values: [...WCAG_TAGS] },
      rules: {
        'aria-dialog-name': { enabled: true },
        region: { enabled: false },
        'landmark-one-main': { enabled: false },
      },
    });
    expect(requiredRules('player')).toEqual(['aria-dialog-name']);
  });
});

describe('judgeScan', () => {
  const all = (profile: ProfileName) => requiredRules(profile);

  it('passes a scan that ran its rules and broke none', () => {
    expect(judgeScan(run(all('portal')), 'dashboard', [], 'portal')).toEqual({
      ruleProblems: [],
      incomplete: [],
      allowed: [],
      report: [],
    });
  });

  it('fails a scan in which an extra rule of its profile did not run', () => {
    const verdict = judgeScan(run(['region']), 'dashboard', [], 'portal');
    expect(verdict.ruleProblems).toEqual([
      "axe did not run landmark-one-main: check that the scan passes axeRunOptions('portal') from scripts/lib/a11y-rules.ts to axe",
      "axe did not run aria-dialog-name: check that the scan passes axeRunOptions('portal') from scripts/lib/a11y-rules.ts to axe",
    ]);
  });

  it('fails a scan in which a rule its profile disables ran anyway', () => {
    const verdict = judgeScan(
      run([...all('player'), 'region']),
      'player slate screen',
      [],
      'player',
    );
    expect(verdict.ruleProblems).toEqual([
      "axe ran region, which the player profile disables: check that the scan passes axeRunOptions('player') from scripts/lib/a11y-rules.ts to axe",
    ]);
  });

  it('fails every violation no entry covers, and an entry the scan no longer breaks', () => {
    const verdict = judgeScan(
      run(all('player'), [violation('color-contrast')]),
      'player slate screen',
      [entry({ rule: 'image-alt' })],
      'player',
    );
    expect(verdict.report).toEqual([
      'color-contrast (serious): color-contrast help\n    .card p — Fix this',
      `${ALLOWLIST_FILE} lists "player slate screen" for image-alt, which this scan no longer breaks: remove "player slate screen" from that entry (and the entry, once it covers no scan)`,
    ]);
  });

  it('lets an entry for this scan and rule through, and says so', () => {
    const verdict = judgeScan(
      run(all('player'), [violation('color-contrast')]),
      'player slate screen',
      [entry()],
      'player',
    );
    expect(verdict.report).toEqual([]);
    expect(verdict.allowed).toEqual([
      'player slate screen: color-contrast, listed on 2026-11-29: The owner chooses the new grey.',
    ]);
  });

  it('lists the rules axe could not decide with the first node of each, without failing (RES-52)', () => {
    const verdict = judgeScan(
      {
        ...run(all('portal')),
        incomplete: [
          { id: 'color-contrast', nodes: [{ target: ['.tx-glass'] }, { target: ['h1'] }] },
        ],
      },
      'dashboard',
      [],
      'portal',
    );
    expect(verdict.incomplete).toEqual(['color-contrast ×2 (.tx-glass)']);
    expect(verdict.report).toEqual([]);
  });
});

/** A page with `named` dialogs that have a name and `unnamed` that have none. */
function pageWith(named: number, unnamed: number): DialogScope {
  const locator = (count: number): DialogLocator => ({
    or: (other) => locator(count + countOf.get(other)!),
    count: () => Promise.resolve(count),
  });
  const countOf = new WeakMap<DialogLocator, number>();
  const make = (count: number): DialogLocator => {
    const made = locator(count);
    countOf.set(made, count);
    return made;
  };
  // getByRole('dialog') is every dialog, with a name option only the named ones; alertdialog has none.
  return {
    getByRole: (role, options) =>
      make(role === 'alertdialog' ? 0 : options?.name === undefined ? named + unnamed : named),
  };
}

describe('dialogNameProblems (FCU-05, step 40): one check for the e2e and the component scans', () => {
  it('passes when every open dialog has a name, or none is open and none is expected', async () => {
    expect(await dialogNameProblems(pageWith(2, 0), 'push dialog (dark)', true)).toEqual([]);
    expect(await dialogNameProblems(pageWith(0, 0), 'dashboard', false)).toEqual([]);
  });

  it('fails a dialog with no name, naming the scan and what gives a dialog one', async () => {
    const problems = await dialogNameProblems(pageWith(1, 2), 'invite dialog (light)', true);
    expect(problems).toEqual([
      'invite dialog (light): 2 open dialog(s) have no accessible name: give Dialog (apps/portal/src/ui/Dialog.tsx) its title, which it wires through aria-labelledby, or give any other dialog an aria-label or aria-labelledby (ModalSurface requires one)',
    ]);
  });

  it('fails a scan that says a dialog is open when none is', async () => {
    const problems = await dialogNameProblems(pageWith(0, 0), 'push dialog (dark)', true);
    expect(problems).toEqual([
      'push dialog (dark) says a dialog is open, but no element with the dialog role is: open it before the scan, or drop { dialogOpen: true } if the scan has none',
    ]);
  });
});
