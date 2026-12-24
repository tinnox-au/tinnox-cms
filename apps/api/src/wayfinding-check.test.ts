/**
 * The worker runner of the wayfinding checks (./wayfinding-check.ts): one check in flight per
 * organisation, so that one organisation's imports cannot hold every slot (finding 4 of the step
 * 2.2 review), and the result of a real worker.
 */
import { describe, expect, it } from 'vitest';
import { wayfindingTestMap } from '../test/support.ts';
import { HttpError } from './errors.ts';
import {
  checkImportInWorker,
  CHECKS_AT_ONCE,
  CHECKS_PER_ORG,
  derivePublicInWorker,
} from './wayfinding-check.ts';

describe('the wayfinding check slots', () => {
  it('runs one check per organisation at a time, and another organisation’s beside it', async () => {
    expect(CHECKS_PER_ORG).toBe(1);
    const text = JSON.stringify(wayfindingTestMap());
    const first = checkImportInWorker('org-a', text);
    // Refused at once, before any worker starts: the organisation's slot is taken.
    const second = await checkImportInWorker('org-a', text).then(
      () => null,
      (error: unknown) => error,
    );
    expect(second).toBeInstanceOf(HttpError);
    expect(second).toMatchObject({
      code: 'service_unavailable',
      message: 'Another map of this organisation is being checked. Try again in a moment.',
      headers: { 'retry-after': '5' },
    });
    // A publish of the same organisation waits its turn too.
    await expect(derivePublicInWorker('org-a', text, null)).rejects.toMatchObject({
      code: 'service_unavailable',
    });
    // Another organisation is checked beside it.
    const other = await checkImportInWorker('org-b', text);
    expect(other.ok).toBe(true);
    const done = await first;
    expect(done.ok).toBe(true);
    // The slot is free again once the check ended.
    expect((await checkImportInWorker('org-a', text)).ok).toBe(true);
  }, 30_000);

  it('runs two checks at a time in one process, and refuses a third organisation until one ends', async () => {
    expect(CHECKS_AT_ONCE).toBe(2);
    const text = JSON.stringify(wayfindingTestMap());
    const running = [checkImportInWorker('org-c', text), checkImportInWorker('org-d', text)];
    await expect(checkImportInWorker('org-e', text)).rejects.toMatchObject({
      code: 'service_unavailable',
      message: 'Other maps are being checked. Try again in a moment.',
      headers: { 'retry-after': '5' },
    });
    for (const check of running) expect((await check).ok).toBe(true);
    // Both slots are free again, and the refused organisation's own slot was given back.
    expect((await checkImportInWorker('org-e', text)).ok).toBe(true);
  }, 30_000);
});
