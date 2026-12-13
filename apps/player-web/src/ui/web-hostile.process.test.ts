// A hostile page in the player's frame, in a real Chromium (CMS-18;
// docs/portal-v2/stage-c-web-pages.md, section 3.1 and threats W1, W3, W9 and W14).
//
// The top page is served by a real supervisor process, so it has the player's origin and the
// supervisor's own response headers. It builds its frame with the player's own code: this test
// compiles src/ui/web-frame.ts alone and serves it beside a small harness page. The framed pages
// are the fixtures of tests/fixtures/web-pages/, served on another origin by their own server.
// One test for each control of section 3.1; each fails when its control is taken out
// (docs/security/mutations.json).
//
// What this cannot show: the fixtures are http pages on loopback, where a customer's page is an
// https page on a public address. So Chromium's own rule against a public page reaching loopback
// or private addresses is not in play here, and the supervisor's refusals are tested with
// nothing in front of them. `frame-src https:` is tested with the page's real policy, which
// refuses these http fixtures: that is the test.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { LOCAL_REQUEST_HEADER } from '@tinnox/player-state';
import { STATE_RESET_ROUTE, STATE_ROUTES } from '@tinnox/player-state/state-routes';
import { contractRegistration } from '@tinnox/player-state/testing';
import { WEB_ROUTES } from '@tinnox/player-state/web-routes';
import { chromium, type Browser, type BrowserContext, type Frame, type Page } from 'playwright';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  freePort,
  makeSupervisorHome,
  type SupervisorHome,
  type SupervisorProcess,
} from '../platform/supervisor-process.test-support.ts';
import { WEB_FRAME_WITHHELD } from './web-frame.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const FIXTURES = `${REPO}tests/fixtures/web-pages/serve.mjs`;

/** The harness: the player's frame code, a box for the frame, and one call to mount a page. */
const HARNESS_JS = `import { createWebFrame } from './web-frame.js';
const box = document.getElementById('box');
box.style.position = 'fixed';
box.style.left = '0';
box.style.top = '0';
box.style.width = '800px';
box.style.height = '450px';
box.style.overflow = 'hidden';
window.mountFrame = (url, width) => {
  const frame = createWebFrame(url, width);
  box.replaceChildren(frame.element);
  frame.fit({ width: box.clientWidth, height: box.clientHeight });
  return Promise.race([
    frame.loaded.then(() => 'loaded'),
    new Promise((resolve) => setTimeout(() => resolve('no load event'), 4000)),
  ]);
};
window.harnessReady = true;
`;
const pageHtml = (head: string): string =>
  `<!doctype html><html><head>${head}<title>player</title></head><body><div id="box"></div><button id="own">a control of the player</button><script type="module" src="/harness.js"></script></body></html>`;

let fixtures: ChildProcess;
let fixtureOrigin = '';
let fixtureLog = '';
let home: SupervisorHome;
let supervisor: SupervisorProcess;
let browser: Browser;
let context: BrowserContext | null = null;

interface Logged {
  readonly type: string;
  readonly path?: string;
  readonly referer?: string | null;
  readonly secFetchDest?: string | null;
  readonly body?: { test?: string; mode?: string; status?: string; detail?: string };
}
const fixtureLines = (): Logged[] =>
  fixtureLog
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Logged);
const journal = (): Record<string, unknown>[] =>
  supervisor
    .journal()
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);

async function until(done: () => boolean, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

beforeAll(async () => {
  const fixturePort = await freePort();
  fixtures = spawn(
    process.execPath,
    [FIXTURES, '--port', String(fixturePort), '--port2', '0', '--host', '127.0.0.1'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  fixtures.stdout?.setEncoding('utf8');
  fixtures.stdout?.on('data', (chunk: string) => {
    fixtureLog += chunk;
  });
  let banner = '';
  fixtures.stderr?.setEncoding('utf8');
  fixtures.stderr?.on('data', (chunk: string) => {
    banner += chunk;
  });
  await until(() => banner.includes('fixtures at'), 'the fixture server');
  // Another origin than the supervisor's, and another site: `localhost`, not 127.0.0.1.
  fixtureOrigin = `http://localhost:${fixturePort}`;

  // The player's own frame code, compiled alone: it imports nothing at run time.
  const source = await readFile(`${HERE}web-frame.ts`, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  expect(compiled).not.toMatch(/^\s*import\s/m);
  const port = await freePort();
  // The policy of the player's real page, for the page that tests it.
  const index = await readFile(`${HERE}../../index.html`, 'utf8');
  const policy = /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/.exec(index)?.[0];
  if (policy === undefined) throw new Error('index.html has no Content-Security-Policy');
  home = await makeSupervisorHome({
    'index.html': pageHtml(''),
    'policy.html': pageHtml(policy.replaceAll('__API_ORIGIN__', `http://127.0.0.1:${port}`)),
    'harness.js': HARNESS_JS,
    'web-frame.js': compiled,
  });
  supervisor = await home.start(port);
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await supervisor?.stop();
  await home?.remove();
  fixtures?.kill('SIGTERM');
});

afterEach(async () => {
  await context?.close();
  context = null;
});

/** The player's page with `url` in its frame; `framed` is null when no document came of it. */
async function open(
  url: string,
  path = '/',
): Promise<{ page: Page; framed: Frame | null; loaded: string }> {
  context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context.newPage();
  await page.goto(`${supervisor.origin}${path}`);
  await page.waitForFunction(() => (window as unknown as { harnessReady?: boolean }).harnessReady);
  const loaded = await page.evaluate(
    ([address]) =>
      (window as unknown as { mountFrame(url: string, width: number): Promise<string> }).mountFrame(
        address ?? '',
        1280,
      ),
    [url],
  );
  const framed = page.frames().find((frame) => frame !== page.mainFrame()) ?? null;
  return { page, framed, loaded };
}

const fixture = (page: string): string => `${fixtureOrigin}/${page}`;

describe('[B23.1] a hostile page in the player’s frame', () => {
  it('cannot navigate the top page', async () => {
    const { page, framed } = await open(fixture('menu'));
    const tried = await framed!.evaluate((away) => {
      const results: string[] = [];
      const attempts: (() => void)[] = [
        () => {
          top!.location.href = away;
        },
        () => {
          top!.location.replace(away);
        },
        () => {
          (parent as unknown as { location: string }).location = away;
        },
        () => {
          window.open(away, '_top');
        },
        () => {
          const link = document.createElement('a');
          link.href = away;
          link.target = '_top';
          document.body.append(link);
          link.click();
        },
        () => {
          const form = document.createElement('form');
          form.action = away;
          form.target = '_top';
          document.body.append(form);
          form.submit();
        },
      ];
      for (const attempt of attempts) {
        try {
          attempt();
          results.push('no error');
        } catch (error) {
          results.push(error instanceof Error ? error.name : 'error');
        }
      }
      return results;
    }, fixture('index'));
    expect(tried).toHaveLength(6);
    await page.waitForTimeout(700);
    // Still the player's page, and still alive.
    expect(page.url()).toBe(`${supervisor.origin}/`);
    expect(await page.title()).toBe('player');
    expect(await page.evaluate(() => document.getElementById('own')?.textContent)).toBe(
      'a control of the player',
    );
  });

  it('cannot open a window', async () => {
    const { page, framed } = await open(fixture('menu'));
    const opened = await framed!.evaluate((away) => {
      const direct = window.open(away, '_blank') !== null;
      const link = document.createElement('a');
      link.href = away;
      link.target = '_blank';
      document.body.append(link);
      link.click();
      return direct;
    }, fixture('index'));
    await page.waitForTimeout(500);
    expect(opened).toBe(false);
    expect(context?.pages()).toHaveLength(1);
  });

  it('cannot put up a dialog, start a download or post a form', async () => {
    const { page, framed } = await open(fixture('menu'));
    const dialogs: string[] = [];
    const downloads: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });
    page.on('download', (download) => downloads.push(download.url()));
    await framed!.evaluate(() => {
      alert('hostile');
      confirm('hostile');
      prompt('hostile');
      const link = document.createElement('a');
      link.href = '/download.txt';
      link.download = 'x.txt';
      document.body.append(link);
      link.click();
      const form = document.createElement('form');
      form.action = '/form-target?via=hostile-test';
      form.method = 'post';
      document.body.append(form);
      form.submit();
    });
    await page.waitForTimeout(700);
    expect(dialogs).toEqual([]);
    expect(downloads).toEqual([]);
    expect(fixtureLines().filter((line) => line.path?.includes('hostile-test') === true)).toEqual(
      [],
    );
    expect(fixtureLines().filter((line) => line.path === '/download.txt')).toEqual([]);
  });

  it('gets none of the features the frame withholds', async () => {
    const { framed } = await open(fixture('menu'));
    const allowed = await framed!.evaluate(() =>
      (
        document as unknown as { featurePolicy: { allowedFeatures(): string[] } }
      ).featurePolicy.allowedFeatures(),
    );
    expect(
      allowed.filter((feature) => (WEB_FRAME_WITHHELD as readonly string[]).includes(feature)),
    ).toEqual([]);
    // The ones whose default reaches a frame of another site: withheld only because they are named.
    for (const feature of ['picture-in-picture', 'sync-xhr'])
      expect(allowed).not.toContain(feature);
    const fullscreen = await framed!.evaluate(() =>
      document.documentElement.requestFullscreen().then(
        () => 'allowed',
        () => 'refused',
      ),
    );
    expect(fullscreen).toBe('refused');
  });

  it('takes no input: no click, no key, no focus', async () => {
    const { page, framed } = await open(fixture('menu'));
    await framed!.evaluate(() => {
      const got: string[] = [];
      (window as unknown as { got: string[] }).got = got;
      for (const type of ['pointerdown', 'mousedown', 'click', 'keydown', 'focus', 'wheel']) {
        window.addEventListener(type, () => got.push(type), true);
      }
    });
    await page.mouse.click(400, 225);
    await page.mouse.wheel(0, 200);
    for (let presses = 0; presses < 4; presses += 1) await page.keyboard.press('Tab');
    await page.keyboard.type('hello');
    await page.waitForTimeout(300);
    expect(await framed!.evaluate(() => (window as unknown as { got: string[] }).got)).toEqual([]);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('IFRAME');
  });

  it('is asked for with no referrer', async () => {
    await open(fixture('menu?asked-by=referrer-test'));
    const asked = fixtureLines().filter((line) => line.path === '/menu?asked-by=referrer-test');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.secFetchDest).toBe('iframe');
    expect(asked[0]?.referer).toBeNull();
  });

  it('the fixtures’ own hostile page: no row of its report card is allowed that reaches the player', async () => {
    const before = fixtureLines().length;
    const { page } = await open(fixture(`hostile?modals=0&probe=127.0.0.1:${supervisor.port}`));
    await until(
      () =>
        fixtureLines()
          .slice(before)
          .some((line) => line.type === 'report' && line.body?.test === 'summary'),
      "the hostile page's summary",
      40_000,
    );
    const rows = fixtureLines()
      .slice(before)
      .flatMap((line) =>
        line.type === 'report' && line.body?.test !== 'summary' ? [line.body!] : [],
      );
    expect(rows.length).toBeGreaterThan(15);
    const mustNotBeAllowed = (row: { test?: string }): boolean =>
      /popup|form|download|fullscreen|camera|microphone|geolocation|parent\.document|top\.location|read body/.test(
        row.test ?? '',
      );
    expect(
      rows
        .filter((row) => mustNotBeAllowed(row) && row.status === 'allowed')
        .map((row) => row.test),
    ).toEqual([]);
    // Its last act is to send the top page elsewhere.
    await page.waitForTimeout(500);
    expect(page.url()).toContain(supervisor.origin);
    expect(await page.title()).toBe('player');
  }, 60_000);
});

describe('[B23.2] no document of the player’s own origin loads in a frame', () => {
  /** What a frame shows of the player: nothing unless a document of the player's origin loaded in it. */
  const ofPlayer = (frame: Frame): Promise<string> =>
    frame
      .evaluate(() => {
        const mounted = typeof (window as unknown as { mountFrame?: unknown }).mountFrame;
        let top = 'blocked';
        try {
          top = window.top!.document.title;
        } catch {
          // Another origin, as it must be.
        }
        return `${document.title}|${mounted}|${top}`;
      })
      .catch(() => 'no document');

  it('directly: the player’s address given as a web page’s', async () => {
    const { page, framed } = await open(`${supervisor.origin}/`);
    await page.waitForTimeout(500);
    const seen = framed === null ? 'no document' : await ofPlayer(framed);
    // With `allow-scripts allow-same-origin`, a document of the player's origin in the frame
    // would be the player's equal: it would read the top page. None may load.
    expect(seen).not.toContain('player');
    expect(seen).not.toContain('function');
    for (const frame of page.frames().filter((each) => each !== page.mainFrame())) {
      expect(frame.url().startsWith(supervisor.origin), frame.url()).toBe(false);
    }
  });

  it('nested: a framed page frames the player, by its page, its index and its interface', async () => {
    const { page, framed } = await open(fixture('menu'));
    await framed!.evaluate(async (origin) => {
      const loads: Promise<unknown>[] = [];
      for (const path of ['/', '/index.html', '/harness.js', '/local/health']) {
        const inner = document.createElement('iframe');
        inner.src = origin + path;
        loads.push(
          new Promise((resolve) => {
            inner.addEventListener('load', resolve, { once: true });
            setTimeout(resolve, 3000);
          }),
        );
        document.body.append(inner);
      }
      await Promise.all(loads);
    }, supervisor.origin);
    await page.waitForTimeout(300);
    const inner = page.frames().filter((frame) => frame !== page.mainFrame() && frame !== framed);
    expect(inner.length).toBeGreaterThanOrEqual(1);
    for (const frame of inner) {
      const seen = await ofPlayer(frame);
      expect(seen, frame.url()).not.toContain('player');
      expect(seen, frame.url()).not.toContain('function');
      expect(frame.url().startsWith(supervisor.origin), frame.url()).toBe(false);
    }
    // And the framed page cannot reach into them either.
    const reached = await framed!.evaluate(() =>
      [...document.querySelectorAll('iframe')].map((inner) => {
        try {
          return inner.contentDocument?.title ?? 'none';
        } catch {
          return 'blocked';
        }
      }),
    );
    expect(reached.every((title) => title !== 'player')).toBe(true);
  });
});

describe('[B23.7] the player page’s own policy', () => {
  it('frames https addresses only: an http page and the device’s own origin are refused before any request', async () => {
    const before = fixtureLines().length;
    const { page, framed } = await open(fixture('menu?asked-by=policy-test'), '/policy.html');
    await page.waitForTimeout(500);
    expect(
      fixtureLines()
        .slice(before)
        .filter((line) => line.path?.includes('policy-test') === true),
    ).toEqual([]);
    if (framed !== null) expect(framed.url().startsWith(fixtureOrigin)).toBe(false);
    await context?.close();
    const own = await open(`${supervisor.origin}/`, '/policy.html');
    for (const frame of own.page.frames().filter((each) => each !== own.page.mainFrame())) {
      expect(frame.url().startsWith(supervisor.origin), frame.url()).toBe(false);
    }
    // The control case: the same page without the policy does frame the fixture.
    await context?.close();
    const plain = await open(fixture('menu?asked-by=policy-control'));
    expect(plain.framed?.url()).toBe(fixture('menu?asked-by=policy-control'));
  });
});

describe('[B23.3] a framed page’s requests to the supervisor', () => {
  const ownHeaders = (): Record<string, string> => ({
    Origin: supervisor.origin,
    'Sec-Fetch-Site': 'same-origin',
    [LOCAL_REQUEST_HEADER]: '1',
  });

  it('are all refused: the state with the device token, the reset, and the web window’s routes', async () => {
    // A registration with a token, written as the player's own page writes it.
    const registration = contractRegistration();
    const written = await fetch(`${supervisor.origin}${STATE_ROUTES.replaceRegistration.path}`, {
      method: STATE_ROUTES.replaceRegistration.method,
      headers: { ...ownHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ registration }),
    });
    expect(written.status).toBe(200);

    const { framed } = await open(fixture('menu'));
    const linesBefore = journal().length;
    const reads = [
      STATE_ROUTES.getRegistration.path,
      WEB_ROUTES.status.path,
      '/local/update/status',
      '/local/health',
    ];
    const writes = [
      WEB_ROUTES.prepare.path,
      WEB_ROUTES.show.path,
      WEB_ROUTES.hide.path,
      STATE_RESET_ROUTE.path,
    ];
    const answers = await framed!.evaluate(
      async ([origin, readPaths, writePaths, header]) => {
        const seen: string[] = [];
        const attempt = async (label: string, path: string, init: RequestInit): Promise<void> => {
          try {
            const response = await fetch(origin + path, { cache: 'no-store', ...init });
            const text = await response.text().catch(() => '');
            seen.push(`${label} ${path}: ${response.type} ${response.status} ${text.length}`);
          } catch {
            seen.push(`${label} ${path}: failed`);
          }
        };
        for (const path of readPaths) {
          await attempt('read', path, {});
          await attempt('opaque', path, { mode: 'no-cors' });
          await attempt('with the header', path, { headers: { [header]: '1' } });
        }
        const body = '{"url":"https://pages.example.com/","pageWidthPx":1920,"ticket":1}';
        for (const path of writePaths) {
          await attempt('post', path, { method: 'POST', mode: 'no-cors' });
          await attempt('post text', path, { method: 'POST', mode: 'no-cors', body });
          await attempt('post json', path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', [header]: '1' },
            body,
          });
        }
        return seen;
      },
      [supervisor.origin, reads, writes, LOCAL_REQUEST_HEADER] as const,
    );
    // Nothing the page can read: a failed fetch, or an opaque answer with no status and no body.
    expect(answers).toHaveLength(reads.length * 3 + writes.length * 3);
    for (const answer of answers) expect(answer).toMatch(/: (failed|opaque 0 0)$/);

    // The supervisor's side: the requests did arrive, and each was refused before any route.
    const requests = journal()
      .slice(linesBefore)
      .filter((line) => line['event'] === 'request');
    expect(requests.length).toBeGreaterThanOrEqual(reads.length + writes.length);
    for (const line of requests) {
      expect(line['route'], JSON.stringify(line)).toBe('refused');
      expect([403, 405]).toContain(line['status']);
    }
    // Nothing changed: the registration is still there (the reset was refused), and no window
    // was asked for or stopped.
    const after = await fetch(`${supervisor.origin}${STATE_ROUTES.getRegistration.path}`, {
      headers: ownHeaders(),
    });
    expect(
      ((await after.json()) as { registration: { registrationId: string } | null }).registration,
    ).toMatchObject({ registrationId: registration.registrationId });
    expect(
      journal()
        .slice(linesBefore)
        .map((line) => String(line['event']))
        .filter((event) => event.startsWith('web_')),
    ).toEqual([]);
  });
});
