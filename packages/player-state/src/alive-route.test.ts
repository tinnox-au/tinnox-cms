// The alive report's body (docs/linux-player-update-design.md, section 7.1): a page of today's
// build still validates, and the two fields of step 15 are held to their one form.
import { describe, expect, it } from 'vitest';
import { ALIVE_SEQUENCE_MAX, ALIVE_STATES, AliveRequestSchema } from './alive-route.ts';

const valid = (body: unknown): boolean => AliveRequestSchema.safeParse(body).success;

describe('AliveRequestSchema', () => {
  it.each(ALIVE_STATES)(
    'takes a report of %s with no other field, as a page of today sends',
    (state) => {
      expect(valid({ state })).toBe(true);
    },
  );

  it('takes the release sequence, a whole number from 1 to the format maximum', () => {
    expect(valid({ state: 'playing', sequence: 1 })).toBe(true);
    expect(valid({ state: 'playing', sequence: ALIVE_SEQUENCE_MAX })).toBe(true);
    for (const sequence of [0, -1, 1.5, ALIVE_SEQUENCE_MAX + 1, '13', null]) {
      expect(valid({ state: 'playing', sequence })).toBe(false);
    }
  });

  it('takes the reason nothing_due with idle only', () => {
    expect(valid({ state: 'idle', reason: 'nothing_due', sequence: 13 })).toBe(true);
    expect(valid({ state: 'playing', reason: 'nothing_due' })).toBe(false);
    expect(valid({ state: 'idle', reason: 'something_else' })).toBe(false);
    expect(valid({ state: 'idle', reason: null })).toBe(false);
  });

  it('takes what a touch image’s page says of itself: three facts, all of them, and nothing else', () => {
    const page = { visible: true, focused: false, touchPoints: 10 };
    expect(valid({ state: 'playing', page })).toBe(true);
    for (const wrong of [
      {},
      { visible: true, focused: true },
      { ...page, visible: 'visible' },
      { ...page, touchPoints: -1 },
      { ...page, touchPoints: 1.5 },
      { ...page, pointer: 'touch' },
      null,
    ]) {
      expect(valid({ state: 'playing', page: wrong }), JSON.stringify(wrong)).toBe(false);
    }
  });

  it('refuses any other field', () => {
    expect(valid({ state: 'playing', sequence: 13, release: 13 })).toBe(false);
  });
});
