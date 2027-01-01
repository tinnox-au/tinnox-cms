/**
 * The panel at a phone's width, with the portal's styles (CMS-14 review, M4): nothing in it is
 * wider than the dialog, so no control is cut off or scrolls sideways.
 */
import type { DeliveryStatusView, DisplayDto, TagDto } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { expectPhoneWidth } from '../../a11y.test-support.ts';
import { display, tag } from '../../dialogScans.test-support.tsx';
import { heldReads } from '../../hooks/heldReads.test-support.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import '../../styles/index.css';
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
