// PlayerApp's start-up and local reset with a platform the test controls (src/platform/platform.ts),
// so the paths that only the device build takes in real use run here too: a storage that cannot
// be opened at first, the retry behind the fatal screen, the alive state while it is shown, and the
// reset (docs/linux-player-build-plan.md, step 9). It runs in the component project, in headless
// Chromium, because PlayerApp needs a real DOM.
import { contractRegistration } from '@tinnox/player-state/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerPhase } from './core/machine.ts';
import type { RegistrationRecord, StateStore } from './core/types.ts';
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
  };
}

interface FakePlatform extends PlayerPlatform {
  readonly opens: number;
  readonly wipes: number;
  /** The alive state the page would report now (PlayerPlatform.start). */
  readonly alive: () => PlayerPhase | null;
}

function fakePlatform(options: {
  readonly opens: (() => Promise<StateStore>)[];
  readonly retryMs: number | null;
}): FakePlatform {
  let opens = 0;
  let wipes = 0;
  let alive: () => PlayerPhase | null = () => {
    throw new Error('the platform was not started');
  };
  const storageOver = (state: StateStore): PlayerStorage => ({
    state,
    persisted: true,
    assetsFor: () => {
      throw new Error('not used in this test');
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
    version: 'player-test/0',
    start: ({ phase }) => {
      alive = phase;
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

function mount(platform: PlayerPlatform, reload: () => void = () => undefined) {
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
  });
  return { app, screen };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('PlayerApp start-up', () => {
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
