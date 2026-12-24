import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../api/client.ts';
import { writeFailureOf } from '../lib/writeFailure.ts';
import { Button, Dialog, WriteErrorNotice } from './index.ts';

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
