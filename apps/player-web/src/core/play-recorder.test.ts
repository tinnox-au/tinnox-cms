// Play records on the player (CMS-16, docs/portal-v2/stage-c-playback-report.md section 2): each
// way a record ends, the 300 s split, the split when what is over the content changes, and the
// rule that a pass is counted once, on the record open when the item's own time ends.
import { PLAY_RECORD_MAX_DURATION_MS, PlayRecordSchema, type PlayRecord } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { maxPlays, PlayRecorder, type ZonePlayEvent } from './play-recorder.ts';

const PUB = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6b';
const OTHER = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6c';
/** 2026-12-09T00:00:00.000Z on the player's clock when the monotonic clock reads 0. */
const WALL_AT_ZERO = Date.UTC(2026, 11, 9);

/** A monotonic clock and timers the test moves by hand, as in emergency.test.ts. */
function harness(clock: 'server' | 'floor' | 'device' = 'server') {
  let now = 0;
  let timers: { at: number; run: () => void; live: boolean }[] = [];
  const records: PlayRecord[] = [];
  const recorder = new PlayRecorder({
    monotonic: { now: () => now },
    wallTime: () => ({ ms: WALL_AT_ZERO + now, clock }),
    setTimer: (run, ms) => {
      const timer = { at: now + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    onRecord: (record) => records.push(record),
  });
  const h = {
    recorder,
    records,
    /** Moves the clock and fires the timers due, in order, as the browser would. */
    advance(ms: number, fireTimers = true) {
      const target = now + ms;
      if (fireTimers) {
        for (;;) {
          const next = timers
            .filter((t) => t.live && t.at <= target)
            .sort((a, b) => a.at - b.at)[0];
          if (next === undefined) break;
          now = next.at;
          next.live = false;
          timers = timers.filter((t) => t !== next);
          next.run();
        }
      }
      now = target;
    },
    event(zone: number, event: ZonePlayEvent) {
      recorder.onZoneEvent(zone, event);
    },
    /** `itemDurationMs` is the item's duration in the manifest; 1 s unless a test says otherwise. */
    shown(itemIndex: number, zone = 0, publicationId = PUB, itemDurationMs = 1_000) {
      recorder.onZoneEvent(zone, { type: 'shown', publicationId, itemIndex, itemDurationMs });
    },
    ended(end: 'completed' | 'cut' | 'failed', zone = 0) {
      recorder.onZoneEvent(zone, { type: 'ended', end });
    },
    liveTimers: () => timers.filter((t) => t.live).length,
  };
  return h;
}

const total = (records: readonly PlayRecord[], key: 'plays' | 'durationMs') =>
  records.reduce((sum, r) => sum + r[key], 0);

describe('a play record (section 2.1)', () => {
  it('opens at the reveal and closes at the next reveal: completed, one pass, the whole time on screen', () => {
    const h = harness();
    h.shown(0);
    h.advance(10_000);
    h.ended('completed');
    // The next item takes 2 s to prepare; the first stays on screen meanwhile.
    h.advance(2_000);
    h.shown(1);
    expect(h.records).toEqual([
      {
        publicationId: PUB,
        itemIndex: 0,
        zone: 0,
        endedAt: new Date(WALL_AT_ZERO + 12_000).toISOString(),
        durationMs: 12_000,
        plays: 1,
        end: 'completed',
        obscured: 'none',
        clock: 'server',
      },
    ]);
    for (const record of h.records) expect(PlayRecordSchema.safeParse(record).success).toBe(true);
  });

  it('goes on while the same item follows itself, counting each completed pass', () => {
    const h = harness();
    h.shown(0);
    for (let pass = 0; pass < 5; pass += 1) {
      h.advance(10_000);
      h.ended('completed');
      h.shown(0);
    }
    expect(h.records).toEqual([]);
    h.advance(10_000);
    h.ended('completed');
    h.shown(1);
    expect(h.records).toHaveLength(1);
    expect(h.records[0]).toMatchObject({
      itemIndex: 0,
      durationMs: 60_000,
      plays: 6,
      end: 'completed',
    });
  });

  it('ends cut when a wake or a schedule edge takes the item off early', () => {
    const h = harness();
    h.shown(0);
    h.advance(3_000);
    h.ended('cut');
    h.advance(500);
    h.shown(0, 0, OTHER);
    expect(h.records).toEqual([
      expect.objectContaining({ itemIndex: 0, durationMs: 3_500, plays: 0, end: 'cut' }),
    ]);
  });

  it('ends failed when a video breaks, with the time it sat on screen, and no pass', () => {
    const h = harness();
    h.shown(2);
    h.advance(17_500);
    h.ended('failed');
    h.advance(500);
    h.shown(3);
    expect(h.records).toEqual([
      expect.objectContaining({ itemIndex: 2, durationMs: 18_000, plays: 0, end: 'failed' }),
    ]);
  });

  it('opens a new record when the same item comes back after a cut or a failure', () => {
    const h = harness();
    h.shown(0);
    h.advance(4_000);
    h.ended('failed');
    h.shown(0);
    h.advance(10_000);
    h.ended('completed');
    h.shown(1);
    expect(h.records.map((r) => [r.durationMs, r.plays, r.end])).toEqual([
      [4_000, 0, 'failed'],
      [10_000, 1, 'completed'],
    ]);
  });

  it('closes at a clear as the item’s own time ended, and cut when it had not', () => {
    const h = harness();
    h.shown(0);
    h.advance(10_000);
    h.ended('completed');
    h.event(0, { type: 'cleared' });
    h.shown(1);
    h.advance(1_000);
    h.event(0, { type: 'cleared' });
    expect(h.records.map((r) => [r.itemIndex, r.durationMs, r.plays, r.end])).toEqual([
      [0, 10_000, 1, 'completed'],
      [1, 1_000, 0, 'cut'],
    ]);
    // Nothing is open after a clear: a second clear writes nothing.
    h.advance(5_000);
    h.event(0, { type: 'cleared' });
    expect(h.records).toHaveLength(2);
    expect(h.liveTimers()).toBe(0);
  });

  it('closes cut when the loop stops with the item still running', () => {
    const h = harness();
    h.shown(4);
    h.advance(6_000);
    h.event(0, { type: 'stopped' });
    expect(h.records).toEqual([
      expect.objectContaining({ itemIndex: 4, durationMs: 6_000, plays: 0, end: 'cut' }),
    ]);
    expect(h.liveTimers()).toBe(0);
  });

  it('writes no record for an item that never became visible, or for 0 ms', () => {
    const h = harness();
    h.ended('completed');
    h.event(0, { type: 'cleared' });
    h.shown(0);
    h.shown(1);
    expect(h.records).toEqual([]);
  });

  it('takes endedAt and clock from the player’s clock', () => {
    const h = harness('floor');
    h.shown(0);
    h.advance(1_234);
    h.event(0, { type: 'stopped' });
    expect(h.records[0]).toMatchObject({
      endedAt: new Date(WALL_AT_ZERO + 1_234).toISOString(),
      clock: 'floor',
    });
  });
});

describe('the 300 s rule', () => {
  it('splits a still held for an hour into twelve records of at most 300 s, each running but the last', () => {
    const h = harness();
    h.shown(0);
    h.advance(3_590_000);
    h.ended('completed');
    h.shown(1);
    expect(h.records).toHaveLength(12);
    expect(h.records.slice(0, 11).every((r) => r.end === 'running' && r.plays === 0)).toBe(true);
    expect(h.records.slice(0, 11).every((r) => r.durationMs === PLAY_RECORD_MAX_DURATION_MS)).toBe(
      true,
    );
    // The pass at the end of the hold is counted once, on the record open then.
    expect(h.records[11]).toMatchObject({ durationMs: 290_000, end: 'completed', plays: 1 });
  });

  it('keeps the sums exact for an item shown alone: every second and every pass, once', () => {
    const h = harness();
    h.shown(0);
    // A 7 s still shown alone for 650 s.
    for (let t = 7_000; t <= 650_000; t += 7_000) {
      h.advance(7_000);
      h.ended('completed');
      h.shown(0);
    }
    const shownFor = Math.floor(650_000 / 7_000) * 7_000;
    h.event(0, { type: 'stopped' });
    expect(h.records.map((r) => r.end)).toEqual(['running', 'running', 'cut']);
    expect(total(h.records, 'durationMs')).toBe(shownFor);
    expect(total(h.records, 'plays')).toBe(shownFor / 7_000);
    // No record claims more passes than fit (the server's bound, section 2.2).
    for (const r of h.records) expect(r.plays).toBeLessThanOrEqual(r.durationMs / 7_000 + 1);
  });

  it('cuts a record whose timer fired late at 300 000 ms', () => {
    const h = harness();
    h.shown(0);
    // A hidden page: the timer does not run for 400 s.
    h.advance(400_000, false);
    h.ended('completed');
    h.shown(1);
    expect(h.records).toEqual([
      expect.objectContaining({
        durationMs: PLAY_RECORD_MAX_DURATION_MS,
        plays: 1,
        end: 'completed',
      }),
    ]);
  });
});

describe('obscured (section 2.3)', () => {
  it('splits the record as running when a message goes up or comes down; the new one carries the new value', () => {
    const h = harness();
    h.shown(0);
    h.advance(4_000);
    h.recorder.setObscured('emergency');
    h.advance(3_000);
    h.ended('completed');
    h.shown(1);
    expect(h.records.map((r) => [r.obscured, r.durationMs, r.plays, r.end])).toEqual([
      ['none', 4_000, 0, 'running'],
      ['emergency', 3_000, 1, 'completed'],
    ]);
    // Records opened later carry the value in force.
    h.advance(1_000);
    h.recorder.setObscured('none');
    expect(h.records.at(-1)).toMatchObject({ itemIndex: 1, obscured: 'emergency', end: 'running' });
  });

  it('counts a pass on the record open when the hold ends, never again on a later fragment', () => {
    const h = harness();
    h.shown(0);
    h.advance(10_000);
    h.ended('completed');
    // After its hold the item stays on screen while the next is prepared; a message goes up and
    // comes down in that time.
    h.advance(1_000);
    h.recorder.setObscured('emergency');
    h.advance(2_000);
    h.recorder.setObscured('none');
    h.advance(1_000);
    h.shown(1);
    expect(h.records.map((r) => [r.obscured, r.durationMs, r.plays, r.end])).toEqual([
      ['none', 11_000, 1, 'running'],
      ['emergency', 2_000, 0, 'running'],
      // The item's own time had ended: completed, with no pass of its own.
      ['none', 1_000, 0, 'completed'],
    ]);
    expect(total(h.records, 'plays')).toBe(1);
    expect(total(h.records, 'durationMs')).toBe(14_000);
  });

  it('a fragment split from a completed record and then cleared ends completed with no pass', () => {
    const h = harness();
    h.shown(0);
    h.advance(5_000);
    h.ended('completed');
    h.recorder.setObscured('hidden');
    h.advance(2_000);
    h.event(0, { type: 'cleared' });
    expect(h.records.map((r) => [r.obscured, r.plays, r.end])).toEqual([
      ['none', 1, 'running'],
      ['hidden', 0, 'completed'],
    ]);
  });

  it('writes no 0 ms fragment when the value changes at the instant of a reveal', () => {
    const h = harness();
    h.recorder.setObscured('slate');
    h.shown(0);
    h.recorder.setObscured('none');
    h.advance(5_000);
    h.event(0, { type: 'stopped' });
    expect(h.records.map((r) => [r.obscured, r.durationMs])).toEqual([['none', 5_000]]);
  });

  it('does nothing when the value does not change', () => {
    const h = harness();
    h.shown(0);
    h.advance(1_000);
    h.recorder.setObscured('none');
    expect(h.records).toEqual([]);
  });
});

describe('zones (section 2.4)', () => {
  it('records every zone for itself, and splits them all on a change of obscured', () => {
    const h = harness();
    // The main zone (items 0 and 1) and a band, zone 2, whose run starts at index 5.
    h.shown(0, 0);
    h.advance(1_000);
    h.shown(5, 2);
    h.advance(4_000);
    h.ended('completed', 2);
    h.shown(5, 2);
    h.advance(1_000);
    h.recorder.setObscured('slate');
    expect(h.records.map((r) => [r.zone, r.itemIndex, r.durationMs, r.plays, r.end])).toEqual([
      [0, 0, 6_000, 0, 'running'],
      [2, 5, 5_000, 1, 'running'],
    ]);
    h.advance(2_000);
    h.ended('completed', 0);
    h.shown(1, 0);
    h.event(2, { type: 'stopped' });
    expect(
      h.records.slice(2).map((r) => [r.zone, r.itemIndex, r.obscured, r.plays, r.end]),
    ).toEqual([
      [0, 0, 'slate', 1, 'completed'],
      [2, 5, 'slate', 0, 'cut'],
    ]);
    expect(h.recorder.openCount).toBe(1);
  });

  it('on pagehide closes every zone and keeps recording if the page lives on', () => {
    const h = harness();
    h.shown(0, 0);
    h.shown(7, 1);
    h.advance(3_000);
    h.ended('completed', 1);
    h.recorder.closeForUnload();
    expect(h.records.map((r) => [r.zone, r.durationMs, r.plays, r.end])).toEqual([
      [0, 3_000, 0, 'cut'],
      [1, 3_000, 1, 'completed'],
    ]);
    expect(h.recorder.openCount).toBe(2);
    h.advance(1_000);
    h.shown(1, 0);
    expect(h.records.at(-1)).toMatchObject({ zone: 0, durationMs: 1_000, end: 'cut' });
  });
});

describe('the bound on passes (section 2.2)', () => {
  it('is the record’s time divided by the item’s own duration, plus one', () => {
    expect(maxPlays(300_000, 10_000)).toBe(31);
    expect(maxPlays(9_999, 10_000)).toBe(1);
    expect(maxPlays(1, 10_000)).toBe(1);
  });

  it('holds a record whose timer fired late to the bound, so the server does not drop it whole', () => {
    const h = harness();
    h.shown(0, 0, PUB, 10_000);
    // A hidden page: the 300 s timer does not run, and 40 passes of 10 s go by.
    for (let pass = 0; pass < 40; pass += 1) {
      h.advance(10_000, false);
      h.ended('completed');
      h.shown(0, 0, PUB, 10_000);
    }
    h.event(0, { type: 'stopped' });
    expect(h.records).toEqual([
      expect.objectContaining({ durationMs: PLAY_RECORD_MAX_DURATION_MS, plays: 31 }),
    ]);
  });

  it('holds a video shorter than its manifest duration to the bound', () => {
    const h = harness();
    // The manifest says 10 s; the file plays 2 s and ends by itself, ten times.
    h.shown(3, 0, PUB, 10_000);
    for (let pass = 0; pass < 10; pass += 1) {
      h.advance(2_000);
      h.ended('completed');
      h.shown(3, 0, PUB, 10_000);
    }
    h.event(0, { type: 'cleared' });
    expect(h.records).toEqual([expect.objectContaining({ durationMs: 20_000, plays: 3 })]);
  });

  it('keeps the bound on the fragments of a split', () => {
    const h = harness();
    h.shown(0, 0, PUB, 10_000);
    h.advance(5_000);
    h.recorder.setObscured('emergency');
    for (let pass = 0; pass < 5; pass += 1) {
      h.advance(1_000);
      h.ended('completed');
      h.shown(0, 0, PUB, 10_000);
    }
    h.event(0, { type: 'stopped' });
    expect(h.records.at(-1)).toMatchObject({ obscured: 'emergency', durationMs: 5_000, plays: 1 });
  });
});

describe('faults', () => {
  it('a fault behind the recorder is logged once and never thrown to the caller', () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(args);
    });
    try {
      const recorder = new PlayRecorder({
        monotonic: { now: () => 0 },
        wallTime: () => ({ ms: WALL_AT_ZERO, clock: 'server' }),
        setTimer: () => {
          throw new Error('injected: no timers');
        },
        onRecord: () => undefined,
      });
      expect(() => {
        recorder.onZoneEvent(0, {
          type: 'shown',
          publicationId: PUB,
          itemIndex: 0,
          itemDurationMs: 1,
        });
        recorder.onZoneEvent(1, {
          type: 'shown',
          publicationId: PUB,
          itemIndex: 0,
          itemDurationMs: 1,
        });
        recorder.setObscured('slate');
        recorder.closeForUnload();
      }).not.toThrow();
      expect(errors).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });
});
