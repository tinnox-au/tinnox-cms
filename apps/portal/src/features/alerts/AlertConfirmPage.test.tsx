import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { heldReads, settle } from '../../hooks/heldReads.test-support.ts';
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

describe('AlertConfirmPage', () => {
  it('posts the token from the fragment once, clears the fragment and says it worked', async () => {
    confirmAlertRecipient.mockResolvedValue();
    at(`#${TOKEN}`);
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenCalledTimes(1);
    expect(confirmAlertRecipient).toHaveBeenCalledWith(TOKEN);
    expect(window.location.hash).toBe('');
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
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
  });

  it('sends nothing without a token', async () => {
    at('');
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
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
    const screen = await render(<AlertConfirmPage />);
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenLastCalledWith(TOKEN);
  });
});

/** From now on each post waits until the test answers it. */
function holdPosts() {
  const held = heldReads<void>();
  confirmAlertRecipient.mockImplementation(held.read);
  return (index: number) => {
    const post = held.all()[index];
    if (post === undefined) throw new Error(`no post ${String(index)}`);
    return post;
  };
}

const failed = (status: number, code: 'not_found' | 'network_error') =>
  new ApiRequestError({ status, code, message: 'No.', fromApi: status !== 0 });

// The link of a second organisation, or of a newer e-mail, pasted into the tab of the first: only
// the fragment changes, so the browser loads nothing again. The page posts by itself, so each link
// must be posted once, although StrictMode (componentTests.setup.ts) runs every effect twice.
describe('AlertConfirmPage: another link opened in the same tab', () => {
  const OTHER = 'b'.repeat(43);
  const THIRD = 'c'.repeat(43);
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
  });

  /** Follows a link to `fragment` as the address bar does: the browser fires hashchange. */
  function follow(fragment: string) {
    window.location.hash = fragment;
  }

  it.each([
    { how: 'before a router exists', router: false },
    { how: 'through the router', router: true },
  ])('posts the second token once and takes it out of the address, $how', async ({ router }) => {
    confirmAlertRecipient.mockResolvedValueOnce();
    arriveAt(atPage(`#${TOKEN}`));
    stop = router ? bindTestRouter().stop : null;
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    await expect.poll(() => window.location.hash).toBe('');
    const post = holdPosts();
    follow(OTHER);
    // The first address's answer must not stand for the second.
    await expect.element(screen.getByText('Confirming the address…')).toBeVisible();
    await expect.element(screen.getByText('Alerts confirmed')).not.toBeInTheDocument();
    await expect.poll(() => window.location.hash).toBe('');
    post(0).answer();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient.mock.calls).toEqual([[TOKEN], [OTHER]]);
  });

  it('takes up a link after the page said the first one is not valid', async () => {
    confirmAlertRecipient.mockResolvedValueOnce();
    at('');
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    follow(OTHER);
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient.mock.calls).toEqual([[OTHER]]);
  });

  it('shows the answer to the second link only, whichever answer comes first', async () => {
    const post = holdPosts();
    at(`#${TOKEN}`);
    const screen = await render(<AlertConfirmPage />);
    follow(OTHER);
    await expect.poll(() => confirmAlertRecipient.mock.calls).toEqual([[TOKEN], [OTHER]]);
    // The first link's answer comes while the second is out.
    post(0).answer();
    // No state to wait on (TST-4): a late answer changes nothing the page shows. Twice, for React to
    // have rendered what it would change.
    await settle();
    await settle();
    await expect.element(screen.getByText('Confirming the address…')).toBeVisible();
    // The second link's answer comes after the third's.
    follow(THIRD);
    await expect.poll(() => confirmAlertRecipient.mock.calls.at(-1)).toEqual([THIRD]);
    post(2).answer();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    post(1).fail(failed(404, 'not_found'));
    // No state to wait on (TST-4): as above.
    await settle();
    await settle();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient).toHaveBeenCalledTimes(3);
  });

  it('posts only the last of two links opened at once, and shows its answer', async () => {
    confirmAlertRecipient.mockResolvedValue();
    at('');
    const screen = await render(<AlertConfirmPage />);
    follow(OTHER);
    follow(THIRD);
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient.mock.calls).toEqual([[THIRD]]);
  });
});

describe('AlertConfirmPage: the keyboard focus', () => {
  it('stays on the page when "Try again" goes, and when its answer comes', async () => {
    confirmAlertRecipient.mockRejectedValueOnce(failed(0, 'network_error'));
    at(`#${TOKEN}`);
    const screen = await render(<AlertConfirmPage />);
    const title = screen.getByRole('heading', { name: 'Alert e-mails' });
    const again = screen.getByRole('button', { name: 'Try again' });
    await expect.element(again).toBeVisible();
    const post = holdPosts();
    await again.click();
    // While the second post is out, "Try again" is gone.
    await expect.element(again).not.toBeInTheDocument();
    await expect.element(title).toHaveFocus();
    post(0).answer();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    await expect.element(title).toHaveFocus();
  });

  it('is left alone while nobody pressed anything', async () => {
    confirmAlertRecipient.mockResolvedValue();
    at(`#${TOKEN}`);
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(document.activeElement).toBe(document.body);
  });
});

// UTX-05 (step 42a): the token in the fragment is acted on once, is gone from the address and from
// the router's copy of it, is not found again by a reload, and is not in the history.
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

    const screen = await render(<AlertConfirmPage />);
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
