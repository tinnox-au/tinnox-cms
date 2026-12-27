import type { Manifest } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { makeAppItem, makeAsset, makeManifest, makeManifestV5 } from './fakes.test-support.ts';
import { heardZone, ScreenSound, SOUND_SETTING, volumeOf } from './sound.ts';

const { asset: VIDEO } = await makeAsset(1, { kind: 'video' });
const { asset: IMAGE } = await makeAsset(2);
const APP = makeAppItem();
const RECT = { x: 0, y: 0, width: 1920, height: 540 };
const zones = (...items: (typeof VIDEO | typeof APP)[][]): Manifest =>
  makeManifestV5(items.map((zone) => ({ rect: RECT, items: zone })));

/**
 * A playing video as Chrome treats it (measured in Chrome 159; sound.process.test.ts holds the
 * same in a real one): where sound is not allowed, giving it sound pauses it, and says nothing.
 */
class FakeVideo {
  allowed: boolean;
  paused = false;
  volume = 1;
  plays = 0;
  /** Every change of `muted`, so that a moment of sound is not missed. */
  readonly muting: boolean[] = [];
  #muted = true;

  constructor(allowed = true) {
    this.allowed = allowed;
  }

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
    if (!this.#muted && !this.allowed)
      return Promise.reject(new DOMException('refused', 'NotAllowedError'));
    this.paused = false;
    return Promise.resolve();
  }
}

const ON = { muted: false, volume: 100 };

/** The sound of a screen that plays `manifest`, set to `setting`. */
function screen(setting = ON, manifest: Manifest = makeManifest([VIDEO])) {
  const sound = new ScreenSound(setting);
  sound.adopt(manifest);
  return sound;
}

describe('heardZone', () => {
  it.each<[string, Manifest, number | null]>([
    ['the screen, when it has no zones', makeManifest([IMAGE, VIDEO]), 0],
    ['the main zone, when it has a video', zones([APP, VIDEO], [VIDEO]), 0],
    [
      'the first zone with a video, when the main zone has none',
      zones([APP], [APP], [VIDEO], [VIDEO]),
      2,
    ],
    ['no zone, when nothing has a video', zones([APP], [IMAGE]), null],
  ])('is %s', (_name, manifest, zone) => {
    expect(heardZone(manifest)).toBe(zone);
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

describe('ScreenSound', () => {
  it('is fixed at muted: a video keeps the state it was made with, and nothing is called on it', () => {
    expect(SOUND_SETTING.muted).toBe(true);
    const video = new FakeVideo();
    const sound = new ScreenSound();
    sound.adopt(makeManifest([VIDEO]));
    sound.add(0, video);
    sound.hold();
    sound.release();
    expect(video).toMatchObject({ muted: true, volume: 1, plays: 0, muting: [] });
    expect(sound.state).toBe('muted');
  });

  it('gives the video that comes on its sound, at the volume that is set', () => {
    const video = new FakeVideo();
    const sound = screen({ muted: false, volume: 50 });
    sound.add(0, video);
    expect(video).toMatchObject({ muted: false, volume: 0.25, paused: false, plays: 0 });
    expect(sound.state).toBe('on');
  });

  it('plays the video on without sound when the browser refuses it, and says so', () => {
    const video = new FakeVideo(false);
    const sound = screen();
    sound.add(0, video);
    expect(video).toMatchObject({ muted: true, paused: false, plays: 1 });
    expect(sound.state).toBe('blocked');
  });

  it('asks again with the next video: a click on the page may have allowed sound since', () => {
    const sound = screen();
    sound.add(0, new FakeVideo(false))();
    const next = new FakeVideo();
    sound.add(0, next);
    expect(next.muted).toBe(false);
    expect(sound.state).toBe('on');
  });

  it('changes the video that is playing: volume, mute and sound again, without a restart', () => {
    const video = new FakeVideo();
    const sound = screen();
    sound.add(0, video);
    sound.set({ muted: false, volume: 50 });
    expect(video).toMatchObject({ muted: false, volume: 0.25 });
    sound.set({ muted: true, volume: 50 });
    expect(video.muted).toBe(true);
    expect(sound.state).toBe('muted');
    sound.set({ muted: false, volume: 100 });
    expect(video).toMatchObject({ muted: false, volume: 1, paused: false, plays: 0 });
    expect(sound.state).toBe('on');
  });

  it('takes volume 0 for muted, so that turning it up asks the browser as an unmute does', () => {
    const video = new FakeVideo(false);
    const sound = screen({ muted: false, volume: 0 });
    sound.add(0, video);
    expect(video.muting).toEqual([]);
    expect(sound.state).toBe('muted');
    sound.set(ON);
    expect(video).toMatchObject({ muted: true, paused: false });
    expect(sound.state).toBe('blocked');
  });

  it('the same setting again asks nothing of a video that was refused', () => {
    const video = new FakeVideo(false);
    const sound = screen();
    sound.add(0, video);
    sound.set({ ...ON });
    expect(video.muting).toEqual([false, true]);
  });

  it('never starts a video that has ended', () => {
    const video = new FakeVideo();
    const sound = screen({ muted: true, volume: 100 });
    sound.add(0, video);
    video.paused = true;
    sound.set(ON);
    expect(video.plays).toBe(0);
    expect(sound.state).toBe('on');
  });

  it('lets one zone be heard, and follows the publication to another', () => {
    const [main, band] = [new FakeVideo(), new FakeVideo()];
    const sound = screen(ON, zones([VIDEO], [VIDEO]));
    sound.add(0, main);
    sound.add(1, band);
    expect([main.muted, band.muted]).toEqual([false, true]);
    // The band's video plays on into a publication whose main zone has none.
    sound.adopt(zones([APP], [VIDEO]));
    expect([main.muted, band.muted]).toEqual([true, false]);
    sound.adopt(null);
    expect([main.muted, band.muted]).toEqual([true, true]);
  });

  it('is silent under an emergency message, also a video that comes on meanwhile; then the setting returns', () => {
    const [before, meanwhile] = [new FakeVideo(), new FakeVideo()];
    const sound = screen();
    const leave = sound.add(0, before);
    sound.hold();
    expect(before.muted).toBe(true);
    leave();
    sound.add(0, meanwhile);
    sound.set({ muted: false, volume: 50 });
    expect(meanwhile.muting).toEqual([]);
    sound.release();
    expect(meanwhile).toMatchObject({ muted: false, volume: 0.25 });
    // The one that left the screen is left alone.
    expect(before.muting).toEqual([false, true]);
  });
});
