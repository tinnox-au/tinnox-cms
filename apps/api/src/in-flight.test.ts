import { describe, expect, it } from 'vitest';
import { createInFlightLimit } from './in-flight.ts';

describe('the in-flight limit', () => {
  it('admits up to the cap per key and frees a slot once per release', () => {
    const limit = createInFlightLimit(2);
    const one = limit.acquire('a');
    const two = limit.acquire('a');
    expect(one).not.toBeNull();
    expect(two).not.toBeNull();
    expect(limit.acquire('a')).toBeNull();
    // Another key has slots of its own.
    expect(limit.acquire('b')).not.toBeNull();
    one?.();
    one?.();
    expect(limit.held('a')).toBe(1);
    expect(limit.acquire('a')).not.toBeNull();
    expect(limit.acquire('a')).toBeNull();
  });

  it('refuses a cap below one', () => {
    expect(() => createInFlightLimit(0)).toThrow();
  });
});
