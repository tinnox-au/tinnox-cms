// PlayerApp's start-up and local reset with a platform the test controls (src/platform/platform.ts),
// so the paths that only the device build takes in real use run here too: a storage that cannot
// be opened at first, the retry behind the fatal screen, the alive state while it is shown, and the
// reset (docs/linux-player-build-plan.md, step 9), and the player's clock wired to the store and
// the heartbeat (step 16, OFF-06). It runs in the component project, in headless Chromium, because
// PlayerApp needs a real DOM.
import type { ManifestVersion, PlayBatch } from '@tinnox/contracts';
import { contractPairing, contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EVERY_DAY,
  makeAppItem,
  makeManifestV3,
  makeManifestV4,
  makeManifestV6,
  makeWebItem,
  MemoryAssetStore,
  MemoryStateStore,
} from './core/fakes.test-support.ts';
import type { PlayerPhase } from './core/machine.ts';
import type { Clock, RegistrationRecord, StateStore } from './core/types.ts';
import type { PlatformWeb } from './core/web.ts';
import type { OpenFailure, PlayerPlatform, PlayerStorage } from './platform/platform.ts';

// The API origin is written into the bundle by the build (vite.config.ts); there is no build here.
vi.hoisted(() => {
  Object.assign(globalThis, { __API_ORIGIN__: 'http://127.0.0.1:9' });
});

const { PlayerApp } = await import('./app.ts');

const RETRY_MS = 10;

/** A registration that was revoked: the player shows the revoked screen and calls no server. */
const REVOKED: RegistrationRecord = contractRegistration({
  deviceToken: null,
  revokedAt: '2026-11-30T10:00:00.000Z',
});

const unused = (): Promise<never> => Promise.reject(new Error('not used in this test'));

/** A state store whose registration reads answer from `reads`, in order. */
function fakeState(reads: (() => Promise<RegistrationRecord | null>)[]): StateStore {
  return {
    getRegistration: () => (reads.shift() ?? (() => Promise.resolve(REVOKED)))(),
    replaceRegistration: unused,
    markRevoked: unused,
    getActive: () => Promise.resolve(null),
    getStaging: () => Promise.resolve(null),
    putStaging: unused,
    clearStaging: unused,
    activate: unused,
    nextHeartbeatSeq: unused,
    getErrors: () => Promise.resolve([]),
    putErrors: () => Promise.resolve(),
    getPairing: () => Promise.resolve(null),
    putPairing: unused,
    clearPairing: unused,
    getClock: () => Promise.resolve(null),
    putClock: unused,
  };
}

interface FakePlatform extends PlayerPlatform {
  readonly opens: number;
  readonly wipes: number;
  /** The alive state the page would report now (PlayerPlatform.start). */
  readonly alive: () => PlayerPhase | null;
  /** Whether the page would report `nothing_due` with an idle state now. */
  readonly nothingDue: () => boolean;
}

function fakePlatform(options: {
  readonly opens: (() => Promise<StateStore>)[];
  readonly retryMs: number | null;
  readonly assets?: MemoryAssetStore;
  readonly manifestVersion?: ManifestVersion;
  readonly web?: PlatformWeb;
}): FakePlatform {
  let opens = 0;
  let wipes = 0;
  let alive: () => PlayerPhase | null = () => {
    throw new Error('the platform was not started');
  };
  let nothingDue: () => boolean = () => {
    throw new Error('the platform was not started');
  };
  const storageOver = (state: StateStore): PlayerStorage => ({
    state,
    persisted: true,
    assetsFor: () => {
      if (options.assets === undefined) throw new Error('not used in this test');
      return options.assets;
    },
    purgeMedia: () => Promise.resolve(),
    estimate: () => Promise.resolve(null),
    wipe: () => {
      wipes += 1;
      return Promise.resolve();
    },
  });
  return {
    get opens() {
      return opens;
    },
    get wipes() {
      return wipes;
    },
    alive: () => alive(),
    nothingDue: () => nothingDue(),
    version: 'player-test/0',
    manifestVersion: options.manifestVersion ?? 6,
    web: options.web ?? {
      window: null,
      features: () => Promise.resolve({ window: false, frame: true }),
    },
    start: (page) => {
      alive = page.phase;
      nothingDue = page.nothingDue;
    },
    shellStatus: () => 'not used',
    describePersistence: () => 'files',
    openStorage: async () => {
      opens += 1;
      const open = options.opens.shift() ?? (() => Promise.resolve(fakeState([])));
      return storageOver(await open());
    },
    openFailure: (error): OpenFailure => ({
      title: 'Storage cannot be reached',
      detail: error instanceof Error ? error.message : 'unknown',
      retryMs: options.retryMs,
    }),
  };
}

function mount(
  platform: PlayerPlatform,
  reload: () => void = () => undefined,
  clocks: { readonly wallClock?: Clock; readonly monotonicClock?: Clock } = {},
) {
  const root = (id: string): HTMLElement => {
    const element = document.createElement('div');
    element.id = id;
    document.body.append(element);
    return element;
  };
  const stage = root('stage');
  const screen = root('screen');
  const diagnostics = root('diagnostics');
  const app = new PlayerApp(stage, screen, diagnostics, {
    platform,
    acquireLeadership: () => Promise.resolve('unguarded'),
    reload,
    ...clocks,
  });
  return { app, screen, diagnostics };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('PlayerApp start-up', () => {
  it('shows how to pair again alongside the replacement code after a consumed poll', async () => {
    const state = new MemoryStateStore();
    state.registration = null;
    const first = contractPairing({ localExpiresAtMs: Date.now() + 60_000 });
    state.pairing = first;
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith(first.pairingId))
        return Promise.resolve(Response.json({ status: 'consumed' }));
      if (url.endsWith('/player/pairing'))
        return Promise.resolve(
          Response.json({
            pairingId: crypto.randomUUID(),
            code: 'WXYZ2345',
            pollingToken: 'q'.repeat(43),
            expiresAt,
            expiresInSeconds: 60,
            pollIntervalMs: 1000,
          }),
        );
      return Promise.resolve(Response.json({ status: 'pending', expiresAt }));
    });
    const { app, screen } = mount(
      fakePlatform({ retryMs: null, opens: [() => Promise.resolve(state)] }),
    );
    try {
      await app.boot();
      await vi.waitFor(
        () => {
          expect(
            screen.querySelector('[data-testid="pairing-code"]')?.textContent,
            screen.textContent ?? '',
          ).toBe('WXYZ-2345');
        },
        { timeout: 8_000 },
      );
      expect(screen.textContent).toContain('Pair the screen again with the new code.');
    } finally {
      await app.reset();
    }
  }, 12_000);

  it('shows a fatal screen and tries again until the storage opens and its first read answers', async () => {
    const seen: { screen: string; alive: PlayerPhase | null }[] = [];
    let platform: FakePlatform | null = null;
    let screenRoot: HTMLElement | null = null;
    const note = (): void => {
      seen.push({ screen: screenRoot?.textContent ?? '', alive: platform?.alive() ?? null });
    };
    platform = fakePlatform({
      retryMs: RETRY_MS,
      opens: [
        // The supervisor is not running yet.
        () => Promise.reject(new Error('the supervisor cannot be reached')),
        // It answers the open but restarts before the first read.
        () => {
          note();
          return Promise.resolve(
            fakeState([() => Promise.reject(new Error('the supervisor restarted'))]),
          );
        },
        () => {
          note();
          return Promise.resolve(fakeState([() => Promise.resolve(REVOKED)]));
        },
      ],
    });
    const { app, screen } = mount(platform);
    screenRoot = screen;

    await app.boot();

    expect(platform.opens).toBe(3);
    // Each retry follows a fatal screen that names the failure, and the page reports nothing
    // while that screen is up, so the device's watchdog would see it.
    expect(seen.map((step) => step.alive)).toEqual([null, null]);
    expect(seen[0]?.screen).toContain('cannot be reached');
    expect(seen[1]?.screen).toContain('the supervisor restarted');
    expect(screen.querySelector('[data-testid="revoked-title"]')).not.toBeNull();
    expect(app.phase).toBe('revoked');
    expect(platform.alive()).toBe('revoked');
  });

  it('stays on the fatal screen, reporting nothing, when trying again cannot help', async () => {
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.reject(new Error('IndexedDB is blocked'))],
    });
    const { app, screen } = mount(platform);

    await app.boot();
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS * 5));

    expect(platform.opens).toBe(1);
    expect(screen.textContent).toContain('Storage cannot be reached');
    expect(screen.textContent).toContain('IndexedDB is blocked');
    expect(platform.alive()).toBeNull();
  });

  it('in the browser build, blames the browser only when IndexedDB will not open, not when the first read fails', async () => {
    const { browserPlatform } = await import('./platform/browser-platform.ts');
    const withBrowserWording = (opens: (() => Promise<StateStore>)[]): FakePlatform =>
      Object.assign(fakePlatform({ retryMs: null, opens }), {
        openFailure: browserPlatform.openFailure,
      });

    const refused = withBrowserWording([() => Promise.reject(new Error('IndexedDB is blocked'))]);
    const first = mount(refused);
    await first.app.boot();
    expect(first.screen.textContent).toContain('This browser will not store player data');
    document.body.replaceChildren();

    const unread = withBrowserWording([
      () => Promise.resolve(fakeState([() => Promise.reject(new Error('read aborted'))])),
    ]);
    const second = mount(unread);
    await second.app.boot();
    expect(second.screen.textContent).toContain('The player could not start');
    expect(second.screen.textContent).toContain('Reload the page');
    expect(second.screen.textContent).toContain('read aborted');
    expect(second.screen.textContent).not.toMatch(/Private or restricted browsing/);
    expect(unread.opens).toBe(1);
  });
});

describe('PlayerApp local reset', () => {
  it('wipes the platform’s storage and reloads when reset is pressed', async () => {
    const platform = fakePlatform({ retryMs: RETRY_MS, opens: [] });
    const reload = vi.fn();
    const { app, screen } = mount(platform, reload);
    await app.boot();
    const button = screen.querySelector<HTMLButtonElement>('[data-testid="reset-player"]');
    expect(button).not.toBeNull();

    button?.click();

    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
    expect(platform.wipes).toBe(1);
    expect(app.phase).toBe('resetting');
  });
});

describe('PlayerApp nothing due', () => {
  // Monday 16 November 2026, 11:30 in Melbourne; the publication plays on Sundays only.
  const MONDAY = Date.UTC(2026, 10, 16, 0, 30, 0);
  const SUNDAYS = [null, null, null, null, null, null, { start: '09:00', end: '17:00' }];

  /** A paired player whose publication has nothing due now, and the API it talks to. */
  async function idleWithNothingDue(answer: (url: string) => Promise<Response> | Response) {
    const state = new MemoryStateStore();
    state.active = {
      manifest: makeManifestV3([makeAppItem()], { workingHours: SUNDAYS }),
      activatedAt: '2026-11-14T02:00:00.000Z',
    };
    vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
      answer(String(input instanceof Request ? input.url : input)),
    );
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets: new MemoryAssetStore(),
    });
    const { app } = mount(platform, undefined, {
      wallClock: { now: () => MONDAY },
      monotonicClock: { now: () => 1_000 },
    });
    await app.boot();
    await vi.waitFor(() => {
      expect(app.phase).toBe('idle');
      expect(platform.nothingDue()).toBe(true);
    });
    return { app, platform, state };
  }

  it('is cleared when the server revokes the player', async () => {
    let revoked = false;
    const { app, platform } = await idleWithNothingDue((url) => {
      if (revoked) return new Response(null, { status: 401 });
      if (url.endsWith('/player/manifest')) return new Response(null, { status: 304 });
      return new Promise<Response>(() => undefined);
    });
    revoked = true;
    // The network comes back: the manifest is asked for at once, and answered 401.
    dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(app.phase).toBe('revoked'), { timeout: 10_000 });
    expect(platform.nothingDue()).toBe(false);
  });

  it('is cleared by a local reset', async () => {
    const { app, platform } = await idleWithNothingDue((url) =>
      url.endsWith('/player/manifest')
        ? new Response(null, { status: 304 })
        : new Response(null, { status: 404 }),
    );
    await app.reset();
    expect(app.phase).toBe('resetting');
    expect(platform.nothingDue()).toBe(false);
  });
});

describe('PlayerApp clock (OFF-06)', () => {
  it('starts offline from the stored clock record with the device clock at 2001, then writes the server time', async () => {
    const Y2001 = Date.UTC(2001, 0, 1, 12, 0, 0);
    // Monday 16 November 2026, 11:30 in Melbourne: inside the 09:00 to 17:00 playlist.
    const FLOOR = Date.UTC(2026, 10, 16, 0, 30, 0);
    // The device was off for two hours: what the server says, once it answers.
    const TRUE_TIME = FLOOR + 2 * 60 * 60_000;
    const manifest = makeManifestV4(
      [{ items: [makeAppItem()] }, { items: [makeAppItem()] }],
      [{ playlist: 1, days: EVERY_DAY, start: '09:00', end: '17:00' }],
    );
    const state = new MemoryStateStore();
    state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    state.clock = { floorMs: FLOOR, offsetMs: 300 };

    // The server: no new manifest, and heartbeat answers held until the test lets them through.
    let letThrough: () => void = () => undefined;
    const online = new Promise<void>((resolve) => {
      letThrough = resolve;
    });
    const heartbeats: string[] = [];
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.endsWith('/player/heartbeat')) {
          await online;
          const serverTime = new Date(TRUE_TIME).toISOString();
          heartbeats.push(serverTime);
          // A server with heartbeat version 3 answers in the version it was asked in (version 3
          // with the version 2 reply).
          const asked = (JSON.parse(init?.body as string) as { schemaVersion: number })
            .schemaVersion;
          return Response.json({
            accepted: true,
            ignoredReason: null,
            desiredPublicationId: manifest.publicationId,
            serverTime,
            nextHeartbeatInMs: 1_000,
            ...(asked >= 2 ? { emergency: null } : {}),
          });
        }
        if (url.endsWith('/player/manifest')) return new Response(null, { status: 304 });
        return new Response(null, { status: 404 });
      },
    );

    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets: new MemoryAssetStore(),
    });
    // The monotonic clock stands still, so the floor reads exactly the stored time.
    const { app, diagnostics } = mount(platform, undefined, {
      wallClock: { now: () => Y2001 },
      monotonicClock: { now: () => 1_000 },
    });
    diagnostics.hidden = true;
    await app.boot();
    app.toggleDiagnostics();

    const row = (label: string): string | null | undefined =>
      [...diagnostics.querySelectorAll('dt')].find((dt) => dt.textContent === label)
        ?.nextElementSibling?.textContent;
    await vi.waitFor(() => {
      expect(row('Last known good time')).toContain(new Date(FLOOR).toISOString());
    });
    expect(row('Schedule picks')).toContain('playlist 2 of 2');
    expect(row('Clock')).toContain('last known good time');
    expect(state.clock).toEqual({ floorMs: FLOOR, offsetMs: 300 });

    // The network comes back: the first answer is held, the second agrees and is written.
    letThrough();
    await vi.waitFor(
      () => {
        expect(state.clock).toEqual({ floorMs: TRUE_TIME, offsetMs: TRUE_TIME - Y2001 });
      },
      { timeout: 10_000 },
    );
    expect(heartbeats.length).toBeGreaterThanOrEqual(2);
    // The panel refreshes every second.
    await vi.waitFor(
      () => {
        expect(row('Clock')).toContain('trusted: server time');
      },
      { timeout: 3_000 },
    );
    expect(row('Last known good time')).toContain(new Date(TRUE_TIME).toISOString());
    await app.reset();
  });

  it('writes the floor every interval while it runs, and when the page goes', async () => {
    const FLOOR = Date.UTC(2026, 10, 16, 0, 30, 0);
    const MINUTE = 60_000;
    const writes: unknown[] = [];
    const state: StateStore = {
      ...fakeState([() => Promise.resolve(REVOKED)]),
      getClock: () => Promise.resolve({ floorMs: FLOOR, offsetMs: 0 }),
      putClock: (record) => {
        writes.push(record);
        return Promise.resolve();
      },
    };
    let monoMs = 0;
    vi.useFakeTimers({ toFake: ['setInterval'] });
    try {
      const platform = fakePlatform({ retryMs: null, opens: [() => Promise.resolve(state)] });
      const { app } = mount(platform, undefined, {
        wallClock: { now: () => Date.UTC(2001, 0, 1) },
        monotonicClock: { now: () => monoMs },
      });
      await app.boot();
      monoMs += 15 * MINUTE;
      vi.advanceTimersByTime(15 * MINUTE);
      await vi.waitFor(() => {
        expect(writes).toEqual([{ floorMs: FLOOR + 15 * MINUTE, offsetMs: 0 }]);
      });
      monoMs += MINUTE;
      dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() => {
        expect(writes).toHaveLength(2);
      });
      expect(writes[1]).toEqual({ floorMs: FLOOR + 16 * MINUTE, offsetMs: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('PlayerApp emergency messages (CMS-14)', () => {
  const MESSAGE = {
    id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61',
    severity: 'emergency',
    content: { type: 'text', heading: 'Evacuate the building', body: 'Use the nearest exit.' },
    remainingMs: 60_000,
  } as const;

  interface Report {
    readonly schemaVersion: number;
    readonly emergency?: { id: string } | null;
    readonly errors: { code: string; message: string; publicationId: string | null }[];
  }

  /**
   * A server with heartbeat version 3 (or, with `refuseV3`, without it; with `refuseV2`, without
   * versions 2 and 3), and what it was told.
   */
  function server() {
    const s = {
      message: null as object | null,
      refuseV2: false,
      refuseV3: false,
      down: false,
      revoked: false,
      malformed: false,
      reports: [] as Report[],
      /** Batches of play records (CMS-16), with whether each was sent with `keepalive`. */
      plays: [] as { body: PlayBatch; keepalive: boolean }[],
    };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (s.revoked) return new Response(null, { status: 401 });
      if (s.down) throw new TypeError('Failed to fetch');
      if (url.endsWith('/player/manifest')) return new Response(null, { status: 304 });
      if (url.endsWith('/player/plays')) {
        const body = JSON.parse(init?.body as string) as PlayBatch;
        s.plays.push({ body, keepalive: init?.keepalive === true });
        return Response.json({ stored: body.records.length, dropped: 0, duplicate: false });
      }
      if (!url.endsWith('/player/heartbeat')) return new Response(null, { status: 404 });
      const report = JSON.parse(init?.body as string) as Report;
      s.reports.push(report);
      if ((s.refuseV2 && report.schemaVersion >= 2) || (s.refuseV3 && report.schemaVersion === 3))
        return Response.json({ error: { code: 'validation_failed' } }, { status: 400 });
      const reply = {
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: null,
        serverTime: new Date().toISOString(),
        nextHeartbeatInMs: 1_000,
      };
      if (report.schemaVersion < 2) return Response.json(reply);
      if (s.malformed)
        return Response.json({ ...reply, emergency: { ...MESSAGE, remainingMs: -5 } });
      return Response.json({ ...reply, emergency: s.message });
    });
    return s;
  }

  /** A paired player playing one long item, and the elements a viewer would look at. */
  async function playing(state = new MemoryStateStore()) {
    state.active ??= {
      manifest: makeManifestV3([makeAppItem(3_600_000)]),
      activatedAt: '2026-11-14T02:00:00.000Z',
    };
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets: new MemoryAssetStore(),
    });
    const { app } = mount(platform);
    await app.boot();
    await vi.waitFor(() => expect(app.phase).toBe('playing'), { timeout: 8_000 });
    const content = document.querySelector('[data-testid="content"]');
    await vi.waitFor(() => expect(content?.firstElementChild).not.toBeNull());
    const overlay = (): HTMLElement => document.getElementById('emergency')!;
    const shown = (): boolean => !overlay().hidden && overlay().textContent.includes('Evacuate');
    return { app, platform, state, item: content!.firstElementChild!, overlay, shown };
  }

  it('shows the named message over the content, reports it, and takes it down without touching playback', async () => {
    const s = server();
    const { app, platform, item, overlay, shown } = await playing();
    const stage = document.getElementById('stage')!;
    expect(overlay().previousElementSibling?.id).toBe('screen');
    expect(overlay().hidden).toBe(true);

    s.message = MESSAGE;
    await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
    await vi.waitFor(() => expect(s.reports.at(-1)?.emergency).toEqual({ id: MESSAGE.id }), {
      timeout: 5_000,
    });
    // On top of the content: what a viewer sees in the middle of the screen is the message.
    const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    expect(overlay().contains(top)).toBe(true);
    // Not a phase: the page and the device's alive report say what they said before.
    expect(app.phase).toBe('playing');
    expect(platform.alive()).toBe('playing');
    expect(item.isConnected).toBe(true);
    expect(stage.contains(item)).toBe(true);

    s.message = null;
    await vi.waitFor(() => expect(overlay().hidden).toBe(true), { timeout: 5_000 });
    await vi.waitFor(() => expect(s.reports.at(-1)?.emergency).toBeNull(), { timeout: 5_000 });
    // The same item, never stopped or drawn again: exactly what was on screen before.
    expect(item.isConnected).toBe(true);
    expect(document.querySelector('[data-testid="content"]')?.firstElementChild).toBe(item);
    expect(app.phase).toBe('playing');
    expect(s.reports.every((r) => r.schemaVersion === 3)).toBe(true);
    await app.reset();
  }, 30_000);

  it('new player, old server: falls back to versions 2 and 1 once, says so in diagnostics (not as a delivery error), and shows no message', async () => {
    const s = server();
    s.refuseV2 = true;
    s.message = MESSAGE;
    const { app } = await playing();
    await vi.waitFor(() => expect(s.reports.length).toBeGreaterThanOrEqual(4), { timeout: 8_000 });
    expect(s.reports.filter((r) => r.schemaVersion === 3)).toHaveLength(1);
    expect(s.reports.filter((r) => r.schemaVersion === 2)).toHaveLength(1);
    expect(s.reports.slice(0, 2).map((r) => r.schemaVersion)).toEqual([3, 2]);
    expect(s.reports.slice(2).every((r) => r.schemaVersion === 1 && !('emergency' in r))).toBe(
      true,
    );
    expect(s.reports.every((r) => r.errors.length === 0)).toBe(true);
    const diagnostics = document.getElementById('diagnostics')!;
    diagnostics.hidden = true;
    app.toggleDiagnostics();
    const row = (label: string): string | null | undefined =>
      [...diagnostics.querySelectorAll('dt')].find((dt) => dt.textContent === label)
        ?.nextElementSibling?.textContent;
    await vi.waitFor(() => expect(row('Heartbeat version')).toContain('refused version 2'));
    app.closeDiagnostics();
    expect(document.getElementById('emergency')?.hidden).toBe(true);
    expect(app.phase).toBe('playing');
    await app.reset();
  }, 30_000);

  it('API without version 3: falls back to version 2 once and still shows the message', async () => {
    const s = server();
    s.refuseV3 = true;
    s.message = MESSAGE;
    const { app, shown } = await playing();
    await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
    await vi.waitFor(() => expect(s.reports.length).toBeGreaterThanOrEqual(3), { timeout: 8_000 });
    expect(s.reports.slice(0, 2).map((r) => r.schemaVersion)).toEqual([3, 2]);
    expect(s.reports.slice(1).every((r) => r.schemaVersion === 2)).toBe(true);
    expect(s.reports.every((r) => r.errors.length === 0)).toBe(true);
    const diagnostics = document.getElementById('diagnostics')!;
    diagnostics.hidden = true;
    app.toggleDiagnostics();
    const row = (label: string): string | null | undefined =>
      [...diagnostics.querySelectorAll('dt')].find((dt) => dt.textContent === label)
        ?.nextElementSibling?.textContent;
    await vi.waitFor(() => expect(row('Heartbeat version')).toContain('refused version 3'));
    app.closeDiagnostics();
    s.message = null;
    await app.reset();
  }, 30_000);

  it('keeps the message while the server cannot be reached or answers nonsense, until its countdown ends', async () => {
    const s = server();
    const { app, shown, overlay } = await playing();
    s.message = { ...MESSAGE, remainingMs: 4_000 };
    await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
    // A reply that breaks the contract is a failed send: no crash, nothing blanked.
    s.malformed = true;
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(shown()).toBe(true);
    s.down = true;
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(shown()).toBe(true);
    expect(app.phase).toBe('playing');
    // At most 4 s after the last reply's heartbeat was sent, on the player's own timer.
    await vi.waitFor(() => expect(overlay().hidden).toBe(true), { timeout: 5_000 });
    expect(app.phase).toBe('playing');
    s.down = false;
    s.malformed = false;
    s.message = null;
    await app.reset();
  }, 30_000);

  it('leaves a message on screen to its countdown when the server stops speaking version 2', async () => {
    const s = server();
    const { app, shown, overlay } = await playing();
    s.message = { ...MESSAGE, remainingMs: 4_000 };
    await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
    // The API is rolled back: version 2 is refused, version 1 answered (and names nothing).
    s.refuseV2 = true;
    await vi.waitFor(() => expect(s.reports.at(-1)?.schemaVersion).toBe(1), { timeout: 5_000 });
    expect(shown()).toBe(true);
    await vi.waitFor(() => expect(overlay().hidden).toBe(true), { timeout: 6_000 });
    expect(app.phase).toBe('playing');
    s.message = null;
    await app.reset();
  }, 30_000);

  it('play records: hidden, then an emergency message, then a slate is over the content; the last batch goes on pagehide', async () => {
    const s = server();
    const { app, shown, overlay } = await playing();
    const screen = document.getElementById('screen')!;
    const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));
    const visibility = (state: 'hidden' | 'visible'): void => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      await pause();
      s.message = MESSAGE;
      await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
      await pause();
      // A slate too, and the page hidden: hidden wins over both.
      screen.hidden = false;
      visibility('hidden');
      await pause();
      // Visible again: the message wins over the slate.
      visibility('visible');
      await pause();
      // The message comes down: the slate is left.
      s.message = null;
      await vi.waitFor(() => expect(overlay().hidden).toBe(true), { timeout: 5_000 });
      await pause();
      screen.hidden = true;
      visibility('visible');
      await pause();
      expect(s.plays).toEqual([]);
      dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() => expect(s.plays).toHaveLength(1));
      const [last] = s.plays;
      expect(last?.keepalive).toBe(true);
      expect(last?.body.records.map((r) => r.obscured)).toEqual([
        'none',
        'emergency',
        'hidden',
        'emergency',
        'slate',
        'none',
      ]);
      expect(last?.body.records.at(-1)?.end).toBe('cut');
      expect(last?.body.records.every((r) => r.zone === 0 && r.itemIndex === 0)).toBe(true);
      expect(app.phase).toBe('playing');
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      await app.reset();
    }
  }, 30_000);

  it('takes the message down when the server revokes the player', async () => {
    const s = server();
    const { app, shown, overlay } = await playing();
    s.message = MESSAGE;
    await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
    s.revoked = true;
    await vi.waitFor(() => expect(app.phase).toBe('revoked'), { timeout: 8_000 });
    expect(overlay().hidden).toBe(true);
  }, 30_000);

  it('a content rectangle larger than the window is fitted and says so in the errors list (CMS-87)', async () => {
    const s = server();
    const state = new MemoryStateStore();
    const canvas = { width: innerWidth + 200, height: innerHeight + 200 };
    state.active = {
      manifest: makeManifestV3([makeAppItem(3_600_000)], {
        canvas,
        contentRect: { x: 0, y: 0, width: innerWidth + 100, height: innerHeight },
      }),
      activatedAt: '2026-11-14T02:00:00.000Z',
    };
    // The page's stylesheet is not loaded here, so the stage is given the window's size as it has
    // in the build; `afterEach` empties the body.
    const style = document.createElement('style');
    style.textContent = '#stage { position: fixed; inset: 0; }';
    document.body.append(style);
    const { app } = await playing(state);
    await vi.waitFor(
      () => {
        const misfits = s.reports.at(-1)?.errors.filter((e) => e.code === 'internal_error');
        expect(misfits).toHaveLength(1);
        expect(misfits?.[0]?.message).toContain('LED area does not fit');
        expect(misfits?.[0]?.publicationId).toBeNull();
      },
      { timeout: 8_000 },
    );
    await app.reset();
  }, 30_000);

  it('after a restart shows no message until a reply names one, even with one current before', async () => {
    const s = server();
    const state = new MemoryStateStore();
    const first = await playing(state);
    s.message = MESSAGE;
    await vi.waitFor(() => expect(first.shown()).toBe(true), { timeout: 5_000 });
    // The page goes (a reload, a power cut) and comes back while the network is down. The
    // fake platform's wipe keeps the store, so the next page starts from the same state.
    s.down = true;
    await first.app.reset();
    document.body.replaceChildren();
    const second = await playing(state);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(second.overlay().hidden).toBe(true);
    // The network is back and the server still names it: it shows again.
    s.down = false;
    await vi.waitFor(() => expect(second.shown()).toBe(true), { timeout: 5_000 });
    s.message = null;
    await second.app.reset();
  }, 30_000);
});

describe('[B23.5] PlayerApp web pages (CMS-18)', () => {
  // Answered at once by the browser's own error page, with no request to any network: the frame
  // "loads" all the same (the player cannot see inside it), so the item plays.
  const ADDRESS = 'https://localhost:1/board?site=1&key=s3cret';
  const ADDRESS_PARTS = ['localhost:1', 'board', 's3cret', 'site=1', 'https://'];

  /** A server that takes every report and every batch of play records, and keeps them. */
  function server() {
    const s = {
      reports: [] as unknown[],
      plays: [] as PlayBatch[],
      message: null as object | null,
    };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/player/manifest')) return new Response(null, { status: 304 });
      if (url.endsWith('/player/plays')) {
        const body = JSON.parse(init?.body as string) as PlayBatch;
        s.plays.push(body);
        return Response.json({ stored: body.records.length, dropped: 0, duplicate: false });
      }
      if (!url.endsWith('/player/heartbeat')) return new Response(null, { status: 404 });
      s.reports.push(JSON.parse(init?.body as string));
      return Response.json({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: null,
        serverTime: new Date().toISOString(),
        nextHeartbeatInMs: 1_000,
        emergency: s.message,
      });
    });
    return s;
  }

  /** Everything the player wrote to its console while `run` ran. */
  async function consoleOf(run: () => Promise<void>): Promise<string> {
    const written: unknown[][] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        written.push(args);
      }),
    );
    try {
      await run();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    return written
      .flat()
      .map((value) =>
        value instanceof Error
          ? `${value.name} ${value.message} ${value.stack ?? ''}`
          : String(value),
      )
      .join('\n');
  }

  async function boot(
    manifest: ReturnType<typeof makeManifestV6>,
    features: { window: boolean; frame: boolean },
  ) {
    const state = new MemoryStateStore();
    state.active = { manifest, activatedAt: '2026-11-14T02:00:00.000Z' };
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets: new MemoryAssetStore(),
      web: { window: null, features: () => Promise.resolve(features) },
    });
    const { app } = mount(platform);
    await app.boot();
    return app;
  }

  it('after a web item has played, no heartbeat, play record or console line holds its address, and its record says it was shown', async () => {
    const s = server();
    const manifest = makeManifestV6([
      makeWebItem({ url: ADDRESS, durationMs: 1_500 }),
      makeAppItem(1_500),
    ]);
    let app: Awaited<ReturnType<typeof boot>> | null = null;
    const said = await consoleOf(async () => {
      app = await boot(manifest, { window: false, frame: true });
      // The page in its frame, on screen.
      await vi.waitFor(
        () => {
          const frame = document.querySelector('[data-testid="active-layer"] iframe');
          expect(frame?.getAttribute('src')).toBe(ADDRESS);
        },
        { timeout: 8_000 },
      );
      // Then the app, then the page again, with heartbeats in between.
      await vi.waitFor(
        () =>
          expect(
            document.querySelector('[data-testid="active-layer"][data-kind="app"]'),
          ).not.toBeNull(),
        { timeout: 8_000 },
      );
      await vi.waitFor(() => expect(s.reports.length).toBeGreaterThanOrEqual(2), {
        timeout: 8_000,
      });
      dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() => expect(s.plays.length).toBeGreaterThanOrEqual(1), { timeout: 8_000 });
    });
    try {
      const records = s.plays.flatMap((batch) => batch.records);
      // The page was shown: its turn has a record, by index, as any item's.
      expect(records.some((record) => record.itemIndex === 0 && record.end === 'completed')).toBe(
        true,
      );
      const sent = JSON.stringify([s.reports, s.plays]);
      for (const part of ADDRESS_PARTS) {
        expect(sent).not.toContain(part);
        expect(said).not.toContain(part);
      }
    } finally {
      await (app as Awaited<ReturnType<typeof boot>> | null)?.reset();
    }
  }, 40_000);

  it('[B23.6] an emergency message takes the page off the screen at once, shows none while it is active, and the page comes back after it', async () => {
    const s = server();
    const manifest = makeManifestV6([makeWebItem({ url: ADDRESS, durationMs: 3_600_000 })]);
    const app = await boot(manifest, { window: false, frame: true });
    try {
      const frames = (): number => document.querySelectorAll('#stage iframe').length;
      await vi.waitFor(() => expect(frames()).toBe(1), { timeout: 8_000 });
      const first = document.querySelector('#stage iframe');

      s.message = {
        id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a81',
        severity: 'emergency',
        content: { type: 'text', heading: 'Evacuate the building', body: 'Use the nearest exit.' },
        remainingMs: 60_000,
      };
      const overlay = (): HTMLElement => document.getElementById('emergency')!;
      await vi.waitFor(() => expect(overlay().hidden).toBe(false), { timeout: 8_000 });
      // The message is drawn and nothing of the page runs on under it.
      expect(frames()).toBe(0);
      expect(first?.isConnected).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(frames()).toBe(0);
      expect(app.phase).toBe('playing');

      s.message = null;
      await vi.waitFor(() => expect(overlay().hidden).toBe(true), { timeout: 8_000 });
      // A fresh load of the page, not the frame that was removed.
      await vi.waitFor(() => expect(frames()).toBe(1), { timeout: 8_000 });
      expect(document.querySelector('#stage iframe')).not.toBe(first);
    } finally {
      await app.reset();
    }
  }, 40_000);

  it('after a web item has failed, the error names the item and never the address, and a page that was not shown has no play record', async () => {
    const s = server();
    // A device whose image has neither web feature: the first page fails, and the app plays on.
    const manifest = makeManifestV6([
      makeAppItem(1_200),
      makeWebItem({ url: ADDRESS, durationMs: 60_000 }),
    ]);
    let app: Awaited<ReturnType<typeof boot>> | null = null;
    const said = await consoleOf(async () => {
      app = await boot(manifest, { window: false, frame: false });
      await vi.waitFor(
        () => {
          const errors = s.reports.flatMap(
            (report) => (report as { errors: { code: string; message: string }[] }).errors,
          );
          expect(errors.map((error) => [error.code, error.message])).toContainEqual([
            'playback_error',
            'this screen cannot show a web page (item 2)',
          ]);
        },
        { timeout: 15_000 },
      );
      dispatchEvent(new Event('pagehide'));
      await vi.waitFor(() => expect(s.plays.length).toBeGreaterThanOrEqual(1), { timeout: 8_000 });
    });
    try {
      expect(document.querySelector('iframe')).toBeNull();
      const records = s.plays.flatMap((batch) => batch.records);
      expect(records.length).toBeGreaterThan(0);
      expect(records.every((record) => record.itemIndex === 0)).toBe(true);
      const sent = JSON.stringify([s.reports, s.plays]);
      for (const part of ADDRESS_PARTS) {
        expect(sent).not.toContain(part);
        expect(said).not.toContain(part);
      }
    } finally {
      await (app as Awaited<ReturnType<typeof boot>> | null)?.reset();
    }
  }, 40_000);
});

describe('PlayerApp run (copied players, docs/licence-copied-players-design.md section 6.2)', () => {
  interface Sent {
    readonly url: string;
    readonly text: string;
  }

  /** An API with heartbeat version 3; every request is kept whole, headers and body. */
  function server() {
    const sent: Sent[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const headers = JSON.stringify([...new Headers(init?.headers).entries()]);
      sent.push({
        url,
        text: `${url} ${headers} ${typeof init?.body === 'string' ? init.body : ''}`,
      });
      if (url.endsWith('/player/manifest')) return new Response(null, { status: 304 });
      if (url.endsWith('/player/plays')) {
        const body = JSON.parse(init?.body as string) as PlayBatch;
        return Response.json({ stored: body.records.length, dropped: 0, duplicate: false });
      }
      if (!url.endsWith('/player/heartbeat')) return new Response(null, { status: 204 });
      return Response.json({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: null,
        serverTime: new Date().toISOString(),
        nextHeartbeatInMs: 1_000,
        emergency: null,
      });
    });
    const reports = () =>
      sent
        .filter((s) => s.url.endsWith('/player/heartbeat'))
        .map(
          (s) =>
            JSON.parse(s.text.slice(s.text.indexOf(' {') + 1)) as {
              schemaVersion: number;
              run?: string;
            },
        );
    return { sent, reports };
  }

  async function page(state: MemoryStateStore) {
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets: new MemoryAssetStore(),
    });
    const { app, diagnostics } = mount(platform);
    await app.boot();
    await vi.waitFor(() => expect(app.phase).toBe('playing'), { timeout: 8_000 });
    return { app, diagnostics };
  }

  it('sends one run in every report of a page and another after a reload, and keeps it nowhere else', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(
          args.map((a) => (typeof a === 'string' ? a : String(JSON.stringify(a)))).join(' '),
        );
      });
    }
    const state = new MemoryStateStore();
    state.active = {
      manifest: makeManifestV3([makeAppItem(3_600_000)]),
      activatedAt: '2026-11-14T02:00:00.000Z',
    };

    const first = server();
    const { app: before } = await page(state);
    await vi.waitFor(() => expect(first.reports().length).toBeGreaterThanOrEqual(3), {
      timeout: 8_000,
    });
    const runs = new Set(first.reports().map((r) => r.run));
    expect(first.reports().every((r) => r.schemaVersion === 3)).toBe(true);
    expect(runs.size).toBe(1);
    const [run] = [...runs];
    expect(run).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    if (run === undefined) throw new Error('no run');
    await before.reset(); // its release request is checked below too
    vi.unstubAllGlobals();

    // A reload, with the same storage.
    const second = server();
    const { app: after, diagnostics } = await page(state);
    await vi.waitFor(() => expect(second.reports().length).toBeGreaterThanOrEqual(2), {
      timeout: 8_000,
    });
    const again = new Set(second.reports().map((r) => r.run));
    expect(again.size).toBe(1);
    expect(again.has(run)).toBe(false);

    // Nowhere else: no other request, no state the page keeps (the store every platform writes;
    // web storage is refused by lint), no cookie, no console line.
    const elsewhere = [...first.sent, ...second.sent].filter(
      (s) => !s.url.endsWith('/player/heartbeat'),
    );
    expect(elsewhere.some((s) => s.url.endsWith('/player/manifest'))).toBe(true);
    expect(elsewhere.some((s) => s.url.endsWith('/player/registration'))).toBe(true);
    for (const s of elsewhere) expect(s.text).not.toContain(run);
    const kept = JSON.stringify({
      registration: state.registration,
      active: state.active,
      staging: state.staging,
      errors: state.errors,
      pairing: state.pairing,
      clock: state.clock,
      seq: state.seq,
    });
    expect(kept).not.toContain(run);
    expect(document.cookie).not.toContain(run);
    expect(logged.join('\n')).not.toContain(run);
    // Nor the page: the diagnostics panel (opened), the rest of the DOM, the window's name.
    diagnostics.hidden = true;
    after.toggleDiagnostics();
    await vi.waitFor(() => expect(diagnostics.textContent).toContain('Heartbeat version'), {
      timeout: 5_000,
    });
    const again2 = [...again][0] ?? '';
    for (const r of [run, again2]) {
      expect(new XMLSerializer().serializeToString(document)).not.toContain(r);
      expect(window.name).not.toContain(r);
    }
    after.closeDiagnostics();
    await after.reset();
  }, 30_000);
});
