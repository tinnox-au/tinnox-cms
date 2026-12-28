// A web item as the presenter draws it in Chromium (CMS-18; docs/portal-v2/stage-c-web-pages.md,
// section 3): the frame's attributes and geometry, loading ahead and the swap, the ready rule and
// the fallback image, removal at the end of its turn, window mode against a stand-in for the
// supervisor, the mode without either feature, and the emergency rule. What a hostile page can do
// inside the frame is web-hostile.process.test.ts's. Runs in the component project.
import type { Manifest, ManifestItem, ManifestWebItem, Rotation } from '@tinnox/contracts';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PlayerFault } from '../core/errors.ts';
import {
  makeAppItem,
  makeManifestV6,
  makeWebItem,
  WEB_TEST_ADDRESS,
} from '../core/fakes.test-support.ts';
import { sleep } from '../core/timing.ts';
import type { AssetUrl } from '../core/types.ts';
import {
  WebGate,
  WebWindowTurns,
  type WebFeatures,
  type WebShowAnswer,
  type WebWindowControl,
  type WebWindowStatus,
} from '../core/web.ts';
import { DomPresenter, type PresenterWeb } from './presenter.ts';
import { DomStage } from './stage.ts';
import {
  createWebFrame,
  WEB_FRAME_ALLOW,
  WEB_FRAME_SANDBOX,
  WEB_FRAME_WITHHELD,
  type WebFrame,
} from './web-frame.ts';
import '../styles.css';

/** A page that loads at once and asks nothing of the network. */
const BLANK = 'about:blank';
const FALLBACK_SHA = 'f'.repeat(64);
let png: { url: string; bytes: number };

beforeAll(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas');
  context.fillStyle = '#207050';
  context.fillRect(0, 0, 64, 36);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (made) => (made === null ? reject(new Error('no blob')) : resolve(made)),
      'image/png',
    );
  });
  png = { url: URL.createObjectURL(blob), bytes: blob.size };
});

const fallbackOf = (): NonNullable<ManifestWebItem['fallback']> => ({
  assetId: 'a1b2c3d4-0000-4000-8000-0000000000fb',
  mediaType: 'image/png',
  bytes: png.bytes,
  sha256: FALLBACK_SHA,
  fit: 'contain',
  width: 64,
  height: 36,
});

interface FakeFrame extends WebFrame {
  load(): void;
}

function fakeControl() {
  const calls: string[] = [];
  let status: WebWindowStatus = { state: 'none', ticket: null };
  let show: WebShowAnswer = 'showing';
  let ticket = 40;
  const control: WebWindowControl = {
    status: () => {
      calls.push('status');
      return Promise.resolve(status);
    },
    prepare: () => {
      ticket += 1;
      calls.push(`prepare ${ticket}`);
      status = { state: 'preparing', ticket };
      return Promise.resolve(ticket);
    },
    show: (asked) => {
      calls.push(`show ${asked}`);
      return Promise.resolve(show);
    },
    hide: () => {
      calls.push('hide');
      status = { state: 'none', ticket: null };
      return Promise.resolve();
    },
  };
  return {
    control,
    calls,
    ready: () => {
      status = { state: 'ready', ticket };
    },
    setShow: (answer: WebShowAnswer) => {
      show = answer;
    },
    without: (name: string) => calls.filter((call) => call !== name),
  };
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup) run();
  cleanup = [];
  document.body.replaceChildren();
});

function page(
  options: {
    features?: WebFeatures;
    control?: WebWindowControl;
    readyLimitMs?: number;
    /** Frames whose `load` the test fires; without it the real frame of `about:blank`. */
    fakeFrames?: boolean;
  } = {},
) {
  const root = document.createElement('div');
  root.id = 'stage';
  root.style.position = 'fixed';
  root.style.left = '0';
  root.style.top = '0';
  root.style.width = '960px';
  root.style.height = '540px';
  document.body.append(root);
  const stage = new DomStage(root);
  const frames: FakeFrame[] = [];
  const order: string[] = [];
  let released = 0;
  const turns = options.control === undefined ? null : new WebWindowTurns(options.control);
  const gate = new WebGate({
    hideWindow:
      turns === null
        ? null
        : () => {
            order.push('hide window');
            turns.hideAll();
          },
    onRelease: () => {
      released += 1;
    },
  });
  const fakeFrame = (url: string, width: number): FakeFrame => {
    const real = createWebFrame(BLANK, width);
    let load: () => void = () => undefined;
    const frame: FakeFrame = {
      element: real.element,
      loaded: new Promise<void>((resolve) => {
        load = resolve;
      }),
      fit: real.fit,
      remove: () => {
        order.push('frame removed');
        real.remove();
      },
      load: () => {
        load();
      },
    };
    void url;
    frames.push(frame);
    return frame;
  };
  const web: PresenterWeb = {
    platform: {
      window: options.control ?? null,
      features: () =>
        Promise.resolve(
          options.features ?? { window: false, frame: true, touch: false, sound: false },
        ),
    },
    turns,
    gate,
    timers: { sleep, now: () => performance.now() },
    ...(options.fakeFrames === true ? { createFrame: fakeFrame } : {}),
    ...(options.readyLimitMs === undefined ? {} : { readyLimitMs: options.readyLimitMs }),
  };
  const opened: string[] = [];
  const openUrl = (sha256: string): Promise<AssetUrl | null> => {
    opened.push(sha256);
    return Promise.resolve(
      sha256 === FALLBACK_SHA ? { url: png.url, bytes: png.bytes, release: () => undefined } : null,
    );
  };
  const presenter = new DomPresenter(stage, 0, openUrl, () => Date.now(), web);
  cleanup.push(() => {
    presenter.clear();
    stage.dispose();
  });
  const abort = new AbortController();
  const show = (item: ManifestItem, manifest: Manifest) =>
    presenter.show(item, manifest, abort.signal, 'cut');
  const content = (): HTMLElement => root.querySelector<HTMLElement>('[data-testid="content"]')!;
  const iframes = (): HTMLIFrameElement[] => [...root.querySelectorAll('iframe')];
  const active = (): HTMLElement | null => root.querySelector('[data-testid="active-layer"]');
  return {
    root,
    stage,
    presenter,
    gate,
    web,
    frames,
    order,
    opened,
    abort,
    show,
    content,
    iframes,
    active,
    released: () => released,
  };
}

const rectOf = (element: Element) => {
  const r = element.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};

describe('[B23.1] the frame of a web page', () => {
  it('is an iframe with a src, the sandbox and nothing else, every feature withheld, no referrer and no input', async () => {
    const p = page();
    const item = makeWebItem({ url: BLANK, pageWidthPx: 1280 });
    const shown = await p.show(item, makeManifestV6([item]));
    expect(shown).toEqual({ finished: null });
    const [frame] = p.iframes();
    expect(frame).toBeDefined();
    expect(frame?.getAttributeNames().sort()).toEqual(
      [
        'allow',
        'class',
        'inert',
        'referrerpolicy',
        'sandbox',
        'src',
        'style',
        'tabindex',
        'title',
      ].sort(),
    );
    expect(frame?.hasAttribute('srcdoc')).toBe(false);
    expect(frame?.getAttribute('src')).toBe(BLANK);
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect([...(frame?.sandbox ?? [])].sort()).toEqual(['allow-same-origin', 'allow-scripts']);
    expect(WEB_FRAME_SANDBOX).toBe('allow-scripts allow-same-origin');
    expect(frame?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame?.getAttribute('tabindex')).toBe('-1');
    expect(frame?.inert).toBe(true);
    expect(getComputedStyle(frame!).pointerEvents).toBe('none');
    expect(frame?.style.pointerEvents).toBe('none');
    // Each withheld feature is set to none; nothing is delegated.
    expect(frame?.getAttribute('allow')).toBe(WEB_FRAME_ALLOW);
    for (const part of WEB_FRAME_ALLOW.split('; ')) expect(part).toMatch(/^[a-z-]+ 'none'$/);
    for (const feature of [
      'camera',
      'microphone',
      'geolocation',
      'fullscreen',
      'autoplay',
      'local-network-access',
    ]) {
      expect(WEB_FRAME_WITHHELD).toContain(feature);
    }
    // The layer says what it is and never where it points.
    const holder = p.active();
    expect(holder?.dataset).toMatchObject({ kind: 'web', web: 'frame' });
    expect(JSON.stringify({ ...holder?.dataset })).not.toContain('about');
  });

  it('cannot be clicked or tabbed into', async () => {
    const p = page();
    const item = makeWebItem({ url: BLANK });
    await p.show(item, makeManifestV6([item]));
    const [frame] = p.iframes();
    const box = rectOf(frame!);
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    expect(hit).not.toBe(frame);
    frame?.focus();
    expect(document.activeElement).not.toBe(frame);
  });
});

describe('the frame’s geometry', () => {
  it('lays the page out at its width and the height the box’s shape gives it, scaled to the box', async () => {
    const p = page();
    const item = makeWebItem({ url: BLANK, pageWidthPx: 1920 });
    await p.show(item, makeManifestV6([item]));
    const [frame] = p.iframes();
    // A 1920x1080 canvas in a 960x540 window: the page is laid out at 1920x1080 and halved.
    expect([frame?.style.width, frame?.style.height, frame?.style.transform]).toEqual([
      '1920px',
      '1080px',
      'scale(0.5)',
    ]);
    expect([frame?.clientWidth, frame?.clientHeight]).toEqual([1920, 1080]);
    expect(rectOf(frame!)).toEqual(rectOf(p.content()));

    // It follows the stage when the window changes.
    p.root.style.width = '480px';
    p.root.style.height = '270px';
    dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(frame?.style.transform).toBe('scale(0.25)'));
    expect(rectOf(frame!)).toEqual(rectOf(p.content()));
  });

  it('follows a zone’s box, a content rectangle and a rotation like any layer', async () => {
    // A band of a layout: a wide, low box.
    const band = page();
    const item = makeWebItem({ url: BLANK, pageWidthPx: 960 });
    // A zone's view carries the zone's rectangle as its content rectangle (`manifestZones`).
    const view = makeManifestV6([item], {
      contentRect: { x: 0, y: 880, width: 1920, height: 200 },
    });
    await band.show(item, view);
    const [inBand] = band.iframes();
    // The box is 960x100 window px: the page is 960 wide and 100 high at scale 1.
    expect([inBand?.style.width, inBand?.style.height, inBand?.style.transform]).toEqual([
      '960px',
      '100px',
      'scale(1)',
    ]);
    expect(rectOf(inBand!)).toEqual(rectOf(band.content()));

    for (const rotation of [90, 270] as Rotation[]) {
      document.body.replaceChildren();
      const turned = page();
      const upright = makeWebItem({ url: BLANK, pageWidthPx: 1080 });
      await turned.show(
        upright,
        makeManifestV6([upright], { canvas: { width: 1080, height: 1920 }, rotation }),
      );
      const [frame] = turned.iframes();
      // Laid out upright, 1080 wide and 1920 high, and turned with the canvas onto the window.
      expect([frame?.clientWidth, frame?.clientHeight]).toEqual([1080, 1920]);
      const drawn = rectOf(frame!);
      const box = rectOf(turned.content());
      for (const side of ['x', 'y', 'width', 'height'] as const) {
        expect(drawn[side], `${rotation} ${side}`).toBeCloseTo(box[side], 1);
      }
      expect(drawn.width).toBeGreaterThan(drawn.height);
    }
  });
});

describe('loading, the ready rule and the fallback image', () => {
  it('keeps the item before it on screen until the page has loaded, then swaps', async () => {
    const p = page({ fakeFrames: true });
    const app = makeAppItem();
    const item = makeWebItem();
    const manifest = makeManifestV6([app, item]);
    await p.show(app, manifest);
    const before = p.active();
    const showing = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    // Mounted and hidden; the app is still the layer on screen.
    expect(p.iframes()).toHaveLength(1);
    expect(getComputedStyle(p.iframes()[0]!.parentElement!).visibility).toBe('hidden');
    expect(p.active()).toBe(before);
    p.frames[0]?.load();
    expect(await showing).toEqual({ finished: null });
    expect(p.active()?.dataset['web']).toBe('frame');
    expect(getComputedStyle(p.active()!).visibility).toBe('visible');
    expect(before?.isConnected).toBe(false);
  });

  it('is loaded ahead, unseen, and taken over at its turn; a one-item playlist swaps to its next instance', async () => {
    const p = page({ fakeFrames: true });
    const item = makeWebItem();
    const manifest = makeManifestV6([item]);
    const first = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    p.frames[0]?.load();
    await first;
    const showing = p.iframes()[0];

    p.presenter.prepare(item, manifest);
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(2));
    // The next instance beside the showing one, hidden; asked twice, loaded once.
    expect(p.iframes()).toHaveLength(2);
    const ahead = p.frames[1]!.element;
    expect(getComputedStyle(ahead.parentElement!).visibility).toBe('hidden');
    expect(p.active()?.contains(showing!)).toBe(true);
    p.frames[1]?.load();
    await p.show(item, manifest);
    // Taken over, not loaded again: the frame prepared is the frame shown, and the old one is gone.
    expect(p.frames).toHaveLength(2);
    expect(p.iframes()).toEqual([ahead]);
    expect(p.active()?.contains(ahead)).toBe(true);
  });

  it('drops what was loaded ahead when another item’s turn comes, and removes the frame when its own turn ends', async () => {
    const p = page({ fakeFrames: true });
    const app = makeAppItem();
    const item = makeWebItem();
    const other = makeWebItem({ pageWidthPx: 640 });
    const manifest = makeManifestV6([app, item, other]);
    await p.show(app, manifest);
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    // The loop woke for a new publication: another item plays.
    await p.show(app, manifest);
    expect(p.iframes()).toEqual([]);

    const showing = p.show(other, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(2));
    p.frames[1]?.load();
    await showing;
    expect(p.iframes()).toHaveLength(1);
    await p.show(app, manifest);
    expect(p.iframes()).toEqual([]);
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(3));
    p.presenter.clear();
    expect(p.iframes()).toEqual([]);
  });

  it('drops the page loaded ahead when its zone is held, and keeps the page on screen (CMS-203)', async () => {
    const p = page({ fakeFrames: true });
    const item = makeWebItem();
    const manifest = makeManifestV6([item]);
    const first = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    p.frames[0]?.load();
    await first;
    const showing = p.iframes()[0];
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(2));
    expect(p.iframes()).toHaveLength(2);

    p.presenter.dropAhead();
    // One page alive again: the one on screen, untouched.
    expect(p.iframes()).toEqual([showing]);
    expect(p.active()?.contains(showing!)).toBe(true);
    expect(getComputedStyle(p.active()!).visibility).toBe('visible');
    // Nothing was loaded ahead any more, so a second call changes nothing, and the next turn
    // loads its page afresh.
    p.presenter.dropAhead();
    expect(p.iframes()).toEqual([showing]);
    const next = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(3));
    p.frames[2]?.load();
    await next;
    expect(p.iframes()).toHaveLength(1);
    expect(p.iframes()[0]).not.toBe(showing);
  });

  it('shows the fallback image for the item’s time when the page is not ready in the limit', async () => {
    const p = page({ fakeFrames: true, readyLimitMs: 120 });
    const app = makeAppItem();
    const item = makeWebItem({ fallback: fallbackOf() });
    const manifest = makeManifestV6([app, item]);
    await p.show(app, manifest);
    const started = performance.now();
    const shown = await p.show(item, manifest);
    expect(performance.now() - started).toBeGreaterThanOrEqual(100);
    // Not the page: the loop writes no play record for it.
    expect(shown).toEqual({ finished: null, substitute: true });
    expect(p.iframes()).toEqual([]);
    expect(p.active()?.dataset).toMatchObject({
      kind: 'web',
      web: 'fallback',
      assetId: fallbackOf().assetId,
    });
    expect(p.active()?.querySelector('img')?.naturalWidth).toBe(64);
    expect(p.presenter.inUse()).toEqual(new Set([FALLBACK_SHA]));
  });

  it('without a fallback image the item fails as playback_error, with no address, and what was on screen stays', async () => {
    const p = page({ fakeFrames: true, readyLimitMs: 80 });
    const app = makeAppItem();
    const item = makeWebItem();
    const manifest = makeManifestV6([app, item]);
    await p.show(app, manifest);
    const before = p.active();
    const failure = await p.show(item, manifest).then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(PlayerFault);
    expect((failure as PlayerFault).code).toBe('playback_error');
    expect((failure as PlayerFault).message).toBe('the web page was not ready in time');
    expect(p.iframes()).toEqual([]);
    expect(p.active()).toBe(before);
    // Nothing of the address is anywhere in the page but the frame's own src, which is gone.
    expect(new XMLSerializer().serializeToString(document)).not.toContain('pages.example.com');
    expect(WEB_TEST_ADDRESS).toContain('pages.example.com');
  });

  it('[B23.7] on a device whose image has neither feature: the fallback image or the next item, never a frame', async () => {
    const p = page({
      fakeFrames: true,
      features: { window: false, frame: false, touch: false, sound: false },
    });
    const withFallback = makeWebItem({ fallback: fallbackOf() });
    const without = makeWebItem();
    const manifest = makeManifestV6([withFallback, without]);
    expect(await p.show(withFallback, manifest)).toEqual({ finished: null, substitute: true });
    expect(p.active()?.dataset['web']).toBe('fallback');
    await expect(p.show(without, manifest)).rejects.toMatchObject({
      code: 'playback_error',
      message: 'this screen cannot show a web page',
    });
    p.presenter.prepare(without, manifest);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(p.frames).toEqual([]);
    expect(p.iframes()).toEqual([]);
  });
});

describe('window mode, against a stand-in for the supervisor', () => {
  const full = { window: true, frame: true, touch: false, sound: false };

  it('prepares the window, waits until it is ready, shows it over the fallback image, renews, and hides it when the next item is revealed', async () => {
    const f = fakeControl();
    const p = page({ features: full, control: f.control, fakeFrames: true });
    const item = makeWebItem({ fallback: fallbackOf() });
    const app = makeAppItem();
    const manifest = makeManifestV6([item, app]);
    const showing = p.show(item, manifest);
    await vi.waitFor(() => expect(f.calls).toContain('status'));
    expect(f.calls[0]).toBe('prepare 41');
    expect(p.active()).toBeNull();
    f.ready();
    expect(await showing).toEqual({ finished: null });
    expect(f.without('status')).toEqual(['prepare 41', 'show 41']);
    // Under the window, in the player's own page: the fallback image. Never a frame.
    expect(p.active()?.dataset).toMatchObject({ kind: 'web', web: 'window' });
    expect(p.active()?.querySelector('img')).not.toBeNull();
    expect(p.frames).toEqual([]);

    await p.show(app, manifest);
    // Hidden once the next item is on screen underneath, and renewed no more.
    expect(f.without('status').at(-1)).toBe('hide');
    expect(p.active()?.dataset['kind']).toBe('app');
  });

  it('falls back when the window fails, is not ready in time or cannot be shown', async () => {
    for (const how of ['failed', 'late', 'refused'] as const) {
      document.body.replaceChildren();
      const f = fakeControl();
      const p = page({ features: full, control: f.control, readyLimitMs: 150 });
      const item = makeWebItem({ fallback: fallbackOf() });
      const manifest = makeManifestV6([item]);
      if (how === 'refused') f.setShow('failed');
      const showing = p.show(item, manifest);
      await vi.waitFor(() => expect(f.calls).toContain('status'));
      if (how === 'refused') f.ready();
      if (how === 'failed') await f.control.hide();
      expect(await showing, how).toEqual({ finished: null, substitute: true });
      expect(p.active()?.dataset['web'], how).not.toBe('window');
      expect(f.calls.at(-1), how).toBe('hide');
      expect(p.iframes()).toEqual([]);
    }
    // And without a fallback image the item fails.
    const f = fakeControl();
    const p = page({ features: full, control: f.control, readyLimitMs: 60 });
    const item = makeWebItem();
    await expect(p.show(item, makeManifestV6([item]))).rejects.toMatchObject({
      code: 'playback_error',
    });
  });

  it('uses a frame in a layout zone, on a turned screen and on a screen with a content rectangle', async () => {
    const f = fakeControl();
    const p = page({ features: full, control: f.control });
    const item = makeWebItem({ url: BLANK });
    await p.show(item, makeManifestV6([item], { rotation: 180 }));
    expect(p.iframes()).toHaveLength(1);
    await p.show(
      item,
      makeManifestV6([item], { contentRect: { x: 0, y: 0, width: 960, height: 540 } }),
    );
    expect(p.iframes()).toHaveLength(1);
    expect(f.calls).toEqual([]);
  });
});

describe('[B23.6] the emergency rule', () => {
  it('a message removes every frame at once, shown or loaded ahead, and nothing is prepared or shown while it is active', async () => {
    const p = page({ fakeFrames: true });
    const item = makeWebItem({ fallback: null });
    const manifest = makeManifestV6([item]);
    const first = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    p.frames[0]?.load();
    await first;
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(p.iframes()).toHaveLength(2));

    p.gate.block();
    expect(p.iframes()).toEqual([]);
    expect(p.order).toEqual(['frame removed', 'frame removed']);
    // The layer the page was in stays, empty, under the message.
    expect(p.active()?.dataset['web']).toBe('withheld');

    p.presenter.prepare(item, manifest);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(p.frames).toHaveLength(2);
    // A web item whose turn comes now is not shown: an empty layer stands in, with no record.
    expect(await p.show(item, manifest)).toEqual({ finished: null, substitute: true });
    expect(p.frames).toHaveLength(2);
    expect(p.iframes()).toEqual([]);
    expect(p.active()?.dataset['web']).toBe('withheld');

    // The message is gone: the loops are told, and the next turn loads the page afresh.
    expect(p.released()).toBe(0);
    p.gate.unblock();
    expect(p.released()).toBe(1);
    const again = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(3));
    p.frames[2]?.load();
    expect(await again).toEqual({ finished: null });
    expect(p.iframes()).toHaveLength(1);
  });

  it('a page loaded ahead and removed by a message is loaded afresh at its turn after the message', async () => {
    const p = page({ fakeFrames: true });
    const app = makeAppItem();
    const item = makeWebItem();
    const manifest = makeManifestV6([app, item]);
    await p.show(app, manifest);
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    p.frames[0]?.load();

    p.gate.block();
    expect(p.iframes()).toEqual([]);
    p.gate.unblock();
    // The turn does not take over the frame the message removed: a new one loads and is shown.
    const showing = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(2));
    p.frames[1]?.load();
    expect(await showing).toEqual({ finished: null });
    expect(p.iframes()).toEqual([p.frames[1]?.element]);
    expect(p.active()?.dataset['web']).toBe('frame');
    expect(p.root.querySelectorAll('[data-web="withheld"]')).toHaveLength(0);
  });

  it('a window prepared ahead and hidden by a message is prepared afresh at its turn, and no window is shown after a message came', async () => {
    const f = fakeControl();
    const p = page({
      features: { window: true, frame: true, touch: false, sound: false },
      control: f.control,
    });
    const app = makeAppItem();
    const item = makeWebItem({ fallback: fallbackOf() });
    const manifest = makeManifestV6([app, item]);
    await p.show(app, manifest);
    p.presenter.prepare(item, manifest);
    await vi.waitFor(() => expect(f.calls).toContain('prepare 41'));
    p.gate.block();
    p.gate.unblock();
    const showing = p.show(item, manifest);
    await vi.waitFor(() => expect(f.calls).toContain('prepare 42'));
    f.ready();
    expect(await showing).toEqual({ finished: null });
    expect(f.without('status').slice(-2)).toEqual(['prepare 42', 'show 42']);

    // A message that comes while the window is still being prepared: it is never shown.
    const next = p.show(item, manifest);
    await vi.waitFor(() => expect(f.calls).toContain('prepare 43'));
    p.gate.block();
    f.ready();
    expect(await next).toEqual({ finished: null, substitute: true });
    expect(f.calls).not.toContain('show 43');
    expect(f.without('status').at(-1)).toBe('hide');
  });

  it('a message that arrives while a page is still loading leaves nothing of it', async () => {
    const p = page({ fakeFrames: true });
    const item = makeWebItem({ fallback: fallbackOf() });
    const manifest = makeManifestV6([item]);
    const showing = p.show(item, manifest);
    await vi.waitFor(() => expect(p.frames).toHaveLength(1));
    p.gate.block();
    p.frames[0]?.load();
    expect(await showing).toEqual({ finished: null, substitute: true });
    expect(p.iframes()).toEqual([]);
    expect(p.active()?.dataset['web']).toBe('withheld');
  });

  it('tells the window to hide before anything else, and stops renewing it', async () => {
    const f = fakeControl();
    const p = page({
      features: { window: true, frame: true, touch: false, sound: false },
      control: f.control,
    });
    const item = makeWebItem({ fallback: fallbackOf() });
    const manifest = makeManifestV6([item]);
    const showing = p.show(item, manifest);
    await vi.waitFor(() => expect(f.calls).toContain('status'));
    f.ready();
    await showing;
    const before = f.calls.length;

    p.gate.block();
    expect(p.order[0]).toBe('hide window');
    expect(f.calls.slice(before)).toEqual(['hide']);
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    // No renewal after the hide, and no window prepared or shown while the message is active.
    expect(f.calls.slice(before)).toEqual(['hide']);
    p.presenter.prepare(item, manifest);
    expect(await p.show(item, manifest)).toEqual({ finished: null, substitute: true });
    expect(f.calls.slice(before).filter((call) => call !== 'hide')).toEqual([]);
  }, 15_000);
});
