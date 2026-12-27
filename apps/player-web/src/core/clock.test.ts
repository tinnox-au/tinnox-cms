// The player's clock (core/clock.ts) with fake device and monotonic clocks: the simulator half
// of acceptance test OFF-06 and the bounds the module promises.
import { describe, expect, it } from 'vitest';
import {
  CLOCK_AGREE_MS,
  CLOCK_CARRY_MAX_MS,
  CLOCK_SAVE_INTERVAL_MS,
  PlayerClock,
} from './clock.ts';
import { EVERY_DAY, makeAppItem, makeManifestV4 } from './fakes.test-support.ts';
import { coveringScenes } from './time-rules.ts';

/** The covering scenes by id: for a schedule without layouts, its playlists' numbers. */
const coveringSlices = (...args: Parameters<typeof coveringScenes>): number[] =>
  coveringScenes(...args).map((scene) => scene.id);
import { CLOCK_MAX_MS, CLOCK_MIN_MS, type ClockRecord } from './types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** What a Pi without a clock battery may read after a power cut: 23:00 in Melbourne. */
const Y2001 = Date.UTC(2001, 0, 1, 12, 0, 0);
/** The last known good time: Monday 16 November 2026, 11:30 in Melbourne. */
const FLOOR = Date.UTC(2026, 10, 16, 0, 30, 0);

/** A device: its clock (which a test may set anywhere) and a monotonic clock. */
class Device {
  wallMs: number;
  monoMs: number;
  readonly wall = { now: (): number => this.wallMs };
  readonly mono = { now: (): number => this.monoMs };

  constructor(wallMs: number, monoMs = 4_000) {
    this.wallMs = wallMs;
    this.monoMs = monoMs;
  }

  /** Time passes: both clocks move. */
  advance(ms: number): void {
    this.wallMs += ms;
    this.monoMs += ms;
  }

  clock(stored: ClockRecord | null): PlayerClock {
    return new PlayerClock(stored, this.wall, this.mono);
  }
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** Two heartbeat answers 15 s apart, as the heartbeat loop gets them: the second is accepted. */
function serverAnswers(device: Device, clock: PlayerClock, serverMs: () => number): void {
  expect(clock.observe(iso(serverMs()))).toBe(false);
  device.advance(15_000);
  expect(clock.observe(iso(serverMs()))).toBe(true);
}

/** A schedule: playlist 1 from 09:00 to 17:00 in Melbourne, every day; the default otherwise. */
const SCHEDULED = makeManifestV4(
  [{ items: [makeAppItem()] }, { items: [makeAppItem()] }],
  [{ playlist: 1, days: EVERY_DAY, start: '09:00', end: '17:00' }],
);

describe('the player clock (OFF-06)', () => {
  it('starts with no network and a clock at 2001 from the stored time, and plays the schedule there; then corrects to server time', () => {
    const device = new Device(Y2001);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 300 });

    // Before any server time: never 2001, the stored time plus the running time.
    expect(clock.now()).toBe(FLOOR);
    expect(clock.status).toMatchObject({ source: 'floor', trusted: false, offsetMs: 300 });
    device.advance(10 * MINUTE);
    expect(clock.now()).toBe(FLOOR + 10 * MINUTE);
    // The schedule is evaluated against that estimate, not against the device clock.
    expect(coveringSlices(SCHEDULED, clock.now())).toEqual([1]);
    expect(coveringSlices(SCHEDULED, device.wallMs)).toEqual([]);

    // The network comes back: the device was off for two hours, so the true time is later.
    const offFor = 2 * HOUR;
    const trueTime = (): number => device.monoMs - 4_000 + FLOOR + offFor;
    const estimate = clock.now();
    serverAnswers(device, clock, trueTime);
    expect(clock.now()).toBe(trueTime());
    const status = clock.status;
    expect(status).toMatchObject({ source: 'server', trusted: true });
    expect(status.offsetMs).toBe(trueTime() - device.wallMs);
    // The drift is shown, and logged by the app: two hours, less nothing the estimate knew.
    expect(status.correctionMs).toBe(trueTime() - (estimate + 15_000));
    expect(status.correctionMs).toBe(offFor);

    // It is written at once, with the server time as the floor.
    expect(clock.due()).toEqual({ floorMs: trueTime(), offsetMs: trueTime() - device.wallMs });
  });

  it('does not add the old offset when NTP then puts the device clock right', async () => {
    const device = new Device(Y2001);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 0 });
    const trueTime = (): number => device.monoMs - 4_000 + FLOOR;
    serverAnswers(device, clock, trueTime);
    expect(clock.now()).toBe(trueTime());
    // The offset from 2001 is written at once.
    expect(await clock.save(async () => undefined)).toBe(true);

    // timesyncd steps the clock from 2001 to the true time between two heartbeats.
    device.wallMs = trueTime();
    device.advance(5_000);
    expect(clock.now()).toBe(trueTime());
    expect(coveringSlices(SCHEDULED, clock.now())).toEqual([1]);
    // The next answer agrees (monotonic time is compared) and the offset becomes about 0.
    device.advance(10_000);
    expect(clock.observe(iso(trueTime()))).toBe(true);
    expect(clock.status.offsetMs).toBe(0);
    expect(clock.now()).toBe(trueTime());
    // An offset that moved that far is written at once.
    expect(clock.due()?.offsetMs).toBe(0);
  });

  it('never goes back when the device clock is set back while it runs', () => {
    const device = new Device(FLOOR);
    const clock = device.clock(null);
    serverAnswers(device, clock, () => device.wallMs);
    const before = clock.now();
    device.wallMs -= HOUR;
    device.advance(1_000);
    expect(clock.now()).toBe(before + 1_000);
  });

  it('believes a device clock that is later than the floor, and corrects one ahead of the server', () => {
    const serverTime = (device: Device): number => device.monoMs - 4_000 + FLOOR;
    const device = new Device(FLOOR + HOUR);
    const clock = device.clock({ floorMs: FLOOR - 10 * MINUTE, offsetMs: 0 });
    // Nothing tells a clock battery after a long power cut from a clock that runs ahead.
    expect(clock.now()).toBe(FLOOR + HOUR);
    expect(clock.status.source).toBe('device');

    serverAnswers(device, clock, () => serverTime(device));
    expect(clock.now()).toBe(serverTime(device));
    expect(clock.status.offsetMs).toBe(-HOUR);
    // The device clock never reaches the record: its floor is the server's time.
    const record = clock.due();
    expect(record).toEqual({ floorMs: serverTime(device), offsetMs: -HOUR });

    // After a restart, a small stored offset (drift) is added to the device clock; a large one
    // is not, because the device clock may have been put right since it was measured.
    const drifting = new Device(FLOOR + 2 * MINUTE);
    expect(drifting.clock({ floorMs: FLOOR - HOUR, offsetMs: -2 * MINUTE }).now()).toBe(FLOOR);
    expect(CLOCK_CARRY_MAX_MS).toBeLessThan(HOUR);
    const restarted = new Device(FLOOR + HOUR);
    expect(restarted.clock(record).now()).toBe(FLOOR + HOUR);
  });

  it('starts from the earliest correct time, or the device clock, when nothing is stored', () => {
    const reset = new Device(Y2001);
    const clock = reset.clock(null);
    expect(clock.now()).toBe(CLOCK_MIN_MS);
    expect(clock.status).toMatchObject({ source: 'floor', offsetMs: null, correctionMs: null });
    reset.advance(MINUTE);
    expect(clock.now()).toBe(CLOCK_MIN_MS + MINUTE);

    const right = new Device(FLOOR);
    expect(right.clock(null).now()).toBe(FLOOR);
    expect(right.clock(null).status.source).toBe('device');
  });

  it('treats a stored record that is corrupt or out of range as none', () => {
    const device = new Device(Y2001);
    const bad: unknown[] = [
      { floorMs: Y2001, offsetMs: 0 },
      { floorMs: CLOCK_MAX_MS + 1, offsetMs: 0 },
      { floorMs: Number.NaN, offsetMs: 0 },
      { floorMs: FLOOR, offsetMs: Number.POSITIVE_INFINITY },
      { floorMs: String(FLOOR), offsetMs: 0 },
      { floorMs: FLOOR },
      { floorMs: FLOOR, offsetMs: 0, extra: 1 },
      'garbage',
    ];
    for (const stored of bad) {
      const clock = device.clock(stored as ClockRecord);
      expect(clock.now(), JSON.stringify(stored)).toBe(CLOCK_MIN_MS);
      expect(clock.status.offsetMs).toBeNull();
    }
  });

  it('does not let a restart loop make time run away', async () => {
    let stored: ClockRecord | null = { floorMs: FLOOR, offsetMs: 0 };
    let writes = 0;
    const put = async (record: ClockRecord): Promise<void> => {
      stored = record;
      writes += 1;
    };

    // A thousand restarts a minute apart, each with the clock back at 2001: nothing is written
    // and each start reads the same floor. Time lags (the device cannot know how long it was
    // off), but never runs ahead.
    for (let run = 0; run < 1000; run += 1) {
      const device = new Device(Y2001, 0);
      const clock = device.clock(stored);
      expect(clock.now()).toBe(FLOOR);
      device.advance(MINUTE);
      await clock.save(put);
    }
    expect(writes).toBe(0);
    expect(stored).toEqual({ floorMs: FLOOR, offsetMs: 0 });

    // Runs of 20 minutes write once each, and the floor moves by at most the time that passed.
    let elapsed = 0;
    for (let run = 0; run < 50; run += 1) {
      const device = new Device(Y2001, 0);
      const clock = device.clock(stored);
      device.advance(20 * MINUTE);
      elapsed += 20 * MINUTE;
      await clock.save(put);
    }
    expect(writes).toBe(50);
    const floor = (stored as ClockRecord | null)?.floorMs ?? 0;
    expect(floor).toBe(FLOOR + 50 * 20 * MINUTE);
    expect(floor).toBeLessThanOrEqual(FLOOR + elapsed);
  });
});

describe('the bounds on a server time', () => {
  it('ignores one answer far in the future, and one far in the past', () => {
    const device = new Device(FLOOR);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 0 });
    expect(clock.observe(iso(Date.UTC(2090, 0, 1)))).toBe(false);
    device.advance(15_000);
    expect(clock.now()).toBe(FLOOR + 15_000);
    expect(clock.due()).toBeNull();
    // The honest answers that follow agree with each other, not with the bad one.
    serverAnswers(device, clock, () => device.wallMs);
    expect(clock.now()).toBe(device.wallMs);

    // Accepted: one answer a year back, or a year ahead, is held and changes nothing.
    for (const wrong of [-365 * 24 * HOUR, 365 * 24 * HOUR]) {
      device.advance(15_000);
      expect(clock.observe(iso(device.wallMs + wrong))).toBe(false);
      expect(clock.now()).toBe(device.wallMs);
      device.advance(15_000);
      expect(clock.observe(iso(device.wallMs))).toBe(true);
      expect(clock.now()).toBe(device.wallMs);
    }
  });

  it('ignores a time that does not parse or is outside the range a server may give', () => {
    const device = new Device(Y2001);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 0 });
    for (const wrong of [
      'garbage',
      '',
      iso(Y2001),
      iso(CLOCK_MAX_MS + 1),
      '3000-01-01T00:00:00Z',
    ]) {
      expect(clock.observe(wrong)).toBe(false);
      device.advance(15_000);
      expect(clock.observe(wrong)).toBe(false);
    }
    expect(clock.status.trusted).toBe(false);
    expect(clock.now()).toBe(FLOOR + 5 * 15_000);
  });

  it('moves the clock back only for two answers that agree, and holds over a step within the round trip', () => {
    const device = new Device(Y2001);
    // A floor that a server clock running a day ahead once gave.
    const clock = device.clock({ floorMs: FLOOR + 24 * HOUR, offsetMs: 0 });
    expect(clock.observe(iso(FLOOR))).toBe(false);
    expect(clock.now()).toBe(FLOOR + 24 * HOUR);
    device.advance(15_000);
    expect(clock.observe(iso(FLOOR + 15_000))).toBe(true);
    expect(clock.now()).toBe(FLOOR + 15_000);

    // Honest answers trail the true time by the round trip: the floor follows the server, and
    // the clock holds the time it last gave until the reading passes it, never stepping back.
    device.advance(15_000);
    const before = clock.now();
    expect(clock.observe(iso(before - CLOCK_AGREE_MS / 2))).toBe(true);
    expect(clock.status.floorMs).toBe(before - CLOCK_AGREE_MS / 2);
    expect(clock.now()).toBe(before);
    device.advance(CLOCK_AGREE_MS / 2 + 1_000);
    expect(clock.now()).toBe(before + 1_000);
  });

  it('comes back to server time from a floor that got a little ahead, within the run and in the record', () => {
    // The true time is the device clock here. A stored floor 25 s ahead (a server briefly ahead,
    // or a monotonic clock that ran fast) is read until a server time is accepted.
    const device = new Device(FLOOR);
    const clock = device.clock({ floorMs: FLOOR + 25_000, offsetMs: 0 });
    expect(clock.now()).toBe(FLOOR + 25_000);
    serverAnswers(device, clock, () => device.wallMs);
    // No step back: the clock holds until the true time passes it, then follows it.
    expect(clock.now()).toBe(FLOOR + 25_000);
    for (let answer = 0; answer < 4; answer += 1) {
      device.advance(15_000);
      expect(clock.observe(iso(device.wallMs))).toBe(true);
    }
    expect(clock.now()).toBe(device.wallMs);
    // The record carries the server's time, so the next start offline is not ahead either.
    const record = clock.due(true);
    expect(record?.floorMs).toBe(device.wallMs);
    expect(new Device(Y2001).clock(record).now()).toBe(device.wallMs);
  });

  it('follows the server, not the monotonic clock, when that runs fast', () => {
    // Device clock and server agree; the monotonic clock runs 100 ppm fast. A day of heartbeats.
    let wallMs = FLOOR;
    let monoMs = 0;
    const clock = new PlayerClock(null, { now: () => wallMs }, { now: () => monoMs });
    let worst = 0;
    for (let answer = 0; answer < 24 * 240; answer += 1) {
      clock.observe(iso(wallMs));
      worst = Math.max(worst, Math.abs(clock.now() - wallMs));
      wallMs += 15_000;
      monoMs += 15_000 * 1.0001;
    }
    expect(worst).toBeLessThan(10);
  });

  it('never believes a device clock outside the range a clock may read', () => {
    for (const wrong of [Date.UTC(2150, 0, 1), CLOCK_MAX_MS + 1]) {
      const device = new Device(wrong);
      const clock = device.clock({ floorMs: FLOOR, offsetMs: 0 });
      expect(clock.now()).toBe(FLOOR);
      expect(clock.status.source).toBe('floor');
      expect(coveringSlices(SCHEDULED, clock.now())).toEqual([1]);
    }
  });
});

describe('writing the clock record', () => {
  it('writes when a server time is first accepted, then at most every interval', async () => {
    const device = new Device(FLOOR);
    const clock = device.clock(null);
    const writes: ClockRecord[] = [];
    const put = async (record: ClockRecord): Promise<void> => {
      writes.push(record);
    };
    expect(await clock.save(put)).toBe(false);
    serverAnswers(device, clock, () => device.wallMs + 500);
    expect(await clock.save(put)).toBe(true);
    expect(writes).toEqual([{ floorMs: device.wallMs + 500, offsetMs: 500 }]);

    // Heartbeats every 15 s with a few hundred ms of jitter write nothing until the interval.
    for (let t = 15_000; t < CLOCK_SAVE_INTERVAL_MS; t += 15_000) {
      device.advance(15_000);
      expect(clock.observe(iso(device.wallMs + 500 + ((t / 15_000) % 2 === 0 ? 200 : -200)))).toBe(
        true,
      );
      expect(await clock.save(put)).toBe(false);
    }
    device.advance(15_000);
    expect(await clock.save(put)).toBe(true);
    expect(writes).toHaveLength(2);

    // With no network at all, the floor is written every interval too.
    device.advance(CLOCK_SAVE_INTERVAL_MS);
    expect(await clock.save(put)).toBe(true);
    expect(writes).toHaveLength(3);
  });

  it('tries a failed write again, and never writes twice at once', async () => {
    const device = new Device(FLOOR);
    const clock = device.clock(null);
    serverAnswers(device, clock, () => device.wallMs);
    let calls = 0;
    expect(
      await clock.save(async () => {
        calls += 1;
        throw new Error('storage_error');
      }),
    ).toBe(false);
    let release: () => void = () => undefined;
    const slow = clock.save(
      () =>
        new Promise<void>((resolve) => {
          calls += 1;
          release = resolve;
        }),
    );
    expect(
      await clock.save(async () => {
        calls += 1;
      }),
    ).toBe(false);
    release();
    expect(await slow).toBe(true);
    expect(calls).toBe(2);
    expect(clock.due()).toBeNull();
  });

  it('writes the stored offset back unchanged until a server time is accepted', () => {
    const device = new Device(Y2001);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 25 * 365 * 24 * HOUR });
    // A large stored offset is not added to the device clock, but kept for the record.
    expect(clock.now()).toBe(FLOOR);
    device.advance(CLOCK_SAVE_INTERVAL_MS);
    expect(clock.due()).toEqual({
      floorMs: FLOOR + CLOCK_SAVE_INTERVAL_MS,
      offsetMs: 25 * 365 * 24 * HOUR,
    });
  });

  it('does not write at the first server time when the stored record already matches', async () => {
    let writes = 0;
    const put = async (): Promise<void> => {
      writes += 1;
    };
    // A restart a minute after the last write, with a network: the offset is the stored one.
    const device = new Device(FLOOR + MINUTE);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 300 });
    serverAnswers(device, clock, () => device.wallMs + 310);
    expect(await clock.save(put)).toBe(false);
    // The interval governs.
    device.advance(CLOCK_SAVE_INTERVAL_MS);
    expect(clock.observe(iso(device.wallMs + 310))).toBe(true);
    expect(await clock.save(put)).toBe(true);
    expect(writes).toBe(1);

    // A record whose offset no longer matches, or whose floor is far behind, is written at once.
    const moved = new Device(FLOOR + MINUTE).clock({ floorMs: FLOOR, offsetMs: 300 + HOUR });
    serverAnswers(device, moved, () => device.wallMs + 310);
    expect(moved.due()).not.toBeNull();
    const behind = new Device(FLOOR + MINUTE).clock({ floorMs: FLOOR - HOUR, offsetMs: 300 });
    serverAnswers(device, behind, () => device.wallMs + 310);
    expect(behind.due()).not.toBeNull();
  });

  it('writes when the page is hidden only if the floor moved since the last write', async () => {
    const device = new Device(Y2001);
    const clock = device.clock({ floorMs: FLOOR, offsetMs: 0 });
    const writes: ClockRecord[] = [];
    const put = async (record: ClockRecord): Promise<void> => {
      writes.push(record);
    };
    device.advance(CLOCK_AGREE_MS);
    expect(await clock.save(put, true)).toBe(false);
    device.advance(13 * MINUTE);
    expect(await clock.save(put)).toBe(false);
    expect(await clock.save(put, true)).toBe(true);
    expect(writes).toEqual([{ floorMs: FLOOR + CLOCK_AGREE_MS + 13 * MINUTE, offsetMs: 0 }]);
    expect(await clock.save(put, true)).toBe(false);
  });
});
