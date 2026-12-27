import { expect } from 'vitest';
import { commands } from 'vitest/browser';
import indexHtml from '../index.html?raw';

// The accessibility scan of the phone page's tests (CMS-209). The scan runs in Node through the
// browser command axeScan of tests/support/component-axe.ts, with the rule set, the allow-list and
// the verdict of every other scan (scripts/lib/a11y-rules.ts). This file only calls it, as
// apps/portal/src/a11y.test-support.ts does for the portal: this page imports only the contracts
// and the domain.

/** What of the command's answer (ComponentScanVerdict) is judged here. */
interface ScanVerdict {
  readonly allowlistProblems: readonly string[];
  readonly ruleProblems: readonly string[];
  readonly incomplete: readonly string[];
  readonly report: readonly string[];
  readonly reportMessage: string;
}

declare module 'vitest/browser' {
  interface BrowserCommands {
    axeScan: (name: string) => Promise<ScanVerdict>;
    emulateColorScheme: (scheme: 'light' | 'dark' | null) => Promise<void>;
  }
}

/** Gives the test's frame the language and the title of index.html, which the scan judges. */
export function usePageDocument(): void {
  document.documentElement.lang = /<html\s[^>]*\blang="([^"]*)"/.exec(indexHtml)?.[1] ?? '';
  document.title = /<title>([^<]*)<\/title>/.exec(indexHtml)?.[1] ?? '';
}

/**
 * Scans the frame as it is now, as the scan `component: <name>`, and fails on every violation at
 * any impact. What axe could not decide is printed, not failed, as in every other scan. No entry of
 * tests/a11y-allowlist.json names a scan of this page: the check for a stale entry
 * (apps/portal/src/shellScreens.a11y.test.tsx) does not know these names.
 */
export async function expectAccessible(name: string): Promise<void> {
  const verdict = await commands.axeScan(name);
  expect(verdict.allowlistProblems, 'tests/a11y-allowlist.json is not valid').toEqual([]);
  expect(verdict.ruleProblems, `the rules of ${name} were not applied as set`).toEqual([]);
  if (verdict.incomplete.length > 0) {
    console.log(`axe could not decide on ${name}: ${verdict.incomplete.join(', ')}`);
  }
  expect(verdict.report, verdict.reportMessage).toEqual([]);
}
