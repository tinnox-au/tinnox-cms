/**
 * The weather rota (docs/portal-v2/stage-c-outside-data-apps.md section 3.3; threat O26): every
 * place of the built-in list every half hour, whatever customers picked, and never more than
 * the provider's free plan allows.
 *
 * The clock is cut into slots of WEATHER_ROTA_SLOT_SECONDS. A slot belongs to one place (or to
 * none, when the list is shorter than the rota). One instance asks at most once in a slot and
 * never in the slot it started in, so a process that restarts, however often, cannot ask twice
 * in one slot. There is no second try: a place that failed waits for its next turn. The budget
 * is then a property of the clock alone: 2,880 requests a day, 89,280 in a 31-day month.
 */
import { WEATHER_ROTA_SLOT_SECONDS, WEATHER_ROTA_SLOTS } from '@tinnox/contracts';

export interface Rota<Place> {
  /** The place to ask for now, at most once a slot; null when this slot is spent, empty or the first. */
  due(nowMs: number): Place | null;
}

const slotOf = (ms: number): number => Math.floor(ms / (WEATHER_ROTA_SLOT_SECONDS * 1000));

export function createRota<Place>(places: readonly Place[], startedAtMs: number): Rota<Place> {
  if (places.length > WEATHER_ROTA_SLOTS) {
    throw new Error('more places than the rota has slots');
  }
  // A clock that jumps back spends nothing: no slot at or before the last one is used again.
  let spent = slotOf(startedAtMs);
  return {
    due(nowMs) {
      const slot = slotOf(nowMs);
      if (slot <= spent) return null;
      spent = slot;
      return places[slot % WEATHER_ROTA_SLOTS] ?? null;
    },
  };
}
