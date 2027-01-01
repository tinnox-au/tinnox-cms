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

it('marks both planned settings as unavailable', async () => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
  const screen = await openPage('/settings');
  for (const id of ['working-hours', 'api-tokens']) {
    const row = screen.getByTestId(`settings-row-${id}`);
    await expect
      .element(row.getByText('Planned. Not available yet.', { exact: true }))
      .toBeVisible();
  }
});
