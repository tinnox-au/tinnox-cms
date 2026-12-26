import { describe, expect, it } from 'vitest';
import { settleDrag } from './useZoneDrag.ts';

/** The events at a drag's end in order, each settled against whether the drag is still on. */
function settled(events: readonly ('up' | 'cancel' | 'lost')[]) {
  let active = true;
  return events.map((event) => {
    const outcome = settleDrag(active, event);
    if (outcome !== 'ignore') active = false;
    return outcome;
  });
}

describe('settleDrag (layout canvas editor plan, 6.2 and 6.4)', () => {
  it('commits a release once, and ignores the lost capture the browser fires after it', () => {
    expect(settled(['up', 'lost'])).toEqual(['commit', 'ignore']);
  });

  it('restores on a cancel, and ignores the lost capture after it', () => {
    expect(settled(['cancel', 'lost'])).toEqual(['restore', 'ignore']);
  });

  it('restores when the capture is lost before the release, and ignores the release', () => {
    expect(settled(['lost', 'up'])).toEqual(['restore', 'ignore']);
  });

  it('ignores every event when no drag is on', () => {
    for (const event of ['up', 'cancel', 'lost'] as const) {
      expect(settleDrag(false, event)).toBe('ignore');
    }
  });
});
