import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  ALLOWLIST_FILE,
  SCAN_ANNOTATION,
  allowlistProblems,
  parseAllowlist,
} from '../../../scripts/lib/a11y-allowlist.ts';
import {
  axeRunOptions,
  dialogNameProblems,
  judgeScan,
  reportMessage,
  type ProfileName,
} from '../../../scripts/lib/a11y-rules.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Runs axe on the page as it is now, with the rule set of scripts/lib/a11y-rules.ts (WCAG 2.2
 * A and AA plus the landmark and dialog-name rules; the profile says which of them apply), and
 * fails on every violation of every rule it runs, at any impact, unless tests/a11y-allowlist.json
 * lists that rule for this scan (`where`, exactly as the entry names it). An entry that names
 * this scan for a rule it no longer breaks fails too, so a fixed finding leaves the list. Every
 * open dialog must also have an accessible name, which no allow-list entry excuses. Results axe
 * could not decide (`incomplete`, such as contrast over an image or a gradient) need a person to
 * look; they do not fail the scan but are counted in its output and its report annotations, so a
 * growing number shows. An automated check finds a share of what a screen reader user meets, not
 * all of it; the listening pass stays a manual step.
 */
export async function expectAccessible(
  page: Page,
  where: string,
  options: ScanOptions = {},
): Promise<void> {
  const profile = options.profile ?? 'portal';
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
  const result = await new AxeBuilder({ page }).options(axeRunOptions(profile)).analyze();
  const verdict = judgeScan(result, where, entries, profile);

  expect(verdict.ruleProblems, `the rules of ${where} were not applied as set`).toEqual([]);

  if (verdict.incomplete.length > 0) {
    test.info().annotations.push({
      type: 'axe-incomplete',
      description: `${where}: ${verdict.incomplete.join(', ')}`,
    });
    console.log(
      `axe could not decide ${String(verdict.incomplete.length)} rule(s) on ${where}: ${verdict.incomplete.join(', ')}`,
    );
  }
  for (const description of verdict.allowed) {
    test.info().annotations.push({ type: 'axe-allowed', description });
  }
  expect(verdict.report, reportMessage(where)).toEqual([]);

  await expectDialogNames(page, where, options.dialogOpen === true);
}

export interface ScanOptions {
  /**
   * The scan has a dialog open: fail when the dialog-name check finds none, so a dialog that
   * stops counting as one (a lost role, a closed element) cannot pass by being skipped.
   */
  dialogOpen?: boolean;
  /**
   * Which rules of the set apply (PROFILES in scripts/lib/a11y-rules.ts): 'portal', the
   * default, runs them all; 'player' leaves out the landmark rules for the player's
   * information screens, each with its reason there.
   */
  profile?: ProfileName;
}

/**
 * Every open dialog has an accessible name (FCU-05). The check is `dialogNameProblems`
 * (scripts/lib/a11y-rules.ts), the one the component scans run too (apps/portal/src/
 * a11y.test-support.ts), so a dialog is judged the same in both.
 */
async function expectDialogNames(page: Page, where: string, dialogOpen: boolean): Promise<void> {
  expect(await dialogNameProblems(page, where, dialogOpen), 'a dialog scan').toEqual([]);
}
