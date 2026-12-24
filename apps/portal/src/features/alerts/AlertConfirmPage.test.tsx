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
// the fragment changes, so the browser loads nothing again.
describe('AlertConfirmPage: another link opened in the same tab', () => {
  const OTHER = 'b'.repeat(43);
  const THIRD = 'c'.repeat(43);
  const ROUTERS = [
    { how: 'before a router exists', router: false },
    { how: 'through the router', router: true },
  ];
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
  });

  /** Follows a link to `fragment` as the address bar does: the browser fires hashchange. */
  function follow(fragment: string) {
    window.location.hash = fragment;
  }

  it.each(ROUTERS)(
    'starts again from the button, and the press sends the second token once, $how',
    async ({ router }) => {
      confirmAlertRecipient.mockResolvedValue();
      arriveAt(atPage(`#${TOKEN}`));
      stop = router ? bindTestRouter().stop : null;
      const screen = await renderAndPress();
      await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
      await expect.poll(() => window.location.hash).toBe('');
      follow(OTHER);
      // The first address's answer must not stand for the second, and opening confirms nothing.
      await expect.element(screen.getByRole('button', BUTTON)).toBeVisible();
      await expect.element(screen.getByText('Alerts confirmed')).not.toBeInTheDocument();
      await expect.poll(() => window.location.hash).toBe('');
      expect(confirmAlertRecipient.mock.calls).toEqual([[TOKEN]]);
      await screen.getByRole('button', BUTTON).click();
      await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
      expect(confirmAlertRecipient.mock.calls).toEqual([[TOKEN], [OTHER]]);
    },
  );

  it('takes up a link after the page said the first one is not valid', async () => {
    at('');
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    follow(OTHER);
    await expect.element(screen.getByRole('button', BUTTON)).toBeVisible();
    await expect
      .element(screen.getByText('This link is not valid any more'))
      .not.toBeInTheDocument();
    expect(confirmAlertRecipient).not.toHaveBeenCalled();
  });

  it('shows the answer to the second link only, whichever answer comes first', async () => {
    const post = holdPosts();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    const button = screen.getByRole('button', BUTTON);
    await expect.element(button).toHaveAttribute('aria-busy', 'true');
    follow(OTHER);
    await expect.element(button).not.toHaveAttribute('aria-busy');
    // The first link's answer comes before the second link's press.
    post(0).answer();
    // No state to wait on (TST-4): a late answer changes nothing the page shows. Twice, for React to
    // have rendered what it would change.
    await settle();
    await settle();
    await expect.element(button).toBeVisible();
    await expect.element(screen.getByText('Alerts confirmed')).not.toBeInTheDocument();
    await button.click();
    // The second link's answer comes after the third's.
    follow(THIRD);
    await expect.element(button).not.toHaveAttribute('aria-busy');
    await button.click();
    post(2).answer();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    post(1).fail(failed(404, 'not_found'));
    // No state to wait on (TST-4): as above.
    await settle();
    await settle();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient.mock.calls).toEqual([[TOKEN], [OTHER], [THIRD]]);
  });

  it.each(ROUTERS)('takes up the last of two links opened at once, $how', async ({ router }) => {
    confirmAlertRecipient.mockResolvedValue();
    arriveAt(atPage(''));
    stop = router ? bindTestRouter().stop : null;
    const screen = await render(<AlertConfirmPage />);
    follow(OTHER);
    follow(THIRD);
    await screen.getByRole('button', BUTTON).click();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
    expect(confirmAlertRecipient.mock.calls).toEqual([[THIRD]]);
  });
});

// The pressed button goes when the answer comes, and "Try again" when it is pressed.
describe('AlertConfirmPage: the keyboard focus', () => {
  it.each([
    { answer: 'Alerts confirmed', error: null },
    { answer: 'This link is not valid any more', error: failed(404, 'not_found') },
  ])('goes to the answer, which is then read out: $answer', async ({ answer, error }) => {
    const post = holdPosts();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    await expect.element(screen.getByRole('button', BUTTON)).toHaveFocus();
    if (error === null) post(0).answer();
    else post(0).fail(error);
    const result = screen.getByRole('status');
    await expect.element(result).toHaveFocus();
    await expect.element(result.getByText(answer)).toBeVisible();
  });

  it('goes to the title above a lost answer, stays there through "Try again", then to the answer', async () => {
    const post = holdPosts();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    post(0).fail(failed(0, 'network_error'));
    const title = screen.getByRole('heading', { name: 'Alert e-mails' });
    const again = screen.getByRole('button', { name: 'Try again' });
    // The notice is an alert: it is read out without the focus.
    await expect.element(screen.getByRole('alert')).toBeVisible();
    await expect.element(title).toHaveFocus();
    await again.click();
    // While the second post is out, "Try again" is gone.
    await expect.element(again).not.toBeInTheDocument();
    await expect.element(title).toHaveFocus();
    post(1).answer();
    await expect.element(screen.getByRole('status')).toHaveFocus();
    await expect.element(screen.getByText('Alerts confirmed')).toBeVisible();
  });

  it('is left alone on a page opened without a token, where nobody pressed anything', async () => {
    at('');
    const screen = await render(<AlertConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    expect(document.activeElement).toBe(document.body);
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
