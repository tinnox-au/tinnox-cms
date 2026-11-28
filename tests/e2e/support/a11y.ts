import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  ALLOWLIST_FILE,
  SCAN_ANNOTATION,
  allowlistProblems,
  describeViolation,
  parseAllowlist,
  splitViolations,
} from '../../../scripts/lib/a11y-allowlist.ts';

/** WCAG 2.2 A and AA, the level the portal aims at (docs/portal-v2/design-system.md). */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Best-practice rules outside the WCAG tags, so enabled by id (adoption plan section 4.5,
 * FCU-05): all visible content sits inside a landmark, a page has one `main`, and every
 * dialog has an accessible name. axe's `aria-dialog-name` matches only `role="dialog"` and
 * `role="alertdialog"` (axe-core 4.14), never a native `<dialog>`, which is what the portal's
 * dialogs are; expectAccessible checks those names itself (see expectDialogNames).
 */
const EXTRA_RULES = ['region', 'landmark-one-main', 'aria-dialog-name'];

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Runs axe on the page as it is now and fails on every violation of every rule it runs, at
 * any impact, unless tests/a11y-allowlist.json lists that rule for this scan (`where`, exactly
 * as the entry names it). An entry that names this scan for a rule it no longer breaks fails
 * too, so a fixed finding leaves the list. Every open dialog must also have an accessible name,
 * which no allow-list entry excuses. Results axe could not decide (`incomplete`, such as
 * contrast over an image or a gradient) need a person to look; they do not fail the scan but
 * are counted in its output and its report annotations, so a growing number shows. An automated
 * check finds a share of what a screen reader user meets, not all of it; the listening pass
 * stays a manual step.
 */
export async function expectAccessible(
  page: Page,
  where: string,
  options: ScanOptions = {},
): Promise<void> {
  // Recorded first, so npm run check:test-results can fail an allow-list entry naming a scan
  // that no longer exists (unscannedEntries in scripts/lib/a11y-allowlist.ts).
  test.info().annotations.push({ type: SCAN_ANNOTATION, description: where });
  // Read per scan, so a list edited during a local run is the list applied.
  const entries = parseAllowlist(
    JSON.parse(readFileSync(join(repoRoot, ALLOWLIST_FILE), 'utf8')) as unknown,
  );
  const problems = allowlistProblems(entries, new Date().toISOString().slice(0, 10));
  expect(problems, `${ALLOWLIST_FILE} is not valid`).toEqual([]);

  // Measure the settled page: a dialog or menu that is still fading in has blended colours.
  // Only short entrance animations are waited for, not long or endless ones (a ticker
  // preview, a busy spinner).
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => {
      const end = animation.effect?.getComputedTiming().endTime;
      return animation.playState !== 'running' || typeof end !== 'number' || end > 2_000;
    }),
  );
  const result = await new AxeBuilder({ page })
    .options({
      runOnly: { type: 'tag', values: WCAG_TAGS },
      rules: Object.fromEntries(EXTRA_RULES.map((rule) => [rule, { enabled: true }])),
    })
    .analyze();

  // axe reports every rule it ran under one of these four; a rule in none of them did not run.
  // This proves the rules are switched on, not that they matched anything: a rule with nothing
  // to check is "inapplicable". Dialog names are proved separately (expectDialogNames).
  const ran = new Set(
    [...result.passes, ...result.violations, ...result.incomplete, ...result.inapplicable].map(
      (rule) => rule.id,
    ),
  );
  expect(
    EXTRA_RULES.filter((rule) => !ran.has(rule)),
    'axe did not run these rules: check how expectAccessible enables them by id',
  ).toEqual([]);

  if (result.incomplete.length > 0) {
    // The first node of each rule, so someone looking into a growing count knows where to start.
    const summary = result.incomplete.map(
      (rule) =>
        `${rule.id} ×${String(rule.nodes.length)} (${rule.nodes[0]?.target.map(String).join(' ') ?? ''})`,
    );
    test.info().annotations.push({
      type: 'axe-incomplete',
      description: `${where}: ${summary.join(', ')}`,
    });
    console.log(
      `axe could not decide ${String(result.incomplete.length)} rule(s) on ${where}: ${summary.join(', ')}`,
    );
  }

  const split = splitViolations(result.violations, where, entries);
  for (const { violation, entry } of split.allowed) {
    test.info().annotations.push({
      type: 'axe-allowed',
      description: `${where}: ${violation.id}, listed on ${entry.added}: ${entry.reason}`,
    });
  }
  const report = [
    ...split.blocking.map(describeViolation),
    ...split.unused.map(
      (entry) =>
        `${ALLOWLIST_FILE} lists "${where}" for ${entry.rule}, which this scan no longer breaks: remove "${where}" from that entry (and the entry, once it covers no scan)`,
    ),
  ];
  expect(
    report,
    `accessibility problems on ${where}: fix each one, or, when a fix needs the owner's decision, list its rule and this scan in ${ALLOWLIST_FILE} with a reason and today's date`,
  ).toEqual([]);

  await expectDialogNames(page, where, options.dialogOpen === true);
}

export interface ScanOptions {
  /**
   * The scan has a dialog open: fail when the dialog-name check finds none, so a dialog that
   * stops counting as one (a lost role, a closed element) cannot pass by being skipped.
   */
  dialogOpen?: boolean;
}

/**
 * Every open dialog has an accessible name (FCU-05). Playwright's role query finds a native
 * `<dialog>` as well as an element with an ARIA dialog role, and its name computation follows
 * `aria-labelledby`, so this covers what axe's `aria-dialog-name` cannot see.
 */
async function expectDialogNames(page: Page, where: string, dialogOpen: boolean): Promise<void> {
  const dialogs = await page.getByRole('dialog').or(page.getByRole('alertdialog')).all();
  for (const dialog of dialogs) {
    await expect(
      dialog,
      `${where}: an open dialog has no accessible name: give Dialog (apps/portal/src/ui/Dialog.tsx) its title, which it wires through aria-labelledby, or give any other dialog an aria-label or aria-labelledby`,
    ).toHaveAccessibleName(/\S/);
  }
  if (dialogOpen) {
    expect(
      dialogs.length,
      `${where} says a dialog is open, but no element with the dialog role is: open it before the scan, or drop { dialogOpen: true } if the scan has none`,
    ).toBeGreaterThan(0);
  }
}
