import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import {
  addressNow,
  arriveAt,
  atPage,
  bindTestRouter,
  walkBackAndForward,
} from '../../lib/urlMarker.test-support.ts';
import { AlertConfirmPage } from './AlertConfirmPage.tsx';

const { confirmAlertRecipient } = vi.hoisted(() => ({
  confirmAlertRecipient: vi.fn<(token: string) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { confirmAlertRecipient } }));

const TOKEN = 'a'.repeat(43);
let before = '';

beforeEach(() => {
  before = window.location.href;
});

afterEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

function at(fragment: string) {
  window.history.replaceState(null, '', `${window.location.pathname}${fragment}`);
}

const BUTTON = { name: 'Confirm this address' } as const;

/** Renders the page and presses its button, the one way it sends the token. */
async function renderAndPress() {
  const screen = await render(<AlertConfirmPage />);
  await screen.getByRole('button', BUTTON).click();
  return screen;
}

describe('AlertConfirmPage', () => {
  // CMS-134: a mail scanner that opens the link and runs the page's script confirms nothing.
  it('clears the fragment on load and sends nothing until the press', async () => {
    confirmAlertRecipient.mockResolvedValue();
    at(`#${TOKEN}`);
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByRole('button', BUTTON)).toBeVisible();
    // The fragment is gone, so the effect that takes it has run: a post there would be seen.
    await expect.poll(() => window.location.hash).toBe('');
    expect(confirmAlertRecipient).not.toHaveBeenCalled();
  });

  it('posts the token once on the press and says it worked', async () => {
    confirmAlertRecipient.mockResolvedValue();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenCalledTimes(1);
    expect(confirmAlertRecipient).toHaveBeenCalledWith(TOKEN);
    await expect.element(screen.getByRole('button', BUTTON)).not.toBeInTheDocument();
  });

  it('shows the button busy while the post is out, and a second press sends nothing', async () => {
    confirmAlertRecipient.mockImplementation(() => new Promise<void>(() => undefined));
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    const button = screen.getByRole('button', BUTTON);
    await expect.element(button).toHaveAttribute('aria-busy', 'true');
    // A busy button is aria-disabled, which the browser's click waits out: press it in the DOM.
    (button.element() as HTMLButtonElement).click();
    expect(confirmAlertRecipient).toHaveBeenCalledTimes(1);
  });

  it('after a reload before the press finds no token, says to open the link again and sends nothing', async () => {
    at(`#${TOKEN}`);
    const first = await render(<AlertConfirmPage />);
    await expect.element(first.getByRole('button', BUTTON)).toBeVisible();
    await cleanup();
    const reloaded = await render(<AlertConfirmPage />);
    await expect.element(reloaded.getByText('This link is not valid any more')).toBeVisible();
    await expect
      .element(reloaded.getByText('open the link in the e-mail again', { exact: false }))
      .toBeVisible();
    await expect.element(reloaded.getByRole('button', BUTTON)).not.toBeInTheDocument();
    expect(confirmAlertRecipient).not.toHaveBeenCalled();
  });

  it('says a used, expired or unknown link is not valid any more', async () => {
    confirmAlertRecipient.mockRejectedValue(
      new ApiRequestError({
        status: 404,
        code: 'not_found',
        message: 'This link is not valid any more.',
        fromApi: true,
      }),
    );
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
  });

  it('sends nothing without a token', async () => {
    at('');
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    await expect.element(screen.getByRole('button', BUTTON)).not.toBeInTheDocument();
    expect(confirmAlertRecipient).not.toHaveBeenCalled();
  });

  it('keeps the token to try again after a failure', async () => {
    confirmAlertRecipient.mockRejectedValueOnce(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached.',
        fromApi: false,
      }),
    );
    confirmAlertRecipient.mockResolvedValueOnce();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenLastCalledWith(TOKEN);
  });
});

// UTX-05 (step 42a): the token in the fragment is acted on once (on the press), is gone from the
// address and from the router's copy of it, is not found again by a reload, and is not in the
// history.
describe('AlertConfirmPage reads the fragment once (UTX-05)', () => {
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
  });

  it.each([
    { how: 'before a router exists', router: false },
    { how: 'through the router', router: true },
  ])('acts on it once and leaves no trace, $how', async ({ router }) => {
    confirmAlertRecipient.mockResolvedValue();
    const { before, entries } = arriveAt(atPage(`?keep=1#${TOKEN}`));
    const bound = router ? bindTestRouter() : null;
    stop = bound?.stop ?? null;

    const screen = await renderAndPress();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenCalledTimes(1);
    expect(confirmAlertRecipient).toHaveBeenCalledWith(TOKEN);
    await expect.poll(addressNow).toBe(atPage('?keep=1'));
    if (bound !== null) expect(bound.router.state.location.hash).toBe('');
    expect(window.history.length).toBe(entries);

    // A reload loads the address as it is now: nothing is posted again.
    await cleanup();
    const reloaded = await render(<AlertConfirmPage />);
    await expect.element(reloaded.getByText('This link is not valid any more')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenCalledTimes(1);

    expect(await walkBackAndForward()).toEqual({ back: before, forward: atPage('?keep=1') });
  });
});
