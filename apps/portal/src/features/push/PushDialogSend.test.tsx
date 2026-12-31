/**
 * "Push this playlist" (CMS-268): the screens were chosen and the button pressed before the push
 * dialog opens, so it sends as soon as its plan says what can be pushed, once, and only to the
 * screens that still have what they were chosen for.
 */
import {
  isPushPending,
  PushPlanResponseSchema,
  PushResponseSchema,
  type LicenceSummary,
  type PushContent,
  type PushPlanResponse,
  type PushPlanRow,
  type PushResponse,
} from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { Host, LONG_PUSH_PLAN } from '../../dialogScans.test-support.tsx';
import { ApiRequestError } from '../../api/client.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { LOCKED_LICENCE, WithSession } from '../../session/session.test-support.tsx';
import { PushDialog, type PushDialogProps } from './PushDialog.tsx';

const { push } = vi.hoisted(() => ({
  push: vi.fn<
    (
      displayIds: readonly string[],
      key: string,
      contents: readonly PushContent[],
    ) => Promise<PushResponse>
  >(),
}));
vi.mock('../../api/index.ts', () => ({ api: { push } }));

afterEach(() => {
  vi.resetAllMocks();
});

/** Parsed, as every plan and answer here: the API could send it. */
const published = (ids: readonly string[]): PushResponse =>
  PushResponseSchema.parse({
    results: ids.map((displayId) => ({
      displayId,
      outcome: 'published',
      publicationId: ID(7),
      issues: [],
    })),
  });

const planOf = (items: readonly PushPlanRow[]): PushPlanResponse =>
  PushPlanResponseSchema.parse({
    items,
    pendingCount: items.filter((row) => isPushPending(row.state)).length,
  });

const lostReply = () =>
  new ApiRequestError({
    status: 0,
    fromApi: false,
    code: 'network_error',
    message: 'The server did not answer.',
  });

/** The long plan with some rows changed, by screen number. */
const planWith = (changes: Readonly<Record<number, Partial<PushPlanRow>>>): PushPlanResponse =>
  planOf(LONG_PUSH_PLAN.items.map((row, index) => ({ ...row, ...changes[index + 1] })));

/** The long plan with screen 2 blocked and screen 3 up to date. */
const MIXED = planWith({
  2: {
    state: 'blocked',
    issues: [{ path: 'playlist', code: 'playlist_empty', message: 'The playlist has no items.' }],
  },
  3: { state: 'up_to_date' },
});

const CHOSEN = [ID(1), ID(2), ID(3), ID(4)];
const dialog = (props: Partial<PushDialogProps>, licence?: LicenceSummary) => (
  <Host>
    <WithSession role="owner" licence={licence}>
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
    </WithSession>
  </Host>
);

/** One more screen than one request carries, so the push goes out in two. */
const MANY_IDS = Array.from({ length: 201 }, (_, index) =>
  ID(1).replace(/^1{4}/, String(1000 + index)),
);
const MANY = { only: MANY_IDS, preselect: MANY_IDS };
const PARKED: PushPlanRow['issues'][number] = {
  path: 'playlist',
  code: 'screen_parked',
  message: 'This screen is parked.',
};

/** All of them waiting, the one at `index` changed. */
const planOfMany = (index: number, change: Partial<PushPlanRow>): PushPlanResponse =>
  planOf(
    MANY_IDS.flatMap((id, at) =>
      LONG_PUSH_PLAN.items.slice(0, 1).map((row) => ({
        ...row,
        display: { id, name: `Screen ${String(at + 1)}` },
        ...(at === index ? change : {}),
      })),
    ),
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

  it('counts only what the person ticked when they press after such a failed read', async () => {
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    const two = { only: [ID(1), ID(2)], preselect: [ID(1), ID(2)] };
    const screen = await render(dialog(two));
    await screen.rerender(dialog({ ...two, planError: new Error('offline') }));
    await screen.rerender(dialog({ ...two, plan: LONG_PUSH_PLAN }));
    await screen.getByTestId(`push-row-check-${ID(2)}`).click();
    await screen.rerender(dialog({ ...two, plan: REASSIGNED }));
    await screen.getByRole('button', { name: 'Push to 1 screen', exact: true }).click();
    const summary = screen.getByTestId('push-summary');
    await expect.element(summary).toMatchTextContent(/Pushed to 1 screen/);
    await expect.element(summary).not.toMatchTextContent(/left out/);
    expect(push.mock.calls.map(([ids]) => ids)).toEqual([[ID(1)]]);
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
  const REASSIGNED = planWith({ 2: { playlist: { id: ID(9), name: 'Not ready' } } });

  it('does not send what a chosen screen was given meanwhile', async () => {
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    const two = [ID(1), ID(2)];
    const screen = await render(dialog({ only: two, preselect: two }));
    await screen.rerender(dialog({ only: two, preselect: two, plan: REASSIGNED }));
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 of 2 screens.*no longer had what you pushed/);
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
      .mockRejectedValueOnce(lostReply())
      .mockImplementation((ids) => Promise.resolve(published(ids)));
    const chosen = [ID(1), ID(2), ID(77)];
    const screen = await render(dialog({ only: chosen, preselect: chosen }));
    await screen.rerender(dialog({ only: chosen, preselect: chosen, plan: MIXED }));
    await screen.getByRole('button', { name: 'Retry push to 1 screen' }).click();
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 of 3 screens.*2 screens were left out/);
  });

  it('still counts one it left out that became ready before the retry', async () => {
    push
      .mockRejectedValueOnce(lostReply())
      .mockImplementation((ids) => Promise.resolve(published(ids)));
    const two = { only: [ID(1), ID(2)], preselect: [ID(1), ID(2)] };
    const screen = await render(dialog(two));
    await screen.rerender(dialog({ ...two, plan: MIXED }));
    // Said beside the lost answer too, not only with a result.
    await expect
      .element(screen.getByTestId('push-error'))
      .toMatchTextContent(/not known whether every screen.*1 screen was left out/);
    await screen.rerender(dialog({ ...two, plan: { ...LONG_PUSH_PLAN } }));
    await screen.getByRole('button', { name: 'Retry push to 1 screen' }).click();
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 of 2 screens.*1 screen was left out/);
  });

  it('counts a screen whose batch was never sent, once it cannot be pushed any more', async () => {
    push
      .mockRejectedValueOnce(lostReply())
      .mockImplementation((ids) => Promise.resolve(published(ids)));
    const screen = await render(dialog(MANY));
    await screen.rerender(dialog({ ...MANY, plan: planOfMany(0, {}) }));
    await expect.element(screen.getByTestId('push-error')).toBeVisible();
    await screen.rerender(
      dialog({ ...MANY, plan: planOfMany(200, { state: 'blocked', issues: [PARKED] }) }),
    );
    await screen.getByRole('button', { name: 'Retry push to 200 screens' }).click();
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 200 of 201 screens.*1 screen was left out/);
    expect(push.mock.calls.map(([ids]) => ids.length)).toEqual([200, 200]);
  });

  it('names in each of two requests only the screens of that request', async () => {
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    const screen = await render(dialog(MANY));
    await screen.rerender(dialog({ ...MANY, plan: planOfMany(0, {}) }));
    await expect.element(screen.getByTestId('push-summary')).toMatchTextContent(/201 screens/);
    expect(push.mock.calls.map(([, , contents]) => contents.map((one) => one.displayId))).toEqual([
      MANY_IDS.slice(0, 200),
      MANY_IDS.slice(200),
    ]);
  });

  it('does not count as left out what the first try pushed, once that was given something else', async () => {
    push
      .mockImplementationOnce((ids) => Promise.resolve(published(ids)))
      .mockRejectedValueOnce(lostReply())
      .mockImplementation((ids) => Promise.resolve(published(ids)));
    const screen = await render(dialog(MANY));
    await screen.rerender(dialog({ ...MANY, plan: planOfMany(0, {}) }));
    const retry = screen.getByRole('button', { name: 'Retry push to 1 screen' });
    await expect.element(retry).toBeVisible();
    const other = { playlist: { id: ID(9), name: 'Not ready' } };
    await screen.rerender(dialog({ ...MANY, plan: planOfMany(0, other) }));
    await retry.click();
    const summary = screen.getByTestId('push-summary');
    await expect.element(summary).toMatchTextContent(/Pushed to 1 screen/);
    await expect.element(summary).not.toMatchTextContent(/left out/);
    expect(push.mock.calls.map(([ids]) => ids.length)).toEqual([200, 1, 1]);
  });

  it('says that nothing was pushed when the only screen there was is gone', async () => {
    const one = { only: [ID(1)], preselect: [ID(1)] };
    const screen = await render(dialog(one));
    await screen.rerender(dialog({ ...one, plan: { items: [], pendingCount: 0 } }));
    await expect
      .element(screen.getByTestId('push-idle').getByRole('status'))
      .toMatchTextContent(/Nothing was pushed.*1 screen was left out/);
    await expect.element(screen.getByText('No screens yet')).toBeVisible();
  });

  it.each([
    ['the answer was lost', lostReply()],
    // SCR-33: the ones before it may have been pushed.
    [
      'one of them was deleted during it',
      new ApiRequestError({ status: 404, fromApi: true, code: 'not_found', message: 'Not found.' }),
    ],
  ])(
    'keeps the key for a retry, and does not say that nothing went out, when %s',
    async (_, error) => {
      push
        .mockRejectedValueOnce(error)
        .mockImplementation((ids) => Promise.resolve(published(ids)));
      const two = { only: [ID(1), ID(4)], preselect: [ID(1), ID(4)] };
      const screen = await render(dialog(two));
      await screen.rerender(dialog({ ...two, plan: MIXED }));
      const said = screen.getByTestId('push-error');
      await expect
        .element(said)
        .toMatchTextContent(/The push did not complete.*not known whether.*Retrying is safe/);
      const tick = screen.getByTestId(`push-row-check-${ID(1)}`);
      const other = screen.getByTestId(`push-row-check-${ID(4)}`);
      await tick.click();
      await other.click();
      await expect.element(said).not.toMatchTextContent(/Retrying/);
      await tick.click();
      await screen.getByRole('button', { name: 'Retry push to 1 screen' }).click();
      await expect.poll(() => push.mock.calls).toHaveLength(2);
      const [first, second] = push.mock.calls;
      expect(second).toEqual([
        [ID(1)],
        first?.[1],
        [{ displayId: ID(1), kind: 'playlist', id: ID(8) }],
      ]);
    },
  );

  it('says nothing of a retry once no screen of the lost push waits any more', async () => {
    push.mockRejectedValueOnce(lostReply());
    const two = { only: [ID(1), ID(4)], preselect: [ID(1), ID(4)] };
    const screen = await render(dialog(two));
    await screen.rerender(dialog({ ...two, plan: MIXED }));
    await expect.element(screen.getByTestId('push-error')).toMatchTextContent(/Retrying is safe/);
    // Someone else's push, or this one's: no tick is left, so no word of a retry.
    const pushed = planWith({ 1: { state: 'up_to_date' }, 4: { state: 'up_to_date' } });
    await screen.rerender(dialog({ ...two, plan: pushed }));
    await expect
      .element(screen.getByTestId('push-error'))
      .not.toMatchTextContent(/Retrying|still ticked|Nothing was pushed/);
  });

  it('shows what waits now, not the answer, when the plan changed before the answer came', async () => {
    let answer: (response: PushResponse) => void = () => undefined;
    push.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const one = { only: [ID(2)], preselect: [ID(2)] };
    const screen = await render(dialog(one));
    await screen.rerender(dialog({ ...one, plan: LONG_PUSH_PLAN }));
    await expect.poll(() => push.mock.calls).toHaveLength(1);
    await screen.rerender(dialog({ ...one, plan: REASSIGNED }));
    answer(published([ID(2)]));
    await expect.element(screen.getByTestId('push-summary')).toMatchTextContent(/Pushed to 1/);
    await expect
      .element(screen.getByTestId(`push-row-${ID(2)}`).getByTestId('push-row-status'))
      .toHaveTextContent('Changes waiting');
  });

  it('takes a screen given something else after a lost answer for a new push, with a new key', async () => {
    push
      .mockRejectedValueOnce(lostReply())
      .mockImplementation((ids) => Promise.resolve(published(ids)));
    const one = { only: [ID(2)], preselect: [ID(2)] };
    const screen = await render(dialog(one));
    await screen.rerender(dialog({ ...one, plan: LONG_PUSH_PLAN }));
    await expect
      .element(screen.getByRole('button', { name: 'Retry push to 1 screen' }))
      .toBeVisible();
    await screen.rerender(dialog({ ...one, plan: REASSIGNED }));
    const tick = screen.getByTestId(`push-row-check-${ID(2)}`);
    await expect.element(tick).not.toBeChecked();
    await tick.click();
    await screen.getByRole('button', { name: 'Push to 1 screen', exact: true }).click();
    await expect.element(screen.getByTestId('push-summary')).toMatchTextContent(/Pushed to 1/);
    const [first, second] = push.mock.calls.map(([, key]) => key);
    expect(second).not.toBe(first);
  });

  it.each([
    ['was answered', false],
    ['got no answer', true],
  ])(
    'pushes changes made after the list showed the push as new ones, when it %s',
    async (_, lost) => {
      push.mockImplementation((ids) => Promise.resolve(published(ids)));
      if (lost) push.mockRejectedValueOnce(lostReply());
      const one = { only: [ID(2)], preselect: [ID(2)] };
      const screen = await render(dialog(one));
      await screen.rerender(dialog({ ...one, plan: LONG_PUSH_PLAN }));
      await expect.element(screen.getByTestId('push-outcome')).toBeVisible();
      const at = { lastPushedAt: '2026-12-31T02:00:00.000Z' };
      const read = planWith({ 2: { ...at, state: 'up_to_date' } });
      await screen.rerender(dialog({ ...one, plan: read }));
      const status = screen.getByTestId(`push-row-${ID(2)}`).getByTestId('push-row-status');
      await expect.element(status).toHaveTextContent(lost ? 'Up to date' : 'Pushed');
      await screen.rerender(dialog({ ...one, plan: planWith({ 2: { ...at, state: 'changes' } }) }));
      await expect.element(status).toHaveTextContent('Changes waiting');
      await screen.getByTestId(`push-row-check-${ID(2)}`).click();
      await screen.getByRole('button', { name: 'Push to 1 screen', exact: true }).click();
      await expect.poll(() => push.mock.calls).toHaveLength(2);
      const [first, second] = push.mock.calls.map(([, key]) => key);
      expect(second).not.toBe(first);
    },
  );

  it('does not show the answer for what was pushed beside what the screen was given since', async () => {
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    const one = { only: [ID(2)], preselect: [ID(2)] };
    const screen = await render(dialog(one));
    await screen.rerender(dialog({ ...one, plan: LONG_PUSH_PLAN }));
    const status = screen.getByTestId(`push-row-${ID(2)}`).getByTestId('push-row-status');
    await expect.element(status).toHaveTextContent('Pushed');
    await screen.rerender(dialog({ ...one, plan: REASSIGNED }));
    await expect.element(status).toHaveTextContent('Changes waiting');
  });

  it('names what each screen has, and says which the server left out because it had something else', async () => {
    push.mockImplementation((ids) => {
      const [first, ...rest] = published(ids).results;
      if (first === undefined) throw new Error('No screen was sent');
      const left = { ...first, outcome: 'reassigned' as const, publicationId: null };
      return Promise.resolve({ results: [left, ...rest] });
    });
    const two = { only: [ID(1), ID(4)], preselect: [ID(1), ID(4)] };
    const screen = await render(dialog(two));
    await screen.rerender(dialog({ ...two, plan: MIXED }));
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(
        /Pushed to 1 of 2 screens.*1 screen was left out: it had been given something else \(Kiosk\)/,
      );
    expect(push.mock.calls.map(([, , contents]) => contents)).toEqual([
      [
        { displayId: ID(1), kind: 'playlist', id: ID(8) },
        { displayId: ID(4), kind: 'playlist', id: ID(8) },
      ],
    ]);
    const status = screen.getByTestId(`push-row-${ID(1)}`).getByTestId('push-row-status');
    await expect.element(status).toHaveTextContent('Left out');
    // Read again, the list shows what it was given: that waits, unticked. The result still names it.
    const other = planWith({ 1: { playlist: { id: ID(9), name: 'Not ready' } } });
    await screen.rerender(dialog({ ...two, plan: other }));
    await expect.element(status).toHaveTextContent('Changes waiting');
    await expect.element(screen.getByTestId(`push-row-check-${ID(1)}`)).not.toBeChecked();
    await expect.element(screen.getByTestId('push-summary')).toMatchTextContent(/\(Kiosk\)/);
  });

  it('says why nothing was pushed when pushing was no longer allowed by the time the plan came', async () => {
    const screen = await render(dialog({}));
    await screen.rerender(dialog({}, LOCKED_LICENCE));
    await screen.rerender(dialog({ plan: MIXED }, LOCKED_LICENCE));
    await expect
      .element(screen.getByTestId('push-idle').getByRole('status'))
      .toMatchTextContent(/your role or the organisation’s licence no longer allows it/);
    await expect.element(screen.getByTestId('push-done')).toHaveTextContent('Close');
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps its links from leaving while the push is on its way', async () => {
    let answer: (response: PushResponse) => void = () => undefined;
    push.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const onClose = vi.fn();
    const screen = await render(dialog({ onClose }));
    await screen.rerender(dialog({ onClose, plan: MIXED }));
    const link = screen.getByRole('link', { name: /^Open playlist/ });
    await expect.element(link).toHaveAttribute('aria-disabled', 'true');
    await link.click({ force: true });
    expect(onClose).not.toHaveBeenCalled();
    answer(published([ID(1), ID(4)]));
    await expect.element(screen.getByTestId('push-summary')).toBeVisible();
    await expect.element(link).not.toHaveAttribute('aria-disabled');
    await link.click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('with the press still to come, leaves a screen that was given something else unticked', async () => {
    const two = [ID(1), ID(2)];
    const asked = { only: two, preselect: two, send: undefined };
    const content = { kind: 'playlist', id: ID(8) } as const;
    const screen = await render(dialog({ ...asked, content }));
    await screen.rerender(dialog({ ...asked, content, plan: REASSIGNED }));
    await expect.element(screen.getByTestId(`push-row-check-${ID(1)}`)).toBeChecked();
    await expect.element(screen.getByTestId(`push-row-check-${ID(2)}`)).not.toBeChecked();
    expect(push).not.toHaveBeenCalled();

    // The person's own choice is counted: the one they did not tick was not left out.
    push.mockImplementation((ids) => Promise.resolve(published(ids)));
    await screen.getByRole('button', { name: 'Push to 1 screen' }).click();
    await expect
      .element(screen.getByTestId('push-summary'))
      .toMatchTextContent(/Pushed to 1 screen(?!.*left out)/);
  });
});
