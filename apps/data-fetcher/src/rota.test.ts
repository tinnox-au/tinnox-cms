// The rota's call budget (section 3.3, threat O26): the provider's free plan stops at 100,000
// calls a month, and a stopped plan is no weather for anybody until the next month.
import { WEATHER_PLACES, WEATHER_ROTA_SLOTS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { createRota } from './rota.ts';

const SECOND = 1000;
const DAY = 24 * 3600 * SECOND;
const START = Date.UTC(2027, 0, 1, 0, 0, 7); // seven seconds into a slot

describe('the weather rota', () => {
  it('asks for every place 48 times a day and stays under the free plan in a 31-day month', () => {
    const rota = createRota(WEATHER_PLACES, START);
    const calls = new Map<string, number>();
    let total = 0;
    for (let now = START; now < START + 31 * DAY; now += SECOND) {
      const place = rota.due(now);
      if (place === null) continue;
      total += 1;
      calls.set(place.id, (calls.get(place.id) ?? 0) + 1);
    }
    expect(total).toBeLessThanOrEqual(89_280);
    expect(total).toBeLessThan(100_000);
    expect(calls.size).toBe(WEATHER_PLACES.length);
    // The start slot is skipped, so one place has one call fewer.
    for (const count of calls.values())
      expect(count === 48 * 31 || count === 48 * 31 - 1).toBe(true);
  });

  it('asks at most once in a slot, however often it is polled', () => {
    const rota = createRota(WEATHER_PLACES, START);
    const asked: number[] = [];
    for (let now = START; now < START + 3600 * SECOND; now += 50) {
      if (rota.due(now) !== null) asked.push(Math.floor(now / 30_000));
    }
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.length).toBe(120); // the hour touches 121 slots; the one it started in is skipped
  });

  it('never asks in the slot it started in, so restarts cannot add calls', () => {
    // A process that crashes and restarts every 7 to 40 seconds for a day.
    let calls = 0;
    const slots = new Set<number>();
    let now = START;
    let step = 7;
    while (now < START + DAY) {
      const rota = createRota(WEATHER_PLACES, now);
      const dies = now + step * SECOND;
      for (; now < dies; now += SECOND) {
        if (rota.due(now) !== null) {
          calls += 1;
          slots.add(Math.floor(now / 30_000));
        }
      }
      step = step >= 40 ? 7 : step + 3;
    }
    expect(slots.size).toBe(calls); // never two calls in one slot
    expect(calls).toBeLessThanOrEqual(2880);
  });

  it('makes no call while the clock stands still or runs backwards', () => {
    const rota = createRota(WEATHER_PLACES, START);
    expect(rota.due(START + 30 * SECOND)).not.toBeNull();
    expect(rota.due(START + 30 * SECOND)).toBeNull();
    expect(rota.due(START - 3600 * SECOND)).toBeNull();
    expect(rota.due(START + 31 * SECOND)).toBeNull();
    expect(rota.due(START + 60 * SECOND)).not.toBeNull();
  });

  it('leaves a slot empty when the list is shorter than the rota, and refuses a longer list', () => {
    const rota = createRota(['a', 'b'], 0);
    const asked: string[] = [];
    for (let now = 0; now < 1800 * SECOND; now += SECOND) {
      const place = rota.due(now);
      if (place !== null) asked.push(place);
    }
    expect(asked).toEqual(['b']); // slot 0 was the start slot
    expect(() => createRota(Array.from({ length: WEATHER_ROTA_SLOTS + 1 }), 0)).toThrow();
  });
});
