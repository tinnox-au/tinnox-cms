/** What the tests of its users do not hold of `within`: mail-limits.test.ts, billing/stripe.test.ts. */
import { expect, it, vi } from 'vitest';
import { within } from './within.ts';

it.each([
  ['gave something', () => Promise.resolve('done')],
  ['failed', () => Promise.reject(new Error('no'))],
])('does not give up on work that %s in time', async (_name, work) => {
  const giveUp = vi.fn();
  await within(1_000, 'the work', work(), giveUp).catch(() => undefined);
  expect(giveUp).not.toHaveBeenCalled();
});
