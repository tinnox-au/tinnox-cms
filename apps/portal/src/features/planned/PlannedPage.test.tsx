import { expect, it, vi } from 'vitest';
import { apiClient } from '../../api/index.ts';
import { openPage } from '../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import '../../styles/index.css';

vi.mock(import('../../api/index.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    api: vi.mockObject(original.api),
    apiClient: vi.mockObject(original.apiClient),
  };
});

it('explains what Audio will hold and that it is unavailable', async () => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
  const screen = await openPage('/media/audio');
  await expect
    .element(screen.getByRole('heading', { name: 'Planned. Not available yet.', exact: true }))
    .toBeVisible();
  await expect
    .element(
      screen.getByText('Audio files will be uploaded and kept here, beside images and video.', {
        exact: true,
      }),
    )
    .toBeVisible();
});
