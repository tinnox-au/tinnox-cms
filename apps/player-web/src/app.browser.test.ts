// PlayerApp's start-up and local reset with a platform the test controls (src/platform/platform.ts),
// so the paths that only the device build takes in real use run here too: a storage that cannot
// be opened at first, the retry behind the fatal screen, the alive state while it is shown, and the
// reset (docs/linux-player-build-plan.md, step 9), and the player's clock wired to the store and
// the heartbeat (step 16, OFF-06). It runs in the component project, in headless Chromium, because
// PlayerApp needs a real DOM.
import {
  HeartbeatV4Schema,
  manifestEtag,
  ROUTES,
  type HeartbeatV4,
  type Manifest,
  type ManifestV3,
  type ManifestVersion,
  type PlayBatch,
} from '@tinnox/contracts';
import { holdingManifest, type HoldingDisplay } from '@tinnox/domain';
import { contractPairing, contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  DISPLAY_ID,
  EVERY_DAY,
  makeAppItem,
  makeAsset,
  makeManifestV3,
  makeManifestV4,
  makeManifestV6,
  makeWebItem,
  MemoryAssetStore,
  MemoryStateStore,
  sha256Of,
  type TestAsset,
} from './core/fakes.test-support.ts';
import type { PlayerPhase } from './core/machine.ts';
import {
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  twoWaysMapDocument,
  type TestMap,
} from './core/maps.test-support.ts';
import { ScreenSound } from './core/sound.ts';
import { EmergencyLayer } from './ui/emergency-layer.ts';
import type { Clock, RegistrationRecord, StateStore } from './core/types.ts';
import type { PlatformWeb } from './core/web.ts';
import type {
  MediaOwner,
  OpenFailure,
  PlayerPlatform,
  PlayerStorage,
} from './platform/platform.ts';
import stylesheet from './styles.css?inline';
import { RESET_PRESS_GAP_MS } from './ui/screens.ts';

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
  /** What each purge of the media stores was told to keep; null for nothing. */
  readonly purges: (MediaOwner | null)[];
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
  readonly device?: boolean;
}): FakePlatform {
  let opens = 0;
  let wipes = 0;
  const purges: (MediaOwner | null)[] = [];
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
    closuresFor: () => null,
    purgeMedia: (keep) => {
      purges.push(keep);
      return Promise.resolve();
    },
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
    purges,
    alive: () => alive(),
    nothingDue: () => nothingDue(),
    version: 'player-test/0',
    manifestVersion: options.manifestVersion ?? 6,
    device: options.device ?? false,
    web: options.web ?? {
      window: null,
      features: () => Promise.resolve({ window: false, frame: true, touch: false, sound: true }),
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
  vi.useRealTimers();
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

    // The first press only asks (docs/wayfinding-kiosk-design.md, K10).
    vi.useFakeTimers({ toFake: ['performance'] });
    button?.click();
    expect(app.phase).toBe('revoked');
    vi.advanceTimersByTime(RESET_PRESS_GAP_MS);
    button?.click();
    vi.useRealTimers();

    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
    expect(platform.wipes).toBe(1);
    expect(app.phase).toBe('resetting');
  });
});

describe('PlayerApp on a device, unregistered (K10)', () => {
  /** What two presses of the reset button by `pointerType`, a second apart, wipe. */
  async function wipesAfter(touch: boolean | null, pointerType: string): Promise<number> {
    const platform = fakePlatform({
      retryMs: RETRY_MS,
      opens: [],
      device: true,
      web: {
        window: null,
        features: () => Promise.resolve({ window: false, frame: true, touch, sound: false }),
      },
    });
    const { app, screen } = mount(platform);
    await app.boot();
    const button = screen.querySelector('[data-testid="reset-player"]');
    expect(button).not.toBeNull();
    vi.useFakeTimers({ toFake: ['performance'] });
    for (let n = 0; n < 2; n += 1) {
      button?.dispatchEvent(new PointerEvent('click', { pointerType, bubbles: true }));
      vi.advanceTimersByTime(RESET_PRESS_GAP_MS);
    }
    vi.useRealTimers();
    // The reset goes through a few awaits before it wipes.
    await new Promise((resolve) => setTimeout(resolve, 50));
    return platform.wipes;
  }

  it.each([true, null])(
    'takes a mouse only while its image answers %s about touch',
    async (touch) => {
      expect(await wipesAfter(touch, 'touch')).toBe(0);
      document.body.replaceChildren();
      expect(await wipesAfter(touch, 'mouse')).toBe(1);
    },
  );

  it('takes a finger once its image has said it has no touch', async () => {
    expect(await wipesAfter(false, 'touch')).toBe(1);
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
          // The server answers in the version it was asked in.
          const asked = (JSON.parse(init?.body as string) as { schemaVersion: number })
            .schemaVersion;
          return Response.json({
            accepted: true,
            ignoredReason: null,
            desiredPublicationId: manifest.publicationId,
            serverTime,
            nextHeartbeatInMs: 1_000,
            ...(asked >= 2 ? { emergency: null } : {}),
            ...(asked >= 4 ? { sound: { muted: true, volume: 50 } } : {}),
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
    readonly sound?: string;
    readonly errors: { code: string; message: string; publicationId: string | null }[];
  }

  /**
   * A server with heartbeat version 4, or one whose `newest` is older, and what it was told.
   */
  function server() {
    const s = {
      message: null as object | null,
      newest: 4,
      sound: { muted: true, volume: 50 },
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
      if (report.schemaVersion > s.newest)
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
      return Response.json({
        ...reply,
        emergency: s.message,
        ...(report.schemaVersion >= 4 && { sound: s.sound }),
      });
    });
    return s;
  }

  /** A paired player playing one long item, and the elements a viewer would look at. */
  async function playing(
    state = new MemoryStateStore(),
    web?: NonNullable<Parameters<typeof fakePlatform>[0]['web']>,
  ) {
    state.active ??= {
      manifest: makeManifestV3([makeAppItem(3_600_000)]),
      activatedAt: '2026-11-14T02:00:00.000Z',
    };
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets: new MemoryAssetStore(),
      ...(web && { web }),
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
    expect(s.reports.every((r) => r.schemaVersion === 4)).toBe(true);
    await app.reset();
  }, 30_000);

  it.each([
    [true, 'on'],
    [false, 'blocked'],
    // The device has not answered.
    [null, 'blocked'],
  ])(
    'says of its sound, when the image can play it: %s, that it is %s',
    async (sound, said) => {
      const s = server();
      s.sound = { muted: false, volume: 50 };
      const features = { window: false, frame: false, touch: null, sound };
      const { app } = await playing(new MemoryStateStore(), {
        window: null,
        features: () => Promise.resolve(features),
      });
      await vi.waitFor(() => expect(s.reports.length).toBeGreaterThanOrEqual(3), {
        timeout: 8_000,
      });
      expect(s.reports[0]?.sound).toBe('muted');
      expect(s.reports.at(-1)?.sound).toBe(said);
      await app.reset();
    },
    30_000,
  );

  it('silences the videos for a message that cannot be drawn, and gives their sound back after it', async () => {
    const s = server();
    const { app, overlay } = await playing();
    const draw = vi.spyOn(EmergencyLayer.prototype, 'show').mockReturnValue(false);
    const hold = vi.spyOn(ScreenSound.prototype, 'hold');
    const release = vi.spyOn(ScreenSound.prototype, 'release');
    s.message = MESSAGE;
    await vi.waitFor(() => expect(draw).toHaveBeenCalled(), { timeout: 5_000 });
    expect(overlay().hidden).toBe(true);
    expect(hold).toHaveBeenLastCalledWith('message');
    release.mockClear();
    s.message = null;
    await vi.waitFor(() => expect(release).toHaveBeenCalledWith('message'), { timeout: 5_000 });
    draw.mockRestore();
    await app.reset();
  }, 30_000);

  it('new player, old server: falls back to versions 3, 2 and 1 once, says so in diagnostics (not as a delivery error), and shows no message', async () => {
    const s = server();
    s.newest = 1;
    s.message = MESSAGE;
    const { app } = await playing();
    await vi.waitFor(() => expect(s.reports.length).toBeGreaterThanOrEqual(5), { timeout: 8_000 });
    expect(s.reports.filter((r) => r.schemaVersion === 3)).toHaveLength(1);
    expect(s.reports.filter((r) => r.schemaVersion === 2)).toHaveLength(1);
    expect(s.reports.slice(0, 3).map((r) => r.schemaVersion)).toEqual([4, 3, 2]);
    expect(s.reports.slice(3).every((r) => r.schemaVersion === 1 && !('emergency' in r))).toBe(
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

  it.each([
    [3, [4, 3]],
    [2, [4, 3, 2]],
  ])(
    'API whose newest version is %d: falls back to it once and still shows the message',
    async (newest, steps) => {
      const s = server();
      s.newest = newest;
      s.message = MESSAGE;
      const { app, shown } = await playing();
      await vi.waitFor(() => expect(shown()).toBe(true), { timeout: 5_000 });
      await vi.waitFor(() => expect(s.reports.length).toBeGreaterThanOrEqual(3), {
        timeout: 8_000,
      });
      expect(s.reports.slice(0, steps.length).map((r) => r.schemaVersion)).toEqual(steps);
      expect(s.reports.slice(steps.length - 1).every((r) => r.schemaVersion === newest)).toBe(true);
      expect(s.reports.every((r) => r.errors.length === 0)).toBe(true);
      const diagnostics = document.getElementById('diagnostics')!;
      diagnostics.hidden = true;
      app.toggleDiagnostics();
      const row = (label: string): string | null | undefined =>
        [...diagnostics.querySelectorAll('dt')].find((dt) => dt.textContent === label)
          ?.nextElementSibling?.textContent;
      await vi.waitFor(() =>
        expect(row('Heartbeat version')).toContain(`refused version ${String(newest + 1)}`),
      );
      app.closeDiagnostics();
      s.message = null;
      await app.reset();
    },
    30_000,
  );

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
    s.newest = 1;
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
    const ended = vi.spyOn(ScreenSound.prototype, 'end');
    s.revoked = true;
    await vi.waitFor(() => expect(app.phase).toBe('revoked'), { timeout: 8_000 });
    expect(overlay().hidden).toBe(true);
    // The message's end is not the end of its silence: no video is heard behind the revoked screen.
    expect(ended).toHaveBeenCalledTimes(1);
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
    const hide = vi.spyOn(ScreenSound.prototype, 'hide');
    const { app } = await playing(state);
    // Every placement also tells the sound which zones are out of the picture (CMS-242).
    expect(hide).toHaveBeenLastCalledWith(new Set());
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

describe('PlayerApp what is closed on its maps (CMS-168)', () => {
  /**
   * A paired player that plays `manifest`, before a server with nothing to say but `closures`, and
   * `pushed`, whose files never come, or not before `files` says so.
   */
  async function playing(
    manifest: Manifest,
    map: TestMap,
    closures: () => Response,
    pushed?: Manifest,
    files: Promise<Response> = new Promise(() => undefined),
  ) {
    const asked: string[] = [];
    const server = { pushed };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      asked.push(url);
      if (url.endsWith(ROUTES.playerClosures)) return closures();
      if (url.endsWith('/player/manifest'))
        return server.pushed === undefined
          ? new Response(null, { status: 304 })
          : Response.json({ manifest: server.pushed });
      if (url.endsWith('/player/media-urls')) return (await files).clone();
      return new Response(null, { status: 404 });
    });
    const state = new MemoryStateStore();
    state.active = { manifest, activatedAt: '2026-12-22T02:00:00.000Z' };
    const assets = new MemoryAssetStore();
    assets.blobs.set(map.map.sha256, new Blob([map.data], { type: 'application/json' }));
    const platform = fakePlatform({
      retryMs: null,
      opens: [() => Promise.resolve(state)],
      assets,
      manifestVersion: 7,
    });
    // Without a network the screen says that it may not know: not this computer's own network.
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const { app } = mount(platform);
    onTestFinished(async () => {
      await app.reset();
      online.mockRestore();
    });
    await app.boot();
    const questions = () => asked.filter((url) => url.endsWith('/closures'));
    return { app, state, platform, online, server, asked: questions };
  }

  it('asks at its start, draws the way round, and says so when its network goes', async () => {
    const map = await makeMap(twoWaysMapDocument());
    const { assetId } = map.map;
    const p = await playing(makeManifestV7([makeWayfindingItem(map.map)]), map, () =>
      Response.json({ maps: [{ assetId, kept: true, paths: ['short'], connectors: [] }] }),
    );
    const stage = document.getElementById('stage')!;
    // Only the layer on the screen: the one still hidden can hold the line before its rows.
    const shown = () =>
      stage.querySelector('[data-testid="active-layer"]')?.textContent ?? 'nothing shown';
    await vi.waitFor(() => expect(shown()).toContain('Some paths are closed for now.'), {
      timeout: 8_000,
    });
    // At once: the line never stands beside the time of the old way.
    expect(shown()).toContain('2 min');
    expect(p.asked()).toHaveLength(1);
    // The device's clock is set a day on: the answer is as old as it was.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 86_400_000 });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(stage.textContent).toContain('Some paths are closed for now.');
    p.online.mockReturnValue(false);
    await vi.waitFor(
      () => expect(stage.textContent).toContain('may not know which paths are closed.'),
      { timeout: 4_000 },
    );
  }, 20_000);

  it('tells a map in another zone too', async () => {
    const map = await makeMap(twoWaysMapDocument());
    const { assetId } = map.map;
    const half = (y: number) => ({
      rect: { x: 0, y, width: 1920, height: 540 },
      count: 1,
      transition: 'cut' as const,
      shuffle: false,
    });
    await playing(
      makeManifestV7([makeAppItem(3_600_000), makeWayfindingItem(map.map)], {
        canvas: { width: 1920, height: 1080 },
        contentRect: null,
        zones: [half(0), half(540)],
      }),
      map,
      () => Response.json({ maps: [{ assetId, kept: true, paths: ['short'], connectors: [] }] }),
    );
    await vi.waitFor(
      () =>
        expect(document.getElementById('stage')?.textContent).toContain(
          'Some paths are closed for now.',
        ),
      { timeout: 8_000 },
    );
  }, 12_000);

  it('asks for a map on its way, so that its first turn knows what is closed', async () => {
    const plays = makeManifestV7([makeAppItem(3_600_000)]);
    const [onItsWay, other] = [await makeMap(twoWaysMapDocument()), await makeMap()];
    const p = await playing(
      plays,
      other,
      () => Response.json({ maps: [] }),
      makeManifestV7([makeWayfindingItem(onItsWay.map)], { publicationId: crypto.randomUUID() }),
    );
    await vi.waitFor(() => expect(p.asked()).toHaveLength(1), { timeout: 8_000 });
    expect(p.state.active?.manifest).toBe(plays);
  }, 12_000);

  it('asks no more for a map whose update failed, until that is tried again', async () => {
    const [onItsWay, other] = [await makeMap(twoWaysMapDocument()), await makeMap()];
    const pushed = makeManifestV7([makeWayfindingItem(onItsWay.map)], {
      publicationId: crypto.randomUUID(),
    });
    let answerFiles: (answer: Response) => void = () => undefined;
    const p = await playing(
      makeManifestV7([makeAppItem(3_600_000)]),
      other,
      () => Response.json({ maps: [] }),
      pushed,
      new Promise((resolve) => (answerFiles = resolve)),
    );
    await vi.waitFor(() => expect(p.asked()).toHaveLength(1), { timeout: 8_000 });
    answerFiles(new Response(null, { status: 404 }));
    await vi.waitFor(() => expect(p.state.staging?.phase).toBe('failed'), { timeout: 5_000 });
    // The server wants what plays again: the record of the update stays.
    p.server.pushed = undefined;
    dispatchEvent(new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    expect(p.state.staging?.phase).toBe('failed');
    expect(p.asked()).toHaveLength(1);
    p.server.pushed = pushed;
    dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(p.asked()).toHaveLength(2), { timeout: 5_000 });
  }, 25_000);

  it('is revoked by the answer to it, as by any other', async () => {
    const map = await makeMap();
    const p = await playing(
      makeManifestV7([makeWayfindingItem(map.map)]),
      map,
      () => new Response(null, { status: 401 }),
    );
    await vi.waitFor(() => expect(p.app.phase).toBe('revoked'), { timeout: 8_000 });
    await vi.waitFor(() =>
      expect(p.platform.purges.filter((keep) => keep === null)).toHaveLength(2),
    );
    expect(p.state.registration?.deviceToken).toBeNull();
    expect(document.getElementById('stage')?.textContent).toBe('');
    expect(p.asked()).toHaveLength(1);
  }, 12_000);

  it('asks nothing while its content holds no map', async () => {
    const p = await playing(makeManifestV7([makeAppItem(3_600_000)]), await makeMap(), () =>
      Response.json({ maps: [] }),
    );
    await vi.waitFor(() => expect(p.app.phase).toBe('playing'), { timeout: 8_000 });
    dispatchEvent(new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(p.asked()).toEqual([]);
  }, 12_000);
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
        sound: { muted: true, volume: 50 },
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
      web: {
        window: null,
        features: () => Promise.resolve({ ...features, touch: false, sound: false }),
      },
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

  /** An API with heartbeat version 4; every request is kept whole, headers and body. */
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
        sound: { muted: true, volume: 50 },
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
    expect(first.reports().every((r) => r.schemaVersion === 4)).toBe(true);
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

// docs/licence-email-phase-design.md, sections 6.2 to 6.7 and 11: the API answers the manifest poll
// with a ready-made manifest while a screen is held, and with the stored publication again after
// it. The player knows of holds only that it keeps its files during one (core/staging.ts); these hold
// that what it does with any manifest gives the holding screen the design describes.
describe('PlayerApp holding screen', () => {
  const API = 'http://127.0.0.1:9';
  /** Ids as apps/api/src/holding.ts makes them: version 8. */
  const HELD_ID = '9c1f0b7e-52d4-8a36-b0c8-6e7f1a2b3c4d';
  const HELD_ID_TURNED = '1d7a4e20-8b3c-8f59-9e61-0a4b5c6d7e8f';
  const HELD_WORDS = 'Screen paused\nThe owner can turn it back on.';
  const DISPLAY: HoldingDisplay = {
    id: DISPLAY_ID,
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    rotation: 0,
    workingHours: null,
    timeZone: 'Australia/Sydney',
  };
  const heldManifest = (
    publicationId: string,
    display: Partial<HoldingDisplay> = {},
  ): ManifestV3 => ({ ...holdingManifest({ ...DISPLAY, ...display }), publicationId });

  /** Undone after each test, last first, before the file's `afterEach` empties the body. */
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const undo of cleanup.splice(0).reverse()) await undo();
  });

  /** The page's own stylesheet, for these tests only. */
  beforeEach(() => {
    const style = document.createElement('style');
    style.textContent = stylesheet;
    document.body.append(style);
  });

  /** An image the browser really decodes, on screen for an hour. */
  async function picture(colour: string): Promise<TestAsset> {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    const context = canvas.getContext('2d')!;
    context.fillStyle = colour;
    context.fillRect(0, 0, 64, 36);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png');
    });
    const data = new Uint8Array(await blob!.arrayBuffer());
    const { asset } = await makeAsset(0, { durationMs: 3_600_000 });
    return { data, asset: { ...asset, bytes: data.byteLength, sha256: await sha256Of(data) } };
  }

  /** The player API as these tests need it: one manifest at a time, and media answered by hand. */
  function server(manifest: Manifest, now: () => number = Date.now) {
    const s = {
      manifest,
      media: new Map<string, () => Promise<Response> | Response>(),
      mediaAsked: [] as string[],
      reports: [] as HeartbeatV4[],
      revoked: false,
    };
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
      const { publicationId } = s.manifest;
      if (s.revoked) return new Response(null, { status: 401 });
      if (path === ROUTES.playerManifest) {
        const known = new Headers(init?.headers).get('if-none-match');
        return known === manifestEtag(publicationId)
          ? new Response(null, { status: 304 })
          : Response.json({ manifest: s.manifest });
      }
      if (path === ROUTES.playerHeartbeat) {
        // The contract the server checks a report against, the holding id in it included.
        s.reports.push(HeartbeatV4Schema.parse(JSON.parse(init?.body as string)));
        return Response.json({
          accepted: true,
          ignoredReason: null,
          desiredPublicationId: publicationId,
          serverTime: new Date(now()).toISOString(),
          nextHeartbeatInMs: 1_000,
          emergency: null,
          sound: { muted: true, volume: 50 },
        });
      }
      if (path === ROUTES.playerMediaUrls) {
        const asked = JSON.parse(init?.body as string) as { assetIds: string[] };
        return Response.json({
          publicationId,
          urls: asked.assetIds.map((assetId) => ({
            assetId,
            url: `${API}${ROUTES.playerMedia(assetId)}`,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          })),
        });
      }
      for (const [assetId, answer] of s.media) {
        if (path !== ROUTES.playerMedia(assetId)) continue;
        s.mediaAsked.push(assetId);
        return answer();
      }
      return new Response(null, { status: 404 });
    });
    return s;
  }

  const activeLayer = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('[data-testid="active-layer"]');

  /** What a viewer sees: a slate, a picture (its asset id), an app's words, or nothing. */
  function drawn(): string {
    if (!document.getElementById('screen')!.hidden) return 'slate';
    const layer = activeLayer();
    if (layer?.checkVisibility({ visibilityProperty: true }) !== true) return 'blank';
    return layer.dataset.assetId ?? layer.innerText;
  }

  /** Everything drawn from now on, in order, read at every change of the page. */
  function watch(): string[] {
    const seen = [drawn()];
    const observer = new MutationObserver(() => {
      const now = drawn();
      if (now !== seen.at(-1)) seen.push(now);
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    cleanup.push(() => {
      observer.disconnect();
    });
    return seen;
  }

  async function boot(
    state: MemoryStateStore,
    assets: MemoryAssetStore,
    wallClock: Clock = { now: Date.now },
  ) {
    const platform = fakePlatform({ retryMs: null, opens: [() => Promise.resolve(state)], assets });
    const { app, diagnostics } = mount(platform, undefined, { wallClock });
    diagnostics.hidden = true;
    cleanup.push(() => app.reset());
    await app.boot();
    return { app, platform };
  }

  /** The player has reported that it holds and plays this publication, with nothing on the way. */
  const reportsPlaying = (s: { reports: HeartbeatV4[] }, publicationId: string) =>
    vi.waitFor(
      () =>
        expect(s.reports.at(-1)).toMatchObject({
          downloadedPublicationId: publicationId,
          activePublicationId: publicationId,
          playerState: 'playing',
          staging: null,
          errors: [],
        }),
      { timeout: 10_000 },
    );

  it('stages the holding manifest with no media to fetch, draws "Screen paused" and reports its id', async () => {
    const s = server(heldManifest(HELD_ID));
    const state = new MemoryStateStore();
    await boot(state, new MemoryAssetStore());

    await vi.waitFor(() => expect(drawn()).toBe(HELD_WORDS), { timeout: 8_000 });
    const layer = activeLayer()!;
    const colours = getComputedStyle(layer.firstElementChild!);
    expect(colours.color).toBe('rgb(255, 255, 255)');
    expect(colours.backgroundColor).toBe('rgb(30, 42, 58)');
    expect(layer.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2))).toBe(true);
    expect(state.active?.manifest).toEqual(s.manifest);
    expect(s.mediaAsked).toEqual([]);
    await reportsPlaying(s, HELD_ID);
  }, 30_000);

  it('is black outside the working hours, and draws the holding screen when they begin', async () => {
    // Monday 21 December 2026, 22:00 in Sydney; every day opens at 08:00.
    let now = Date.UTC(2026, 11, 21, 11, 0, 0);
    const hours = EVERY_DAY.map(() => ({ start: '08:00', end: '18:00' }));
    server(heldManifest(HELD_ID, { workingHours: hours }), () => now);
    const { app, platform } = await boot(new MemoryStateStore(), new MemoryAssetStore(), {
      now: () => now,
    });

    await vi.waitFor(() => expect(platform.nothingDue()).toBe(true), { timeout: 8_000 });
    expect(app.phase).toBe('idle');
    expect(drawn()).toBe('blank');
    expect(document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.id).toBe('stage');
    expect(getComputedStyle(document.getElementById('stage')!).backgroundColor).toBe(
      'rgb(0, 0, 0)',
    );

    // Tuesday, 08:00.
    now += 10 * 60 * 60_000;
    await vi.waitFor(() => expect(drawn()).toBe(HELD_WORDS), { timeout: 12_000 });
  }, 30_000);

  it('keeps the holding screen while a file of content changed during the hold is pending, missing or corrupt, and switches with no blank once every file is verified', async () => {
    const [first, old] = [await picture('#cc0000'), await picture('#00cc00')];
    const second = await picture('#0000cc');
    const own = makeManifestV3([first.asset, old.asset]);
    const changed = makeManifestV3([first.asset, second.asset]);
    const state = new MemoryStateStore();
    state.active = { manifest: own, activatedAt: '2026-12-19T02:00:00.000Z' };
    const assets = new MemoryAssetStore();
    assets.seed(first);
    assets.seed(old);
    const s = server(own);
    await boot(state, assets);
    await vi.waitFor(() => expect(drawn()).toBe(first.asset.assetId), { timeout: 8_000 });

    // The hold starts: the player lets go of its own content, and keeps its files.
    const seen = watch();
    s.manifest = heldManifest(HELD_ID);
    await vi.waitFor(() => expect(drawn()).toBe(HELD_WORDS), { timeout: 10_000 });
    await reportsPlaying(s, HELD_ID);
    expect(await assets.list()).toEqual([first.asset.sha256, old.asset.sha256]);

    /** Still on the holding screen, in what it draws, keeps and reports. */
    const stillHeld = (staging: Partial<HeartbeatV4['staging'] & object>, errors: string[]) =>
      vi.waitFor(
        () => {
          const report = s.reports.at(-1);
          expect(report?.staging).toMatchObject({
            publicationId: changed.publicationId,
            ...staging,
          });
          expect(report?.errors.map((error) => error.code)).toEqual(errors);
          expect(report?.downloadedPublicationId).toBe(HELD_ID);
          expect(report?.activePublicationId).toBe(HELD_ID);
          expect(state.active?.manifest.publicationId).toBe(HELD_ID);
          expect(seen).toEqual([first.asset.assetId, HELD_WORDS]);
        },
        { timeout: 10_000 },
      );

    // The hold ends. The first file is there already; the second is on its way.
    let answerSecond: (response: Response) => void = () => undefined;
    s.media.set(
      second.asset.assetId,
      () =>
        new Promise((resolve) => {
          answerSecond = resolve;
        }),
    );
    s.manifest = changed;
    await stillHeld({ phase: 'downloading', assetsDone: 1, assetsTotal: 2 }, []);

    // It cannot be had.
    answerSecond(new Response(null, { status: 404 }));
    await stillHeld({ phase: 'failed', assetsDone: 1 }, ['download_failed']);

    // The next try (the network returned) gets as many bytes, but not the right ones.
    const corrupt = second.data.slice();
    corrupt[corrupt.length - 1] = (corrupt.at(-1) ?? 0) ^ 0xff;
    s.media.set(second.asset.assetId, () => new Response(corrupt));
    dispatchEvent(new Event('online'));
    await stillHeld({ phase: 'failed', assetsDone: 1 }, ['integrity_mismatch', 'download_failed']);
    expect(await assets.list()).toEqual([first.asset.sha256, old.asset.sha256]);

    // The right bytes: verified, and only then on screen.
    s.media.set(second.asset.assetId, () => new Response(second.data));
    dispatchEvent(new Event('online'));
    await reportsPlaying(s, changed.publicationId);
    expect(seen).toEqual([first.asset.assetId, HELD_WORDS, first.asset.assetId]);
    expect(s.mediaAsked).toEqual([
      second.asset.assetId,
      second.asset.assetId,
      second.asset.assetId,
    ]);
    // What only the content before the hold needed goes now.
    await vi.waitFor(async () =>
      expect(await assets.list()).toEqual([first.asset.sha256, second.asset.sha256]),
    );
  }, 60_000);

  it('keeps its files through a hold and a restart, and is back on its own content with no blank and no request for media', async () => {
    const [first, second] = [await picture('#cc0000'), await picture('#00cc00')];
    const own = makeManifestV3([first.asset, second.asset]);
    const state = new MemoryStateStore();
    state.active = { manifest: own, activatedAt: '2026-12-19T02:00:00.000Z' };
    const assets = new MemoryAssetStore();
    assets.seed(first);
    assets.seed(second);
    const s = server(own);
    const before = await boot(state, assets);
    await vi.waitFor(() => expect(drawn()).toBe(first.asset.assetId), { timeout: 8_000 });
    s.manifest = heldManifest(HELD_ID);
    await reportsPlaying(s, HELD_ID);
    expect(assets.deleted).toEqual([]);

    // The page goes and comes back during the hold. The fake platform's wipe keeps the stores.
    await before.app.reset();
    for (const id of ['stage', 'screen', 'diagnostics']) document.getElementById(id)!.remove();
    s.reports.length = 0;
    const { platform } = await boot(state, assets);
    await reportsPlaying(s, HELD_ID);
    expect(drawn()).toBe(HELD_WORDS);
    expect(platform.purges).not.toContain(null);

    const seen = watch();
    s.manifest = own;
    await reportsPlaying(s, own.publicationId);
    expect(seen).toEqual([HELD_WORDS, first.asset.assetId]);
    expect(s.mediaAsked).toEqual([]);
    expect(assets.deleted).toEqual([]);
  }, 60_000);

  it('still asks for every file to be removed when the player is revoked or reset during a hold', async () => {
    const s = server(heldManifest(HELD_ID));
    const { app, platform } = await boot(new MemoryStateStore(), new MemoryAssetStore());
    await reportsPlaying(s, HELD_ID);
    expect(platform.purges).not.toContain(null);
    s.revoked = true;
    await vi.waitFor(() => expect(platform.purges.at(-1)).toBeNull(), { timeout: 8_000 });
    expect(app.phase).toBe('revoked');
    expect(platform.wipes).toBe(0);
    await app.reset();
    expect(platform.wipes).toBe(1);
  }, 30_000);

  it('replaces one holding screen by another, here of the screen turned, with no blank between', async () => {
    const s = server(heldManifest(HELD_ID));
    const state = new MemoryStateStore();
    await boot(state, new MemoryAssetStore());
    await vi.waitFor(() => expect(drawn()).toBe(HELD_WORDS), { timeout: 8_000 });
    const layer = activeLayer()!;
    const canvas = document.querySelector<HTMLElement>('[data-testid="canvas"]')!;
    expect(canvas.style.transform).toBe('');

    const seen = watch();
    s.manifest = heldManifest(HELD_ID_TURNED, { rotation: 90 });
    await reportsPlaying(s, HELD_ID_TURNED);
    expect(layer.isConnected).toBe(false);
    expect(canvas.style.transform).toContain('rotate(90deg)');
    expect(state.active?.manifest).toEqual(s.manifest);
    expect(seen).toEqual([HELD_WORDS]);
  }, 30_000);

  // Not about the hold: it is here for this block's server and pictures.
  it('shows the first item of a new publication for its whole time when an idle look reads it before the update has cleaned up', async () => {
    const [first, second] = [await picture('#cc0000'), await picture('#00cc00')];
    server(
      makeManifestV3([
        { ...first.asset, durationMs: 4_000 },
        { ...second.asset, durationMs: 4_000 },
      ]),
    );
    const assets = new MemoryAssetStore();
    assets.seed(first);
    assets.seed(second);
    // The clean-up after the activation, and with it the wake, waits until the idle look (after
    // 5 s) has the first picture on screen.
    const list = assets.list.bind(assets);
    let from: number | null = null;
    assets.list = async () => {
      if (from === null) {
        await vi.waitFor(() => expect(drawn()).toBe(first.asset.assetId), { timeout: 10_000 });
        from = performance.now();
      }
      return list();
    };
    await boot(new MemoryStateStore(), assets);
    const seen = watch();
    await vi.waitFor(() => expect(seen).toContain(second.asset.assetId), { timeout: 20_000 });
    expect(performance.now() - from!).toBeGreaterThan(3_000);
  }, 30_000);
});
