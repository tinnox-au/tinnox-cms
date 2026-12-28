// The web window as the supervisor holds it (web-window.ts): the ticket, the lease, every reason
// a window is stopped, the address judged again, and a log that never holds the address.
import {
  WEB_PREPARE_LEASE_MS,
  WEB_SHOW_LEASE_MS,
  WebStatusResponseSchema,
} from '@tinnox/player-state/web-routes';
import { describe, expect, it } from 'vitest';
import { captureLog } from '../state.test-support.ts';
import type { WebLease, WebRootRequest, WebRootState, WebStateReading } from './root-files.ts';
import { WEB_ALIVE_STOP_MS, WebWindow, type WebFeatures } from './web-window.ts';

const ADDRESS = 'https://pages.example.com/board?site=1&key=s3cret';
const PAGE = { url: ADDRESS, pageWidthPx: 1920 };
/** Pieces of the address a log line must never hold. */
const ADDRESS_PARTS = ['pages.example.com', 'board', 's3cret', 'site=1', 'https:'];

function rig(
  options: {
    features?: Partial<WebFeatures>;
    rules?: { ownDomains?: string[]; extraAllowedSuffix?: string | null };
    requests?: boolean;
  } = {},
) {
  let now = 1_000;
  let alive: number | null = 0;
  let root: WebStateReading = { ok: false, fault: 'missing' };
  const written: (WebRootRequest | { lease: WebLease | null })[] = [];
  let failWrites = false;
  const captured = captureLog();
  const window = new WebWindow({
    features: { window: true, frame: true, touch: false, sound: false, ...options.features },
    rules: { ownDomains: [], extraAllowedSuffix: null, ...options.rules },
    requests:
      options.requests === false
        ? null
        : {
            submit: (request) => {
              if (failWrites) return Promise.reject(new Error('EIO'));
              written.push(request);
              return Promise.resolve();
            },
            lease: (lease) => {
              if (failWrites) return Promise.reject(new Error('EIO'));
              written.push({ lease });
              return Promise.resolve();
            },
          },
    readState: () => Promise.resolve(root),
    elapsed: () => now,
    aliveAgeMs: () => alive,
    log: captured.log,
    timers: { setInterval: () => null, clearInterval: () => undefined },
    firstTicket: 100,
  });
  return {
    window,
    written,
    captured,
    advance: (ms: number) => {
      now += ms;
    },
    setAlive: (age: number | null) => {
      alive = age;
    },
    setRoot: (state: WebRootState | WebStateReading) => {
      root = 'ok' in state ? state : { ok: true, state };
    },
    failWrites: (on: boolean) => {
      failWrites = on;
    },
    actions: () => written.flatMap((entry) => ('action' in entry ? [entry.action] : [])),
    leases: () => written.flatMap((entry) => ('lease' in entry ? [entry.lease] : [])),
  };
}

/** Prepares the page and has root say it is ready; returns the ticket. */
async function ready(r: ReturnType<typeof rig>): Promise<number> {
  const prepared = await r.window.prepare(PAGE);
  if (!prepared.ok) throw new Error('prepare was refused');
  r.setRoot({ state: 'ready', ticket: prepared.ticket });
  return prepared.ticket;
}

describe('the web window: prepare, show, hide', () => {
  it('gives a ticket, writes the lease and then the request, and answers the state root gives that ticket', async () => {
    const r = rig();
    expect(await r.window.status()).toEqual({
      state: 'none',
      ticket: null,
      features: { 'web-window-1': true, 'web-frame-1': true, 'touch-1': false, 'sound-1': false },
    });
    const prepared = await r.window.prepare(PAGE);
    expect(prepared).toEqual({ ok: true, ticket: 100 });
    expect(r.written).toEqual([
      { lease: { ticket: 100, phase: 'prepared', beat: 1 } },
      { action: 'prepare', ticket: 100, pageWidthPx: 1920, url: ADDRESS },
    ]);
    // Root has not caught up: its file is missing, or still names an earlier preparation.
    expect((await r.window.status()).state).toBe('preparing');
    r.setRoot({ state: 'showing', ticket: 99 });
    expect((await r.window.status()).state).toBe('preparing');
    expect(await r.window.show(100)).toEqual({ ok: false, error: 'not_ready' });
    r.setRoot({ state: 'preparing', ticket: 100 });
    expect(await r.window.show(100)).toEqual({ ok: false, error: 'not_ready' });

    r.setRoot({ state: 'ready', ticket: 100 });
    expect(await r.window.status()).toMatchObject({ state: 'ready', ticket: 100 });
    expect(await r.window.show(100)).toEqual({ ok: true, state: 'showing' });
    expect(r.written.slice(2)).toEqual([
      { lease: { ticket: 100, phase: 'shown', beat: 2 } },
      { action: 'show', ticket: 100 },
    ]);
    expect((await r.window.status()).state).toBe('showing');
    for (const status of [await r.window.status()]) {
      expect(WebStatusResponseSchema.safeParse(status).success).toBe(true);
    }

    await r.window.hide();
    expect(r.written.slice(4)).toEqual([{ lease: null }, { action: 'stop' }]);
    expect(await r.window.status()).toMatchObject({ state: 'none', ticket: null });
    expect(await r.window.show(100)).toEqual({ ok: false, error: 'stale_ticket' });
  });

  it('refuses a show for any preparation but the current one, and a new prepare replaces the window', async () => {
    const r = rig();
    const first = await ready(r);
    const second = await r.window.prepare({ url: 'https://other.example.org/', pageWidthPx: 320 });
    expect(second).toEqual({ ok: true, ticket: first + 1 });
    // Root still says the first one is ready: that is not the current preparation's state.
    expect(await r.window.show(first)).toEqual({ ok: false, error: 'stale_ticket' });
    expect(await r.window.show(first + 1)).toEqual({ ok: false, error: 'not_ready' });
    expect(await r.window.show(7)).toEqual({ ok: false, error: 'stale_ticket' });
    expect(r.actions()).toEqual(['prepare', 'prepare']);
  });

  it('a renewal writes the lease only, and no log line', async () => {
    const r = rig();
    const ticket = await ready(r);
    await r.window.show(ticket);
    const linesBefore = r.captured.lines.length;
    const writtenBefore = r.written.length;
    for (let beat = 3; beat <= 6; beat += 1) {
      r.advance(2_000);
      r.setRoot({ state: 'showing', ticket });
      expect(await r.window.show(ticket)).toEqual({ ok: true, state: 'showing' });
      await r.window.tick();
    }
    expect(r.written.slice(writtenBefore)).toEqual(
      [3, 4, 5, 6].map((beat) => ({ lease: { ticket, phase: 'shown', beat } })),
    );
    expect(r.captured.lines.length).toBe(linesBefore);
    expect(r.window.current()).toEqual({ ticket, phase: 'shown' });
  });

  it('answers failed, and stops, when root says the window failed or is gone', async () => {
    for (const state of ['failed', 'none'] as const) {
      const r = rig();
      const prepared = await r.window.prepare(PAGE);
      if (!prepared.ok) throw new Error('refused');
      r.setRoot({ state, ticket: prepared.ticket });
      expect((await r.window.status()).state).toBe('failed');
      expect(await r.window.show(prepared.ticket)).toEqual({ ok: true, state: 'failed' });
      expect(r.actions()).toEqual(['prepare', 'stop']);
      expect(r.window.current()).toBeNull();
    }
    // The same for a window that was showing: its renewal learns it.
    const r = rig();
    const ticket = await ready(r);
    await r.window.show(ticket);
    r.setRoot({ state: 'failed', ticket });
    expect(await r.window.show(ticket)).toEqual({ ok: true, state: 'failed' });
    expect(r.actions().at(-1)).toBe('stop');
  });

  it('says the device has no window when the image or the supervisor lacks it, and never writes', async () => {
    for (const r of [rig({ features: { window: false } }), rig({ requests: false })]) {
      expect(await r.window.prepare(PAGE)).toEqual({ ok: false, error: 'window_unavailable' });
      expect(await r.window.show(100)).toEqual({ ok: false, error: 'window_unavailable' });
      await r.window.hide();
      await r.window.stopAll('start');
      expect(r.written.filter((entry) => 'action' in entry && entry.action !== 'stop')).toEqual([]);
    }
  });
});

describe('[B23.4] the web window: the supervisor judges the address again under its own rules', () => {
  it('refuses what its rules refuse, whatever the page was given', async () => {
    const r = rig({ rules: { ownDomains: ['tinnox-one.com.au'] } });
    for (const url of [
      // A name of the reserved .test domain: taken by every reader's rules, lifted here only in
      // a test build.
      'https://pages.test/board',
      'https://app.tinnox-one.com.au/',
      'https://tinnox-one.com.au/x',
      'https://127.0.0.1/',
      'https://localhost/',
      'https://printer.local/',
      'http://pages.example.com/',
      'https://pages.example.com:8443/',
      // Not the canonical spelling: the request file holds the parsed address's href only.
      'https://PAGES.example.com/board',
      'https://pages.example.com',
    ]) {
      expect(await r.window.prepare({ url, pageWidthPx: 1920 }), url).toEqual({
        ok: false,
        error: 'address_refused',
      });
    }
    expect(r.written).toEqual([]);
    expect(r.window.current()).toBeNull();
    expect(await r.window.prepare(PAGE)).toMatchObject({ ok: true });
  });

  it('takes a .test name only in a build that lifts it', async () => {
    const lifted = rig({ rules: { extraAllowedSuffix: 'pages.test' } });
    expect(
      await lifted.window.prepare({ url: 'https://a.pages.test/', pageWidthPx: 320 }),
    ).toMatchObject({
      ok: true,
    });
    expect(await lifted.window.prepare({ url: 'https://other.test/', pageWidthPx: 320 })).toEqual({
      ok: false,
      error: 'address_refused',
    });
  });
});

describe('[B23.4] the web window: hidden and stopped when its lease lapses', () => {
  it('stops a prepared window that is not shown within the prepare lease', async () => {
    const r = rig();
    await r.window.prepare(PAGE);
    r.advance(WEB_PREPARE_LEASE_MS - 1);
    await r.window.tick();
    expect(r.actions()).toEqual(['prepare']);
    r.advance(1);
    await r.window.tick();
    expect(r.actions()).toEqual(['prepare', 'stop']);
    expect(r.leases().at(-1)).toBeNull();
    expect(await r.window.status()).toMatchObject({ state: 'none', ticket: null });
    expect(r.captured.events().at(-1)).toMatchObject({
      event: 'web_stopped',
      reason: 'lease',
      phase: 'prepared',
    });
  });

  it('stops a shown window that is not renewed within the show lease, and a late renewal is refused', async () => {
    const r = rig();
    const ticket = await ready(r);
    r.advance(20_000);
    await r.window.show(ticket);
    // The show lease, not what was left of the prepare lease.
    r.advance(WEB_SHOW_LEASE_MS - 1);
    await r.window.tick();
    expect(r.window.current()).not.toBeNull();
    r.advance(1);
    await r.window.tick();
    expect(r.actions().at(-1)).toBe('stop');
    expect(r.captured.events().at(-1)).toMatchObject({ reason: 'lease', phase: 'shown' });
    expect(await r.window.show(ticket)).toEqual({ ok: false, error: 'stale_ticket' });
  });
});

describe('the web window: every other reason it is stopped', () => {
  it('stops when the page’s alive reports stop', async () => {
    const r = rig();
    const ticket = await ready(r);
    await r.window.show(ticket);
    r.setAlive(WEB_ALIVE_STOP_MS);
    await r.window.tick();
    expect(r.window.current()).not.toBeNull();
    r.setAlive(WEB_ALIVE_STOP_MS + 1);
    await r.window.tick();
    expect(r.window.current()).toBeNull();
    expect(r.captured.events().at(-1)).toMatchObject({ event: 'web_stopped', reason: 'alive' });
    // A page that has not reported yet in this run is not "stopped": the lease bounds it.
    const fresh = rig();
    fresh.setAlive(null);
    await fresh.window.prepare(PAGE);
    await fresh.window.tick();
    expect(fresh.window.current()).not.toBeNull();
  });

  it('stops at start, at a browser restart, at a change of the registration and when the supervisor stops', async () => {
    for (const reason of ['browser_restart', 'registration', 'stopping'] as const) {
      const r = rig();
      await ready(r);
      await r.window.stopAll(reason);
      expect(r.actions()).toEqual(['prepare', 'stop']);
      expect(r.captured.events().at(-1)).toMatchObject({ event: 'web_stopped', reason });
    }
    // At start there is no preparation of this run, and root may still hold a window of the
    // last one: the stop is written all the same, once.
    const r = rig();
    r.window.start();
    await r.window.stopAll('hide');
    await r.window.stopAll('registration');
    expect(r.written).toEqual([{ lease: null }, { action: 'stop' }]);
    expect(r.captured.names()).toEqual([]);
  });

  it('a request that cannot be written leaves no window behind', async () => {
    const r = rig();
    r.failWrites(true);
    await expect(r.window.prepare(PAGE)).rejects.toThrow();
    expect(r.window.current()).toBeNull();
    expect(await r.window.status()).toMatchObject({ state: 'none' });
    // A stop that cannot be written is logged, never thrown: root's own lease still ends it.
    r.failWrites(false);
    await ready(r);
    r.failWrites(true);
    await r.window.hide();
    expect(r.captured.names()).toContain('web_stop_failed');
  });

  it('gives each run tickets no earlier run gave', () => {
    const tickets = new Set<number>();
    for (let run = 0; run < 50; run += 1) {
      const captured = captureLog();
      const window = new WebWindow({
        features: { window: true, frame: false, touch: false, sound: false },
        rules: { ownDomains: [], extraAllowedSuffix: null },
        requests: { submit: () => Promise.resolve(), lease: () => Promise.resolve() },
        readState: () => Promise.resolve({ ok: false, fault: 'missing' }),
        elapsed: () => 0,
        aliveAgeMs: () => 0,
        log: captured.log,
      });
      void window.prepare(PAGE).then((result) => {
        if (result.ok) tickets.add(result.ticket);
      });
    }
    return new Promise<void>((resolve) => setImmediate(resolve)).then(() => {
      expect(tickets.size).toBe(50);
      for (const ticket of tickets) expect(Number.isSafeInteger(ticket)).toBe(true);
    });
  });
});

describe('[B23.5] the web window: the address is in no log line', () => {
  it('logs codes only through a whole turn, a refused address and every kind of stop', async () => {
    const r = rig();
    const ticket = await ready(r);
    await r.window.show(ticket);
    await r.window.show(ticket);
    await r.window.hide();
    await r.window.prepare({ url: 'https://pages.test/board?key=s3cret', pageWidthPx: 1920 });
    await r.window.prepare(PAGE);
    r.setRoot({ ok: false, fault: 'owner_or_mode' });
    await r.window.status();
    r.advance(WEB_PREPARE_LEASE_MS);
    await r.window.tick();
    await r.window.prepare(PAGE);
    r.failWrites(true);
    await r.window.stopAll('registration');

    expect(r.captured.names()).toEqual([
      'web_prepared',
      'web_shown',
      'web_stopped',
      'web_prepared',
      'web_state_unreadable',
      'web_stopped',
      'web_prepared',
      'web_stopped',
      'web_stop_failed',
    ]);
    const text = r.captured.lines.join('');
    for (const part of ADDRESS_PARTS) expect(text).not.toContain(part);
    // Every field is a short code, a number or a flag.
    for (const event of r.captured.events()) {
      for (const [name, value] of Object.entries(event)) {
        if (name === 'time') continue;
        expect(String(value)).toMatch(/^[A-Za-z0-9_]{0,40}$/);
      }
    }
  });
});
