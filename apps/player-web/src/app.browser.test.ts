// PlayerApp's start-up and local reset with a platform the test controls (src/platform/platform.ts),
// so the paths that only the device build takes in real use run here too: a storage that cannot
// be opened at first, the retry behind the fatal screen, the alive state while it is shown, and the
// reset (docs/linux-player-build-plan.md, step 9), and the player's clock wired to the store and
// the heartbeat (step 16, OFF-06). It runs in the component project, in headless Chromium, because
// PlayerApp needs a real DOM.
import { contractPairing, contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EVERY_DAY,
  makeAppItem,
  makeManifestV3,
  makeManifestV4,
  MemoryAssetStore,
  MemoryStateStore,
} from './core/fakes.test-support.ts';
import type { PlayerPhase } from './core/machine.ts';
import type { Clock, RegistrationRecord, StateStore } from './core/types.ts';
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
    vi.stubGlobal('fetch', async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/player/heartbeat')) {
        await online;
        const serverTime = new Date(TRUE_TIME).toISOString();
        heartbeats.push(serverTime);
        return Response.json({
          accepted: true,
          ignoredReason: null,
          desiredPublicationId: manifest.publicationId,
          serverTime,
          nextHeartbeatInMs: 1_000,
        });
      }
      if (url.endsWith('/player/manifest')) return new Response(null, { status: 304 });
      return new Response(null, { status: 404 });
    });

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
