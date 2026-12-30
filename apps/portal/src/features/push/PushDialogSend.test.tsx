/**
 * "Push this playlist" (CMS-268): the screens were chosen and the button pressed before the push
 * dialog opens, so it sends as soon as its plan says what can be pushed, once, and only to the
 * screens that still have what they were chosen for.
 */
import type { PushPlanResponse, PushPlanRow, PushResponse } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { Host, LONG_PUSH_PLAN } from '../../dialogScans.test-support.tsx';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { PushDialog, type PushDialogProps } from './PushDialog.tsx';

const { push } = vi.hoisted(() => ({
  push: vi.fn<(displayIds: readonly string[], key: string) => Promise<PushResponse>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { push } }));

afterEach(() => {
  vi.resetAllMocks();
});

const published = (ids: readonly string[]): PushResponse => ({
  results: ids.map((displayId) => ({
    displayId,
    outcome: 'published' as const,
    publicationId: ID(90),
    issues: [],
  })),
});

/** The long plan with screen 2 blocked and screen 3 up to date. */
const MIXED: PushPlanResponse = {
  ...LONG_PUSH_PLAN,
  items: LONG_PUSH_PLAN.items.map((row, index): PushPlanRow => {
    if (index === 1) {
      const message = 'The playlist has no items.';
      return {
        ...row,
        state: 'blocked',
        issues: [{ path: 'playlist', code: 'playlist_empty', message }],
      };
    }
    return index === 2 ? { ...row, state: 'up_to_date' } : row;
  }),
};

const CHOSEN = [ID(1), ID(2), ID(3), ID(4)];
const dialog = (props: Partial<PushDialogProps>) => (
  <Host>
    <PushDialog
      open
      onClose={() => undefined}
      only={CHOSEN}
      preselect={CHOSEN}
      send={{ kind: 'playlist', id: ID(8) }}
      plan={null}
      planLoadedAt={Date.now()}
      planError={null}
      reload={() => Promise.resolve()}
      {...props}
    />
  </Host>
);

describe('PushDialog: opened to send at once', () => {
  it('sends once, when its plan arrives, to the chosen screens that can be pushed', async () => {
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    const screen = await render(dialog({}));
    await expect.element(screen.getByTestId('push-loading')).toBeVisible();
    await expect.element(screen.getByTestId('push-submit')).toHaveAttribute('aria-busy', 'true');
    expect(push).not.toHaveBeenCalled();

    await screen.rerender(dialog({ plan: MIXED }));
    // The blocked screen is not sent, and not passed over in silence.
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 2 of 3 screens.*1 screen was left out/);
    expect(push.mock.calls.map(([ids]) => ids)).toEqual([[ID(1), ID(4)]]);
    await expect
      .element(screen.getByTestId(`push-row-${ID(2)}`))
      .toMatchTextContent(/The playlist has no items\./);
    await expect.element(screen.getByTestId('push-done')).toHaveTextContent('Done');

    // A refreshed plan is not a new press.
    await screen.rerender(dialog({ plan: { ...LONG_PUSH_PLAN } }));
    await expect.element(screen.getByTestId(`push-row-check-${ID(2)}`)).toBeVisible();
    expect(push).toHaveBeenCalledOnce();
  });

  it('sends nothing once it was closed before its plan arrived', async () => {
    const screen = await render(dialog({}));
    await screen.rerender(dialog({ open: false }));
    await screen.rerender(dialog({ open: false, plan: MIXED }));
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('leaves the press to the person after its plan could not be read', async () => {
    const screen = await render(dialog({}));
    await screen.rerender(dialog({ planError: new Error('offline') }));
    await expect
      .element(screen.getByRole('alert'))
      .toMatchTextContent(/The list of screens could not be loaded.*Nothing was pushed\./);
    await screen.rerender(dialog({ plan: MIXED }));
    await expect
      .element(screen.getByRole('button', { name: 'Push to 2 screens' }))
      .not.toHaveAttribute('aria-busy');
    expect(push).not.toHaveBeenCalled();
  });

  it('says so, and sends nothing, when nothing can be pushed to the chosen screens', async () => {
    const screen = await render(dialog({ only: [ID(2)], preselect: [ID(2)] }));
    await screen.rerender(dialog({ only: [ID(2)], preselect: [ID(2)], plan: MIXED }));
    // The answer to a press, so it is read out.
    await expect
      .element(screen.getByTestId('push-idle').getByRole('status'))
      .toMatchTextContent(/Nothing was pushed/);
    await expect.element(screen.getByTestId('push-done')).toHaveTextContent('Close');
    expect(push).not.toHaveBeenCalled();
  });

  /** The long plan once someone else gave screen 2 another playlist, not pushed yet. */
  const REASSIGNED: PushPlanResponse = {
    ...LONG_PUSH_PLAN,
    items: LONG_PUSH_PLAN.items.map((row, index) =>
      index === 1 ? { ...row, playlist: { id: ID(9), name: 'Not ready' } } : row,
    ),
  };

  it('does not send what a chosen screen was given meanwhile', async () => {
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    const two = [ID(1), ID(2)];
    const screen = await render(dialog({ only: two, preselect: two }));
    await screen.rerender(dialog({ only: two, preselect: two, plan: REASSIGNED }));
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 of 2 screens.*no longer has what you pushed/);
    expect(push.mock.calls.map(([ids]) => ids)).toEqual([[ID(1)]]);
    await expect.element(screen.getByTestId(`push-row-check-${ID(2)}`)).not.toBeChecked();
    await expect.element(screen.getByTestId(`push-row-${ID(2)}`)).toMatchTextContent(/Not ready/);
  });

  it('says that nothing was pushed when every chosen screen has something else now', async () => {
    const screen = await render(dialog({ only: [ID(2)], preselect: [ID(2)] }));
    await screen.rerender(dialog({ only: [ID(2)], preselect: [ID(2)], plan: REASSIGNED }));
    await expect
      .element(screen.getByTestId('push-idle').getByRole('status'))
      .toMatchTextContent(/Nothing was pushed/);
    expect(push).not.toHaveBeenCalled();
  });

  it('counts the screens left out, one that is gone too, when the push is tried again', async () => {
    push
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 0,
          fromApi: false,
          code: 'network_error',
          message: 'The server did not answer.',
        }),
      )
      .mockImplementation((ids) => Promise.resolve(published(ids)));
    const chosen = [ID(1), ID(2), ID(77)];
    const screen = await render(dialog({ only: chosen, preselect: chosen }));
    await screen.rerender(dialog({ only: chosen, preselect: chosen, plan: MIXED }));
    await screen.getByRole('button', { name: 'Retry push to 1 screen' }).click();
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 of 3 screens.*2 screens were left out/);
  });
});
