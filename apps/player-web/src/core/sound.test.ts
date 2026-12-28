import { manifestZones, type DisplaySound, type Manifest } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { makeAppItem, makeAsset, makeManifest, makeManifestV5 } from './fakes.test-support.ts';
import {
  heardZone,
  ScreenSound,
  SOUND_RETRY_MS,
  SOUND_TICK_MS,
  STILL_MS,
  volumeOf,
  type SoundOutput,
  type VideoTurn,
} from './sound.ts';

const { asset: VIDEO } = await makeAsset(1, { kind: 'video' });
const { asset: IMAGE } = await makeAsset(2);
const APP = makeAppItem();
const RECT = { x: 0, y: 0, width: 1920, height: 540 };
const zones = (...items: (typeof VIDEO | typeof APP)[][]): Manifest[] =>
  manifestZones(makeManifestV5(items.map((zone) => ({ rect: RECT, items: zone }))));

const ON: DisplaySound = { muted: false, volume: 100 };
const OFF: DisplaySound = { muted: true, volume: 100 };

/**
 * An output as Chromium 160 has it (measured; sound.process.test.ts holds the same in a real one).
 * `refused`: it does not run until somebody touches the page. `dead`: it says that it runs, and
 * its time stands still.
 */
class FakeOutput implements SoundOutput {
  running: boolean;
  dead: boolean;
  currentTime = 0;
  closed = false;
  readonly videos = new Set<FakeVideo>();
  readonly onChange: () => void;

  constructor(how: { refused: boolean; dead: boolean }, onChange: () => void) {
    this.running = !how.refused;
    this.dead = how.dead;
    this.onChange = onChange;
  }

  take(video: HTMLVideoElement): () => void {
    const fake = video as unknown as FakeVideo;
    if (fake.output !== null) throw new DOMException('taken', 'InvalidStateError');
    fake.output = this;
    this.videos.add(fake);
    return () => {
      this.videos.delete(fake);
    };
  }

  close(): void {
    this.closed = true;
    this.running = false;
  }

  get plays(): boolean {
    return this.running && !this.dead;
  }
}

/** A playing video as Chromium treats it: with sound, it moves only while its output does. */
class FakeVideo {
  /** False: the browser refuses it sound, pauses it when it is given some, and says nothing. */
  allowed = true;
  /** It never moves again, muted or not. */
  stuck = false;
  paused = false;
  ended = false;
  volume = 1;
  currentTime = 0;
  plays = 0;
  output: FakeOutput | null = null;
  /** Every change of `muted`, so that a moment of sound is not missed. */
  readonly muting: boolean[] = [];
  #muted = true;

  get muted(): boolean {
    return this.#muted;
  }

  set muted(value: boolean) {
    this.#muted = value;
    this.muting.push(value);
    if (!value && !this.allowed) this.paused = true;
  }

  play(): Promise<void> {
    this.plays += 1;
    this.paused = false;
    return Promise.resolve();
  }

  advance(ms: number): void {
    if (this.paused || this.ended || this.stuck) return;
    if (this.#muted || this.output?.plays === true) this.currentTime += ms / 1000;
  }
}

/** The sound of a screen that plays `views`, set to `setting`, and time that passes for it. */
function screen(setting: DisplaySound | null = ON, views = zones([VIDEO])) {
  const how = { refused: false, dead: false, none: false, asked: 0 };
  const outputs: FakeOutput[] = [];
  const videos: FakeVideo[] = [];
  let nowMs = 1_000;
  let tick: (() => void) | null = null;
  const sound = new ScreenSound({
    open: (onChange) => {
      how.asked += 1;
      if (how.none) throw new TypeError('no Web Audio');
      const output = new FakeOutput(how, onChange);
      outputs.push(output);
      return output;
    },
    now: () => nowMs,
    every: (ms, run) => {
      expect(ms).toBe(SOUND_TICK_MS);
      expect(tick, 'one timer').toBeNull();
      tick = run;
      return () => {
        tick = null;
      };
    },
  });
  sound.allow(true);
  sound.adopt(views);
  if (setting !== null) sound.set(setting);
  /** Shows a new video in `zone`; `replaced` holds the elements that took its place. */
  const show = (zone = 0, video = new FakeVideo()) => {
    const at = { video, replaced: 0, turn: null as unknown as VideoTurn };
    const add = (): void => {
      videos.push(at.video);
      at.turn = sound.add(zone, at.video as unknown as HTMLVideoElement, () => {
        const next = new FakeVideo();
        next.currentTime = at.video.currentTime;
        at.video = next;
        at.replaced += 1;
        add();
      });
    };
    add();
    return at;
  };
  return {
    how,
    outputs,
    sound,
    show,
    ticks: () => tick !== null,
    /** A look right after the last one: a busy page runs a late timer and the next one together. */
    look: () => tick?.(),
    pass: (ms: number) => {
      for (let left = ms; left > 0; left -= SOUND_TICK_MS) {
        nowMs += SOUND_TICK_MS;
        for (const output of outputs) if (output.plays) output.currentTime += SOUND_TICK_MS / 1000;
        for (const video of videos) video.advance(SOUND_TICK_MS);
        tick?.();
      }
    },
  };
}

/** The same, with its output running and a video that is heard. */
function heard(setting = ON, views = zones([VIDEO])) {
  const at = screen(setting, views);
  const shown = at.show(heardZone(views) ?? 0);
  at.pass(SOUND_TICK_MS);
  expect(shown.video.muted).toBe(false);
  return { ...at, shown };
}

describe('heardZone', () => {
  it.each<[string, Manifest[], number | null]>([
    ['the screen, when it has no zones', manifestZones(makeManifest([IMAGE, VIDEO])), 0],
    ['the main zone, when it has a video', zones([APP, VIDEO], [VIDEO]), 0],
    [
      'the first zone with a video, when the main zone has none',
      zones([APP], [APP], [VIDEO], [VIDEO]),
      2,
    ],
    ['no zone, when nothing has a video', zones([APP], [IMAGE]), null],
    ['no zone, when there is nothing on the stage', [], null],
  ])('is %s', (_name, views, zone) => {
    expect(heardZone(views)).toBe(zone);
  });
});

describe('volumeOf', () => {
  it.each([
    [0, 0],
    [10, 0.01],
    [50, 0.25],
    [100, 1],
  ])('gives slider position %d the element volume %d', (volume, expected) => {
    expect(volumeOf(volume)).toBeCloseTo(expected, 10);
  });
});

describe('a muted screen', () => {
  it.each<[string, DisplaySound | null]>([
    ['no reply has come yet', null],
    ['it is set to muted', OFF],
    ['its volume is 0', { muted: false, volume: 0 }],
  ])('touches no video, opens no output and has no timer, when %s', (_when, setting) => {
    const at = screen(setting);
    const { video } = at.show();
    at.sound.hold('message');
    at.sound.release('message');
    at.pass(60_000);
    expect(video).toMatchObject({ volume: 1, plays: 0, muting: [] });
    expect(at.outputs).toEqual([]);
    expect(at.ticks()).toBe(false);
    expect(at.sound.state).toBe('muted');
  });
});

describe('a screen with sound', () => {
  it('gives the video that comes on its sound, at the volume that is set', () => {
    const at = screen({ muted: false, volume: 50 });
    const first = at.show();
    // Not before the output is seen to run: a video with sound stands still until it does.
    expect(first.video.muting).toEqual([]);
    at.pass(SOUND_TICK_MS);
    expect(first.video).toMatchObject({ muted: false, volume: 0.25, paused: false, plays: 0 });
    expect(at.sound.state).toBe('on');
    first.turn.leave();
    // The next one at once.
    expect(at.show().video).toMatchObject({ muted: false, volume: 0.25 });
  });

  it('sends every video through one output, and keeps none that has left', () => {
    const at = heard();
    at.shown.turn.leave();
    for (let i = 0; i < 50; i += 1) {
      const next = at.show();
      at.pass(2_000);
      next.turn.leave();
    }
    expect(at.outputs).toHaveLength(1);
    expect(at.outputs[0]?.videos.size).toBe(0);
  });

  it('opens no output when nothing on the stage has a video, until something has', () => {
    const at = screen(ON, zones([APP], [IMAGE]));
    at.pass(5_000);
    expect(at.outputs).toEqual([]);
    expect(at.sound.state).toBe('on');
    at.sound.adopt(zones([VIDEO]));
    expect(at.outputs).toHaveLength(1);
  });

  it('changes the video that is playing: volume, mute and sound again, without a restart', () => {
    const { sound, shown } = heard();
    sound.set({ muted: false, volume: 50 });
    expect(shown.video).toMatchObject({ muted: false, volume: 0.25 });
    sound.set({ muted: true, volume: 50 });
    expect(shown.video.muted).toBe(true);
    expect(sound.state).toBe('muted');
    sound.set({ muted: false, volume: 100 });
    expect(shown.video).toMatchObject({ muted: false, volume: 1, paused: false, plays: 0 });
    expect(sound.state).toBe('on');
    expect(shown.replaced).toBe(0);
  });

  it('never starts a video that has ended', () => {
    const at = screen(OFF);
    const { video } = at.show();
    Object.assign(video, { paused: true, ended: true });
    at.sound.set(ON);
    at.pass(5_000);
    expect(video).toMatchObject({ plays: 0, muting: [] });
    expect(at.sound.state).toBe('on');
  });

  it('lets one zone be heard, and follows the stage to another', () => {
    const at = heard(ON, zones([VIDEO], [VIDEO]));
    const band = at.show(1);
    expect([at.shown.video.muted, band.video.muted]).toEqual([false, true]);
    // The band's video plays on into a stage whose main zone has none.
    at.sound.adopt(zones([APP], [VIDEO]));
    expect([at.shown.video.muted, band.video.muted]).toEqual([true, false]);
    at.sound.adopt([]);
    expect([at.shown.video.muted, band.video.muted]).toEqual([true, true]);
  });

  it('silences a zone that is out of the picture at once, and lets no other take over', () => {
    const at = heard(ON, zones([VIDEO], [VIDEO]));
    const band = at.show(1);
    at.sound.hide(new Set([0]));
    expect([at.shown.video.muted, band.video.muted]).toEqual([true, true]);
    at.sound.hide(new Set());
    expect([at.shown.video.muted, band.video.muted]).toEqual([false, true]);
  });

  it.each(['message', 'fault'] as const)(
    'is silent behind a %s, also a video that comes on meanwhile, whatever is set; then the setting returns',
    (why) => {
      const at = heard();
      const before = at.shown;
      at.sound.hold(why);
      expect(before.video.muted).toBe(true);
      before.turn.leave();
      const meanwhile = at.show();
      at.sound.set({ muted: false, volume: 50 });
      at.pass(5_000);
      expect(meanwhile.video.muting).toEqual([]);
      expect(at.sound.state).toBe('on');
      at.sound.release(why);
      expect(meanwhile.video).toMatchObject({ muted: false, volume: 0.25 });
      // The one that left the screen is left alone.
      expect(before.video.muting).toEqual([false, true]);
    },
  );

  it('stays silent until both a message and the fault screen are gone', () => {
    const { sound, shown } = heard();
    sound.hold('message');
    sound.hold('fault');
    sound.release('message');
    expect(shown.video.muted).toBe(true);
    sound.release('fault');
    expect(shown.video.muted).toBe(false);
  });

  it('is silent for good once the session is over, and closes its output and its timer', () => {
    const at = heard();
    at.sound.hold('message');
    at.sound.end();
    at.sound.release('message');
    at.sound.set({ muted: false, volume: 50 });
    expect(at.show().video.muting).toEqual([]);
    expect(at.shown.video.muted).toBe(true);
    expect(at.outputs.map(({ closed }) => closed)).toEqual([true]);
    expect(at.ticks()).toBe(false);
  });
});

describe('a screen that may not play sound', () => {
  it('is blocked on an image that cannot, and touches nothing', () => {
    const at = screen();
    at.sound.allow(false);
    const { video } = at.show();
    const opened = at.outputs.length;
    at.pass(30_000);
    expect(video.muting).toEqual([]);
    expect(at.outputs).toHaveLength(opened);
    expect(at.sound.state).toBe('blocked');
    at.sound.set(OFF);
    expect(at.sound.state).toBe('muted');
  });

  it('is blocked where the browser refuses the output: no video is touched, and each asks again', () => {
    const at = screen(OFF);
    at.how.refused = true;
    at.sound.set(ON);
    const first = at.show();
    at.pass(5_000);
    expect(at.sound.state).toBe('blocked');
    expect(first).toMatchObject({ replaced: 0, video: { muting: [], plays: 0, currentTime: 5 } });
    first.turn.leave();
    const asked = at.outputs.length;
    const second = at.show();
    expect(at.outputs).toHaveLength(asked + 1);
    expect(at.outputs.slice(0, -1).every(({ closed }) => closed)).toBe(true);
    at.pass(2_000);
    expect(at.sound.state).toBe('blocked');
    second.turn.leave();
    // Somebody has clicked on the page.
    at.how.refused = false;
    const third = at.show();
    at.pass(SOUND_TICK_MS);
    expect(third.video.muted).toBe(false);
    expect(at.sound.state).toBe('on');
  });

  it('is blocked where the browser has no such output', () => {
    const at = screen(OFF);
    at.how.none = true;
    at.sound.set(ON);
    const { video } = at.show();
    at.pass(5_000);
    expect(video.muting).toEqual([]);
    expect(at.sound.state).toBe('blocked');
    // Not asked at every look.
    expect(at.how.asked).toBe(1);
  });

  it('plays a video on without sound when the browser refuses that video, and says so', () => {
    const at = heard();
    at.shown.turn.leave();
    const refused = new FakeVideo();
    refused.allowed = false;
    at.show(0, refused);
    expect(refused).toMatchObject({ muted: true, paused: false, plays: 1 });
    expect(at.sound.state).toBe('blocked');
    at.pass(5_000);
    expect(refused).toMatchObject({ plays: 1, currentTime: 5 });
    expect(at.show().video.muted).toBe(false);
    expect(at.sound.state).toBe('on');
  });
});

describe('a busy device', () => {
  it('does not take an output for broken because two looks at it came at once', () => {
    const at = heard();
    // Long after it was opened.
    at.pass(5_000);
    at.look();
    at.look();
    at.pass(SOUND_TICK_MS);
    at.look();
    expect(at.outputs).toHaveLength(1);
    expect(at.shown.video.muting).toEqual([false]);
  });

  it('waits for an output that is slow to start, and plays the picture on meanwhile', () => {
    const at = screen();
    at.outputs[0]!.dead = true;
    const { video } = at.show();
    at.pass(5_000);
    expect(video).toMatchObject({ muting: [], currentTime: 5 });
    at.outputs[0]!.dead = false;
    at.pass(SOUND_TICK_MS);
    expect(video.muted).toBe(false);
    expect(at.outputs).toHaveLength(1);
  });
});

describe('an output that is well', () => {
  it('is not taken for broken when a video has ended and the next one is late', () => {
    const at = heard();
    Object.assign(at.shown.video, { ended: true, paused: true });
    at.pass(5_000);
    expect(at.outputs).toHaveLength(1);
    expect(at.shown).toMatchObject({ replaced: 0, video: { muting: [false] } });
  });

  it('stays open when a video stands still that is muted by now', () => {
    const at = heard();
    at.sound.set(OFF);
    at.shown.video.stuck = true;
    at.pass(5_000);
    expect(at.shown.replaced).toBe(1);
    expect(at.outputs[0]!.closed).toBe(false);
  });

  it('stays open when a video fails that was given up already', () => {
    const at = heard();
    const { turn } = at.shown;
    at.shown.video.stuck = true;
    at.pass(STILL_MS);
    // Its replacement is heard, through a new output.
    at.pass(2 * SOUND_RETRY_MS);
    expect(at.shown.video.muted).toBe(false);
    expect(turn.failed()).toBe(false);
    expect(at.outputs.at(-1)!.closed).toBe(false);
  });
});

describe('an output that breaks', () => {
  it('that says so: the video is muted at once, plays on, and is heard again from a new element', () => {
    const at = heard();
    const { video } = at.shown;
    at.outputs[0]!.running = false;
    at.outputs[0]!.onChange();
    expect(video.muted).toBe(true);
    // More than the 5 seconds for which a browser keeps a broken output.
    at.pass(6_000);
    expect(at.outputs).toHaveLength(1);
    at.pass(SOUND_RETRY_MS - 6_000);
    expect(at.shown).toMatchObject({ video, replaced: 0 });
    expect(at.sound.state).toBe('on');
    at.pass(2 * SOUND_TICK_MS);
    expect(at.shown.replaced).toBe(1);
    expect(at.shown.video.muted).toBe(false);
    expect(at.shown.video.currentTime).toBeGreaterThan(SOUND_RETRY_MS / 1000);
  });

  it('that says nothing: seen in 1.5 seconds, and the picture never stands still again while it is dead', () => {
    const at = heard();
    const { video } = at.shown;
    at.how.dead = true;
    at.outputs[0]!.dead = true;
    at.pass(1_500);
    expect(video.muted).toBe(true);
    const from = video.currentTime;
    at.pass(120_000);
    expect(video.currentTime).toBe(from + 120);
    expect(at.shown.replaced).toBe(0);
    expect(video.muting).toEqual([false, true]);
    // It is tried again meanwhile, never sooner than after the wait, and no output is left open.
    expect(at.outputs.length).toBeGreaterThan(5);
    expect(at.outputs.length).toBeLessThanOrEqual(1 + 120_000 / SOUND_RETRY_MS);
    expect(at.outputs.slice(0, -1).every(({ closed }) => closed)).toBe(true);
    at.how.dead = false;
    at.pass(2 * SOUND_RETRY_MS + SOUND_TICK_MS);
    expect(at.shown).toMatchObject({ replaced: 1, video: { muted: false } });
  });

  it('does not count as refused when the next output is stopped too', () => {
    const at = heard();
    at.how.refused = true;
    at.outputs[0]!.running = false;
    at.outputs[0]!.onChange();
    at.pass(60_000);
    expect(at.sound.state).toBe('on');
    expect(at.outputs.length).toBeGreaterThan(2);
  });

  it('while it seems to run: a video that stands still is played anew, muted, and sound waits', () => {
    const at = heard();
    const { video } = at.shown;
    video.stuck = true;
    at.pass(STILL_MS - SOUND_TICK_MS);
    expect(at.shown.replaced).toBe(0);
    at.pass(SOUND_TICK_MS);
    expect(at.shown).toMatchObject({ replaced: 1, video: { muting: [] } });
    expect(video.muted).toBe(true);
    at.pass(SOUND_RETRY_MS - SOUND_TICK_MS);
    expect(at.shown.video.muting).toEqual([]);
    at.pass(2 * SOUND_TICK_MS);
    expect(at.shown).toMatchObject({ replaced: 1, video: { muted: false } });
  });

  it('a video that still stands still after it was muted is played anew too', () => {
    const { sound, shown, pass } = heard();
    shown.video.stuck = true;
    sound.set(OFF);
    pass(STILL_MS + SOUND_TICK_MS);
    expect(shown).toMatchObject({ replaced: 1, video: { muting: [] } });
  });

  it("a video that never had sound is the loop's to time out, as it always was", () => {
    const at = heard(ON, zones([VIDEO], [VIDEO]));
    const band = at.show(1);
    band.video.stuck = true;
    at.pass(60_000);
    expect(band).toMatchObject({ replaced: 0, video: { muting: [], plays: 0 } });
  });

  it('a video that fails with sound is played anew without; one that never had any has failed', () => {
    const at = heard();
    expect(at.shown.turn.failed()).toBe(true);
    expect(at.shown).toMatchObject({ replaced: 1, video: { muting: [] } });
    // The file itself is broken: the new one fails too.
    expect(at.shown.turn.failed()).toBe(false);
    expect(at.shown.replaced).toBe(1);
  });
});
