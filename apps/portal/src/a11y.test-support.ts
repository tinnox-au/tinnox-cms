import { expect } from 'vitest';
import { commands } from 'vitest/browser';
import indexHtml from '../index.html?raw';

/**
 * The accessibility scan of a component test (adoption plan section 4.5, item 3). The scan runs
 * in Node through the browser commands of tests/support/component-axe.ts (vitest.config.ts), with
 * the rule set, allow-list and verdict of the e2e scans (scripts/lib/a11y-rules.ts); this file
 * only calls them, since the portal imports nothing from scripts/ or tests/.
 */

/** What the axeScan command returns (ComponentScanVerdict in tests/support/component-axe.ts). */
interface ScanVerdict {
  /** The scan's full name, `component: <name>`, as an allow-list entry names it. */
  readonly where: string;
  readonly allowlistProblems: readonly string[];
  readonly dialogProblems: readonly string[];
  readonly ruleProblems: readonly string[];
  readonly incomplete: readonly string[];
  readonly allowed: readonly string[];
  readonly report: readonly string[];
  readonly reportMessage: string;
}

declare module 'vitest/browser' {
  interface BrowserCommands {
    axeScan: (name: string, options?: { dialogOpen?: boolean }) => Promise<ScanVerdict>;
    axeUnscannedEntries: (names: string[]) => Promise<string[]>;
    emulateColorScheme: (scheme: 'light' | 'dark' | null) => Promise<void>;
    emulateForcedColors: (forced: 'active' | null) => Promise<void>;
  }
}

// The test frame is Vitest's page, not the portal's index.html, so the document rules
// (html-has-lang, html-lang-valid, document-title) would judge Vitest's markup. The frame takes
// the language and title the portal's own index.html declares, so they judge those; a screen
// that sets its own title (useDocumentTitle) replaces it, as it does in the app.
const PORTAL_LANG = /<html\s[^>]*\blang="([^"]*)"/.exec(indexHtml)?.[1] ?? '';
const PORTAL_TITLE = /<title>([^<]*)<\/title>/.exec(indexHtml)?.[1] ?? '';

/** Gives the frame the portal document's language and title; call it before rendering. */
export function usePortalDocument(): void {
  document.documentElement.lang = PORTAL_LANG;
  document.title = PORTAL_TITLE;
}

/**
 * Scans the test frame as it is now, as the scan `component: <name>`, and fails on every
 * violation at any impact unless tests/a11y-allowlist.json lists that rule for that scan.
 * Results axe could not decide are printed, not failed, as in e2e. Every open dialog must also
 * have an accessible name (no entry excuses that), and `{ dialogOpen: true }` fails the scan
 * when none is open, as in e2e.
 * Component scans are made in shellScreens.a11y.test.tsx, dialogs.a11y.test.tsx and
 * pages.a11y.test.tsx: the check in the first that every `component:` entry of the allow-list
 * names a scan reads all three tables (SCANS there, DIALOG_SCANS in dialogScans.test-support.tsx,
 * PAGE_SCANS in pageScans.test-support.tsx). A scan in another file adds its names to that check
 * first. All three run at the frame's width, which `expectPhoneWidth` measures.
 */
export async function expectAccessible(
  name: string,
  options: { readonly dialogOpen?: boolean } = {},
): Promise<void> {
  const verdict = await commands.axeScan(
    name,
    options.dialogOpen === true ? { dialogOpen: true } : {},
  );
  expect(verdict.dialogProblems, `the dialogs of ${verdict.where}`).toEqual([]);
  expect(verdict.allowlistProblems, 'tests/a11y-allowlist.json is not valid').toEqual([]);
  expect(verdict.ruleProblems, `the rules of ${verdict.where} were not applied as set`).toEqual([]);
  if (verdict.incomplete.length > 0) {
    console.log(
      `axe could not decide ${String(verdict.incomplete.length)} rule(s) on ${verdict.where}: ${verdict.incomplete.join(', ')}`,
    );
  }
  for (const line of verdict.allowed) console.log(`allowed by tests/a11y-allowlist.json: ${line}`);
  expect(verdict.report, verdict.reportMessage).toEqual([]);
}

/**
 * The width of the test frame, in CSS pixels, as the browser reports it now: the width every
 * component scan is made at. Vitest's browser mode sets it (its source says 414 px; nothing in
 * vitest.config.ts overrides it), and it is measured here, not assumed, so a Vitest upgrade
 * that changes it fails `expectPhoneWidth` instead of silently scanning another width.
 */
export function frameWidth(): number {
  return window.innerWidth;
}

/** The widest frame that counts as a phone: wider than the widest phones, narrower than a tablet. */
export const PHONE_MAX_WIDTH = 480;

/** Fails unless the test frame is a phone width: the component scans claim to be made at one. */
export function expectPhoneWidth(): void {
  expect(
    frameWidth(),
    `the component scans run in a ${String(frameWidth())} px frame, no longer a phone width (at most ${String(PHONE_MAX_WIDTH)} px): set the viewport in vitest.config.ts, and say in tests/README.md which width each suite scans`,
  ).toBeLessThanOrEqual(PHONE_MAX_WIDTH);
}

/** Shows the test frame in a colour scheme; null returns to the browser's own. */
export function emulateColorScheme(scheme: 'light' | 'dark' | null): Promise<void> {
  return commands.emulateColorScheme(scheme);
}

/** Shows the test frame in forced colours (Windows contrast themes); null returns to the browser's own. */
export function emulateForcedColors(forced: 'active' | null): Promise<void> {
  return commands.emulateForcedColors(forced);
}

/**
 * The allow-list entries for a component scan whose name is none of `names`; `names` must be
 * every component scan's (see expectAccessible).
 */
export function unscannedComponentEntries(names: readonly string[]): Promise<string[]> {
  return commands.axeUnscannedEntries([...names]);
}
