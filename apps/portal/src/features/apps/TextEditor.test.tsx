/**
 * The size, weight and alignment of a Text app in the app editor (CMS-200): what is saved, what an
 * app saved before them shows, a save made meanwhile, a viewer, and what the preview says when the
 * size chosen does not fit. The rules are in lib/apps.test.ts, the drawing in packages/app-render.
 */
import type { AppDto, AppPatch, Role, TextSettings } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type RenderResult } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { app } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor, WithSession } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { AppEditor } from './AppEditor.tsx';

const { listDisplays, getApp, patchApp } = vi.hoisted(() => ({
  listDisplays: vi.fn<() => Promise<[]>>(),
  getApp: vi.fn<(id: string) => Promise<AppDto>>(),
  patchApp: vi.fn<(from: AppDto, patch: Partial<AppPatch>) => Promise<AppDto>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { listDisplays, getApp, patchApp } }));
// The page frame needs the whole shell (the leave guard, the account menu); the test reads the body.
vi.mock('../../shell/EditorPage.tsx', () => ({
  EditorPage: (props: { readonly actions?: ReactNode; readonly children: ReactNode }) => (
    <main>
      {props.actions}
      {props.children}
    </main>
  ),
}));
vi.mock('../push/PushContext.tsx', () => ({ usePush: () => ({ refresh: vi.fn() }) }));

/** An app saved before the choices. */
const BEFORE: TextSettings = {
  heading: 'Lift closed',
  body: 'Use lift 3',
  textColour: '#ffffff',
  backgroundColour: '#000000',
};
const text = (settings: TextSettings): AppDto =>
  app(1, { name: 'Lift notice', content: { type: 'text', settings } });

/** `manifestV8`: the environment's MANIFEST_V8_ENABLED, as the session says it. */
async function open(settings: TextSettings, role: Role = 'editor', manifestV8 = true) {
  const initial = text(settings);
  listDisplays.mockResolvedValue([]);
  getApp.mockResolvedValue(initial);
  patchApp.mockImplementation((_from, patch) => Promise.resolve({ ...initial, ...patch }));
  const features = { ...sessionFor(role).features, manifestV8 };
  return render(
    <AuthenticatedProvider session={sessionFor(role, { features })}>
      <ToastProvider>
        <MemoryRouter>
          <AppEditor initial={initial} />
        </MemoryRouter>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}

const GROUPS = ['Text size', 'Weight', 'Alignment'] as const;
const option = (screen: RenderResult, group: string, name: string) =>
  screen.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
/** The option chosen in each of the three groups. */
const chosen = (screen: RenderResult) =>
  GROUPS.map(
    (group) =>
      screen
        .getByRole('radiogroup', { name: group })
        .element()
        .querySelector<HTMLInputElement>('input:checked')?.value,
  );
/** The "Preview on" choices. */
const previewed = (screen: RenderResult) =>
  [...screen.getByTestId('app-editor-preview-shape').element().querySelectorAll('option')].map(
    (shape) => shape.value,
  );
const drawn = (screen: RenderResult) => {
  const root = screen.getByTestId('app-preview').element().firstElementChild;
  if (root === null) throw new Error('no preview');
  return getComputedStyle(root);
};

afterEach(() => {
  vi.resetAllMocks();
});

describe('the look of a Text app in the app editor', () => {
  it('shows an app saved before the choices as Auto, Bold and Centre, with nothing to save', async () => {
    const screen = await open(BEFORE);
    expect(chosen(screen)).toEqual(['auto', 'bold', 'centre']);
    expect(previewed(screen)).toEqual([
      'landscape',
      'portrait',
      'square',
      'wide-strip',
      'tall-strip',
    ]);
    await expect.element(screen.getByTestId('app-editor-save')).toHaveAttribute('aria-disabled');
    expect([drawn(screen).fontWeight, drawn(screen).textAlign]).toEqual(['700', 'center']);
  });

  it('draws and saves the three choices with the rest of the settings', async () => {
    const screen = await open(BEFORE);
    await option(screen, 'Text size', 'Small').click();
    await option(screen, 'Weight', 'Normal').click();
    await option(screen, 'Alignment', 'Right').click();
    expect([drawn(screen).fontWeight, drawn(screen).textAlign]).toEqual(['400', 'right']);
    await screen.getByTestId('app-editor-save').click();

    await expect.poll(() => patchApp.mock.calls.length).toBe(1);
    expect(patchApp.mock.calls[0]?.[1]).toEqual({
      content: {
        type: 'text',
        settings: { ...BEFORE, textSize: 'small', textWeight: 'normal', textAlign: 'right' },
      },
    });
  });

  it('has nothing to save once the choices are put back', async () => {
    const screen = await open(BEFORE);
    await option(screen, 'Text size', 'Large').click();
    await option(screen, 'Alignment', 'Left').click();
    await expect
      .element(screen.getByTestId('app-editor-save'))
      .not.toHaveAttribute('aria-disabled');
    await option(screen, 'Text size', 'Auto').click();
    await option(screen, 'Alignment', 'Centre').click();
    await expect.element(screen.getByTestId('app-editor-save')).toHaveAttribute('aria-disabled');
  });

  it('D24: a save made meanwhile: the choice is refused, and the current version can be loaded', async () => {
    const screen = await open(BEFORE);
    const theirs = text({ ...BEFORE, heading: 'Lift open again', textAlign: 'left' });
    getApp.mockResolvedValue({ ...theirs, updatedAt: '2026-12-26T01:02:03.456Z' });
    patchApp.mockRejectedValue(
      new ApiRequestError({ status: 409, code: 'stale', message: 'Saved after.', fromApi: true }),
    );
    await option(screen, 'Text size', 'Large').click();
    await screen.getByTestId('app-editor-save').click();
    await expect
      .element(screen.getByText('This app was saved after the version you are editing'))
      .toBeVisible();
    expect(chosen(screen)).toEqual(['large', 'bold', 'centre']);

    await screen.getByRole('button', { name: 'Load the current version' }).click();
    await screen.getByTestId('stale-reload-dialog-confirm').click();
    await expect.element(screen.getByTestId('app-editor-heading')).toHaveValue('Lift open again');
    expect(chosen(screen)).toEqual(['auto', 'bold', 'left']);
  });

  it('offers no choice while they are switched off, and still edits the text', async () => {
    const screen = await open(BEFORE, 'editor', false);
    await expect.element(screen.getByTestId('app-editor-heading')).toBeVisible();
    expect(screen.getByRole('radiogroup').elements()).toEqual([]);
    // Nor the two strips, which came with them.
    expect(previewed(screen)).toEqual(['landscape', 'portrait', 'square']);
    await screen.getByTestId('app-editor-heading').fill('Lift open');
    await screen.getByTestId('app-editor-save').click();
    await expect.poll(() => patchApp.mock.calls.length).toBe(1);
    expect(patchApp.mock.calls[0]?.[1]).toEqual({
      content: { type: 'text', settings: { ...BEFORE, heading: 'Lift open' } },
    });
  });

  it('lets an app that has a choice lose it while they are switched off, and offers none after', async () => {
    const screen = await open({ ...BEFORE, textSize: 'large' }, 'editor', false);
    expect(chosen(screen)).toEqual(['large', 'bold', 'centre']);
    await option(screen, 'Text size', 'Auto').click();
    // Still there until it is saved, so that the choice can be put back.
    expect(chosen(screen)).toEqual(['auto', 'bold', 'centre']);
    await screen.getByTestId('app-editor-save').click();
    await expect.poll(() => patchApp.mock.calls.length).toBe(1);
    expect(patchApp.mock.calls[0]?.[1]).toEqual({ content: { type: 'text', settings: BEFORE } });
    await expect.poll(() => screen.getByRole('radiogroup').elements()).toEqual([]);
  });

  it('a viewer sees the choices and cannot change them', async () => {
    const screen = await open({ ...BEFORE, textSize: 'medium', textAlign: 'left' }, 'viewer');
    expect(chosen(screen)).toEqual(['medium', 'bold', 'left']);
    for (const group of GROUPS) {
      const options = screen
        .getByRole('radiogroup', { name: group })
        .element()
        .querySelectorAll('input');
      expect([...options].every((input) => input.disabled)).toBe(true);
    }
    await expect.element(screen.getByTestId('app-editor-save')).not.toBeInTheDocument();
  });

  it('says when the text is smaller than the size chosen, and only the warning when it is hard to read', async () => {
    const screen = await open({ ...BEFORE, textSize: 'large' });
    const reduced = screen.getByTestId('app-editor-size-fit');
    const overflow = screen.getByTestId('app-editor-overflow');
    await expect.element(reduced).not.toBeInTheDocument();

    await screen.getByTestId('app-editor-body').fill('Please use the other lifts. '.repeat(5));
    await expect
      .element(reduced)
      .toHaveTextContent(
        'The text does not fit at Large on this screen shape, so it is shown smaller. Choose a smaller size, shorten the text or preview another shape.',
      );
    await expect.element(overflow).not.toBeInTheDocument();

    await screen.getByTestId('app-editor-body').fill('a\n'.repeat(60));
    await expect.element(overflow).toBeVisible();
    await expect.element(reduced).not.toBeInTheDocument();

    // Automatic has no size to miss.
    await screen.getByTestId('app-editor-body').fill('Please use the other lifts. '.repeat(5));
    await expect.element(reduced).toBeVisible();
    await option(screen, 'Text size', 'Auto').click();
    await expect.element(reduced).not.toBeInTheDocument();
  });

  it('shows a size that fits a whole screen and not a strip, for a viewer too', async () => {
    const screen = await open({ ...BEFORE, textSize: 'large' }, 'viewer');
    const reduced = screen.getByTestId('app-editor-size-fit');
    await expect.element(reduced).not.toBeInTheDocument();
    await screen.getByTestId('app-editor-preview-shape').selectOptions('wide-strip');
    await expect
      .element(reduced)
      .toHaveTextContent(
        'The text does not fit at Large on this screen shape, so it is shown smaller. Preview another shape to compare.',
      );
    await screen.getByTestId('app-editor-preview-shape').selectOptions('portrait');
    await expect.element(reduced).not.toBeInTheDocument();
  });

  it('fills the frame of each shape at the size chosen, as without one', async () => {
    const screen = await open({ ...BEFORE, textSize: 'medium' });
    const preview = screen.getByTestId('app-preview');
    const frame = screen.getByTestId('app-editor-preview-content');
    const apart = () => {
      const [a, b] = [preview, frame].map((el) => el.element().getBoundingClientRect());
      if (a === undefined || b === undefined || b.width === 0) return Infinity;
      return Math.max(
        ...(['left', 'top', 'right', 'bottom'] as const).map((side) => Math.abs(a[side] - b[side])),
      );
    };
    for (const shape of ['wide-strip', 'tall-strip', 'landscape', 'portrait']) {
      await screen.getByTestId('app-editor-preview-shape').selectOptions(shape);
      await expect.poll(apart, { message: shape }).toBeLessThan(0.5);
    }
  });

  it('says when a word is split', async () => {
    const body = `https://example.com/${'a'.repeat(40)}`;
    const screen = await open({ ...BEFORE, heading: '', body, textSize: 'large' });
    await expect
      .element(screen.getByTestId('app-editor-size-fit'))
      .toMatchTextContent(/^A word does not fit on one line at Large on this screen shape/);
  });

  it('marks a choice the server refuses as invalid, with its reason', async () => {
    const screen = await open({ ...BEFORE, textSize: 'large' });
    patchApp.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The request is not valid.',
        fromApi: true,
        details: [{ path: 'content.settings.textSize', message: 'not switched on yet' }],
      }),
    );
    await option(screen, 'Text size', 'Small').click();
    await screen.getByTestId('app-editor-save').click();
    const size = screen.getByRole('radiogroup', { name: 'Text size' });
    await expect.element(size).toHaveAttribute('aria-invalid', 'true');
    await expect.element(size).toHaveAccessibleDescription(/not switched on yet/);
    await expect
      .element(screen.getByRole('radiogroup', { name: 'Weight' }))
      .not.toHaveAttribute('aria-invalid');
  });

  it('leads from a refused choice to the option chosen, not to the first', async () => {
    const screen = await open(BEFORE);
    patchApp.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The request is not valid.',
        fromApi: true,
        details: [{ path: 'content.settings.textAlign', message: 'not switched on yet' }],
      }),
    );
    await option(screen, 'Alignment', 'Right').click();
    await screen.getByTestId('app-editor-save').click();
    await screen
      .getByTestId('app-editor-error-summary')
      .getByRole('link', { name: 'Alignment' })
      .click();
    await expect.element(option(screen, 'Alignment', 'Right')).toHaveFocus();
  });

  it('speaks of the size chosen now only', async () => {
    const screen = await open({ ...BEFORE, body: 'Accommodation', textSize: 'large' });
    await screen.getByTestId('app-editor-preview-shape').selectOptions('portrait');
    const note = screen.getByTestId('app-editor-size-fit');
    await expect.element(note).toMatchTextContent(/does not fit at Large on this screen shape/);

    // Everything the note says from here on, the moments between two layouts included.
    const said: string[] = [];
    const observer = new MutationObserver(() => {
      said.push(note.query()?.textContent ?? '');
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    await option(screen, 'Text size', 'Small').click();
    await expect.element(note).not.toBeInTheDocument();
    observer.disconnect();
    expect(said.filter((text) => text.includes('Small'))).toEqual([]);
  });

  it('ties the hint to the size choice', async () => {
    const screen = await open(BEFORE);
    await expect
      .element(screen.getByRole('radiogroup', { name: 'Text size' }))
      .toHaveAccessibleDescription(/^Auto picks the size from the text\./);
  });

  it('offers the choices to a Text app only', async () => {
    const initial = app(1, {
      content: {
        type: 'ticker',
        settings: {
          text: 'Hello',
          speed: 'slow',
          textColour: '#ffffff',
          backgroundColour: '#000000',
        },
      },
    });
    listDisplays.mockResolvedValue([]);
    const screen = await render(
      <WithSession role="editor">
        <ToastProvider>
          <MemoryRouter>
            <AppEditor initial={initial} />
          </MemoryRouter>
        </ToastProvider>
      </WithSession>,
    );
    await expect.element(screen.getByRole('radiogroup', { name: 'Speed' })).toBeVisible();
    expect(previewed(screen)).toEqual(['landscape', 'portrait', 'square']);
    for (const group of GROUPS) {
      await expect.element(screen.getByRole('radiogroup', { name: group })).not.toBeInTheDocument();
    }
  });
});
