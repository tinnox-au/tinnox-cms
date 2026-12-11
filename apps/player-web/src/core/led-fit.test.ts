import { describe, expect, it } from 'vitest';
import { ABSOLUTE } from '@tinnox/contracts';
import { ERROR_RETENTION_MS, sanitiseMessage } from './errors.ts';
import { MISFIT_REPEAT_MS, MisfitReporter, misfitMessage } from './led-fit.ts';
import type { StagePlacement } from './layout-boxes.ts';

const WINDOW = { width: 640, height: 480 };
const MISFIT: StagePlacement = {
  kind: 'does-not-fit',
  area: { x: 64, y: 32, width: 768, height: 448 },
};

describe('misfitMessage', () => {
  it('names what the area needs from the top-left and the window it met', () => {
    const message = misfitMessage(MISFIT, WINDOW);
    expect(message).toContain('LED area does not fit');
    expect(message).toContain('832x480');
    expect(message).toContain('640x480');
  });

  it('passes the error list unchanged at the largest sizes', () => {
    const message = misfitMessage(
      { kind: 'does-not-fit', area: { x: 0, y: 0, width: 16_384, height: 16_384 } },
      { width: 16_384, height: 16_383 },
    );
    expect(message.length).toBeLessThanOrEqual(ABSOLUTE.maxErrorMessageLength);
    expect(sanitiseMessage(message)).toBe(message);
  });
});

describe('MisfitReporter', () => {
  it('says nothing for a fitted screen or one drawn at scale 1', () => {
    const reporter = new MisfitReporter();
    expect(reporter.note({ kind: 'fitted' }, WINDOW, 0)).toBeNull();
    expect(reporter.note({ kind: 'one-to-one', area: MISFIT.area }, WINDOW, 1)).toBeNull();
  });

  it('says a misfit once, not at every layout', () => {
    const reporter = new MisfitReporter();
    expect(reporter.note(MISFIT, WINDOW, 0)).toBe(misfitMessage(MISFIT, WINDOW));
    expect(reporter.note(MISFIT, WINDOW, 4000)).toBeNull();
    expect(reporter.note(MISFIT, WINDOW, MISFIT_REPEAT_MS - 1)).toBeNull();
  });

  it('says it again while it lasts, often enough to stay in the reported list', () => {
    expect(MISFIT_REPEAT_MS).toBeLessThan(ERROR_RETENTION_MS);
    const reporter = new MisfitReporter();
    reporter.note(MISFIT, WINDOW, 0);
    expect(reporter.note(MISFIT, WINDOW, MISFIT_REPEAT_MS)).not.toBeNull();
    expect(reporter.note(MISFIT, WINDOW, MISFIT_REPEAT_MS + 1)).toBeNull();
  });

  it('says it at once when the window or the area changes, and after it fitted in between', () => {
    const reporter = new MisfitReporter();
    reporter.note(MISFIT, WINDOW, 0);
    expect(reporter.note(MISFIT, { width: 800, height: 400 }, 1)).toContain('800x400');
    expect(reporter.note({ kind: 'one-to-one', area: MISFIT.area }, WINDOW, 2)).toBeNull();
    expect(reporter.note(MISFIT, { width: 800, height: 400 }, 3)).not.toBeNull();
  });
});
