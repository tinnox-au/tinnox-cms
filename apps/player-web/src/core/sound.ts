// The sound of a screen's videos (CMS-242): the setting, the one zone that is heard, and what the
// browser allows. Every video starts muted (ui/presenter.ts), as browsers let any video start,
// and is given its sound here once it is revealed; so nothing is heard of the next video while
// it is prepared unseen, and a browser that refuses sound never costs a video its turn.
import { manifestZones, type Manifest } from '@tinnox/contracts';

export interface SoundSetting {
  readonly muted: boolean;
  /** 0 to 100, as a person sets it. */
  readonly volume: number;
}

/**
 * What became of the setting: `blocked` when the browser refused the last video its sound, `on`
 * also before any video has asked. It cannot say that anyone hears it: a page is not told of
 * `--mute-audio` or of a silent panel.
 */
export type SoundState = 'on' | 'muted' | 'blocked';

/** The only setting there is until the server sends one: no video is heard. */
export const SOUND_SETTING: SoundSetting = { muted: true, volume: 50 };

/** The part of a video element this uses. */
type Video = Pick<HTMLVideoElement, 'muted' | 'volume' | 'paused' | 'play'>;

/**
 * The zone whose videos are heard: the first with a video, so the main zone (0) when it has one.
 * Null when none has. It does not yet look into a layout that a schedule names (CMS-203): there
 * only the main zone is heard, and a zone beside it never.
 */
export function heardZone(manifest: Manifest): number | null {
  const zone = manifestZones(manifest).findIndex(({ assets }) =>
    assets.some(({ kind }) => kind === 'video'),
  );
  return zone === -1 ? null : zone;
}

/**
 * `video.volume` for a volume of 0 to 100. Squared, because the ear is not linear: 50 is then a
 * quarter of the amplitude (-12 dB), which sounds about half as loud.
 */
export function volumeOf(volume: number): number {
  return (volume / 100) ** 2;
}

/** One for the session, shared by every zone's presenter. */
export class ScreenSound {
  #setting: SoundSetting;
  /** The videos that were revealed and are not yet gone, each with its zone. */
  readonly #videos = new Map<Video, number>();
  #heard: number | null = null;
  /** An emergency message is active. */
  #held = false;
  #refused = false;

  constructor(setting: SoundSetting = SOUND_SETTING) {
    this.#setting = setting;
  }

  get state(): SoundState {
    if (this.#silent) return 'muted';
    return this.#refused ? 'blocked' : 'on';
  }

  /** Volume 0 is muted: Chrome treats it so, and raising it again must ask as an unmute does. */
  get #silent(): boolean {
    return this.#setting.muted || this.#setting.volume === 0;
  }

  /** Changes what is playing at once, without a restart. */
  set(setting: SoundSetting): void {
    if (setting.muted === this.#setting.muted && setting.volume === this.#setting.volume) return;
    this.#setting = setting;
    this.#applyAll();
  }

  /** The publication the main zone plays from now; null for none. */
  adopt(manifest: Manifest | null): void {
    const heard = manifest === null ? null : heardZone(manifest);
    if (heard === this.#heard) return;
    this.#heard = heard;
    this.#applyAll();
  }

  /** An emergency message is active from now: no video is heard under it. */
  hold(): void {
    this.#held = true;
    this.#applyAll();
  }

  /** No message is active any more. */
  release(): void {
    this.#held = false;
    this.#applyAll();
  }

  /** `video` was revealed in `zone`; it is given its sound until the returned call. */
  add(zone: number, video: Video): () => void {
    this.#videos.set(video, zone);
    this.#apply(video, zone);
    return () => {
      this.#videos.delete(video);
    };
  }

  #applyAll(): void {
    for (const [video, zone] of this.#videos) this.#apply(video, zone);
  }

  #apply(video: Video, zone: number): void {
    if (this.#silent || this.#held || zone !== this.#heard) {
      if (!video.muted) video.muted = true;
      return;
    }
    video.volume = volumeOf(this.#setting.volume);
    // One that has ended is paused too: it is not to start again.
    if (!video.muted || video.paused) return;
    video.muted = false;
    // Where the page may not play sound the browser says nothing and pauses the video, and the
    // loop waits for its end: it plays on without sound.
    this.#refused = video.paused;
    if (!this.#refused) return;
    video.muted = true;
    // Refused only when the video has just left the screen; a stall is the loop's to time out.
    video.play().catch(() => undefined);
  }
}
