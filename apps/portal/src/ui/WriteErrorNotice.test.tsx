import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../api/client.ts';
import { writeFailureOf, type SaveFailure } from '../lib/writeFailure.ts';
import { Button, Dialog, WriteErrorNotice } from './index.ts';
import '../styles/index.css';

const REFUSED = writeFailureOf(
  new ApiRequestError({
    status: 400,
    code: 'validation_failed',
    message: 'Refused.',
    fromApi: true,
  }),
);

/** A form whose save was refused: Dismiss, and "Try again", take the notice and its buttons away. */
function Form({ saveGoes = false }: { readonly saveGoes?: boolean }) {
  const [failure, setFailure] = useState<typeof REFUSED | null>(REFUSED);
  const gone = () => {
    setFailure(null);
  };
  return (
    <>
      {!(saveGoes && failure === null) && <Button>Save</Button>}
      <WriteErrorNotice
        failure={failure}
        refused="The changes were not saved"
        unconfirmed="The save could not be confirmed"
        reread="It is read again."
        onRetry={gone}
        onDismiss={gone}
      />
    </>
  );
}

const page = (saveGoes = false) =>
  render(
    <main id="main" tabIndex={-1}>
      <Form saveGoes={saveGoes} />
    </main>,
  );

describe('WriteErrorNotice: focus when the notice goes with the button that had it (WCAG 2.4.3)', () => {
  it('Dismiss puts focus back where it was before it entered the notice', async () => {
    const screen = await page();
    const save = screen.getByRole('button', { name: 'Save' });
    await save.click();
    // Through "Try again" to Dismiss: the way in is remembered, not the last button.
    await userEvent.tab();
    await userEvent.tab();
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    await expect.element(dismiss).toHaveFocus();
    await dismiss.click();
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(save).toHaveFocus();
  });

  it('"Try again" does the same when the notice goes', async () => {
    const screen = await page();
    const save = screen.getByRole('button', { name: 'Save' });
    await save.click();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(save).toHaveFocus();
  });

  it('Dismiss does not scroll back to where focus goes: the person has read on since', async () => {
    const gap = <div style={{ height: 4000 }} />;
    const screen = await render(
      <main id="main" tabIndex={-1}>
        <input aria-label="Name" />
        {gap}
        <Form />
        {gap}
      </main>,
    );
    const name = screen.getByRole('textbox', { name: 'Name' });
    await name.click();
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    dismiss.element().scrollIntoView({ block: 'center' });
    const readTo = window.scrollY;
    expect(readTo).toBeGreaterThan(3000);
    await dismiss.click();
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(name).toHaveFocus();
    expect(window.scrollY).toBe(readTo);
  });

  it('Dismiss puts focus on the page when nothing had it before, or that has gone too', async () => {
    const screen = await page(true);
    await screen.getByRole('button', { name: 'Save' }).click();
    await screen.getByRole('button', { name: 'Dismiss' }).click();
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(screen.getByRole('main')).toHaveFocus();
  });

  it('Dismiss keeps focus in the dialog the notice is in', async () => {
    const screen = await render(
      <Dialog open title="Edit" onClose={vi.fn()}>
        <Form saveGoes />
      </Dialog>,
    );
    await screen.getByRole('button', { name: 'Save' }).click();
    await screen.getByRole('button', { name: 'Dismiss' }).click();
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(screen.getByRole('dialog')).toHaveFocus();
  });

  it('leaves focus alone when it is elsewhere as the notice goes', async () => {
    const screen = await render(
      <main id="main" tabIndex={-1}>
        <input aria-label="Name" />
        <Form />
      </main>,
    );
    const name = screen.getByRole('textbox', { name: 'Name' });
    await name.click();
    const dismiss = screen.getByRole('button', { name: 'Dismiss' }).element();
    if (dismiss instanceof HTMLElement) dismiss.click(); // a press that takes no focus, as in Safari
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(name).toHaveFocus();
  });
});

/** A new failure each time: a second save refused for the same reason is a new error. */
const refusedAgain = () =>
  writeFailureOf(
    new ApiRequestError({ status: 409, code: 'conflict', message: 'Refused.', fromApi: true }),
  );

const lostAnswer = () =>
  new ApiRequestError({ status: 500, code: 'internal_error', message: 'Lost.', fromApi: true });
const staleAnswer = () =>
  new ApiRequestError({ status: 409, code: 'stale', message: 'Stale.', fromApi: true });

const WORDS = {
  refused: 'The changes were not saved',
  unconfirmed: 'The save could not be confirmed',
  reread: 'It is read again.',
} as const;

const Gap = () => <div style={{ height: 4000 }} />;

const READ_TO = 3000;

/** Read on to `READ_TO`, far below a notice at the top of the page. */
async function readOn() {
  window.scrollTo(0, READ_TO);
  await expect.poll(() => window.scrollY).toBe(READ_TO);
}

describe('WriteErrorNotice: a new failure is brought into view', () => {
  it.each([
    { form: 'a refusal', failure: refusedAgain, own: false },
    { form: 'a refusal in a form of its own', failure: refusedAgain, own: true },
    { form: 'a lost answer', failure: () => writeFailureOf(lostAnswer()), own: false },
    { form: 'a stale save', failure: () => writeFailureOf(staleAnswer()), own: false },
  ])('$form, and the next one of the same kind; focus stays', async ({ failure, own }) => {
    const renderRefusal = own ? () => <p role="alert">In use</p> : undefined;
    const form = (shown: SaveFailure | null, note = '') => (
      <main id="main" tabIndex={-1}>
        <WriteErrorNotice failure={shown} {...WORDS} renderRefusal={renderRefusal} />
        <Gap />
        <button type="button" style={{ position: 'fixed', top: 0 }}>
          Save
        </button>
        <p>{note}</p>
      </main>
    );
    const screen = await render(form(null));
    const save = screen.getByRole('button', { name: 'Save' });
    await save.click();
    for (let press = 0; press < 2; press += 1) {
      await readOn();
      const shown = failure();
      await screen.rerender(form(shown));
      await expect.element(screen.getByRole('alert')).toBeInViewport();
      await expect.element(save).toHaveFocus();
      // The person reads on: the same failure drawn again does not pull them back.
      await readOn();
      await screen.rerender(form({ ...shown }, 'typed on'));
      await expect.element(screen.getByText('typed on')).toBeInTheDocument();
      expect(window.scrollY).toBe(READ_TO);
    }
  });

  it('a failure shown before does not move the page when its tab is opened again', async () => {
    const failure = refusedAgain();
    const tab = (open: boolean) => (
      <main>
        {open && <WriteErrorNotice failure={failure} {...WORDS} />}
        <Gap />
      </main>
    );
    const screen = await render(tab(true));
    await expect.element(screen.getByRole('alert')).toBeInViewport();
    await screen.rerender(tab(false));
    await readOn();
    await screen.rerender(tab(true));
    await expect.element(screen.getByRole('alert')).toBeInTheDocument();
    expect(window.scrollY).toBeGreaterThanOrEqual(READ_TO);
  });

  it('the failure of a write that ran by itself leaves the page where the person is', async () => {
    const queue = (failure: SaveFailure | null) => (
      <main>
        <WriteErrorNotice failure={failure} {...WORDS} background />
        <Gap />
      </main>
    );
    const screen = await render(queue(null));
    await readOn();
    await screen.rerender(queue(refusedAgain()));
    await expect.element(screen.getByRole('alert')).toBeInTheDocument();
    expect(window.scrollY).toBeGreaterThanOrEqual(READ_TO);
  });

  it('in a dialog, the dialog scrolls and the page behind it does not', async () => {
    const page = (failure: SaveFailure | null) => (
      <main>
        <Gap />
        <Dialog open title="Edit" onClose={vi.fn()}>
          <WriteErrorNotice failure={failure} {...WORDS} />
          <Gap />
          <Button>Save</Button>
        </Dialog>
      </main>
    );
    const screen = await render(page(null));
    window.scrollTo(0, 1000);
    screen.getByRole('button', { name: 'Save' }).element().scrollIntoView();
    const behind = window.scrollY;
    await screen.rerender(page(refusedAgain()));
    await expect.element(screen.getByRole('alert')).toBeInViewport();
    expect(window.scrollY).toBe(behind);
  });
});
