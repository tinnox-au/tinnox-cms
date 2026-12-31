import { expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { Button, ToastProvider, useToast } from './index.ts';
import '../styles/index.css';

function ShowNotifications() {
  const toast = useToast();
  return (
    <Button
      onClick={() => {
        toast.success('Layout saved', { durationMs: null });
        toast.error('Upload failed', { detail: 'Try again later.' });
      }}
    >
      Show notifications
    </Button>
  );
}

it('names dismiss buttons by message and returns focus through the remaining notification', async () => {
  const screen = await render(
    <ToastProvider>
      <ShowNotifications />
    </ToastProvider>,
  );
  const opener = screen.getByRole('button', { name: 'Show notifications' });
  await opener.click();
  const stack = screen.getByRole('region', { name: 'Notifications' });
  const first = stack.getByRole('button', { name: 'Dismiss: Layout saved', exact: true });
  const second = stack.getByRole('button', { name: 'Dismiss: Upload failed', exact: true });
  const saved = stack.getByText('Layout saved');
  const failed = stack.getByText(/^Upload failed\s*Try again later\.$/);
  await expect.element(saved).toBeVisible();
  await expect.element(failed).toBeVisible();
  await expect.element(stack.getByText('Try again later.')).toBeVisible();
  expect(first.element().textContent).toBe('');
  expect(second.element().textContent).toBe('');

  await userEvent.tab();
  await expect.element(first).toHaveFocus();
  await userEvent.type(first, '{Enter}', { skipClick: true });
  await expect.element(saved).not.toBeInTheDocument();
  await expect.element(failed).toBeVisible();
  await expect.element(second).toHaveFocus();
  await userEvent.type(second, '{Enter}', { skipClick: true });
  await expect.element(failed).not.toBeInTheDocument();
  await expect.element(opener).toHaveFocus();
});
