import { LICENCE_CONFIRM_LINK_DAYS } from '@tinnox/contracts';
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
import { LicenceConfirmPage } from './LicenceConfirmPage.tsx';

const { confirmLicenceContact } = vi.hoisted(() => ({
  confirmLicenceContact: vi.fn<(token: string) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { confirmLicenceContact } }));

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
  const screen = await render(<LicenceConfirmPage />);
  await screen.getByRole('button', BUTTON).click();
  return screen;
}

describe('LicenceConfirmPage', () => {
  it('clears the fragment on load, sends nothing until the press, then posts once and says it worked', async () => {
    confirmLicenceContact.mockResolvedValue();
    at(`#${TOKEN}`);
    const screen = await render(<LicenceConfirmPage />);
    await expect.element(screen.getByRole('button', BUTTON)).toBeVisible();
    await expect.poll(() => window.location.hash).toBe('');
    expect(confirmLicenceContact).not.toHaveBeenCalled();
    await screen.getByRole('button', BUTTON).click();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
    expect(confirmLicenceContact).toHaveBeenCalledTimes(1);
    expect(confirmLicenceContact).toHaveBeenCalledWith(TOKEN);
    await expect.element(screen.getByRole('button', BUTTON)).not.toBeInTheDocument();
  });

  it('shows the button busy while the post is out, and a second press sends nothing', async () => {
    confirmLicenceContact.mockImplementation(() => new Promise<void>(() => undefined));
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    const button = screen.getByRole('button', BUTTON);
    await expect.element(button).toHaveAttribute('aria-busy', 'true');
    // A busy button is aria-disabled, which the browser's click waits out: press it in the DOM.
    (button.element() as HTMLButtonElement).click();
    expect(confirmLicenceContact).toHaveBeenCalledTimes(1);
  });

  it('after a reload before the press finds no token, says the link is not valid and sends nothing', async () => {
    at(`#${TOKEN}`);
    const first = await render(<LicenceConfirmPage />);
    await expect.element(first.getByRole('button', BUTTON)).toBeVisible();
    await cleanup();
    const reloaded = await render(<LicenceConfirmPage />);
    await expect.element(reloaded.getByText('This link is not valid any more')).toBeVisible();
    // The e-mailed link still works: the page says to open it again (decision 23, point 3).
    await expect
      .element(reloaded.getByText('A confirmation link works once', { exact: false }))
      .toHaveTextContent(
        `A confirmation link works once, within ${String(LICENCE_CONFIRM_LINK_DAYS)} days. If it was already used, nothing more is needed. If you have not confirmed yet, open the link in the e-mail again. If a newer confirmation e-mail has reached this address, use the link in that one.`,
      );
    await expect.element(reloaded.getByRole('button', BUTTON)).not.toBeInTheDocument();
    expect(confirmLicenceContact).not.toHaveBeenCalled();
  });

  it('says a used, expired or unknown link is not valid any more', async () => {
    confirmLicenceContact.mockRejectedValue(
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
    await expect
      .element(
        screen.getByText(`within ${String(LICENCE_CONFIRM_LINK_DAYS)} days`, { exact: false }),
      )
      .toBeVisible();
    // The notice job sends a new link by itself (design section 3.2): the page points to it.
    await expect
      .element(screen.getByText('use the link in that one', { exact: false }))
      .toBeVisible();
  });

  it('says a fragment that is no token at all is not valid either', async () => {
    confirmLicenceContact.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The link is not valid.',
        fromApi: true,
      }),
    );
    at('#not-a-token');
    const screen = await renderAndPress();
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    expect(confirmLicenceContact).toHaveBeenCalledWith('not-a-token');
  });

  it('keeps the token out of the console', async () => {
    const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level),
    );
    confirmLicenceContact.mockResolvedValue();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
    for (const spy of logged) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN);
      spy.mockRestore();
    }
  });

  it('sends nothing without a token', async () => {
    at('');
    const screen = await render(<LicenceConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    await expect
      .element(screen.getByText('open the link in the e-mail again', { exact: false }))
      .toBeVisible();
    await expect.element(screen.getByRole('button', BUTTON)).not.toBeInTheDocument();
    expect(confirmLicenceContact).not.toHaveBeenCalled();
  });

  it('keeps the token to try again after a failure', async () => {
    confirmLicenceContact.mockRejectedValueOnce(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached.',
        fromApi: false,
      }),
    );
    confirmLicenceContact.mockResolvedValueOnce();
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
    expect(confirmLicenceContact).toHaveBeenLastCalledWith(TOKEN);
  });
});

// The link of a second organisation, or of a newer e-mail, pasted into the tab of the first: only the
// fragment changes, so the browser loads nothing again.
describe('LicenceConfirmPage: another link opened in the same tab', () => {
  const OTHER = 'b'.repeat(43);
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
  });

  /** Follows a link to `fragment` as the address bar does: the browser fires hashchange. */
  function follow(fragment: string) {
    window.location.hash = fragment;
  }

  it('takes up a link after the page said the first one is not valid', async () => {
    at('');
    const screen = await render(<LicenceConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    follow(OTHER);
    await expect.element(screen.getByRole('button', BUTTON)).toBeVisible();
    await expect
      .element(screen.getByText('This link is not valid any more'))
      .not.toBeInTheDocument();
    expect(confirmLicenceContact).not.toHaveBeenCalled();
  });

  it.each([
    { how: 'before a router exists', router: false },
    { how: 'through the router', router: true },
  ])('confirms the second address with its own token, once, $how', async ({ router }) => {
    confirmLicenceContact.mockResolvedValue();
    arriveAt(atPage(`#${TOKEN}`));
    stop = router ? bindTestRouter().stop : null;
    const screen = await renderAndPress();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
    follow(OTHER);
    // The first address's answer must not stand for the second.
    await expect.element(screen.getByText('Address confirmed')).not.toBeInTheDocument();
    await expect.poll(() => window.location.hash).toBe('');
    await screen.getByRole('button', BUTTON).click();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
    expect(confirmLicenceContact.mock.calls).toEqual([[TOKEN], [OTHER]]);
  });
});

describe('LicenceConfirmPage: the keyboard focus', () => {
  const failed = (status: number, code: 'not_found' | 'network_error') =>
    new ApiRequestError({ status, code, message: 'No.', fromApi: status !== 0 });
  const title = (screen: Awaited<ReturnType<typeof renderAndPress>>) =>
    screen.getByRole('heading', { name: 'Licence notices' });

  it('goes to the answer, which is then read out, when the pressed button goes', async () => {
    confirmLicenceContact.mockResolvedValueOnce().mockRejectedValueOnce(failed(404, 'not_found'));
    for (const answer of ['Address confirmed', 'This link is not valid any more']) {
      at(`#${TOKEN}`);
      const screen = await renderAndPress();
      const result = screen.getByRole('status');
      await expect.element(result).toHaveFocus();
      await expect.element(result.getByText(answer)).toBeVisible();
      await cleanup();
    }
  });

  it('goes to the title above a lost answer, stays there through "Try again", then to the answer', async () => {
    confirmLicenceContact.mockRejectedValueOnce(failed(0, 'network_error'));
    let answer: () => void = () => undefined;
    confirmLicenceContact.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    at(`#${TOKEN}`);
    const screen = await renderAndPress();
    const again = screen.getByRole('button', { name: 'Try again' });
    await expect.element(again).toBeVisible();
    await expect.element(title(screen)).toHaveFocus();
    await again.click();
    // While the second post is out, "Try again" is gone.
    await expect.element(again).not.toBeInTheDocument();
    await expect.element(title(screen)).toHaveFocus();
    answer();
    await expect.element(screen.getByRole('status')).toHaveFocus();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
  });

  it('is left alone on a page opened without a token, where nobody pressed anything', async () => {
    at('');
    const screen = await render(<LicenceConfirmPage />);
    await expect.element(screen.getByText('This link is not valid any more')).toBeVisible();
    expect(document.activeElement).toBe(document.body);
  });
});

// UTX-05 (step 42a): the token in the fragment is acted on once (on the press), is gone from the
// address and from the router's copy of it, is not found again by a reload, and is not in the
// history.
describe('LicenceConfirmPage reads the fragment once (UTX-05)', () => {
  let stop: (() => void) | null = null;

  afterEach(() => {
    stop?.();
    stop = null;
  });

  it.each([
    { how: 'before a router exists', router: false },
    { how: 'through the router', router: true },
  ])('acts on it once and leaves no trace, $how', async ({ router }) => {
    confirmLicenceContact.mockResolvedValue();
    const { before, entries } = arriveAt(atPage(`?keep=1#${TOKEN}`));
    const bound = router ? bindTestRouter() : null;
    stop = bound?.stop ?? null;

    const screen = await renderAndPress();
    await expect.element(screen.getByText('Address confirmed')).toBeVisible();
    expect(confirmLicenceContact).toHaveBeenCalledTimes(1);
    expect(confirmLicenceContact).toHaveBeenCalledWith(TOKEN);
    await expect.poll(addressNow).toBe(atPage('?keep=1'));
    if (bound !== null) expect(bound.router.state.location.hash).toBe('');
    expect(window.history.length).toBe(entries);

    // A reload loads the address as it is now: nothing is posted again.
    await cleanup();
    const reloaded = await render(<LicenceConfirmPage />);
    await expect.element(reloaded.getByText('This link is not valid any more')).toBeVisible();
    expect(confirmLicenceContact).toHaveBeenCalledTimes(1);

    expect(await walkBackAndForward()).toEqual({ back: before, forward: atPage('?keep=1') });
  });
});
