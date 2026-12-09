/**
 * A cap on requests in flight per key (the playback report routes, CMS-16 step 4): what bounds
 * the pooled connections one member can hold, where a rate of requests bounds nothing about how
 * long each runs. In memory, per API process, as every route limit (T15).
 */
export interface InFlightLimit {
  /**
   * Takes a slot of `key`, or null when `max` are taken. The release it returns frees the slot
   * once, however many times it is called.
   */
  acquire(key: string): (() => void) | null;
  /** Slots of `key` taken now (for tests). */
  held(key: string): number;
}

export function createInFlightLimit(max: number): InFlightLimit {
  if (!Number.isSafeInteger(max) || max < 1) throw new Error('an in-flight limit is at least 1');
  const taken = new Map<string, number>();
  return {
    acquire(key) {
      const now = taken.get(key) ?? 0;
      if (now >= max) return null;
      taken.set(key, now + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (taken.get(key) ?? 1) - 1;
        if (left <= 0) taken.delete(key);
        else taken.set(key, left);
      };
    },
    held(key) {
      return taken.get(key) ?? 0;
    },
  };
}
