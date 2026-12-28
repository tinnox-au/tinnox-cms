import type { TagDto } from '@tinnox/contracts';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { TagPicker } from './TagPicker.tsx';
import type { TagsResource } from './useTags.ts';

// Nothing here may reach the API; the checklist imports it.
vi.mock('../../api/index.ts', () => ({ api: {} }));

const LOBBY: TagDto = {
  id: '00000000-0000-4000-8000-000000000001',
  scope: 'display',
  name: 'Lobby',
  colour: 'teal',
  usageCount: 1,
};

const TAGS: TagsResource = {
  scope: 'display',
  status: 'ready',
  tags: [LOBBY],
  byId: new Map([[LOBBY.id, LOBBY]]),
  error: null,
  refreshError: null,
  reload: () => undefined,
  added: () => undefined,
};

function WithOneTag({ collapsible }: { readonly collapsible: boolean }) {
  const [value, setValue] = useState<readonly string[]>([LOBBY.id]);
  return <TagPicker tags={TAGS} value={value} onChange={setValue} collapsible={collapsible} />;
}

describe('TagPicker: removing the last tag', () => {
  it('returns focus to the toggle when the list is closed', async () => {
    const screen = await render(<WithOneTag collapsible />);
    await screen.getByRole('button', { name: 'Remove tag Lobby' }).click();
    await expect.element(screen.getByRole('button', { name: 'Add or remove tags' })).toHaveFocus();
  });

  it('returns focus to the search field when the list is open', async () => {
    const screen = await render(<WithOneTag collapsible={false} />);
    await screen.getByRole('button', { name: 'Remove tag Lobby' }).click();
    await expect.element(screen.getByRole('combobox')).toHaveFocus();
  });
});

describe('TagPicker: read-only', () => {
  it('shows the chosen chips only, without the list, even when not collapsible (SCR-18)', async () => {
    const screen = await render(
      <TagPicker tags={TAGS} value={[LOBBY.id]} onChange={() => undefined} readOnly />,
    );
    await expect.element(screen.getByText('Lobby')).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: 'Remove tag Lobby' }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByTestId('shared-tag-picker-checklist')).not.toBeInTheDocument();
  });

  it('shows the list and the remove buttons to a role that may change the tags', async () => {
    const screen = await render(
      <TagPicker tags={TAGS} value={[LOBBY.id]} onChange={() => undefined} />,
    );
    await expect.element(screen.getByRole('button', { name: 'Remove tag Lobby' })).toBeVisible();
    await expect.element(screen.getByTestId('shared-tag-picker-checklist')).toBeVisible();
  });
});
