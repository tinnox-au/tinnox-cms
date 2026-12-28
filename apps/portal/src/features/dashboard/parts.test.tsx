import { expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { StaleNotice } from './parts.tsx';

it('keeps the changing age of the dashboard figures out of the live warning', async () => {
  const notice = (age: string) => (
    <StaleNotice error={new Error('Connection lost')} age={age} onRetry={() => undefined} />
  );
  const screen = await render(notice('12 seconds ago'));
  const status = screen.getByRole('status');
  const warning = status.element().textContent;
  expect(warning).toContain('The last refresh did not complete: Connection lost');
  await screen.rerender(notice('13 seconds ago'));
  expect(screen.getByTestId('dashboard-stale').element().textContent).toContain(
    'The figures shown were read 13 seconds ago.',
  );
  expect(status.element().textContent).toBe(warning);
});
