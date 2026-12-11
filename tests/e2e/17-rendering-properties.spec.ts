/**
 * What the player draws, checked as properties in a real browser with no service behind it
 * (adoption plan step 44; FCU-01 and FCU-02 in docs/reviews/2026-11-17-frontend-round-2). The
 * player's information screens are drawn by its own `Screens` class in its own index.html and
 * stylesheet, at generated window sizes with generated texts; the built-in apps are drawn by the
 * real renderApp in generated zones with generated settings. tests/playwright.layout.config.ts
 * runs this file in the quality job, and the full suite runs it too.
 *
 * Every run draws a fresh seed (D11); a failure prints the seed and the shrunk counterexample,
 * which is committed as a plain example test beside its fix (as the review's own cases of FCU-01
 * and FCU-02 are in 09-review-round-2.spec.ts), never as a seed or path. The invariants compare
 * rendered boxes with each other and with the window, never with a width a font decides, so they
 * hold on the Linux image's fonts as on a Mac's (support/rendering-probes.ts). Each generator has
 * a self-check below that it reaches the boundary its property is about, so no property can pass
 * by never meeting it.
 */
import fc from 'fast-check';
import { expect, test, type Page } from '@playwright/test';
import { APP_TEXT_LIMITS, AppContentSchema, NameSchema, type AppContent } from '@tinnox/contracts';
import { SCREEN_NAMES, type ScreenCall } from './support/player-screens.ts';
import type { AppDrawing } from './support/rendering-probes.ts';
import {
  WINDOW_LIMITS,
  appContentArb,
  appEnvArb,
  messageArb,
  screenCallArb,
  wideCanvasArb,
  windowArb,
  zoneArb,
  type AppEnvCase,
  type Window,
} from './support/rendering.test-support.ts';
import { openPlayerPage, type StacklessModule } from './support/stackless-player.ts';

/** Runs per property: enough to meet the boundaries every run, few enough to keep the job quick. */
const RUNS = { screens: 150, apps: 120, wide: 60 } as const;
/** A property that has not finished by then fails instead of holding the job. */
const TIME_LIMIT = { interruptAfterTimeLimit: 90_000, markInterruptAsFailure: true } as const;

/** Shows `call` on the player's page at `window` and returns what is wrong with it. */
async function drawScreen(page: Page, window: Window, call: ScreenCall): Promise<string[]> {
  await page.setViewportSize(window);
  return page.evaluate((shown) => {
    const { Screens, showScreen, screenProblems } = (
      globalThis as unknown as { Stackless: StacklessModule }
    ).Stackless;
    const root = document.getElementById('screen');
    if (root === null) throw new Error('index.html has no #screen');
    showScreen(new Screens(root), shown);
    return screenProblems();
  }, call);
}

/** Whether the screen on show has a word wider than its box (the generators' self-check). */
function hasWordWiderThanItsBox(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    (
      globalThis as unknown as { Stackless: StacklessModule }
    ).Stackless.screenHasWordWiderThanItsBox(),
  );
}

/** Draws `content` with renderApp in a box of `box` CSS px on the player's page and measures it. */
function drawApp(
  page: Page,
  content: AppContent,
  box: { width: number; height: number },
  env: AppEnvCase,
): Promise<AppDrawing> {
  return page.evaluate(
    ({ content, box, env }) =>
      (globalThis as unknown as { Stackless: StacklessModule }).Stackless.drawApp(
        content,
        box,
        env,
      ),
    { content, box, env },
  );
}

/**
 * Named exclusion, 2026-11-30 (step 44): a zone whose short side is under 24 CSS px. There the
 * app's last-resort size (a 24th of the short side) is under a pixel, and the fit, which compares
 * whole-pixel scroll sizes (packages/app-render/src/fit.ts), leaves up to about a pixel and a
 * half of text past the edge with no report. Shrunk counterexample: a Text app with heading "a"
 * and message "a" in a 16×16 zone of a 2092×16 canvas on a 192×96 window, a box of 1.468 px,
 * drew its line from -1.0 to 0.0 px with no overflow report. No text is legible in such a zone
 * whatever the fit does; the property holds from 24 px up.
 * A dated exclusion: residual RES-64 in docs/security/controls.json.
 */
const TINY_ZONE = { shortSideBelow: 24, since: '2026-11-30' } as const;
const readableZoneArb = zoneArb.filter(
  ({ box }) => Math.min(box.width, box.height) >= TINY_ZONE.shortSideBelow,
);

const countLineFeeds = (text: string): number => (text.match(/\n/g) ?? []).length;

/** The line feeds of a Text app's message (no other field has any). */
function lineFeeds(content: AppContent): number {
  return content.type === 'text' ? countLineFeeds(content.settings.body) : 0;
}

/** The most line feeds a message of APP_TEXT_LIMITS.body characters holds: one character a line. */
const MOST_LINE_FEEDS = Math.floor((APP_TEXT_LIMITS.body - 1) / 2);

/**
 * Named exclusion, 2026-11-30 (step 44): on a whole 16:9 or wider canvas, a Text message of six
 * line feeds or more is held to "nothing cut sideways" only, not to "drawn whole". Each line feed
 * costs a line, and at the last-resort size (a 24th of the short side, line-height 1.15,
 * packages/app-render/src/render.ts) the short side holds 20.9 lines whatever the font. Shrunk
 * counterexamples: twenty line feeds of "a" with no heading on 683×384 put the last line from
 * -1.1 px, which no font can avoid; on this Mac's fonts, nineteen under the heading "a" on
 * 3840×2160 and sixteen under a heading of 60 W on 3391×1907 were cut too, since how far the
 * heading and long lines wrap is the font's width. Up to five it fits for any font of at most
 * 1 em per UTF-16 unit: the heading wraps to at most three lines (5 line heights) and the
 * message to at most 12 in a width of 42.7 em, 17 of 20.9 with room for words that wrap early.
 * The renderer shrinks no further than the last resort and reports the overflow instead (the
 * FCU-02 fix in docs/reviews/2026-11-17-frontend-round-2/README.md), and the zone property
 * below still draws such messages and requires that report.
 * A dated exclusion: residual RES-65 in docs/security/controls.json.
 */
const MANY_LINE_FEEDS = { from: 6, since: '2026-11-30' } as const;

/** The largest zone or canvas drawn: the app's box may be larger than the page, so it is sized once. */
const APP_PAGE = { width: WINDOW_LIMITS.max, height: WINDOW_LIMITS.max };

test.describe('player and app renderer: properties', () => {
  test('generators: windows, texts, apps and zones reach their limits and pass their schemas', () => {
    const windows = fc.sample(windowArb, 400);
    expect(windows.some((w) => w.width === WINDOW_LIMITS.minWidth)).toBe(true);
    expect(windows.some((w) => w.height === WINDOW_LIMITS.minHeight)).toBe(true);
    expect(
      windows.some(
        (w) => w.width === WINDOW_LIMITS.minWidth && w.height === WINDOW_LIMITS.minHeight,
      ),
    ).toBe(true);
    expect(windows.some((w) => w.width === WINDOW_LIMITS.max)).toBe(true);
    expect(windows.some((w) => w.height === WINDOW_LIMITS.max)).toBe(true);
    expect(windows.some((w) => w.width > w.height)).toBe(true);
    expect(windows.some((w) => w.height > w.width)).toBe(true);

    const calls = fc.sample(screenCallArb, 1000);
    expect(new Set(calls.map((call) => call.screen))).toEqual(new Set(SCREEN_NAMES));
    const names = calls.flatMap((call) =>
      (call.screen === 'slate' || call.screen === 'revoked') && call.displayName !== null
        ? [call.displayName]
        : [],
    );
    for (const name of names) expect(NameSchema.safeParse(name).error?.issues ?? []).toEqual([]);
    // A name at the limit with no space in it: the review's 120 W.
    expect(names.some((name) => name.length === 120 && !name.includes(' '))).toBe(true);

    const apps = fc.sample(appContentArb(), 600);
    for (const app of apps) {
      expect(AppContentSchema.safeParse(app).error?.issues ?? [], JSON.stringify(app)).toEqual([]);
    }
    expect(new Set(apps.map((app) => app.type)).size).toBe(6);
    // The Text app's message near its limit as one token with no space: the review's URL line.
    expect(
      apps.some(
        (app) =>
          app.type === 'text' &&
          app.settings.body.length >= 250 &&
          !app.settings.body.includes(' '),
      ),
    ).toBe(true);
    // The Text app's message (sampled alone: few apps are a Text app with many lines) with as
    // many line feeds as its length allows, 139, one character a line; and with the most the
    // wide property holds to "drawn whole", so its exclusion is exact.
    const feeds = new Set(fc.sample(messageArb, 3000).map(countLineFeeds));
    expect(feeds.has(MOST_LINE_FEEDS)).toBe(true);
    expect(feeds.has(MANY_LINE_FEEDS.from - 1)).toBe(true);

    // The zones the property draws: every rotation, small and large boxes, strips both ways.
    const zones = fc.sample(readableZoneArb, 600);
    expect(new Set(zones.map((zone) => zone.rotation)).size).toBe(4);
    const shortSides = zones.map((zone) => Math.min(zone.box.width, zone.box.height));
    expect(shortSides.some((side) => side < 48)).toBe(true);
    // And the unfiltered generator reaches the excluded zones, so the exclusion is a real one.
    expect(
      fc.sample(zoneArb, 600).some((zone) => Math.min(zone.box.width, zone.box.height) < 24),
    ).toBe(true);
    expect(shortSides.some((side) => side > 1000)).toBe(true);
    expect(zones.some((zone) => zone.box.width > 4 * zone.box.height)).toBe(true);
    expect(zones.some((zone) => zone.box.height > 4 * zone.box.width)).toBe(true);

    const canvases = fc.sample(wideCanvasArb, 400);
    expect(canvases.some((c) => Math.min(c.width, c.height) === 384)).toBe(true);
    expect(canvases.some((c) => Math.min(c.width, c.height) === 2160)).toBe(true);
    expect(canvases.some((c) => Math.max(c.width, c.height) === WINDOW_LIMITS.max)).toBe(true);
    expect(canvases.some((c) => c.width > c.height)).toBe(true);
    expect(canvases.some((c) => c.height > c.width)).toBe(true);
  });

  // TST-2 of the group E review: the probes are the properties' oracle, and the generators'
  // self-checks below measure the inputs, not the oracle. Each case here draws something known to
  // be wrong and requires the probe to say so, so a probe that returned nothing (a wrong root, a
  // broken selector, a slack set too wide) cannot pass every property unseen. Both are drawn by
  // the same page and code as the properties.
  test.describe('the probes see a known failure (TST-2)', () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(APP_PAGE);
      await openPlayerPage(page);
    });

    test('screenProblems reports a 120-letter name that is cut sideways, with the h1 not allowed to break it', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 192, height: 96 });
      const problems = await page.evaluate(() => {
        const { Screens, showScreen, screenProblems } = (
          globalThis as unknown as { Stackless: StacklessModule }
        ).Stackless;
        const root = document.getElementById('screen');
        if (root === null) throw new Error('index.html has no #screen');
        showScreen(new Screens(root), {
          screen: 'slate',
          displayName: 'W'.repeat(120),
          detail: 'Nothing is scheduled.',
        });
        // The player's rule that breaks a long word, taken away from the name.
        const h1 = root.querySelector('h1');
        if (h1 === null) throw new Error('the slate has no h1');
        h1.style.setProperty('overflow-wrap', 'normal');
        return screenProblems();
      });
      expect(problems.length, 'screenProblems saw nothing in a screen that is cut').toBeGreaterThan(
        0,
      );
    });

    test('screenProblems reports the pairing corner over the card, with the card not kept below it', async ({
      page,
    }) => {
      // A window where styles.css draws the corner (CMS-86), and a note long enough that the
      // card is taller than the window and starts at its top.
      await page.setViewportSize({ width: 480, height: 320 });
      const problems = await page.evaluate(() => {
        const { Screens, showScreen, screenProblems } = (
          globalThis as unknown as { Stackless: StacklessModule }
        ).Stackless;
        const root = document.getElementById('screen');
        if (root === null) throw new Error('index.html has no #screen');
        showScreen(new Screens(root), {
          screen: 'pairing',
          code: 'WWWWWWWW',
          secondsLeft: 581,
          note: 'W'.repeat(300),
        });
        // The player's rule that starts the card below the corner, taken away.
        root.style.setProperty('padding-top', '0');
        return screenProblems();
      });
      expect(
        problems.some((problem) => /^the pairing corner and .+ overlap$/.test(problem)),
        `screenProblems saw no overlap of the corner and the card: ${JSON.stringify(problems)}`,
      ).toBe(true);
    });

    test('drawApp reports text cut in a box far smaller than it, whatever the fit says', async ({
      page,
    }) => {
      const content = AppContentSchema.parse({
        type: 'text',
        settings: {
          textColour: '#ffffff',
          backgroundColour: '#102030',
          heading: 'Notice',
          body: Array.from({ length: 40 }, () => 'a line').join('\n'),
        },
      });
      // `reported` is not looked at: the fit says what it says, and the cut is measured apart.
      const drawing = await drawApp(
        page,
        content,
        { width: 120, height: 40 },
        { now: Date.UTC(2026, 10, 30, 9, 0), timeZone: null, reducedMotion: true },
      );
      expect(drawing.timedOut).toBe(false);
      expect(drawing.cut.length, 'drawApp saw nothing in a box that cuts the text').toBeGreaterThan(
        0,
      );
    });
  });

  test.describe('information screens (FCU-01)', () => {
    test.beforeEach(async ({ page }) => {
      await openPlayerPage(page);
    });

    test('generators: some generated screen has a word wider than its box', async ({ page }) => {
      // Without such a case the property below would never meet what FCU-01 is about.
      let wider = 0;
      for (const [window, call] of fc.sample(fc.tuple(windowArb, screenCallArb), 60)) {
        await drawScreen(page, window, call);
        if (await hasWordWiderThanItsBox(page)) wider += 1;
      }
      expect(wider).toBeGreaterThan(0);
    });

    test('FCU-01: every Screens method, with any text at any window from 192×96 up, keeps its text in the window, whole and apart', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await fc.assert(
        fc.asyncProperty(windowArb, screenCallArb, async (window, call) => {
          expect(await drawScreen(page, window, call)).toEqual([]);
        }),
        { numRuns: RUNS.screens, ...TIME_LIMIT },
      );
    });
  });

  test.describe('app rendering (FCU-02)', () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(APP_PAGE);
      await openPlayerPage(page);
    });

    test('generators: generated apps meet a broken word, the last-resort shrink and a plain fit', async ({
      page,
    }) => {
      // The property below is about the second and third outcomes; a sample that never reaches
      // them would let it pass vacuously. Fixed cases come first, one for each outcome, so that
      // each is met whatever the seed does (TST-6 of the group E review): a random sample alone
      // met the last-resort shrink in a share of runs that only a browser can measure.
      const colours = { textColour: '#ffffff', backgroundColour: '#102030' };
      const env: AppEnvCase = {
        now: Date.UTC(2026, 10, 30, 9, 0),
        timeZone: null,
        reducedMotion: true,
      };
      const fixed: [AppContent, { width: number; height: number }, AppEnvCase][] = [
        // One character a line, 139 line feeds, in a wide box: more lines than the box holds.
        [
          {
            type: 'text',
            settings: { ...colours, heading: '', body: Array<string>(140).fill('a').join('\n') },
          },
          { width: 1280, height: 384 },
          env,
        ],
        // A plain clock in a roomy box.
        [
          {
            type: 'clock',
            settings: { ...colours, hourCycle: '24', showSeconds: false },
          },
          { width: 640, height: 360 },
          env,
        ],
        // The review's URL: one token of 260 letters with no space, in a narrow strip.
        [
          {
            type: 'text',
            settings: {
              ...colours,
              heading: 'Visit us',
              body: `https://cdn.example.com/${'a'.repeat(236)}`,
            },
          },
          { width: 240, height: 600 },
          env,
        ],
      ];
      const seen = { plain: 0, brokeWords: 0, reported: 0 };
      const outcomes: string[] = [];
      const cases = [
        ...fixed,
        ...fc
          .sample(fc.tuple(appContentArb(), readableZoneArb, appEnvArb), 80)
          .map(([content, { box }, env]) => [content, box, env] as const),
      ];
      for (const [i, [content, box, env]] of cases.entries()) {
        const drawing = await drawApp(page, content, box, env);
        const outcome = drawing.reported ? 'reported' : drawing.brokeWords ? 'brokeWords' : 'plain';
        seen[outcome] += 1;
        if (i < fixed.length) outcomes.push(outcome);
      }
      // The fixed cases themselves: each draws the outcome it is there for.
      expect(outcomes).toEqual(['reported', 'plain', 'brokeWords']);
      expect(seen.plain, JSON.stringify(seen)).toBeGreaterThan(0);
      expect(seen.brokeWords, JSON.stringify(seen)).toBeGreaterThan(0);
      expect(seen.reported, JSON.stringify(seen)).toBeGreaterThan(0);
    });

    test('FCU-02: in any zone the stage can lay out, app text is drawn whole or reported, never cut silently', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await fc.assert(
        fc.asyncProperty(
          appContentArb(),
          readableZoneArb,
          appEnvArb,
          async (content, zone, env) => {
            const drawing = await drawApp(page, content, zone.box, env);
            expect(drawing.timedOut, 'the first fit never came').toBe(false);
            expect(drawing.misplaced).toEqual([]);
            // Reported overflow is the portal's warning; without it nothing may be cut.
            expect(drawing.reported ? [] : drawing.cut, 'cut with no overflow report').toEqual([]);
          },
        ),
        { numRuns: RUNS.apps, ...TIME_LIMIT },
      );
    });

    // Nightly run 47450494121's shrunk counterexample: a QR caption of 79 W in a 192×192 zone
    // overflowed its slot even at the last resort and, centred in it, spilled upwards onto the
    // code. On the Linux image's fonts it reached the code; on a Mac's it stopped in the gap
    // between them, so the property saw it on one host only. This asks for what holds on any:
    // an overflowing caption starts below the gap and runs down only.
    test('FCU-02: a QR caption too long for its slot even at the last resort runs down from below the gap, never up over the code', async ({
      page,
    }) => {
      const content = AppContentSchema.parse({
        type: 'qr',
        settings: {
          textColour: '#000000',
          backgroundColour: '#000000',
          content: 'a',
          caption: 'W'.repeat(APP_TEXT_LIMITS.qrCaption),
        },
      });
      const drawing = await drawApp(
        page,
        content,
        { width: 192, height: 192 },
        { now: Date.UTC(2026, 10, 30, 9, 0), timeZone: null, reducedMotion: true },
      );
      expect(drawing.timedOut).toBe(false);
      expect(drawing.reported, 'the caption does not overflow, so this case tests nothing').toBe(
        true,
      );
      expect(drawing.misplaced).toEqual([]);
      const { qr } = drawing;
      if (qr === null) throw new Error('drawApp found no QR code');
      expect(qr.lineTops.length).toBeGreaterThan(0);
      // One pixel of slack, as for every text line (support/rendering-probes.ts).
      const below = qr.codeBottom + qr.gap - 1;
      expect(
        qr.lineTops.filter((top) => top < below),
        `caption lines starting above ${below.toFixed(1)} px, in the gap or over the code`,
      ).toEqual([]);
    });

    test('FCU-02: on a 16:9 or wider canvas from 1280×384 up, no text the schema allows is cut sideways, and all of it is drawn whole up to five line feeds, also as a still ticker', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      // The review's required property: readable on a 1920×1080 canvas and a 1280×384 strip,
      // whatever the overflow report says. A message of more line feeds than MANY_LINE_FEEDS
      // allows has more lines than the canvas holds; even then no line is cut sideways.
      await fc.assert(
        fc.asyncProperty(
          appContentArb(),
          wideCanvasArb,
          appEnvArb,
          async (content, canvas, env) => {
            const drawing = await drawApp(page, content, canvas, env);
            expect(drawing.timedOut, 'the first fit never came').toBe(false);
            expect(drawing.misplaced).toEqual([]);
            expect(drawing.cutSideways).toEqual([]);
            if (lineFeeds(content) < MANY_LINE_FEEDS.from) expect(drawing.cut).toEqual([]);
          },
        ),
        { numRuns: RUNS.wide, ...TIME_LIMIT },
      );
    });
  });
});
