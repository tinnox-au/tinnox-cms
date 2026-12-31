// Seam S4 of docs/wayfinding-kiosk-design.md, 11.4 and 8.10: nothing of a visitor's session
// leaves the page. The whole player runs twice on the same scripted time: once with a visitor who
// types marker letters and picks a marker place, once with nobody there. In both the only path is
// closed after that, which changes the visitor's route (CMS-168). Every request, every
// write to a store and every console line of the two runs must be the same, with the time each
// was made, and so must the addresses the browser loaded by itself (a picture, a style), the
// document and the names of the globals after it; only a fault may add
// one fixed error entry. Once for each way a session ends, on the browser's platform and on the
// device's, whose store writes are requests to the supervisor.
//
// What it does not see: a channel it does not record, the supervisor's own process, and timing
// finer than STEP_MS.
import type { ManifestWayfindingItem, PlayerError } from '@tinnox/contracts';
import { ALIVE_PATH } from '@tinnox/player-state/alive-route';
import { ASSET_PATH_PREFIX } from '@tinnox/player-state/asset-routes';
import { STATE_ROUTES, type StateRouteName } from '@tinnox/player-state/state-routes';
import { WEB_ROUTES } from '@tinnox/player-state/web-routes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page as frame } from 'vitest/browser';
import { MemoryAssetStore, MemoryStateStore } from './core/fakes.test-support.ts';
import {
  inventedMapDocument,
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  type TestMap,
} from './core/maps.test-support.ts';
import { browserPlatform } from './platform/browser-platform.ts';
import { createDevicePlatform } from './platform/device-platform.ts';
import { LocalTransport } from './platform/local-transport.ts';
import type { PlayerPlatform } from './platform/platform.ts';
import './styles.css';

vi.hoisted(() => {
  Object.assign(globalThis, { __API_ORIGIN__: 'http://127.0.0.1:9' });
});
const { PlayerApp } = await import('./app.ts');

type Kind = 'browser' | 'device';
type Ending = 'done' | 'idle' | 'emergency' | 'push' | 'hidden' | 'storage' | 'fault';

const STEP_MS = 500;
const START = Date.parse('2026-12-23T01:00:00.000Z');
const PANEL = { width: 1080, height: 1920 };
/** Letters no id, hash, time or field name of the player holds in this order. */
const TYPED = ['Q', 'Z', 'X'] as const;
const MARKERS = ['qzx', 'zyxwick'];
const FAULT = {
  code: 'internal_error',
  message: 'a touch session on a map ended with a fault; the map shows again',
};
const MESSAGE = {
  id: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61',
  severity: 'emergency',
  content: { type: 'text', heading: 'Evacuate the building', body: 'Use the nearest exit.' },
  remainingMs: 600_000,
} as const;

/** One thing that left the page, and when. */
interface Said {
  readonly at: number;
  readonly what: string;
  readonly body: unknown;
}

// What the browser does in real time (a hash, a file read, a frame) is over before the scripted
// time goes on, or the two runs would differ by how busy the machine is.
const realFrame = globalThis.requestAnimationFrame.bind(globalThis);
let busy = 0;
const counted =
  <A extends unknown[], T>(call: (...args: A) => Promise<T>) =>
  async (...args: A): Promise<T> => {
    busy += 1;
    try {
      return await call(...args);
    } finally {
      busy -= 1;
    }
  };
const channel = new MessageChannel();
const task = (): Promise<void> =>
  new Promise((resolve) => {
    channel.port1.onmessage = () => {
      resolve();
    };
    channel.port2.postMessage(null);
  });
const settle = async (): Promise<void> => {
  for (let quiet = 0; quiet < 8; quiet += 1) {
    await task();
    if (busy > 0) quiet = 0;
    if (document.querySelector('.layer.pending') !== null) {
      await new Promise((resolve) => realFrame(resolve));
      quiet = 0;
    }
  }
};

/** What the browser itself says it loaded, bound before the fake clock replaces `performance`. */
const entries = performance.getEntriesByType.bind(performance);
const loads = (): string[] => entries('resource').map(({ name }) => name);
// The browser keeps 250 by itself, and the test's own modules are among them.
performance.setResourceTimingBufferSize(10_000);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** The invented yard with the marker place on its one path, which can be closed. */
function markedMap(): Promise<TestMap> {
  const document = inventedMapDocument() as {
    places: { features: { properties: Record<string, unknown> }[] };
    paths: { features: [{ properties: Record<string, unknown> }] };
  };
  document.paths.features[0].properties['ref'] = 'yard-path';
  const [gate] = document.places.features;
  gate!.properties['ref'] = 'zyxwick-ref';
  gate!.properties['name'] = 'Qzx Zyxwick';
  return makeMap(document);
}

async function run(kind: Kind, ending: Ending, visitor: boolean, map: TestMap) {
  // The test frame's own body holds blank lines, which only the first run would see.
  document.body.replaceChildren();
  const loadedBefore = loads().length;
  const said: Said[] = [];
  const said_ = (what: string, body: unknown): void => {
    said.push({ at: Date.now() - START, what, body });
  };
  vi.useFakeTimers({
    now: START,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  vi.spyOn(Math, 'random').mockReturnValue(0.25);
  let ids = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
    ids += 1;
    return `00000000-0000-4000-8000-${String(ids).padStart(12, '0')}` as const;
  });
  vi.stubGlobal('screen', PANEL);
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(counted(digest));
  for (const type of [Blob.prototype, Response.prototype] as Pick<Body, 'arrayBuffer' | 'text'>[]) {
    const { arrayBuffer, text } = type;
    vi.spyOn(type, 'arrayBuffer').mockImplementation(function (this: Body) {
      return counted(() => arrayBuffer.call(this))();
    });
    vi.spyOn(type, 'text').mockImplementation(function (this: Body) {
      return counted(() => text.call(this))();
    });
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      said_(`console.${level}`, args.map(String));
    });
  }
  // The ways out no part of the player uses: a use would show as a line of its own.
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation((name, value) => {
    said_('web storage', [name, value]);
  });
  // The browser keeps both in the page's memory; the fake clock's own do nothing.
  for (const name of ['mark', 'measure'] as const) {
    vi.spyOn(performance, name).mockImplementation((...args: unknown[]) => {
      said_(`performance.${name}`, args);
      return {} as PerformanceMark & PerformanceMeasure;
    });
  }
  vi.spyOn(navigator, 'sendBeacon').mockImplementation((url) => {
    said_('sendBeacon', String(url));
    return true;
  });
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation((name) => {
    said_('indexedDB.open', name);
    return {} as IDBOpenDBRequest;
  });
  vi.spyOn(CacheStorage.prototype, 'open').mockImplementation((name) => {
    said_('caches.open', name);
    return new Promise(() => undefined);
  });
  for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource', 'BroadcastChannel']) {
    vi.stubGlobal(
      name,
      class {
        constructor() {
          said_(name, null);
        }
      },
    );
  }

  const item: ManifestWayfindingItem = {
    ...makeWayfindingItem(map.map, { code: `https://maps.example.com/#t=${'k'.repeat(43)}` }),
    durationMs: 10_000,
    touch: { idleSeconds: 60, panelDiagonalMm: 610, panelLowerEdgeMm: null },
  };
  const upright = { canvas: { width: 1080, height: 1920 }, contentRect: null };
  const first = makeManifestV7([item], upright);
  const pushed = makeManifestV7([{ ...item, facingDegrees: 90 }], {
    ...upright,
    publicationId: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a99',
  });
  const server = {
    emergency: null as object | null,
    desired: first,
    closed: [] as string[],
    /** When each question what is closed came, in seconds. */
    asked: [] as number[],
  };

  const state = new MemoryStateStore();
  state.active = { manifest: first, activatedAt: '2026-12-22T02:00:00.000Z' };
  const assets = new MemoryAssetStore();
  assets.blobs.set(map.map.sha256, new Blob([map.data], { type: 'application/json' }));

  const local = async (method: string, path: string, body: unknown): Promise<Response> => {
    const name = (Object.keys(STATE_ROUTES) as StateRouteName[]).find(
      (key) => STATE_ROUTES[key].path === path && STATE_ROUTES[key].method === method,
    );
    if (name !== undefined) return Response.json(await answerState(state, name, body));
    if (path === ALIVE_PATH) return Response.json({});
    if (path === WEB_ROUTES.status.path) {
      const features = { 'web-window-1': false, 'web-frame-1': false, 'touch-1': true };
      return Response.json({ state: 'none', ticket: null, features });
    }
    if (path.startsWith(ASSET_PATH_PREFIX) && method === 'GET') {
      if (path.endsWith('/stores')) return Response.json({ stores: [] });
      if (path.endsWith('/estimate')) return Response.json({ estimate: null });
      if (path.endsWith('/entry')) {
        const entry = { bytes: map.map.bytes, mediaType: 'application/json' };
        return Response.json({ entry });
      }
      if (path.endsWith(map.map.sha256))
        return new Response(map.data, { headers: { 'content-length': String(map.map.bytes) } });
      return Response.json({ hashes: [map.map.sha256] });
    }
    if (path.startsWith('/local/closures/')) {
      if (method === 'PUT') return Response.json({ version: 1 });
      const none = JSON.stringify({ version: 0, closures: null });
      return new Response(none, { headers: { 'content-length': String(none.length) } });
    }
    // The updater's status and anything else: this supervisor has none.
    return Response.json({ error: 'not_found' }, { status: 404 });
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), location.href);
    const method = init?.method ?? 'GET';
    const text = typeof init?.body === 'string' ? init.body : null;
    const body: unknown = text === null ? null : JSON.parse(text);
    said_(`${method} ${url.href}`, { headers: [...new Headers(init?.headers)], body });
    if (url.pathname.startsWith('/local/')) return local(method, url.pathname, body);
    if (url.pathname.endsWith('/player/manifest')) {
      const known = new Headers(init?.headers).get('if-none-match') ?? '';
      return known.includes(server.desired.publicationId)
        ? new Response(null, { status: 304 })
        : Response.json({ manifest: server.desired });
    }
    if (url.pathname.endsWith('/player/closures')) {
      server.asked.push((Date.now() - START) / 1_000);
      const { assetId } = map.map;
      return Response.json({
        maps: [{ assetId, kept: true, paths: server.closed, connectors: [] }],
      });
    }
    if (url.pathname.endsWith('/player/plays')) {
      const { records } = body as { records: unknown[] };
      return Response.json({ stored: records.length, dropped: 0, duplicate: false });
    }
    if (url.pathname.endsWith('/player/heartbeat')) {
      return Response.json({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: server.desired.publicationId,
        serverTime: new Date().toISOString(),
        nextHeartbeatInMs: 5_000,
        emergency: server.emergency,
        sound: { muted: true, volume: 50 },
      });
    }
    return new Response(null, { status: 404 });
  });

  let loseStorage = (): void => undefined;
  /** A store of the browser's platform, with each call that is not a read kept. */
  const recorded = <T extends object>(store: T, of: string): T =>
    new Proxy(store, {
      get: (target, name) => {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]): unknown => {
          said_(`${of}.${String(name)}`, args);
          return Reflect.apply(value, target, args);
        };
      },
    });
  const platform: PlayerPlatform =
    kind === 'device'
      ? createDevicePlatform(new LocalTransport(location.origin))
      : {
          ...browserPlatform,
          start: () => undefined,
          shellStatus: () => 'not used',
          openStorage: ({ onLost }) => {
            loseStorage = () => {
              onLost('terminated');
            };
            return Promise.resolve({
              state: recorded(state, 'state'),
              persisted: true,
              assetsFor: () => recorded(assets, 'assets'),
              closuresFor: () => null,
              purgeMedia: () => Promise.resolve(),
              estimate: () => Promise.resolve(null),
              wipe: () => Promise.resolve(),
            });
          },
        };

  const root = (id: string): HTMLElement => {
    const element = document.createElement('div');
    element.id = id;
    document.body.append(element);
    return element;
  };
  const [stage, screens, diagnostics] = [root('stage'), root('screen'), root('diagnostics')];
  // As index.html has it.
  diagnostics.hidden = true;
  const app = new PlayerApp(stage, screens, diagnostics, {
    platform,
    acquireLeadership: () => Promise.resolve('unguarded'),
    reload: () => undefined,
  });

  const active = () => document.querySelector('[data-testid="active-layer"]');
  const control = (words: string) =>
    [...document.querySelectorAll('#stage button')].find(({ textContent }) =>
      words.length === 1 ? textContent === words : textContent.includes(words),
    );
  const inSession = () => control('Done') !== undefined;
  /** Scripted time going by; what the browser does in real time is done before the next step. */
  const pass = async (seconds: number): Promise<void> => {
    for (let ms = 0; ms < seconds * 1_000; ms += STEP_MS) {
      await vi.advanceTimersByTimeAsync(STEP_MS);
      await settle();
    }
  };
  const press = (element: Element | null | undefined): void => {
    if (element === null || element === undefined) throw new Error('nothing to press');
    const at = element.getBoundingClientRect();
    const where = {
      clientX: at.x + at.width / 2,
      clientY: at.y + at.height / 2,
      pointerId: 1,
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
    };
    const target = document.elementFromPoint(where.clientX, where.clientY)!;
    target.dispatchEvent(new PointerEvent('pointerdown', where));
    target.dispatchEvent(new PointerEvent('pointerup', where));
  };
  /** One second of the script; with a visitor there, one press in it. */
  const visit = async (of: () => Element | null | undefined): Promise<void> => {
    if (visitor) press(of());
    await pass(1);
  };

  const seen: string[] = [];
  await app.boot();
  await settle();
  await pass(12);
  expect(active()?.textContent, JSON.stringify(said.slice(-5))).toContain('You are here');
  // Nothing said before the first touch can come of it, and at the start the player's loops race.
  const arrival = said.length;
  await visit(active);
  for (const letter of TYPED) await visit(() => control(letter));
  seen.push(document.querySelector('#stage')?.textContent ?? '');

  if (ending === 'fault') {
    // The drawing breaks while it draws the route, with the place's name in what it throws.
    const broken = vi.spyOn(document, 'createElementNS').mockImplementation(() => {
      throw new Error('Qzx Zyxwick zyxwick-ref');
    });
    if (visitor) {
      press(control('Zyxwick'));
      expect(broken).toHaveBeenCalled();
      broken.mockRestore();
      expect(inSession()).toBe(false);
    } else broken.mockRestore();
    await pass(1);
  } else {
    await visit(() => control('Zyxwick'));
    seen.push(document.querySelector('#stage')?.textContent ?? '');
    if (visitor) expect(inSession()).toBe(true);
  }
  // The path under the visitor's route is closed, and the page asks when its network is back. A
  // finger is on the glass then: the route waits until it is forgotten, and the question does not.
  if (visitor && ending !== 'fault') {
    const down = { bubbles: true, pointerId: 1, isPrimary: true, pointerType: 'touch' };
    control('Back')!.dispatchEvent(new PointerEvent('pointerdown', down));
  }
  server.closed = ['yard-path'];
  dispatchEvent(new Event('online'));
  // More than one turn of the map while the visitor is there.
  await pass(24);
  seen.push(document.querySelector('#stage')?.textContent ?? '');
  if (visitor && ending !== 'fault') expect(inSession()).toBe(true);

  if (ending === 'done') await visit(() => control('Done'));
  if (ending === 'emergency') server.emergency = MESSAGE;
  if (ending === 'push') server.desired = pushed;
  if (ending === 'hidden') {
    const shown = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    // At once, not at the map's next turn.
    expect(inSession()).toBe(false);
    await pass(5);
    shown.mockRestore();
    document.dispatchEvent(new Event('visibilitychange'));
  }
  if (ending === 'storage') {
    loseStorage();
    expect(inSession()).toBe(false);
  }
  await pass(ending === 'idle' ? 60 : 20);
  expect(inSession()).toBe(false);
  if (ending === 'emergency') {
    expect(document.querySelector('#emergency')?.textContent).toContain('Evacuate');
    // A keyboard's press of the map under the message, in a browser tab: none begins.
    if (visitor) {
      document.querySelector<HTMLElement>('#stage button')!.click();
      expect(inSession()).toBe(false);
    }
    server.emergency = null;
    await pass(20);
  }
  expect(active()?.textContent).toContain('You are here');
  // The last play records go when the page does.
  dispatchEvent(new Event('pagehide'));
  await pass(20);

  const left = {
    page: new XMLSerializer().serializeToString(document.documentElement),
    globals: Object.getOwnPropertyNames(globalThis).sort(),
    name: window.name,
  };
  const kept = JSON.stringify([
    document.cookie,
    location.href,
    history.length,
    history.state,
    document.title,
    state.errors,
    loads().slice(loadedBefore),
  ]);
  await app.reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // The list of loads still grows: a full one would hide a load.
  const probe = `/two-runs-probe-${crypto.randomUUID()}`;
  new Image().src = probe;
  await vi.waitFor(
    () => {
      expect(loads().at(-1)).toContain(probe);
    },
    { timeout: 10_000 },
  );
  document.body.replaceChildren();
  return { said: said.slice(arrival), seen, left, kept, asked: server.asked };
}

async function answerState(
  state: MemoryStateStore,
  name: StateRouteName,
  body: unknown,
): Promise<unknown> {
  const sent = body as Record<string, never>;
  switch (name) {
    case 'getRegistration':
      return { registration: state.registration };
    case 'getActive':
      return { active: state.active };
    case 'getStaging':
      return { staging: state.staging };
    case 'putStaging':
      await state.putStaging(sent['staging']!);
      return {};
    case 'clearStaging':
      await state.clearStaging();
      return {};
    case 'activate':
      return {
        activated: await state.activate(sent['registrationId']!, sent['manifest']!, sent['at']!),
      };
    case 'nextHeartbeatSeq':
      return { seq: await state.nextHeartbeatSeq(sent['nowMs']!) };
    case 'getErrors':
      return { errors: state.errors };
    case 'putErrors':
      state.errors = sent['errors']!;
      return {};
    case 'getPairing':
      return { pairing: null };
    case 'getClock':
      return { clock: state.clock };
    case 'putClock':
      state.clock = sent['clock']!;
      return {};
    case 'replaceRegistration':
    case 'markRevoked':
    case 'putPairing':
    case 'clearPairing':
      throw new Error(`not used in this test: ${name}`);
  }
}

/** The error lists in what was said, wherever they are. */
const errorsIn = (said: readonly Said[]): PlayerError[] => {
  const found: PlayerError[] = [];
  JSON.stringify(said, (key, value: unknown) => {
    if (key === 'errors' && Array.isArray(value)) found.push(...(value as PlayerError[]));
    return value;
  });
  return found;
};

describe.each(['browser', 'device'] as const)(
  '[B29.1] nothing of a session leaves the %s',
  (kind) => {
    // Only the browser's storage can be lost; the device's is the supervisor's.
    const endings: Ending[] = ['done', 'idle', 'emergency', 'push', 'hidden', 'fault'];
    it.each(kind === 'browser' ? [...endings, 'storage' as const] : endings)(
      'when it ends by: %s',
      async (ending) => {
        await frame.viewport(PANEL.width, PANEL.height);
        const map = await markedMap();
        const alone = await run(kind, ending, false, map);
        const visited = await run(kind, ending, true, map);

        // The visitor was there, and the page showed the letters and the place.
        expect(visited.seen[0]).toContain('QZX');
        if (ending !== 'fault') {
          expect(visited.seen[1]).toContain('Qzx Zyxwick');
          expect(visited.seen[1]).not.toContain('Some paths are closed');
          expect(visited.seen.at(-1)).toContain('There is no route to this place from here.');
        }
        // What is closed is asked at the start, when the network came back, and a minute after that
        // or when the content or the page comes back; never for what a visitor does.
        expect(visited.asked).toEqual(alone.asked);
        const then = { push: [44], hidden: [46], storage: [] }[ending as string] ?? [71];
        expect(alone.asked.map(Math.floor)).toEqual([0, 17, ...then]);
        expect(alone.said.length).toBeGreaterThan(20);
        expect(alone.said.some(({ what }) => what.endsWith('/player/plays'))).toBe(true);

        if (kind === 'device') {
          // What it leaves with its supervisor of what is closed is among what is compared too.
          expect(alone.said.map(({ what }) => what)).toContainEqual(
            expect.stringMatching(/^PUT .*\/local\/closures\//),
          );
          // What the page says of itself is among what is compared (alive-route.ts). A press here is
          // a made event, which moves no focus: whether a finger on a device does is not seen here.
          const reports = visited.said.filter(({ what }) => what.endsWith(ALIVE_PATH));
          expect(JSON.stringify(reports.at(-1)?.body)).toContain(
            '"page":{"visible":true,"focused":',
          );
        }

        const all = JSON.stringify([visited.said, visited.kept]).toLowerCase();
        for (const marker of MARKERS) expect(all).not.toContain(marker);

        if (ending === 'fault') {
          // One entry, the fixed one, kept once in the store and then in each heartbeat.
          const errors = errorsIn(visited.said);
          expect(errors.length).toBeGreaterThan(1);
          for (const error of errors) expect(error).toMatchObject(FAULT);
          expect(new Set(errors.map(({ at }) => at)).size).toBe(1);
          expect(errorsIn(alone.said)).toEqual([]);
          const rest = visited.said
            .filter(({ what }) => !/putErrors$|PUT .*\/errors$/.test(what))
            .map((entry) =>
              JSON.stringify(entry).replace(/"errors":\[\{[^\]]*\}\]/, '"errors":[]'),
            );
          expect(rest).toEqual(alone.said.map((entry) => JSON.stringify(entry)));
        } else {
          expect(visited.said).toEqual(alone.said);
          expect(visited.kept).toBe(alone.kept);
        }
        // The page is as if nobody had been there, for the next visitor and the one after.
        expect(visited.left).toEqual(alone.left);
      },
      60_000,
    );
  },
);
