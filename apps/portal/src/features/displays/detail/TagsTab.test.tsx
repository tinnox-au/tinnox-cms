import type { DisplayDto, DisplayPatch, Role, TagDto } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { WithSession } from '../../../session/session.test-support.tsx';
import { ToastProvider } from '../../../ui/index.ts';
import { PushContext, type PushContextValue } from '../../push/PushContext.tsx';
import type { TagsResource } from '../../shared/index.ts';
import { WithScreenDrafts } from './screenDrafts.test-support.tsx';
import { TagsTab } from './TagsTab.tsx';

const { patchDisplay } = vi.hoisted(() => ({
  patchDisplay: vi.fn<(id: string, patch: DisplayPatch) => Promise<DisplayDto>>(),
}));
// Nothing here may reach the API: the tab saves through it and the checklist imports it.
vi.mock('../../../api/index.ts', () => ({ api: { patchDisplay } }));

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const LOBBY: TagDto = { id: ID(1), scope: 'display', name: 'Lobby', colour: 'teal', usageCount: 1 };
const FOYER: TagDto = { id: ID(2), scope: 'display', name: 'Foyer', colour: 'sky', usageCount: 0 };

const LEVEL: TagDto = {
  id: ID(3),
  scope: 'display',
  name: 'Level 1',
  colour: 'teal',
  usageCount: 0,
};

const TAGS: TagsResource = {
  scope: 'display',
  status: 'ready',
  tags: [LOBBY, FOYER, LEVEL],
  byId: new Map([
    [LOBBY.id, LOBBY],
    [FOYER.id, FOYER],
    [LEVEL.id, LEVEL],
  ]),
  error: null,
  refreshError: null,
  reload: () => undefined,
  added: () => undefined,
};

const T = '2026-11-14T03:00:00.000Z';

const DISPLAY: DisplayDto = {
  id: ID(10),
  siteId: ID(900),
  name: 'Lobby screen',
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
  tagIds: [LOBBY.id],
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

const tab = (role: Role, readOnly: boolean, tagIds: readonly string[]) => (
  <WithSession role={role}>
    <ToastProvider>
      <PushContext value={PUSH}>
        <WithScreenDrafts display={{ ...DISPLAY, tagIds: [...tagIds] }} readOnly={readOnly}>
          {(drafts) => <TagsTab tags={TAGS} form={drafts.tags} />}
        </WithScreenDrafts>
      </PushContext>
    </ToastProvider>
  </WithSession>
);

async function renderTab(role: Role, readOnly: boolean, tagIds: readonly string[] = [LOBBY.id]) {
  return render(tab(role, readOnly, tagIds));
}

describe('TagsTab: a role that cannot change the tags (FE-2, SCR-18)', () => {
  it("shows the screen's tags as a named list of chips, with no checklist, search or remove buttons", async () => {
    const screen = await renderTab('viewer', true);
    const chosen = screen.getByRole('list', { name: 'Chosen tags' });
    await expect.element(chosen).toBeVisible();
    await expect.element(chosen.getByText('Lobby')).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: 'Remove tag Lobby' }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole('combobox')).not.toBeInTheDocument();
    await expect
      .element(screen.getByTestId('screen-detail-tag-picker-checklist'))
      .not.toBeInTheDocument();
    // The tags the screen does not carry are not offered at all.
    await expect.element(screen.getByText('Foyer')).not.toBeInTheDocument();
    await expect.element(screen.getByText('Editors change this screen’s tags.')).toBeVisible();
  });

  it('says in words, inside the named group, that the screen has no tags', async () => {
    const screen = await renderTab('viewer', true, []);
    const group = screen.getByRole('group', { name: 'Tags of this screen' });
    await expect.element(group.getByText('No tags chosen.')).toBeVisible();
    await expect.element(screen.getByRole('list', { name: 'Chosen tags' })).not.toBeInTheDocument();
  });

  it('gives a role that may change them the checklist and the remove buttons', async () => {
    const screen = await renderTab('editor', false);
    await expect.element(screen.getByRole('button', { name: 'Remove tag Lobby' })).toBeVisible();
    await expect.element(screen.getByTestId('screen-detail-tag-picker-checklist')).toBeVisible();
  });
});

describe('TagsTab: two people change the tags of one screen', () => {
  /** The API's store, as PATCH /api/displays/:id changes it: a set replaces, a change adds and removes. */
  function serve(tagIds: readonly string[]): Set<string> {
    const stored = new Set(tagIds);
    patchDisplay.mockImplementation((_id, patch) => {
      if (patch.tagIds !== undefined) {
        stored.clear();
        for (const id of patch.tagIds) stored.add(id);
      }
      for (const id of patch.tagChanges?.remove ?? []) stored.delete(id);
      for (const id of patch.tagChanges?.add ?? []) stored.add(id);
      return Promise.resolve({ ...DISPLAY, tagIds: [...stored] });
    });
    return stored;
  }

  it('keeps what a colleague added and removed after this tab was opened', async () => {
    const screen = await renderTab('editor', false);
    // A colleague takes Lobby off and puts Foyer on; this tab still shows Lobby alone.
    const stored = serve([FOYER.id]);

    await screen.getByRole('option', { name: 'Level 1' }).click();
    await screen.getByTestId('screen-detail-tags-save').click();

    await expect.element(screen.getByText('2 tags saved for this screen')).toBeVisible();
    expect(stored).toEqual(new Set([FOYER.id, LEVEL.id]));
  });

  it('keeps a colleague’s tag that the page read while this person had unsaved changes', async () => {
    const screen = await renderTab('editor', false);
    const stored = serve([LOBBY.id, FOYER.id]);
    await screen.getByRole('option', { name: 'Level 1' }).click();
    // Another form's answer, or a re-read, brings Foyer: the draft was not edited from it.
    await screen.rerender(tab('editor', false, [LOBBY.id, FOYER.id]));
    await screen.getByTestId('screen-detail-tags-save').click();

    await expect.element(screen.getByText('3 tags saved for this screen')).toBeVisible();
    expect(stored).toEqual(new Set([LOBBY.id, FOYER.id, LEVEL.id]));
  });
});
