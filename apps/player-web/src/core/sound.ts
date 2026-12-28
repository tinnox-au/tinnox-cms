// The sound of a screen's videos (CMS-242; docs/sound-on-screens-design.md): the setting the
// server sends, the one zone that is heard, when every video is silent all the same, and what
// becomes of a sound output that is refused or breaks.
//
// Every video starts muted (ui/presenter.ts), as browsers let any video start, and is given its
// sound here once it is revealed; so nothing is heard of the next video while it is prepared
// unseen. All go through one output, because a device's HDMI output opens only once at a time
// (docs/linux-player-sound.md section 4).
//
// The picture comes first. A video that is not muted stands still, and says nothing, when its
// output does not run; a muted one plays on, also when the output it was sent to is gone. So a
// video is unmuted only while the output is seen to run, and muted as soon as it is not. A screen
// whose sound was never on opens no output and has no timer; one that is muted later keeps both
// until the session ends.
import type { DisplaySound, Manifest, ReportedSound } from '@tinnox/contracts';

/** The setting until the server has sent one, and when it can no longer send any. */
export const SILENT: DisplaySound = { muted: true, volume: 0 };

/** How often the output and the videos sent to it are looked at. */
export const SOUND_TICK_MS = 500;
/** A picture or an output that has stood still for this long is taken for broken. */
export const STILL_MS = 1_500;
/**
 * How long there is no sound after an output broke. More than 5 s: a browser keeps a broken one for
 * that long after its last sound, and would hand it out again (docs/linux-player-sound.md section 5).
 */
export const SOUND_RETRY_MS = 10_000;

/** The page's one way to the speakers (platform/sound-output.ts). */
export interface SoundOutput {
  /** False where the browser refuses it, and when it was stopped. */
  readonly running: boolean;
  /** The seconds of sound it has played: they stand still when the device behind it is gone. */
  readonly currentTime: number;
  /** Sends the video's sound here, and for good: a video is never sent to a second output. */
  take(video: HTMLVideoElement): () => void;
  close(): void;
}

export interface SoundDeps {
  /** Opens an output; `onChange` hears that `running` changed. Throws where there is none. */
  open(onChange: () => void): SoundOutput;
  /** A clock that the wall clock cannot move. */
  now(): number;
  every(ms: number, run: () => void): () => void;
}

/** What a presenter is given for a video it revealed. */
export interface VideoTurn {
  /** The video left the screen. */
  leave(): void;
  /**
   * The video stopped with an error. True when it was sent to the output, which may be the cause:
   * it is then played again without sound (`again`), and is not a failed item.
   */
  failed(): boolean;
}

interface Turn {
  readonly zone: number;
  readonly video: HTMLVideoElement;
  /** Goes on with the video in a new element, muted, and adds that one. */
  readonly again: () => void;
  /** The output it was sent to, also when that one is gone; null while it never had sound. */
  output: SoundOutput | null;
  leaveOutput: () => void;
  /** Its place when last looked at, and since when it has been there. */
  place: number;
  since: number;
}

/**
 * The zone whose videos are heard: the first with a video, so the main zone (0) when it has one.
 * `views` are the zones on the stage, the main one first; null when none has a video.
 */
export function heardZone(views: readonly Manifest[]): number | null {
  const zone = views.findIndex(({ assets }) => assets.some(({ kind }) => kind === 'video'));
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
  readonly #deps: SoundDeps;
  #setting = SILENT;
  /** The device's image can play sound; false until it has said so. */
  #possible = false;
  /** The videos that were revealed and are not yet gone. */
  readonly #turns = new Map<HTMLVideoElement, Turn>();
  #heard: number | null = null;
  #hidden: ReadonlySet<number> = new Set();
  readonly #holds = new Set<'message' | 'fault'>();
  #output: SoundOutput | null = null;
  /** The output was seen to run. */
  #live = false;
  /** An output ran in this page: one that does not run is then broken, not refused. */
  #ran = false;
  /** The output's seconds when last looked at, and since when they have been that. */
  #seconds = 0;
  #secondsSince = 0;
  /** No output is opened before this. */
  #notBefore = 0;
  #refused = false;
  #stopTicking: (() => void) | null = null;
  #ended = false;

  constructor(deps: SoundDeps) {
    this.#deps = deps;
  }

  /**
   * What the heartbeat says (docs/player-protocol-v1.md section 8). It cannot say that anyone hears
   * it, and a broken output is still `on`: only a refusal, or an image without sound, is `blocked`.
   */
  get state(): ReportedSound {
    if (this.#silent) return 'muted';
    return this.#refused || !this.#possible ? 'blocked' : 'on';
  }

  /** Volume 0 is muted: Chrome treats it so, and raising it again must ask as an unmute does. */
  get #silent(): boolean {
    return this.#setting.muted || this.#setting.volume === 0;
  }

  /** There is something to be heard, now or once a hold ends. */
  get #wanted(): boolean {
    return !this.#ended && !this.#silent && this.#possible && this.#heard !== null;
  }

  /** The screen's setting. Changes what is playing at once, without a restart. */
  set(setting: DisplaySound): void {
    if (setting.muted === this.#setting.muted && setting.volume === this.#setting.volume) return;
    this.#setting = setting;
    this.#applyAll();
  }

  /** Whether the device's image can play sound. */
  allow(possible: boolean): void {
    if (possible === this.#possible) return;
    this.#possible = possible;
    this.#applyAll();
  }

  /** The zones on the stage from now, the main one first. */
  adopt(views: readonly Manifest[]): void {
    const heard = heardZone(views);
    if (heard === this.#heard) return;
    this.#heard = heard;
    this.#applyAll();
  }

  /** The zones that are on the stage and not in the picture. */
  hide(zones: ReadonlySet<number>): void {
    this.#hidden = zones;
    this.#applyAll();
  }

  /** An emergency message is active, or the fault screen is up: no video is heard until `release`. */
  hold(why: 'message' | 'fault'): void {
    this.#holds.add(why);
    this.#applyAll();
  }

  release(why: 'message' | 'fault'): void {
    if (this.#holds.delete(why)) this.#applyAll();
  }

  /** The session is over: silent for good, whatever still plays. */
  end(): void {
    this.#ended = true;
    this.#applyAll();
    this.#stopTicking?.();
    this.#shut();
  }

  /** `video` was revealed in `zone`: it is given its sound until it leaves. */
  add(zone: number, video: HTMLVideoElement, again: () => void): VideoTurn {
    const turn: Turn = {
      zone,
      video,
      again,
      output: null,
      leaveOutput: () => undefined,
      place: 0,
      since: 0,
    };
    this.#turns.set(video, turn);
    // Each new video asks again: a click on the page may have allowed sound since.
    if (this.#refused && this.#output?.running === false) this.#shut();
    this.#open();
    this.#apply(turn);
    return {
      leave: () => {
        this.#drop(turn);
      },
      failed: () => {
        if (turn.output === null || !this.#turns.has(video)) return false;
        this.#broke();
        this.#again(turn);
        return true;
      },
    };
  }

  #drop(turn: Turn): void {
    this.#turns.delete(turn.video);
    turn.leaveOutput();
  }

  #again(turn: Turn): void {
    if (!turn.video.muted) turn.video.muted = true;
    this.#drop(turn);
    turn.again();
  }

  #open(): void {
    if (!this.#wanted || this.#output !== null || this.#deps.now() < this.#notBefore) return;
    this.#secondsSince = this.#deps.now();
    this.#stopTicking ??= this.#deps.every(SOUND_TICK_MS, () => {
      this.#tick();
    });
    try {
      const output = this.#deps.open(() => {
        if (this.#output === output) this.#applyAll();
      });
      this.#output = output;
      this.#seconds = output.currentTime;
    } catch {
      this.#refused = true;
      this.#notBefore = this.#secondsSince + SOUND_RETRY_MS;
    }
  }

  #shut(): void {
    this.#output?.close();
    this.#output = null;
    this.#live = false;
  }

  /** No sound for a while, then a new output. */
  #broke(): void {
    this.#shut();
    this.#notBefore = this.#deps.now() + SOUND_RETRY_MS;
    this.#applyAll();
  }

  #tick(): void {
    this.#open();
    this.#lookAtOutput();
    for (const turn of [...this.#turns.values()]) this.#lookAt(turn);
  }

  #lookAtOutput(): void {
    const output = this.#output;
    if (output === null) return;
    // By the time that has passed, not by the look: a busy page looks twice at once.
    const now = this.#deps.now();
    if (output.running && output.currentTime > this.#seconds) {
      this.#seconds = output.currentTime;
      this.#secondsSince = now;
      if (this.#live) return;
      this.#live = true;
      this.#ran = true;
      this.#refused = false;
      this.#applyAll();
    } else if (!output.running && !this.#ran) {
      this.#refused = true;
    } else if (this.#live && !output.running) {
      this.#broke();
    } else if (now - this.#secondsSince >= (this.#live ? STILL_MS : SOUND_RETRY_MS)) {
      // One that has not run yet is given longer: no video waits for it.
      this.#broke();
    }
  }

  /** A video that has had sound may stand still for it, also after it was muted again. */
  #lookAt(turn: Turn): void {
    const { video } = turn;
    if (turn.output === null) return;
    const now = this.#deps.now();
    if (video.ended || video.currentTime !== turn.place) {
      turn.place = video.currentTime;
      turn.since = now;
    } else if (now - turn.since >= STILL_MS) {
      if (!video.muted) this.#broke();
      // A new element: the one that stood still may not start again.
      this.#again(turn);
    }
  }

  #applyAll(): void {
    this.#open();
    for (const turn of [...this.#turns.values()]) this.#apply(turn);
  }

  #apply(turn: Turn): void {
    const { video, zone } = turn;
    const output = this.#output;
    if (
      !this.#wanted ||
      this.#holds.size > 0 ||
      zone !== this.#heard ||
      this.#hidden.has(zone) ||
      !this.#live ||
      output?.running !== true
    ) {
      if (!video.muted) {
        video.muted = true;
        // It may have stood still for its output, and goes on now.
        turn.since = this.#deps.now();
      }
      return;
    }
    const volume = volumeOf(this.#setting.volume);
    if (video.volume !== volume) video.volume = volume;
    // One that has ended is paused too: it is not to start again.
    if (!video.muted || video.paused) return;
    if (turn.output !== output) {
      if (turn.output !== null) {
        // It belongs to an output that broke.
        this.#again(turn);
        return;
      }
      turn.leaveOutput = output.take(video);
      turn.output = output;
    }
    turn.place = video.currentTime;
    turn.since = this.#deps.now();
    video.muted = false;
    // Where the page may not play sound the browser says nothing and pauses the video, and the
    // loop waits for its end: it plays on without sound.
    this.#refused = video.paused;
    if (!this.#refused) return;
    video.muted = true;
    // Not waited for: a video that does not start again stands still, and is played anew.
    video.play().catch(() => undefined);
  }
}
