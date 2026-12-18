/**
 * Frontend review round 2 (docs/reviews/2026-11-17-frontend-round-2): the findings fixed after
 * that round, checked in a real browser. The portal cases run against the real API; a request is
 * held or failed with Playwright interception to produce the orderings the review traced. The
 * player screens and the app renderer are drawn from their own sources at the sizes the review
 * measured.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import type * as AppRenderModule from '@tinnox/app-render';
import { buildSync } from 'esbuild';
import { decodePng } from '../support/png.ts';
import { expectAccessible } from './support/a11y.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { EXAMPLE_CALLS, SCREEN_NAMES, Screens, type ScreenCall } from './support/player-screens.ts';
import { createAppInPortal, openScreenPage } from './support/portal.ts';
import { API_URL, PORTAL_URL, repoRoot } from './support/stack.ts';
import { openPlayerPage, type StacklessModule } from './support/stackless-player.ts';

const runId = randomUUID().slice(0, 8);

/**
 * Holds the next request matching `url` and `method` until `release` (sends it on, or with
 * `answerNow` delivers the answer the server gave when it was held) or `fail` (aborts it). Later matching requests pass through. The route stays registered until the held
 * request is settled: removing it earlier lets Playwright send the held request on by itself.
 */
async function hold(
  page: Page,
  url: string | RegExp,
  method: string,
  { answerNow = false }: { readonly answerNow?: boolean } = {},
): Promise<{ held: Promise<Route>; release: () => Promise<void>; fail: () => Promise<void> }> {
  let resolveHeld!: (route: Route) => void;
  const held = new Promise<Route>((resolve) => (resolveHeld = resolve));
  let taken = false;
  let settle: () => void = () => undefined;
  let answer: Awaited<ReturnType<Route['fetch']>> | null = null;
  await page.route(url, async (route) => {
    if (taken || route.request().method() !== method) return route.fallback();
    taken = true;
    // answerNow: the server answers at once and the answer is delivered late, so it is the
    // state from before anything the test does meanwhile (a stale read).
    if (answerNow) answer = await route.fetch();
    resolveHeld(route);
    // Keep this handler pending until the test settles the route.
    await new Promise<void>((resolve) => (settle = resolve));
  });
  const finish = async (action: (route: Route) => Promise<void>): Promise<void> => {
    const route = await held;
    await action(route);
    settle();
    await page.unroute(url);
  };
  return {
    held,
    release: () =>
      finish((route) => (answer === null ? route.continue() : route.fulfill({ response: answer }))),
    fail: () => finish((route) => route.abort('failed')),
  };
}

/* ------------------------------------------------------------------------- portal */

test.describe('portal', () => {
  test.describe.configure({ mode: 'serial' });
  let operator: OperatorSession;

  test.beforeAll(async ({ browser }) => {
    operator = await operatorSession(browser, 'operator');
  });
  test.afterAll(async () => {
    await operator.context.close();
  });

  test('FCX-03: a save that is still running when its tab comes back keeps the form read-only', async () => {
    const page = operator.page;
    const { id } = await operator.api.createDisplay({
      name: `E2E round 2 canvas ${runId}`,
      canvas: { width: 1920, height: 1080 },
    });
    await openScreenPage(page, id, 'canvas');
    const width = page.getByTestId('screen-detail-canvas-width');
    await width.fill('1280');
    const patch = await hold(page, `${PORTAL_URL}/api/displays/${id}`, 'PATCH');
    await page.getByTestId('screen-detail-canvas-save').click();
    await patch.held;

    // Away and back while the save is pending: the form is still the one that is saving.
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await expect(width).toHaveValue('1280');
    await expect(width).not.toBeEditable();
    await expect(page.getByTestId('screen-detail-canvas-save')).toHaveAttribute(
      'aria-busy',
      'true',
    );

    await patch.release();
    await expect(width).toBeEditable();
    await expect(width).toHaveValue('1280');
    await expect(page.getByTestId('screen-detail-unsaved')).toHaveCount(0);
    const response = await operator.context.request.get(`${PORTAL_URL}/api/displays/${id}`);
    const stored = (await response.json()) as { canvas: { width: number } };
    expect(stored.canvas.width).toBe(1280);
  });

  test('FCX-04: leaving while a save is pending asks first, and a failed save keeps the draft', async () => {
    const page = operator.page;
    const name = `E2E round 2 clock ${runId}`;
    const appId = await createAppInPortal(page, 'clock', name);
    const field = page.getByTestId('app-editor').getByLabel('Name', { exact: true });
    await field.fill(`${name} renamed`);
    const patch = await hold(page, `${PORTAL_URL}/api/apps/${appId}`, 'PATCH');
    await page.getByTestId('app-editor-save').click();
    await patch.held;

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Playlists' })
      .click();
    const leave = page.getByTestId('leave-dialog');
    await expect(leave).toBeVisible();
    await expect(leave).toContainText('still being saved');
    await leave.getByRole('button', { name: 'Stay on this page' }).click();
    await expect(page).toHaveURL(new RegExp(`/apps/${appId}$`));

    await patch.fail();
    await expect(page.getByTestId('app-editor-save-state')).toHaveAttribute('data-dirty', 'true');
    await expect(field).toHaveValue(`${name} renamed`);
  });

  test('FCX-05: a screen read that started before a save cannot put the old name back', async () => {
    const page = operator.page;
    const before = `E2E round 2 lobby ${runId}`;
    const after = `E2E round 2 reception ${runId}`;
    const { id } = await operator.api.createDisplay({
      name: before,
      canvas: { width: 1920, height: 1080 },
    });
    await openScreenPage(page, id, 'pairing');

    // Pairing reads the screen again; that read is held until the rename has been saved.
    const pairing = (await (
      await fetch(`${API_URL}/player/pairing`, { method: 'POST' })
    ).json()) as {
      code: string;
    };
    const read = await hold(page, `${PORTAL_URL}/api/displays/${id}`, 'GET', { answerNow: true });
    await page.getByTestId('screen-detail-pairing-code').fill(pairing.code);
    await page.getByTestId('screen-detail-pair').click();
    await read.held;

    await page.getByTestId('screen-detail-name').fill(after);
    await page.getByTestId('screen-detail-details-save').click();
    await expect(page.getByRole('heading', { level: 1, name: after })).toBeVisible();

    await read.release();
    // Give the stale answer time to arrive and be (wrongly) applied.
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1, name: after })).toBeVisible();
    await expect(page.getByTestId('screen-detail-name')).toHaveValue(after);
  });

  test('FCU-03: a long screen name cut short in the page title can be read with the pointer', async () => {
    const page = operator.page;
    const name = `${'W'.repeat(100)}${runId}`;
    const { id } = await operator.api.createDisplay({
      name,
      canvas: { width: 1920, height: 1080 },
    });
    await openScreenPage(page, id);
    await expect(page.getByRole('heading', { level: 1 })).toHaveAttribute('title', name);
  });

  // FCU-04 as changed by CMS-110: under a 560 px container the tabs keep one row that scrolls in
  // its own strip. What FCU-04 asked for still holds: the strip shows its scrollbar, the page
  // itself never scrolls sideways, and the selected tab is in view, here a later one the strip
  // has to scroll to.
  test('FCU-04: at 390 px the screen settings tabs keep one row that scrolls in its own strip, its scrollbar shown', async () => {
    const page = operator.page;
    const { id } = await operator.api.createDisplay({
      name: `E2E round 2 narrow ${runId}`,
      canvas: { width: 1920, height: 1080 },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await openScreenPage(page, id, 'alerts');
      await expect(page.getByRole('tab', { name: 'Alerts' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const list = page.getByRole('tablist', { name: 'Screen settings' });
      const measure = () =>
        list.evaluate((el) => {
          const tops = new Set(
            [...el.querySelectorAll('[role="tab"]')].map((tab) =>
              Math.round(tab.getBoundingClientRect().top),
            ),
          );
          let scroller: Element | null = el;
          while (scroller !== null && getComputedStyle(scroller).overflowX !== 'auto') {
            scroller = scroller.parentElement;
          }
          const selected = el.querySelector('[role="tab"][aria-selected="true"]');
          const box = selected?.getBoundingClientRect();
          const strip = scroller?.getBoundingClientRect();
          return {
            rows: tops.size,
            scrollbar: scroller === null ? 'none' : getComputedStyle(scroller).scrollbarWidth,
            scrolls: scroller !== null && scroller.scrollWidth > scroller.clientWidth,
            scrolled: scroller?.scrollLeft ?? 0,
            // The body is the page's width: the root's clientWidth also counts the gutter the
            // page keeps for its scrollbar (base.css: scrollbar-gutter: stable).
            pageScrolls:
              document.documentElement.scrollWidth > document.body.getBoundingClientRect().width,
            selectedInView:
              box !== undefined &&
              strip !== undefined &&
              box.left >= strip.left - 1 &&
              box.right <= strip.right + 1,
          };
        });
      // Polled: the strip scrolls to the selected tab once it is drawn.
      await expect
        .poll(async () => (await measure()).selectedInView, {
          message: 'Alerts is inside the strip',
        })
        .toBe(true);
      const strip = await measure();
      expect(strip.rows).toBe(1);
      expect(strip.scrolls, 'seven tabs are wider than a 390 px phone').toBe(true);
      expect(strip.scrolled, 'the strip has scrolled along to Alerts').toBeGreaterThan(0);
      expect(strip.scrollbar).not.toBe('none');
      expect(strip.pageScrolls).toBe(false);
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
    }
  });

  test('FCU-05: the wordmark is inside a landmark', async () => {
    const page = operator.page;
    await page.goto(`${PORTAL_URL}/`);
    const inLandmark = await page
      .locator('.tx-sidebar .tx-wordmark__name')
      .evaluate(
        (el) =>
          el.closest(
            'aside, nav, main, header, footer, [role="region"], [role="complementary"]',
          ) !== null,
      );
    expect(inLandmark).toBe(true);
  });

  test('FCU-06: Tab stays inside an open dialog', async () => {
    const page = operator.page;
    await page.goto(`${PORTAL_URL}/media`);
    await page.getByTestId('media-library-add').click();
    const dialog = page.getByTestId('media-library-add-dialog');
    await expect(dialog).toBeVisible();
    for (const key of [...Array<string>(15).fill('Tab'), ...Array<string>(15).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      const inside = await page.evaluate(
        () => document.activeElement?.closest('dialog[open]') !== null,
      );
      expect(inside, `focus after ${key}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

/** Shows `call` with the player's own Screens on a page of openPlayerPage; returns screenProblems(). */
function showOnPlayerPage(page: Page, call: ScreenCall): Promise<string[]> {
  return page.evaluate((shown) => {
    const {
      Screens: PlayerScreens,
      showScreen,
      screenProblems,
    } = (globalThis as unknown as { Stackless: StacklessModule }).Stackless;
    const root = document.getElementById('screen');
    if (root === null) throw new Error('index.html has no #screen');
    showScreen(new PlayerScreens(root), shown);
    return screenProblems();
  }, call);
}

/** A small LED wall at the signal's top-left, which the pairing corner must fit (CMS-86). */
const SMALLEST_WALL = { width: 192, height: 96 } as const;

/** One 128×128 cabinet at the signal's top-left, the MCTRL300 bench's (MC-B). */
const BENCH_CABINET = { width: 128, height: 128 } as const;

/*
 * Player screens and the app renderer: drawn from their sources, no stack needed. Run alone with
 *   npx playwright test -c tests/playwright.layout.config.ts
 */
test.describe('player and app renderer', () => {
  // The review's own cases, drawn by the player's own Screens in its own page (no copy of its
  // markup); 17-rendering-properties.spec.ts checks the same at generated sizes and texts.
  test('FCU-01: player information screens keep a 120-letter name and the pairing code on screen', async ({
    page,
  }) => {
    await openPlayerPage(page);
    const name = 'W'.repeat(120);
    const calls: readonly ScreenCall[] = [
      { screen: 'slate', displayName: name, detail: 'Nothing is scheduled.' },
      { screen: 'revoked', displayName: name },
      { screen: 'pairing', code: 'ABCDEFGH', secondsLeft: 581, note: null },
    ];
    for (const [width, height] of [
      [1920, 1080],
      [1280, 384],
      [390, 844],
      [192, 96],
      [3840, 2160],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const call of calls) {
        const problems = await page.evaluate((shown) => {
          const {
            Screens: PlayerScreens,
            showScreen,
            screenProblems,
          } = (globalThis as unknown as { Stackless: StacklessModule }).Stackless;
          const root = document.getElementById('screen');
          if (root === null) throw new Error('index.html has no #screen');
          showScreen(new PlayerScreens(root), shown);
          return screenProblems();
        }, call);
        expect(problems, `${call.screen} at ${String(width)}×${String(height)}`).toEqual([]);
      }
    }
  });

  // CMS-86: a sending box shows only a wall-sized region of the signal, usually from its
  // top-left, so the pairing page also draws the code small there with the signal size under it
  // (MC-05 in docs/hardware-test-mctrl300-round-1.md). The bench signal is 1440×900; 768×448 is
  // the LED area of that bench case. 'W' is the widest letter of PAIRING_CODE_ALPHABET.
  test('CMS-86: the pairing corner fits a 192×96 wall at the top-left and repeats the centred code', async ({
    page,
  }) => {
    await openPlayerPage(page);
    for (const [width, height] of [
      [1440, 900],
      [768, 448],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const code of ['WWWWWWWW', 'ABCDEFGH']) {
        const label = `${code} at ${String(width)}×${String(height)}`;
        const problems = await showOnPlayerPage(page, {
          screen: 'pairing',
          code,
          secondsLeft: 581,
          note: null,
        });
        expect(problems, label).toEqual([]);
        // The e2e helpers match 'pairing-code' strictly: the corner must not add a second one.
        await expect(page.getByTestId('pairing-code'), label).toHaveCount(1);
        const corner = page.getByTestId('pairing-corner');
        await expect(corner, label).toBeVisible();
        const box = await corner.boundingBox();
        expect(box, label).not.toBeNull();
        if (box === null) continue;
        expect(box.x, `${label}: corner left`).toBeGreaterThanOrEqual(0);
        expect(box.y, `${label}: corner top`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${label}: corner right`).toBeLessThanOrEqual(
          SMALLEST_WALL.width,
        );
        expect(box.y + box.height, `${label}: corner bottom`).toBeLessThanOrEqual(
          SMALLEST_WALL.height,
        );
        await expect(page.getByTestId('pairing-corner-code'), label).toHaveText(
          (await page.getByTestId('pairing-code').textContent()) ?? '',
        );
        await expect(page.getByTestId('pairing-signal-size'), label).toHaveText(
          `${String(width)} \u00d7 ${String(height)}`,
        );
      }
    }
  });

  // Any level above black lights the LEDs around the wall's content, so the pairing page is
  // #000 where nothing is drawn; the other screens keep their background.
  test('CMS-86: the pairing page is true black outside its text, and only the pairing page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPlayerPage(page);
    expect(
      await showOnPlayerPage(page, {
        screen: 'pairing',
        code: 'WWWWWWWW',
        secondsLeft: 581,
        note: null,
      }),
    ).toEqual([]);
    expect(
      await page.locator('#screen').evaluate((root) => getComputedStyle(root).backgroundColor),
    ).toBe('rgb(0, 0, 0)');
    const box = await page.getByTestId('pairing-corner').boundingBox();
    expect(box).not.toBeNull();
    if (box === null) return;
    // Points of the 768×448 wall at the top-left: in the corner's own padding, just right of the
    // corner, above the card and left of it. None may lie on text (checked first, so a moved
    // layout fails here rather than as a wrong colour).
    const points: readonly (readonly [number, number])[] = [
      [1, 1],
      [Math.ceil(box.x + box.width) + 2, 10],
      [300, 10],
      [760, 40],
      [10, 200],
      [20, 440],
    ];
    const onText = await page.evaluate((sampled) => {
      const root = document.getElementById('screen');
      if (root === null) throw new Error('index.html has no #screen');
      const rects: DOMRect[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        rects.push(...range.getClientRects());
      }
      return sampled.filter(([x, y]) =>
        rects.some(
          (r) => x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2,
        ),
      );
    }, points);
    expect(onText, 'sampled points that lie on text').toEqual([]);
    const png = decodePng(await page.screenshot({ scale: 'css' }));
    for (const [x, y] of points) {
      expect(png.pixel(x, y), `pixel at ${String(x)},${String(y)}`).toEqual([0, 0, 0]);
    }

    expect(
      await showOnPlayerPage(page, {
        screen: 'slate',
        displayName: 'Reception lobby',
        detail: 'Waiting for content',
      }),
    ).toEqual([]);
    await expect(page.locator('#screen .pairing-corner')).toHaveCount(0);
    expect(
      await page.locator('#screen').evaluate((root) => getComputedStyle(root).backgroundColor),
    ).toBe('rgb(0, 0, 0)');
    expect(decodePng(await page.screenshot({ scale: 'css' })).pixel(300, 10)).toEqual([0, 0, 0]);
  });

  // Below 480×320 the window cannot hold a wall and the card apart, and the centred code is in
  // view anyway: styles.css does not draw the corner.
  test('CMS-86: a window too small for a wall and the card apart draws no pairing corner', async ({
    page,
  }) => {
    await openPlayerPage(page);
    for (const [width, height] of [
      [192, 96],
      [390, 300],
    ] as const) {
      const label = `${String(width)}×${String(height)}`;
      await page.setViewportSize({ width, height });
      const problems = await showOnPlayerPage(page, {
        screen: 'pairing',
        code: 'WWWWWWWW',
        secondsLeft: 581,
        note: null,
      });
      expect(problems, label).toEqual([]);
      await expect(page.getByTestId('pairing-corner'), label).toBeHidden();
      await expect(page.getByTestId('pairing-code'), label).toBeVisible();
    }
  });

  // From 480×320 up the corner is drawn, and a card taller than the window starts at its top:
  // styles.css starts the card below the corner, so the two never overlap.
  test('CMS-86: a pairing card taller than a small window starts below the pairing corner', async ({
    page,
  }) => {
    await openPlayerPage(page);
    for (const [width, height] of [
      [480, 320],
      [480, 400],
    ] as const) {
      const label = `${String(width)}×${String(height)}`;
      await page.setViewportSize({ width, height });
      const problems = await showOnPlayerPage(page, {
        screen: 'pairing',
        code: 'WWWWWWWW',
        secondsLeft: 581,
        note: 'W'.repeat(300),
      });
      expect(problems, label).toEqual([]);
      await expect(page.getByTestId('pairing-corner'), label).toBeVisible();
    }
  });

  // MC-B: on the bench's LED cabinet (the top-left 128×128 of a 1440×900 signal) nothing of the
  // centred unregistered page was visible. The page draws "Unregistered" small at the top-left
  // with the signal size under it, the way of the pairing corner, and keeps its centred card.
  test('MC-B: the unregistered corner fits a 128×128 cabinet at the top-left, beside the unchanged page', async ({
    page,
  }) => {
    await openPlayerPage(page);
    for (const [width, height] of [
      [1440, 900],
      [768, 448],
    ] as const) {
      const label = `${String(width)}×${String(height)}`;
      await page.setViewportSize({ width, height });
      const problems = await showOnPlayerPage(page, {
        screen: 'revoked',
        displayName: 'W'.repeat(120),
      });
      expect(problems, label).toEqual([]);
      await expect(page.getByTestId('revoked-title'), label).toBeVisible();
      await expect(page.getByTestId('reset-player'), label).toBeVisible();
      const corner = page.getByTestId('revoked-corner');
      await expect(corner, label).toBeVisible();
      const box = await corner.boundingBox();
      expect(box, label).not.toBeNull();
      if (box === null) continue;
      expect(box.x, `${label}: corner left`).toBeGreaterThanOrEqual(0);
      expect(box.y, `${label}: corner top`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${label}: corner right`).toBeLessThanOrEqual(BENCH_CABINET.width);
      expect(box.y + box.height, `${label}: corner bottom`).toBeLessThanOrEqual(
        BENCH_CABINET.height,
      );
      await expect(page.getByTestId('revoked-corner-text'), label).toHaveText('Unregistered');
      await expect(page.getByTestId('revoked-signal-size'), label).toHaveText(
        `${String(width)} \u00d7 ${String(height)}`,
      );
      expect(
        await page.locator('#screen').evaluate((root) => getComputedStyle(root).backgroundColor),
        label,
      ).toBe('rgb(0, 0, 0)');
    }
  });

  // As for the pairing corner: below 480×320 the card is in view anyway, and no corner is drawn.
  test('MC-B: a window too small for a wall and the card apart draws no unregistered corner', async ({
    page,
  }) => {
    await openPlayerPage(page);
    for (const [width, height] of [
      [192, 96],
      [390, 300],
    ] as const) {
      const label = `${String(width)}×${String(height)}`;
      await page.setViewportSize({ width, height });
      const problems = await showOnPlayerPage(page, {
        screen: 'revoked',
        displayName: 'Reception lobby',
      });
      expect(problems, label).toEqual([]);
      await expect(page.getByTestId('revoked-corner'), label).toBeHidden();
      await expect(page.getByTestId('revoked-title'), label).toBeVisible();
    }
  });

  test('FCU-02: app text with an unbroken token is shown whole, also as a still ticker', async ({
    browser,
  }) => {
    const bundle = buildSync({
      entryPoints: [join(repoRoot, 'packages', 'app-render', 'src', 'index.ts')],
      bundle: true,
      format: 'iife',
      globalName: 'AppRender',
      write: false,
      logLevel: 'silent',
    }).outputFiles[0]?.text;
    expect(bundle).toBeDefined();
    const colours = { textColour: '#ffffff', backgroundColour: '#102030' };
    const contents = {
      text: {
        type: 'text',
        settings: {
          ...colours,
          heading: 'H'.repeat(60),
          body: `Visit us online at\nhttps://cdn.example.com/${'a'.repeat(237)}`,
        },
      },
      qr: {
        type: 'qr',
        settings: { ...colours, content: 'https://example.com/', caption: 'C'.repeat(80) },
      },
      ticker: {
        type: 'ticker',
        settings: { ...colours, text: `NOW SHOWING —${'S'.repeat(287)}`, speed: 'medium' },
      },
    };
    const page = await browser.newPage({ viewport: { width: 3900, height: 2200 } });
    await page.setContent('<!doctype html><body style="margin:0"></body>');
    await page.addScriptTag({ content: bundle ?? '' });
    for (const [width, height] of [
      [1920, 1080],
      [1280, 384],
      [1080, 1920],
      [3840, 2160],
    ] as const) {
      for (const [label, content] of Object.entries(contents)) {
        const cut = await page.evaluate(
          async ({ content, width, height }) => {
            document.body.replaceChildren();
            const frame = document.createElement('div');
            frame.style.cssText = `position:relative;width:${String(width)}px;height:${String(height)}px`;
            document.body.append(frame);
            const { renderApp } = (window as unknown as { AppRender: typeof AppRenderModule })
              .AppRender;
            const view = renderApp(content as never, {
              now: () => Date.UTC(2026, 10, 16, 3),
              timeZone: 'Australia/Melbourne',
              reducedMotion: true,
            });
            frame.append(view.element);
            await view.ready;
            const box = view.element.getBoundingClientRect();
            let lines = 0;
            const walker = document.createTreeWalker(view.element, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const rect of range.getClientRects()) {
                if (
                  rect.left < box.left - 1 ||
                  rect.right > box.right + 1 ||
                  rect.top < box.top - 1 ||
                  rect.bottom > box.bottom + 1
                )
                  lines += 1;
              }
            }
            view.dispose();
            return lines;
          },
          { content, width, height },
        );
        expect(cut, `${label} at ${String(width)}×${String(height)}: lines cut`).toBe(0);
      }
    }
    await page.close();
  });

  // Adoption plan section 4.5, item 4: each information screen, drawn by the player's own code
  // in the player's own index.html and stylesheet, passes the axe scan of the portal's pages
  // with the player profile (scripts/lib/a11y-rules.ts: the landmark rules are off there, with
  // the reason). No service runs: the page is served from its files by request interception
  // (support/stackless-player.ts).
  test.describe('information screens pass the axe scan, player profile', () => {
    test('scans every screen of the player: each public method of Screens but hide()', () => {
      const methods = Object.getOwnPropertyNames(Screens.prototype).filter(
        (name) => name !== 'constructor' && name !== 'hide',
      );
      expect([...SCREEN_NAMES].sort()).toEqual(methods.sort());
    });

    for (const name of SCREEN_NAMES) {
      // The page fixture: @axe-core/playwright refuses a page of browser.newPage().
      test(`the ${name} screen`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        await openPlayerPage(page);
        await page.evaluate((call) => {
          const { Screens: PlayerScreens, showScreen } = (
            globalThis as unknown as { Stackless: StacklessModule }
          ).Stackless;
          const root = document.getElementById('screen');
          if (root === null) throw new Error('index.html has no #screen');
          showScreen(new PlayerScreens(root), call);
        }, EXAMPLE_CALLS[name]);
        await expect(page.locator('#screen .card')).toBeVisible();
        await expectAccessible(page, `player ${name} screen`, { profile: 'player' });
      });
    }
  });
});
