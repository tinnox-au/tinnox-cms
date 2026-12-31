import type { DisplayDto } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { CanvasTab } from './CanvasTab.tsx';
import { WithScreenDrafts } from './screenDrafts.test-support.tsx';

const { patchDisplay } = vi.hoisted(() => ({
  patchDisplay: vi.fn<(id: string, patch: unknown) => Promise<DisplayDto>>(),
}));
vi.mock('../../../api/index.ts', () => ({ api: { patchDisplay } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-11-14T03:00:00.000Z';

const DISPLAY: DisplayDto = {
  id: ID(1),
  siteId: ID(900),
  name: 'Lobby',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: null,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: T,
  updatedAt: T,
};

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

afterEach(() => {
  patchDisplay.mockReset();
});

describe('CanvasTab: as a Viewer', () => {
  it('sends nothing on Enter in Width and offers no size presets', async () => {
    const screen = await render(
      <WithSession role="viewer">
        <ToastProvider>
          <PushContext value={PUSH}>
            {/* A form that differs from the screen: the form has no dirty check, so only the
                read-only guard stops it. */}
            <WithScreenDrafts
              display={{ ...DISPLAY, canvas: { width: 1280, height: 720 } }}
              readOnly
            >
              {(drafts) => <CanvasTab display={DISPLAY} form={drafts.canvas} />}
            </WithScreenDrafts>
          </PushContext>
        </ToastProvider>
      </WithSession>,
    );
    await expect.element(screen.getByText('Editors change the canvas.')).toBeVisible();
    const width = screen.getByTestId('screen-detail-canvas-width');
    await expect.element(width).toHaveAttribute('readonly');

    // Scoped to the field: `userEvent.keyboard` first finds the test frame by name, which can
    // still be the previous file's frame as it goes away ("Frame was detached").
    await userEvent.type(width, '{Enter}');
    // The handler itself refuses too, however the form gets submitted.
    (screen.getByTestId('screen-detail-canvas-form').element() as HTMLFormElement).requestSubmit();
    // Give a request that wrongly starts the time to be made. No state to wait on (TST-4): a
    // refused submit leaves the page as it was, and the write is the only trace of one that was not.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(patchDisplay).not.toHaveBeenCalled();

    expect(screen.getByRole('group', { name: 'Canvas size presets' }).elements()).toHaveLength(0);
    await expect.element(screen.getByTestId('screen-detail-canvas-save')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('screen-detail-canvas-fit')).toBeDisabled();
  });
});

describe('CanvasTab: as an Editor', () => {
  const renderEditor = (onChanged: (display: DisplayDto) => void, refresh: () => void) =>
    render(
      <WithSession role="editor">
        <ToastProvider>
          <PushContext value={{ ...PUSH, refresh }}>
            <WithScreenDrafts display={DISPLAY} readOnly={false} onChanged={onChanged}>
              {(drafts) => <CanvasTab display={DISPLAY} form={drafts.canvas} />}
            </WithScreenDrafts>
          </PushContext>
        </ToastProvider>
      </WithSession>,
    );

  it('removes both rectangle errors and their buttons when the rectangle is switched off', async () => {
    const screen = await renderEditor(vi.fn(), vi.fn());
    const toggle = screen.getByTestId('screen-detail-canvas-use-rect');
    const width = screen.getByTestId('screen-detail-canvas-rectWidth');
    const height = screen.getByTestId('screen-detail-canvas-rectHeight');
    await toggle.click();
    await width.fill('');
    await height.fill('');
    await screen.getByTestId('screen-detail-canvas-save').click();
    const summary = screen.getByRole('alert');
    await expect.element(summary).toMatchTextContent('2 fields need attention.');
    await expect.element(summary.getByRole('button', { name: /^Content width/ })).toBeVisible();
    await expect.element(summary.getByRole('button', { name: /^Content height/ })).toBeVisible();

    await toggle.click();
    await expect.element(summary).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(width).not.toHaveAttribute('aria-invalid');
    await expect.element(height).not.toHaveAttribute('aria-invalid');
    await expect.element(summary).not.toBeInTheDocument();
  });

  it('clears the field and bounds errors when Content width is edited', async () => {
    const screen = await renderEditor(vi.fn(), vi.fn());
    const rectWidth = screen.getByTestId('screen-detail-canvas-rectWidth');
    const save = screen.getByTestId('screen-detail-canvas-save');
    await screen.getByTestId('screen-detail-canvas-use-rect').click();
    await screen.getByTestId('screen-detail-canvas-rectHeight').fill('480');
    await rectWidth.fill('');
    await save.click();
    await expect.element(rectWidth).toHaveAttribute('aria-invalid', 'true');

    await rectWidth.fill('2000');
    await expect.element(rectWidth).not.toHaveAttribute('aria-invalid');
    await save.click();
    await expect.element(screen.getByRole('button', { name: /^Content rectangle:/ })).toBeVisible();

    await rectWidth.fill('400');
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
  });

  it('clears only the Width error when Width is edited', async () => {
    const screen = await renderEditor(vi.fn(), vi.fn());
    const width = screen.getByTestId('screen-detail-canvas-width');
    const height = screen.getByTestId('screen-detail-canvas-height');
    await width.fill('');
    await height.fill('');
    await screen.getByTestId('screen-detail-canvas-save').click();
    await expect.element(width).toHaveAttribute('aria-invalid', 'true');
    await expect.element(height).toHaveAttribute('aria-invalid', 'true');

    await width.fill('1920');
    await expect.element(width).not.toHaveAttribute('aria-invalid');
    await expect.element(height).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(screen.getByRole('alert'))
      .toMatchTextContent('One field needs attention.');
  });

  it('clears both width errors when the LED wall width changes', async () => {
    const screen = await renderEditor(vi.fn(), vi.fn());
    const width = screen.getByTestId('screen-detail-canvas-width');
    const rectWidth = screen.getByTestId('screen-detail-canvas-rectWidth');
    await screen.getByRole('button', { name: 'LED wall' }).click();
    await width.fill('');
    await screen.getByTestId('screen-detail-canvas-save').click();
    await expect.element(width).toHaveAttribute('aria-invalid', 'true');
    await expect.element(rectWidth).toHaveAttribute('aria-invalid', 'true');

    await width.fill('1280');
    await expect.element(width).not.toHaveAttribute('aria-invalid');
    await expect.element(rectWidth).not.toHaveAttribute('aria-invalid');
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
  });

  it('clears errors for the fields each preset sets', async () => {
    const screen = await renderEditor(vi.fn(), vi.fn());
    const width = screen.getByTestId('screen-detail-canvas-width');
    const height = screen.getByTestId('screen-detail-canvas-height');
    const rectWidth = screen.getByTestId('screen-detail-canvas-rectWidth');
    await screen.getByTestId('screen-detail-canvas-use-rect').click();
    await screen.getByTestId('screen-detail-canvas-rectHeight').fill('480');
    await width.fill('');
    await height.fill('');
    await screen.getByTestId('screen-detail-canvas-save').click();
    await expect.element(screen.getByRole('alert')).toMatchTextContent('3 fields need attention.');

    await screen.getByRole('button', { name: 'Landscape 1920 × 1080' }).click();
    await expect.element(width).not.toHaveAttribute('aria-invalid');
    await expect.element(height).not.toHaveAttribute('aria-invalid');
    await expect.element(rectWidth).toHaveAttribute('aria-invalid', 'true');
    await screen.getByRole('button', { name: 'LED wall' }).click();
    await expect.element(rectWidth).not.toHaveAttribute('aria-invalid');
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
  });

  it('clears a rectangle bounds error when the canvas size changes', async () => {
    const screen = await renderEditor(vi.fn(), vi.fn());
    await screen.getByTestId('screen-detail-canvas-use-rect').click();
    await screen.getByTestId('screen-detail-canvas-rectWidth').fill('2000');
    await screen.getByTestId('screen-detail-canvas-rectHeight').fill('480');
    await screen.getByTestId('screen-detail-canvas-save').click();
    await expect.element(screen.getByRole('button', { name: /^Content rectangle:/ })).toBeVisible();

    await screen.getByTestId('screen-detail-canvas-width').fill('2000');
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
  });

  // D24 (step 41b): an empty PATCH is never sent. With nothing typed, Enter does not even submit:
  // Save is the form's default button and, not offered (aria-disabled), it cancels the implicit
  // submission, as it did before 41b.
  it('offers no Save and sends nothing on Enter with nothing changed (D24)', async () => {
    const onChanged = vi.fn();
    const refresh = vi.fn();
    const screen = await renderEditor(onChanged, refresh);
    await expect
      .element(screen.getByTestId('screen-detail-canvas-save'))
      .toHaveAttribute('aria-disabled', 'true');
    await expect.element(screen.getByText('Unsaved changes')).not.toBeInTheDocument();

    await userEvent.type(screen.getByTestId('screen-detail-canvas-width'), '{Enter}');
    // Give a request that wrongly starts the time to be made. No state to wait on (TST-4): a
    // refused submit leaves the page as it was, and the write is the only trace of one that was not.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(patchDisplay).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  // The form is dirty by its text ("01920" is not "1920"), but its checks read the same canvas,
  // so patchOf finds no change and nothing is sent. Until 41b all four fields went and the answer
  // showed "Canvas saved"; the user sees the same now, without the request.
  it('sends no request for a value typed back to the stored one, and answers as a save did (D24)', async () => {
    const onChanged = vi.fn();
    const refresh = vi.fn();
    const screen = await renderEditor(onChanged, refresh);
    const width = screen.getByTestId('screen-detail-canvas-width');
    await width.fill('01920');
    await expect.element(screen.getByText('Unsaved changes')).toBeVisible();

    await screen.getByTestId('screen-detail-canvas-save').click();

    await expect
      .element(screen.getByRole('region', { name: 'Notifications' }).getByText(/^Canvas saved/))
      .toBeVisible();
    expect(patchDisplay).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledWith(DISPLAY);
    expect(refresh).toHaveBeenCalledTimes(1);
    await expect.element(screen.getByText(/The canvas was not saved/)).not.toBeInTheDocument();
    await expect.element(screen.getByText('Unsaved changes')).not.toBeInTheDocument();
    await expect.element(width).toHaveValue('1920');
  });

  // CMS-87: the LED wall preset keeps the typed size and covers it with the content rectangle,
  // which then follows the canvas size; the help text is shown while the set-up is in use.
  it('sets up an LED wall from the typed size and keeps the rectangle on the whole canvas', async () => {
    const onChanged = vi.fn();
    const refresh = vi.fn();
    const screen = await renderEditor(onChanged, refresh);
    const led = screen.getByTestId('screen-detail-canvas-preset-led-wall');
    await expect.element(led).toHaveAttribute('aria-pressed', 'false');
    await expect
      .element(screen.getByText(/The canvas is the wall's size in pixels/))
      .not.toBeInTheDocument();

    await screen.getByTestId('screen-detail-canvas-width').fill('2880');
    await led.click();

    await expect.element(led).toHaveAttribute('aria-pressed', 'true');
    await expect.element(screen.getByTestId('screen-detail-canvas-use-rect')).toBeChecked();
    await expect.element(screen.getByTestId('screen-detail-canvas-rectX')).toHaveValue('0');
    await expect.element(screen.getByTestId('screen-detail-canvas-rectY')).toHaveValue('0');
    await expect.element(screen.getByTestId('screen-detail-canvas-rectWidth')).toHaveValue('2880');
    await expect.element(screen.getByTestId('screen-detail-canvas-rectHeight')).toHaveValue('1080');
    await expect
      .element(screen.getByText(/Set the sending box's start to 0,0 in its own tool/))
      .toBeVisible();

    await screen.getByTestId('screen-detail-canvas-height').fill('960');
    await expect.element(screen.getByTestId('screen-detail-canvas-rectHeight')).toHaveValue('960');
    await expect.element(led).toHaveAttribute('aria-pressed', 'true');

    // A rectangle of its own ends the set-up; the canvas no longer moves it.
    await screen.getByTestId('screen-detail-canvas-rectX').fill('10');
    await expect.element(led).toHaveAttribute('aria-pressed', 'false');
    await screen.getByTestId('screen-detail-canvas-height').fill('1080');
    await expect.element(screen.getByTestId('screen-detail-canvas-rectHeight')).toHaveValue('960');
    expect(patchDisplay).not.toHaveBeenCalled();
  });
});
