/**
 * The panel at a phone's width, with the portal's styles (CMS-14 review, M4): nothing in it is
 * wider than the dialog, so no control is cut off or scrolls sideways.
 */
import type { DeliveryStatusView, DisplayDto, TagDto } from '@tinnox/contracts';
import { flushSync } from 'react-dom';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { expectPhoneWidth } from '../../a11y.test-support.ts';
import { ApiRequestError } from '../../api/client.ts';
import { display, parkedStatus, tag } from '../../dialogScans.test-support.tsx';
import { heldReads } from '../../hooks/heldReads.test-support.ts';
import { ID } from '../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import '../../styles/index.css';
import { SCREEN_STATUS_ICONS } from '../shared/ScreenStatusPill.tsx';
import { SendEmergencyDialog } from './SendEmergencyDialog.tsx';

const api = vi.hoisted(() => ({
  triggerEmergency: vi.fn<(request: unknown) => Promise<never>>(),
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

describe('the tags never hold or move the screens (CMS-315)', () => {
  const FRAME = { width: window.innerWidth, height: window.innerHeight };
  afterEach(() => page.viewport(FRAME.width, FRAME.height));

  const TAGS = Array.from({ length: 12 }, (_, n) => ({
    ...tag(60 + n, `Building ${String(n + 1)}`),
    scope: 'display' as const,
  }));
  const noop = () => undefined;
  const panel = (open = true) => (
    <WithSession role="admin">
      <ToastProvider>
        <MemoryRouter>
          <SendEmergencyDialog open={open} onClose={noop} onSent={noop} onReread={noop} />
        </MemoryRouter>
      </ToastProvider>
    </WithSession>
  );

  async function openPanel(width = 390) {
    await page.viewport(width, 900);
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    api.listDisplays.mockResolvedValue([
      display(1, { name: 'Lobby', tagIds: [TAGS[0]!.id] }),
      display(2, { name: 'Reception' }),
    ]);
    api.listDisplayStatuses.mockResolvedValue([]);
    const screen = await render(panel());
    await expect.element(screen.getByText(/Every screen of the organisation: 2 now/)).toBeVisible();
    const choose = async () => {
      await screen.getByRole('radio', { name: 'Choose screens' }).click();
      await expect.element(screen.getByTestId('emergency-send-option').first()).toBeInTheDocument();
    };
    return { screen, tags, choose };
  }

  describe.each([1280, 390])('at %i px', (width) => {
    it.each([
      ['none', []],
      ['a few', TAGS.slice(0, 3)],
      ['many', TAGS],
      ['failed', null],
      ['failed before', null],
    ] as const)(
      'keeps every screen in its place when the tags come late (%s)',
      async (when, answer) => {
        const { screen, tags, choose } = await openPanel(width);
        if (when === 'failed before') tags.live()[0]!.fail(new Error('offline'));
        await choose();
        // Only the opening moves the dialog; the footer's scroll animation never ends.
        await Promise.all(
          screen
            .getByTestId('emergency-send-dialog')
            .element()
            .getAnimations()
            .filter((run) => run instanceof CSSTransition)
            .map((run) => run.finished),
        );
        const search = screen.getByTestId('emergency-send-search').element();
        // With the filter in view: above it, Chromium's scroll anchoring would hide the fault.
        search.scrollIntoView({ block: 'center' });
        const places = () =>
          [search, ...screen.getByTestId('emergency-send-option').elements()].map(
            (element) => element.getBoundingClientRect().top,
          );
        const before = places();
        expect(before).toHaveLength(3);
        const sign = screen.getByText('Loading tags');
        // Else `gone` could pass before the answer is on the page.
        if (when !== 'failed before') await expect.element(sign).toBeInTheDocument();
        const gone = () => expect.element(sign).not.toBeInTheDocument();
        const show = screen.getByRole('button', { name: 'Filter by tag' });
        if (answer === null) {
          if (when === 'failed') tags.live()[0]!.fail(new Error('offline'));
          await gone();
          expect(places()).toEqual(before);
          const again = screen.getByRole('button', { name: 'Tags not loaded. Try again' });
          expect(again.element().closest('[aria-live="polite"]')).not.toBeNull();
          await again.click();
          tags.live()[0]!.answer(TAGS);
          await expect.element(show).toHaveFocus();
        } else {
          tags.live()[0]!.answer([...answer]);
          await gone();
        }
        expect(places()).toEqual(before);
        if (answer?.length === 0) {
          await expect.element(show).not.toBeInTheDocument();
          return;
        }
        await show.click();
        const chip = screen.getByRole('button', { name: 'Building 1', exact: true });
        await expect.element(chip).toHaveFocus();
        await chip.click();
        await expect.element(screen.getByText('Reception')).not.toBeInTheDocument();
        await expect.element(screen.getByText('Lobby')).toBeVisible();
      },
    );
  });

  it.each([
    ['all screens', 'have not answered'],
    ['all screens', 'failed'],
    ['a chosen screen', 'have not answered'],
    ['a chosen screen', 'failed'],
  ])('sends to %s while the tags %s', async (target, state) => {
    api.triggerEmergency.mockReturnValue(new Promise(noop));
    const { screen, tags, choose } = await openPanel();
    if (state === 'failed') tags.live()[0]!.fail(new Error('offline'));
    await screen.getByTestId('emergency-send-heading').fill('Evacuate the building');
    if (target === 'a chosen screen') {
      await choose();
      await screen.getByRole('checkbox', { name: /Reception/ }).click();
    }
    await screen.getByTestId('emergency-send-review').click();
    await screen.getByRole('button', { name: /^Show on \d screens?$/ }).click();
    expect(tags.live()).toHaveLength(1);
    expect(api.triggerEmergency.mock.calls[0]?.[0]).toMatchObject({
      target:
        target === 'all screens'
          ? { scope: 'all' }
          : { scope: 'screens', displayIds: [display(2).id] },
    });
  });

  it('chooses no tag on a double click of "Filter by tag"', async () => {
    const { screen, tags, choose } = await openPanel(1280);
    await choose();
    tags.live()[0]!.answer(TAGS);
    await screen.getByRole('button', { name: 'Filter by tag' }).dblClick();
    const chip = screen.getByRole('button', { name: 'Building 1', exact: true });
    await expect.element(chip).toHaveFocus();
    expect(chip.element().getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('emergency-send-option').elements()).toHaveLength(2);
    // The keyboard chooses it, and a quick second click takes back a first one as usual.
    await userEvent.type(chip, '{Enter}', { skipClick: true });
    await expect.element(chip).toHaveAttribute('aria-pressed', 'true');
    await chip.dblClick();
    await expect.element(chip).toHaveAttribute('aria-pressed', 'true');
    await chip.click();
    await expect.element(chip).toHaveAttribute('aria-pressed', 'false');
  });

  it('takes a tag back on a quick second click after "Filter by tag"', async () => {
    const { screen, tags, choose } = await openPanel(1280);
    await choose();
    tags.live()[0]!.answer(TAGS);
    await screen.getByRole('button', { name: 'Filter by tag' }).click();
    const chip = screen.getByRole('button', { name: 'Building 1', exact: true });
    const pressed: (string | null)[] = [];
    const observer = new MutationObserver(() => {
      pressed.push(chip.element().getAttribute('aria-pressed'));
    });
    observer.observe(chip.element(), { attributeFilter: ['aria-pressed'] });
    onTestFinished(() => observer.disconnect());
    await chip.dblClick();
    await expect.poll(() => pressed).toEqual(['true', 'false']);
  });

  it('reads the tags with the screens, so the chips are there at once', async () => {
    const { screen, tags, choose } = await openPanel();
    tags.live()[0]!.answer(TAGS);
    await choose();
    await expect
      .element(screen.getByRole('button', { name: 'Building 1', exact: true }))
      .toBeVisible();
    expect(screen.getByRole('button', { name: 'Filter by tag' }).query()).toBeNull();
    await expect.element(screen.getByRole('radio', { name: 'Choose screens' })).toHaveFocus();
    // StrictMode starts the one read twice. Another read could change the chips, and move the rows.
    expect(tags.all()).toHaveLength(2);
  });

  it('reads no tags while the panel is closed, and reads them when it opens', async () => {
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    api.listDisplays.mockResolvedValue([display(1)]);
    api.listDisplayStatuses.mockResolvedValue([]);
    const screen = await render(panel(false));
    expect(api.listDisplays).not.toHaveBeenCalled();
    expect(api.listTags).not.toHaveBeenCalled();
    await screen.rerender(panel());
    expect(tags.live()).toHaveLength(1);
  });
});

describe('screen statuses and the send button (CMS-331, CMS-340)', () => {
  const frame = { width: window.innerWidth, height: window.innerHeight };
  afterEach(async () => {
    vi.useRealTimers();
    await page.viewport(frame.width, frame.height);
  });

  const noop = () => undefined;
  const panel = (open = true, onClose = noop) => (
    <WithSession role="admin">
      <ToastProvider>
        <MemoryRouter>
          <SendEmergencyDialog open={open} onClose={onClose} onSent={noop} onReread={noop} />
        </MemoryRouter>
      </ToastProvider>
    </WithSession>
  );

  const summaries = [
    'in_sync',
    'held',
    'unpaired',
    'standing_by',
    'updating',
    'stale',
    'error',
    'awaiting_player',
    'nothing_published',
  ] as const;
  const displays = summaries.map((summary, i) =>
    display(i + 1, {
      player:
        summary === 'unpaired'
          ? null
          : {
              registrationId: ID(i),
              registeredAt: '2026-11-20T00:00:00.000Z',
            },
    }),
  );
  const views = summaries.map((summary, i) => ({
    ...parkedStatus(displays[i]!.id),
    summary,
    paired: summary !== 'unpaired',
    registrationId: displays[i]!.player?.registrationId ?? null,
    parked: summary === 'held',
    stale: summary === 'stale',
    lastHeartbeatAt:
      summary === 'unpaired' || summary === 'awaiting_player' ? null : '2026-11-20T00:00:00.000Z',
    asOf: '2026-11-20T00:00:23.000Z',
  }));
  const warning = 'The status of the screens could not be loaded';

  async function chooser(width: number, early?: 'success' | 'failure') {
    await page.viewport(width, 900);
    const statuses = heldReads<DeliveryStatusView[]>();
    const tags = heldReads<TagDto[]>();
    api.listTags.mockImplementation(tags.read);
    api.listDisplays.mockResolvedValue(displays);
    api.listDisplayStatuses.mockImplementation(statuses.read);
    const screen = await render(panel());
    if (early === 'failure') statuses.live()[0]!.fail(new Error('offline'));
    if (early === 'success') statuses.live()[0]!.answer(views);
    await screen.getByRole('radio', { name: 'Choose screens' }).click();
    const rows = screen.getByTestId('emergency-send-option');
    await expect.element(rows.first()).toBeInTheDocument();
    const search = screen.getByTestId('emergency-send-search');
    const centreSearch = async () => {
      const dialog = screen.getByTestId('emergency-send-dialog').element();
      await Promise.all(
        dialog
          .getAnimations()
          .filter((run) => run instanceof CSSTransition)
          .map((run) => run.finished),
      );
      // Keep Chromium from anchoring the scroll to a row, as in the tag tests above.
      search.element().scrollIntoView({ block: 'center' });
      expect(rows.elements()).toHaveLength(displays.length);
    };
    await centreSearch();
    // A caption can shift a name even if the icon keeps the row itself the same height.
    const places = () =>
      [
        search.element(),
        ...rows.elements(),
        ...displays.map(({ name }) => screen.getByText(name, { exact: true }).element()),
      ].map((item) => item.getBoundingClientRect().top);
    return { screen, rows, statuses, tags, places, centreSearch };
  }

  async function afterRefusal(width: number, old: 'success' | 'failure', chosen = 0) {
    api.triggerEmergency
      .mockRejectedValueOnce(
        new ApiRequestError({
          status: 409,
          code: 'licence_restricted',
          message: 'The licence limits emergency messages.',
          fromApi: true,
        }),
      )
      .mockReturnValue(new Promise(noop));
    const { screen, rows, statuses, places, centreSearch } = await chooser(width, old);
    const first = statuses.live()[0]!;
    await screen.getByTestId('emergency-send-heading').fill('Fire drill');
    await rows.nth(chosen).click();
    await screen.getByTestId('emergency-send-review').click();
    await screen.getByTestId('emergency-send-confirm').click();
    await expect.element(screen.getByText('The message was not sent')).toBeVisible();
    await screen.getByTestId('emergency-send-back').click();
    await centreSearch();
    expect(first.cancelled()).toBe(true);
    expect(statuses.live()).toHaveLength(1);
    return { screen, rows, places, statuses, reload: statuses.live()[0]! };
  }

  describe.each([1280, 390])('at %i px', (width) => {
    it('keeps every row still as late tags and all kinds of status arrive', async () => {
      const { screen, statuses, tags, places } = await chooser(width);
      const before = places();
      expect(screen.getByText('Loading status').elements()).toHaveLength(displays.length);
      tags.live()[0]!.answer([{ ...tag(1, 'Floor'), scope: 'display' }]);
      await expect.element(screen.getByRole('button', { name: 'Filter by tag' })).toBeVisible();
      expect(places()).toEqual(before);
      statuses.live()[0]!.answer(views);
      await expect.element(screen.getByText(/^Parked: Emergency/)).toBeVisible();
      await expect.element(screen.getByText('No player paired')).toBeVisible();
      const pills = screen.getByTestId('shared-screen-status').elements();
      expect(pills.map((pill) => pill.getAttribute('data-kind')).sort()).toEqual(
        Object.keys(SCREEN_STATUS_ICONS).sort(),
      );
      expect(places()).toEqual(before);
    });

    it.each(['first read', 'reload after Back to edit'])(
      'keeps the rows still and warns below them on a late failure (%s)',
      async (when) => {
        const { screen, rows, places, statuses } =
          when === 'first read' ? await chooser(width) : await afterRefusal(width, 'success');
        const before = places();
        if (when !== 'first read') expect(screen.getByText('In sync').query()).not.toBeNull();
        statuses.live()[0]!.fail(new Error('offline'));
        const banner = screen.getByText(warning);
        await expect.element(banner).toBeVisible();
        expect(screen.getByText('Status not loaded').elements()).toHaveLength(displays.length);
        expect(banner.element().getBoundingClientRect().top).toBeGreaterThan(
          rows.last().element().getBoundingClientRect().bottom,
        );
        expect(places()).toEqual(before);
      },
    );

    it('keeps the rows still if the reload adds a parked caption after Back to edit', async () => {
      const { screen, places, reload } = await afterRefusal(width, 'success');
      const before = places();
      const parked = screen.getByText(/^Parked: Emergency/);
      expect(parked.elements()).toHaveLength(1);
      reload.answer(views.map((view, i) => (i === 3 ? { ...view, parked: true } : view)));
      await expect.poll(() => parked.elements().length).toBe(2);
      expect(places()).toEqual(before);
    });

    it('keeps the rows still when a reload clears an earlier warning after Back to edit', async () => {
      const { screen, rows, places, reload } = await afterRefusal(width, 'failure');
      const banner = screen.getByText(warning);
      expect(banner.element().getBoundingClientRect().top).toBeGreaterThan(
        rows.last().element().getBoundingClientRect().bottom,
      );
      const before = places();
      reload.answer(views);
      await expect.element(screen.getByText('In sync')).toBeVisible();
      expect(banner.query()).toBeNull();
      expect(places()).toEqual(before);
    });

    it('keeps known statuses and the limit and sends during a reload after Back to edit', async () => {
      const { screen, reload } = await afterRefusal(width, 'success', 1);
      expect(screen.getByText('In sync').query()).not.toBeNull();
      expect(screen.getByText(/^Parked: Emergency/).query()).not.toBeNull();
      expect(screen.getByTestId('emergency-send-limit').query()).not.toBeNull();
      await screen.getByTestId('emergency-send-review').click();
      await screen.getByRole('button', { name: 'Show on 1 screen' }).click();
      expect(api.triggerEmergency).toHaveBeenCalledTimes(2);
      expect(api.triggerEmergency.mock.calls[1]?.[0]).toMatchObject({
        target: { scope: 'screens', displayIds: [displays[1]!.id] },
      });
      expect(reload.cancelled()).toBe(false);
    });

    it('keeps a single line for a paired screen when the status arrived in time', async () => {
      const { screen } = await chooser(width, 'success');
      await expect.element(screen.getByText('In sync')).toBeVisible();
      const title = screen.getByText(displays[0]!.name, { exact: true }).element();
      expect(title.parentElement!.getBoundingClientRect().height).toBe(
        title.getBoundingClientRect().height,
      );
    });
  });

  it('warns above the count with no pills on an early failure', async () => {
    const { screen } = await chooser(390, 'failure');
    const banner = screen.getByText(warning);
    await expect.element(banner).toBeVisible();
    expect(banner.element().getBoundingClientRect().bottom).toBeLessThan(
      screen.getByTestId('emergency-send-count').element().getBoundingClientRect().top,
    );
    expect(screen.getByTestId('shared-screen-status').query()).toBeNull();
  });

  it('counts the report age from the status answer, even a minute after the screens', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
    const { screen, statuses } = await chooser(390);
    vi.advanceTimersByTime(60_000);
    statuses.live()[0]!.answer(views);
    await expect.element(screen.getByText('In sync')).toBeVisible();
    const first = screen.getByTestId('shared-screen-status').first();
    // Wait for the pill's clock to subscribe before advancing it.
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    flushSync(() => vi.advanceTimersByTime(1000));
    expect(first.element().textContent).toContain('Last report 24 seconds ago');
  });

  it('reads nothing while closed and drops an earlier opening’s late status', async () => {
    const statuses = heldReads<DeliveryStatusView[]>();
    api.listDisplayStatuses.mockImplementation(statuses.read);
    api.listDisplays.mockResolvedValue(displays);
    api.listTags.mockResolvedValue([]);
    const screen = await render(panel(false));
    expect(api.listDisplays).not.toHaveBeenCalled();
    expect(api.listDisplayStatuses).not.toHaveBeenCalled();
    expect(api.listTags).not.toHaveBeenCalled();
    await screen.rerender(panel());
    const earlier = statuses.live()[0]!;
    await screen.rerender(panel(false));
    expect(earlier.cancelled()).toBe(true);
    await screen.rerender(panel());
    earlier.answer(views);
    await screen.getByRole('radio', { name: 'Choose screens' }).click();
    expect(screen.getByText('Loading status').elements()).toHaveLength(displays.length);
    statuses.live()[0]!.answer(views);
    await expect.element(screen.getByText('In sync')).toBeVisible();
  });

  it('ignores a second tap with detail 1 for half a second on every confirmation', async () => {
    await page.viewport(390, 900);
    api.listDisplays.mockResolvedValue([display(1)]);
    api.listDisplayStatuses.mockResolvedValue([]);
    api.listTags.mockResolvedValue([]);
    api.triggerEmergency.mockReturnValue(new Promise(noop));
    const screen = await render(panel());
    await screen.getByTestId('emergency-send-heading').fill('Fire drill');
    const review = screen.getByTestId('emergency-send-review');
    const send = screen.getByRole('button', { name: 'Show on 1 screen' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await review.click();

    const clicks: number[] = [];
    send.element().addEventListener('click', (event) => {
      if (event instanceof MouseEvent) clicks.push(event.detail);
    });
    // Force the press through Playwright's wait for aria-disabled to clear.
    await send.click({ force: true });
    expect(clicks).toEqual([1]);
    expect(api.triggerEmergency).not.toHaveBeenCalled();
    flushSync(() => vi.advanceTimersByTime(500));
    expect(send.element().hasAttribute('aria-disabled')).toBe(false);

    await screen.getByTestId('emergency-send-back').click();
    // A provider click can advance the fake clock. Open the second confirmation synchronously.
    const button = review.element();
    if (!(button instanceof HTMLButtonElement)) throw new Error('Missing Review button');
    flushSync(() => button.click());
    flushSync(() => vi.advanceTimersByTime(499));
    expect(send.element().getAttribute('aria-disabled')).toBe('true');
    flushSync(() => vi.advanceTimersByTime(1));
    expect(send.element().hasAttribute('aria-disabled')).toBe(false);
    // A slower double click can still be recognised by its count after the hold.
    send.element().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(api.triggerEmergency).not.toHaveBeenCalled();
    await send.click({ force: true });
    expect(api.triggerEmergency).toHaveBeenCalledTimes(1);
  });

  it('keeps the panel and its text on a double tap of "Back to edit"', async () => {
    await page.viewport(390, 900);
    api.listDisplays.mockResolvedValue([display(1)]);
    api.listDisplayStatuses.mockResolvedValue([]);
    api.listTags.mockResolvedValue([]);
    const close = vi.fn();
    const screen = await render(panel(true, close));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    // Nothing stood there before the panel opened.
    expect(cancel.element().hasAttribute('aria-disabled')).toBe(false);
    const heading = screen.getByTestId('emergency-send-heading');
    await heading.fill('Fire drill');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await screen.getByTestId('emergency-send-review').click();
    const back = screen.getByTestId('emergency-send-back');
    const place = back.element().getBoundingClientRect();
    await back.click();
    // Cancel stands where "Back to edit" stood, so a second tap reaches it.
    expect(cancel.element().getBoundingClientRect()).toEqual(place);
    const clicks: number[] = [];
    cancel.element().addEventListener('click', (event) => {
      if (event instanceof MouseEvent) clicks.push(event.detail);
    });
    await cancel.click({ force: true });
    expect(clicks).toEqual([1]);
    expect(close).not.toHaveBeenCalled();
    await expect.element(heading).toHaveValue('Fire drill');
    flushSync(() => vi.advanceTimersByTime(500));
    cancel.element().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(close).not.toHaveBeenCalled();
    await cancel.click();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
