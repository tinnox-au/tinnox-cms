import type { MediaDto, Role } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { media } from '../../../lib/mediaLibrary.test-support.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import { MediaPendingView } from './MediaPendingView.tsx';

// Nothing here may reach the API; Delete imports it.
vi.mock('../../../api/index.ts', () => ({ api: {} }));
// The page frame needs the whole shell; the test reads the page body.
vi.mock('../../../shell/EditorPage.tsx', () => ({
  EditorPage: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const FAILED = media(1, 'video', {
  status: 'failed',
  errorCode: 'unsupported_codec',
  errorDetail: 'codec hevc',
}) as MediaDto & { readonly status: 'failed' };

function renderAs(role: Role, failed = FAILED) {
  return render(
    <WithSession role={role}>
      <ToastProvider>
        <PushContext value={PUSH}>
          <MemoryRouter>
            <MediaPendingView media={failed} />
          </MemoryRouter>
        </PushContext>
      </ToastProvider>
    </WithSession>,
  );
}

describe('MediaPendingView: a failed file', () => {
  it('tells a Viewer why it failed, but not to re-encode or upload it', async () => {
    const screen = await renderAs('viewer');
    const reason = screen.getByTestId('media-detail-failure');
    await expect
      .element(reason)
      .toMatchTextContent(/^The video codec is not supported\. unsupported_codec$/);
    const state = screen.getByTestId('media-detail-state').element().textContent ?? '';
    expect(state).not.toMatch(/re-?encode|upload/i);
  });

  it('tells an Editor what to do about it', async () => {
    const screen = await renderAs('editor');
    await expect
      .element(screen.getByTestId('media-detail-failure'))
      .toMatchTextContent(/Re-encode the video as H\.264 in an MP4 container\./);
  });

  it('asks only the Editor to upload again when the server could not check the file', async () => {
    const file = { ...FAILED, errorCode: 'inspection_unavailable', errorDetail: null } as const;
    const fact = 'It cannot be shown on a screen or added to a playlist.';
    const viewer = await renderAs('viewer', file);
    await expect.element(viewer.getByText(fact, { exact: true })).toBeVisible();
    await expect
      .element(viewer.getByTestId('media-detail-failure'))
      .toMatchTextContent(
        /^The server could not check this file when it was uploaded\. inspection_unavailable$/,
      );
    await viewer.unmount();

    const editor = await renderAs('editor', file);
    await expect
      .element(editor.getByTestId('media-detail-failure'))
      .toMatchTextContent(/Your file is not the problem\. Upload it again/);
    await expect
      .element(editor.getByText(`${fact} Upload it again, then delete this one.`, { exact: true }))
      .toBeVisible();
  });
});
