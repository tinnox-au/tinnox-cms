// The accessibility scan of the Vitest component project (adoption plan section 4.5, item 3):
// browser commands that vitest.config.ts gives the component project. They run in Node, beside
// the Playwright page the project's Chromium runs in, so the scan in a component test uses the
// same rule set, allow-list and verdict as the e2e scans (scripts/lib/a11y-rules.ts) without
// the portal importing anything from scripts/ or tests/. The portal side is
// apps/portal/src/a11y.test-support.ts.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {} from '@vitest/browser-playwright';
import axeCore from 'axe-core';
import type { BrowserCommand } from 'vitest/node';
import {
  ALLOWLIST_FILE,
  COMPONENT_SCAN_PREFIX,
  allowlistProblems,
  parseAllowlist,
  unscannedEntries,
} from '../../scripts/lib/a11y-allowlist.ts';
import {
  axeRunOptions,
  dialogNameProblems,
  judgeScan,
  reportMessage,
  type AxeRun,
  type ScanVerdict,
} from '../../scripts/lib/a11y-rules.ts';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readEntries() {
  // Read per scan, so a list edited during a watch run is the list applied.
  return parseAllowlist(
    JSON.parse(readFileSync(join(repoRoot, ALLOWLIST_FILE), 'utf8')) as unknown,
  );
}

/** What axeScan returns to the test: the scan's full name, the allow-list's problems, the verdict. */
export interface ComponentScanVerdict extends ScanVerdict {
  where: string;
  allowlistProblems: string[];
  /** The dialog-name check (dialogNameProblems): no allow-list entry excuses a line of it. */
  dialogProblems: string[];
  reportMessage: string;
}

/** What a component scan may say about the screen it scans (ScanOptions of the e2e helper). */
export interface ComponentScanOptions {
  /** A dialog is open: the scan fails when the dialog-name check finds none. */
  dialogOpen?: boolean;
}

/** A component scan's full name: COMPONENT_SCAN_PREFIX keeps its allow-list entries out of e2e's. */
const scanName = (name: string): string => `${COMPONENT_SCAN_PREFIX}${name}`;

/** How often one scan is made again because the page moved while axe ran, before it fails. */
const MAX_SCANS = 5;

/** The two listener methods the scan uses, typed here because this file has no DOM library. */
interface FrameEvents {
  addEventListener(type: string, listener: () => void, capture: boolean): void;
  removeEventListener(type: string, listener: () => void, capture: boolean): void;
}

/**
 * Scans the test's frame as it is now with the portal profile and judges the result. The scan is
 * named `component: <name>`, the name its allow-list entries use. axe runs in the frame: its
 * source is added there once, as @axe-core/playwright adds it to a page.
 */
const axeScan: BrowserCommand<[name: string, options?: ComponentScanOptions]> = async (
  context,
  name,
  options,
) => {
  const where = scanName(name);
  const entries = readEntries();
  const frame = await context.frame();
  if (!(await frame.evaluate(() => 'axe' in globalThis))) {
    await frame.addScriptTag({ content: axeCore.source });
  }
  // Measure the settled page, as the e2e helper does: only short entrance animations are waited
  // for, not endless ones (a busy spinner). The frame is typed without the DOM library here
  // (the root tsconfig compiles this file), hence the casts.
  // Settling and scanning are two steps, and the page can move between them: a list answers, a
  // button stops being disabled, and axe then measures its label part-way through the colour
  // transition, which reads as a contrast failure on one run in several (the media details page
  // in dark, pull request 67). So the scan listens for a transition or animation that starts
  // while axe runs, and such a scan is made again on the page as it then settles.
  let result: AxeRun | undefined;
  for (let scan = 1; result === undefined; scan += 1) {
    await frame.waitForFunction(() => {
      const doc = (globalThis as unknown as { document: { getAnimations(): FrameAnimation[] } })
        .document;
      return doc.getAnimations().every((animation) => {
        const end = animation.effect?.getComputedTiming().endTime;
        return animation.playState !== 'running' || typeof end !== 'number' || end > 2_000;
      });
    });
    const run = await frame.evaluate(async (options) => {
      const page = globalThis as unknown as {
        axe: { run(context: string, o: unknown): Promise<AxeRun> };
        document: FrameEvents;
      };
      let moved = false;
      const note = (): void => {
        moved = true;
      };
      page.document.addEventListener('transitionrun', note, true);
      page.document.addEventListener('animationstart', note, true);
      try {
        // The whole document: the landmark rules judge the page, not one container.
        const result = await page.axe.run('html', options);
        return { result, moved };
      } finally {
        page.document.removeEventListener('transitionrun', note, true);
        page.document.removeEventListener('animationstart', note, true);
      }
    }, axeRunOptions('portal'));
    if (!run.moved) result = run.result;
    else if (scan === MAX_SCANS) {
      throw new Error(
        `${where}: the page was still changing during each of ${String(MAX_SCANS)} scans (a transition or animation started while axe ran), so no scan measured a settled page. Wait in the test for the state the scan is about before calling expectAccessible.`,
      );
    }
  }
  // Only the verdict goes back to the test, not axe's whole result.
  return {
    where,
    allowlistProblems: allowlistProblems(entries, new Date().toISOString().slice(0, 10)),
    // The same check the e2e scans make: axe cannot see a native <dialog>'s name (EXTRA_RULES).
    dialogProblems: await dialogNameProblems(frame, where, options?.dialogOpen === true),
    reportMessage: reportMessage(where),
    ...judgeScan(result, where, entries, 'portal'),
  } satisfies ComponentScanVerdict;
};

/**
 * The entries for a component scan whose name is not one of `names`, the test's table of scans
 * (given without the prefix): a typo or a renamed scan, which would excuse nothing.
 */
const axeUnscannedEntries: BrowserCommand<[names: string[]]> = (_context, names) =>
  unscannedEntries(readEntries(), new Set(names.map(scanName)), 'component');

/**
 * Shows the frame in a light or dark colour scheme, as the e2e scans emulate it; null returns
 * to the browser's own. The setting belongs to the page all test files share, so a test that
 * sets it puts it back.
 */
const emulateColorScheme: BrowserCommand<[scheme: 'light' | 'dark' | null]> = async (
  context,
  scheme,
) => {
  await context.page.emulateMedia({ colorScheme: scheme });
};

interface FrameAnimation {
  playState: string;
  effect: { getComputedTiming(): { endTime?: number | string } } | null;
}

export const componentAxeCommands = { axeScan, axeUnscannedEntries, emulateColorScheme };
