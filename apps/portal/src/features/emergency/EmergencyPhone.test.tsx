/**
 * The panel at a phone's width, with the portal's styles (CMS-14 review, M4): nothing in it is
 * wider than the dialog, so no control is cut off or scrolls sideways.
 */
import type { DeliveryStatusView, DisplayDto, TagDto } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { expectPhoneWidth } from '../../a11y.test-support.ts';
import { display } from '../../dialogScans.test-support.tsx';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import '../../styles/index.css';
import { SendEmergencyDialog } from './SendEmergencyDialog.tsx';

const api = vi.hoisted(() => ({
  triggerEmergency: vi.fn<() => Promise<never>>(),
  listDisplays: vi.fn<() => Promise<DisplayDto[]>>(),
  listDisplayStatuses: vi.fn<() => Promise<DeliveryStatusView[]>>(),
  listTags: vi.fn<() => Promise<TagDto[]>>(),
}));
vi.mock('../../api/index.ts', () => ({ api }));

afterEach(() => {
  vi.resetAllMocks();
});

it('fits the panel and its confirmation in a phone-width dialog', async () => {
  expectPhoneWidth();
  api.listDisplays.mockResolvedValue([
    display(1, { name: 'Lobby' }),
    display(2, { name: 'Reception' }),
  ]);
  api.listDisplayStatuses.mockResolvedValue([]);
  api.listTags.mockResolvedValue([]);
  const noop = () => undefined;
  const screen = await render(
    <WithSession role="admin">
      <ToastProvider>
        <MemoryRouter>
          <SendEmergencyDialog open onClose={noop} onSent={noop} onReread={noop} />
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByText(/Every screen of the organisation: 2 now/)).toBeVisible();
  const body = () => {
    const element = document.querySelector('dialog[open] .tx-dialog__body');
    if (!(element instanceof HTMLElement)) throw new Error('no dialog body');
    return element;
  };
  expect(body().scrollWidth).toBeLessThanOrEqual(body().clientWidth);
  await screen.getByTestId('emergency-send-heading').fill('Evacuate the building now, all floors');
  await screen.getByTestId('emergency-send-review').click();
  await expect.element(screen.getByTestId('emergency-send-confirmation')).toBeVisible();
  expect(body().scrollWidth).toBeLessThanOrEqual(body().clientWidth);
});

it('sends nothing on a double click of Review: its second click lands on the send button and is ignored', async () => {
  api.listDisplays.mockResolvedValue([display(1, { name: 'Lobby' })]);
  api.listDisplayStatuses.mockResolvedValue([]);
  const noop = () => undefined;
  const screen = await render(
    <WithSession role="admin">
      <ToastProvider>
        <MemoryRouter>
          <SendEmergencyDialog open onClose={noop} onSent={noop} onReread={noop} />
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
  await expect.element(screen.getByText(/Every screen of the organisation: 1 now/)).toBeVisible();
  await screen.getByTestId('emergency-send-heading').fill('Evacuate the building');
  const review = screen.getByTestId('emergency-send-review').element().getBoundingClientRect();
  await screen.getByTestId('emergency-send-review').dblClick();
  await expect.element(screen.getByTestId('emergency-send-confirmation')).toBeVisible();
  // The send button stands where Review stood, so the second click did reach it.
  const send = screen.getByTestId('emergency-send-confirm').element().getBoundingClientRect();
  const x = (review.left + review.right) / 2;
  const y = (review.top + review.bottom) / 2;
  expect(x > send.left && x < send.right && y > send.top && y < send.bottom).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(api.triggerEmergency).not.toHaveBeenCalled();
});
