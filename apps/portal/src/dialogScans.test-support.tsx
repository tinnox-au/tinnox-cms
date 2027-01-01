/**
 * The modals of the portal as the accessibility scan opens them (adoption plan step 40, FE-7 of
 * the review of 2026-11-29): one entry per source file that renders a modal, `Dialog`,
 * `ConfirmDialog` or `ModalSurface`, with the scans of the dialogs it holds. dialogs.a11y.test.tsx
 * makes the scans and fails a file that renders a modal and has no entry here, or renders more
 * dialogs than its entry scans. The e2e sweep
 * opens four of these dialogs in the full app (tests/e2e/11-accessibility.spec.ts); this table
 * opens each with fixture props, in its first state, so a screen reader's view of every dialog
 * is checked in the CI quality job.
 */
import {
  DEFAULT_LIMITS,
  type AlertRecipientDto,
  type AppDto,
  type AuditEventDto,
  type DeliveryStatusView,
  type DisplayDto,
  type FolderDto,
  type InviteDto,
  type LayoutDto,
  type MediaDto,
  type MemberDto,
  type PlaylistSummaryDto,
  type PushPlanResponse,
  type ScheduleSummaryDto,
  type TagDto,
} from '@tinnox/contracts';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { expect, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { ApiRequestError } from './api/client.ts';
import { api } from './api/index.ts';
import { AuditDetailDialog } from './features/audit/AuditDetailDialog.tsx';
import { CreateAppDialog } from './features/apps/CreateAppDialog.tsx';
import { DeleteAppDialog } from './features/apps/DeleteAppDialog.tsx';
import { DirectoryGrid } from './features/apps/DirectoryGrid.tsx';
import { DirectoryTableEditor } from './features/apps/DirectoryTableEditor.tsx';
import { CARLOW_HOUSE, SQUARE_A_TO_G } from './features/apps/directoryFixtures.ts';
import { AddWebPageDialog } from './features/webPages/AddWebPageDialog.tsx';
import { DeleteWebPageDialog } from './features/webPages/DeleteWebPageDialog.tsx';
import { EditWebPageDialog } from './features/webPages/EditWebPageDialog.tsx';
import { AddWayfindingAppDialog } from './features/wayfinding/AddWayfindingAppDialog.tsx';
import { CompareVersionDialog } from './features/wayfinding/CompareVersionDialog.tsx';
import { CreateLinkDialog } from './features/wayfinding/CreateLinkDialog.tsx';
import { CreateMapDialog } from './features/wayfinding/CreateMapDialog.tsx';
import { DeleteMapDialog } from './features/wayfinding/DeleteMapDialog.tsx';
import { DeleteWayfindingAppDialog } from './features/wayfinding/DeleteWayfindingAppDialog.tsx';
import { EditWayfindingAppDialog } from './features/wayfinding/EditWayfindingAppDialog.tsx';
import { ExportMapDialog } from './features/wayfinding/ExportMapDialog.tsx';
import { ImportMapDialog } from './features/wayfinding/ImportMapDialog.tsx';
import { LinkCodeDialog } from './features/wayfinding/LinkCodeDialog.tsx';
import { MapDetailsDialog } from './features/wayfinding/MapDetailsDialog.tsx';
import { PlaceListDialog } from './features/wayfinding/PlaceListDialog.tsx';
import { PublishMapDialog } from './features/wayfinding/PublishMapDialog.tsx';
import { AddClosureDialog } from './features/wayfinding/AddClosureDialog.tsx';
import { EndAllClosuresDialog } from './features/wayfinding/EndAllClosuresDialog.tsx';
import { EndClosureDialog } from './features/wayfinding/EndClosureDialog.tsx';
import { RoomDialog } from './features/wayfinding/RoomDialog.tsx';
import { RoomReturnsDialog } from './features/wayfinding/RoomReturnsDialog.tsx';
import { RevokeLinkDialog } from './features/wayfinding/RevokeLinkDialog.tsx';
import { StopDrawingDialog } from './features/wayfinding/StopDrawingDialog.tsx';
import { WithdrawMapDialog } from './features/wayfinding/WithdrawMapDialog.tsx';
import {
  inventedMap,
  inventedPreview,
  inventedHall,
  wayfindingClosure,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './features/wayfinding/wayfinding.test-support.ts';
import { useAskBeforeDiscard } from './features/wayfinding/useAskBeforeDiscard.tsx';
import { EndPairingDialog } from './features/displays/detail/ScreenDetail.tsx';
import { DeleteScreenDialog } from './features/displays/DeleteScreenDialog.tsx';
import { ClearEmergencyDialog } from './features/emergency/ClearEmergencyDialog.tsx';
import { summary } from './features/emergency/emergency.test-support.ts';
import { SendEmergencyDialog } from './features/emergency/SendEmergencyDialog.tsx';
import { DeleteScreensDialog } from './features/displays/list/DeleteScreensDialog.tsx';
import { RevokePlayerDialog } from './features/displays/list/ScreensList.tsx';
import { CreateLayoutDialog } from './features/layouts/CreateLayoutDialog.tsx';
import { DeleteLayoutDialog } from './features/layouts/DeleteLayoutDialog.tsx';
import { LayoutZoneFill } from './features/layouts/LayoutZoneFill.tsx';
import { useZoneFill } from './features/layouts/useZoneFill.ts';
import { useMediaDelete } from './features/media/detail/useMediaDelete.tsx';
import { AddMediaDialog } from './features/media/library/AddMediaDialog.tsx';
import { DeleteMediaDialog } from './features/media/library/DeleteMediaDialog.tsx';
import { DeleteFolderDialog, FolderNameDialog } from './features/media/library/FolderDialogs.tsx';
import { LeaveWhileUploadingDialog } from './features/media/library/MediaLibrary.tsx';
import { DocumentPagesDialog } from './features/playlists/editor/DocumentPagesDialog.tsx';
import { DiscardChangesDialog } from './features/playlists/editor/PlaylistEditor.tsx';
import { PlaylistPreviewDialog } from './features/playlists/editor/PlaylistPreviewDialog.tsx';
import { DeletePlaylistsDialog } from './features/playlists/list/DeletePlaylistsDialog.tsx';
import { NewPlaylistDialog } from './features/playlists/list/NewPlaylistDialog.tsx';
import { PushContext, type PushContextValue } from './features/push/PushContext.tsx';
import { PushDialog } from './features/push/PushDialog.tsx';
import { CreateScheduleDialog } from './features/schedules/CreateScheduleDialog.tsx';
import { DeleteScheduleDialog } from './features/schedules/DeleteScheduleDialog.tsx';
import { AddAlertAddressDialog } from './features/settings/AddAlertAddressDialog.tsx';
import { RemoveAddressDialog } from './features/settings/AlertsPage.tsx';
import { DialogSection } from './features/styleguide/ActionSections.tsx';
import { DeleteTagDialog } from './features/settings/DeleteTagDialog.tsx';
import { TagFormDialog } from './features/settings/TagFormDialog.tsx';
import { AssignToScreens } from './features/shared/AssignToScreens.tsx';
import { LayoutPickerDialog } from './features/shared/LayoutPickerDialog.tsx';
import { MoveToFolderDialog } from './features/shared/MoveToFolderDialog.tsx';
import { PlaylistPickerDialog } from './features/shared/PlaylistPickerDialog.tsx';
import { SchedulePickerDialog } from './features/shared/SchedulePickerDialog.tsx';
import { ScreenPickerDialog } from './features/shared/ScreenPickerDialog.tsx';
import { TagsDialog } from './features/shared/TagsDialog.tsx';
import { LeaveDialog } from './shell/LeaveDialog.tsx';
import type { FoldersResource } from './features/shared/useFolders.ts';
import type { TagsResource } from './features/shared/useTags.ts';
import { InviteDialog } from './features/users/InviteDialog.tsx';
import { NameDialog } from './features/users/NameDialog.tsx';
import { RoleDialog } from './features/users/RoleDialog.tsx';
import { CancelInviteDialog, RemoveDialog, SignOutDialog } from './features/users/UsersPage.tsx';
import type { AuditNames } from './lib/auditView.ts';
import { NO_APP_ERRORS } from './lib/apps.ts';
import { PARKED_CHOOSER_NOTE } from './lib/emergency.ts';
import { app, ID, media, wayfindingApp, webPage } from './lib/mediaLibrary.test-support.ts';
import { checkForEditing } from './lib/wayfinding.ts';
import { closureMapOf } from './lib/wayfindingClosures.ts';
import { documentWords } from './lib/writeFailure.ts';
import { WithSession } from './session/session.test-support.tsx';
import { Sidebar } from './shell/Sidebar.tsx';
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  TextInput,
  ToastProvider,
  WriteErrorNotice,
} from './ui/index.ts';

/** One dialog to scan, in its first state. */
export interface DialogScan {
  /**
   * Which dialog of the file this is, as the file writes it: the component that renders it, or
   * its test id. dialogs.a11y.test.tsx counts the modals each file renders and wants as many
   * different `dialog` values among its scans, each found in the file's text, so a second dialog
   * added to a file needs a scan of its own. Two scans of one dialog (new and edit) share it.
   */
  readonly dialog: string;
  /** The scan's name in tests/a11y-allowlist.json, as `component: <name> (light)` or `(dark)`. */
  readonly name: string;
  /** The dialog, open. */
  readonly element: () => ReactElement;
  /** Waits for what the scan should judge; the dialog itself when omitted. */
  readonly ready?: (screen: ScreenLocators) => Locator;
  /** Sets what the dialog reads from the API, before it renders. */
  readonly serve?: () => void;
  /**
   * Opens the dialog after the render, for one that a page or a hook opens and that cannot be
   * rendered open: what the person does to get there (press a button, choose a screen).
   */
  readonly act?: (screen: ScreenLocators) => Promise<void>;
}

/** What a scan's `ready` can query: the page the dialog is rendered in. */
export interface ScreenLocators {
  getByRole: (
    role: 'dialog' | 'button' | 'heading' | 'textbox' | 'list' | 'checkbox' | 'radio',
    options?: { name?: string | RegExp },
  ) => Locator;
  getByText: (text: string | RegExp) => Locator;
  getByTestId: (id: string) => Locator;
}

/**
 * The scans of one source file's dialogs: at least one for each dialog it renders. A dialog that
 * a page or a hook holds is rendered through the component it is written as (exported for this),
 * or opened by `act`; no dialog stands in for another.
 */
export interface DialogEntry {
  readonly scans: readonly [DialogScan, ...DialogScan[]];
}

/** A form's Cancel with something entered: what opens the discard question of the long forms. */
function DiscardQuestionHost() {
  const leaving = useAskBeforeDiscard({
    entered: true,
    onClose: () => undefined,
    lost: 'The Wayfinding app is not added, and what you entered in this window is lost.',
    testId: 'wayfinding-app-add-discard',
  });
  return (
    <>
      <Button onClick={leaving.requestClose}>Cancel</Button>
      {leaving.question}
    </>
  );
}

export const T = '2026-11-14T03:00:00.000Z';

/** The ready images a web page's fallback is chosen from (CMS-18). */
const WEB_PAGE_IMAGES = {
  status: 'ready',
  data: [media(1, 'image', { name: 'Closed for the day.png' })],
  refreshError: null,
  fetchedAt: 0,
} as const;
const noop = () => undefined;

/** The sites a wayfinding map's site is chosen from (CMS-116). */
const WAYFINDING_SITES = {
  status: 'ready',
  data: [{ id: ID(9), name: 'Head office', timezone: 'Australia/Melbourne' }],
  refreshError: null,
  fetchedAt: 0,
} as const;

/** The organisation's maps, one published: what a Wayfinding app's map is chosen from (CMS-117). */
const WAYFINDING_APP_MAPS = {
  status: 'ready',
  data: [wayfindingMap(1, { publishedVersionId: WID(201) })],
  refreshError: null,
  fetchedAt: 0,
} as const;
/** What the app dialogs read of the chosen map: its document and its links. */
function serveClosures(): void {
  vi.mocked(api.listWayfindingClosures).mockResolvedValue({ items: [], startRefs: [] });
}

const deleteMapDialog = () => (
  <Host>
    <DeleteMapDialog
      map={wayfindingMap(1, { activeLinkCount: 2 })}
      onClose={noop}
      onDeleted={noop}
      onReread={noop}
      rowFocus="opener"
    />
  </Host>
);

const closureDialog = () => (
  <Host>
    <AddClosureDialog
      map={wayfindingMap(1, { publishedVersionId: WID(201) })}
      choices={{
        status: 'ready',
        data: closureMapOf(inventedHall()),
        refreshError: null,
        fetchedAt: 0,
      }}
      closures={[wayfindingClosure(1, { connectorRefs: ['stairs'], pathRefs: ['west'] })]}
      zone="Australia/Sydney"
      zoneOfSite
      onClose={noop}
      onAdded={noop}
      onReread={noop}
    />
  </Host>
);

function serveWayfindingApp(): void {
  vi.mocked(api.getWayfindingVersionDocument).mockResolvedValue(inventedMap());
  vi.mocked(api.listWayfindingLinks).mockResolvedValue([
    wayfindingLink(1, { label: 'Main entrance sign' }),
  ]);
}

/** What a dialog that reads the push plan sees: no plan yet, and controls that do nothing. */
const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: noop,
  openDialog: noop,
  openPush: noop,
  refreshPending: noop,
};

/** The signed-in frame every dialog may need: a session, toasts, the push plan and a router. */
export function Host({ children }: { readonly children: ReactNode }) {
  return (
    <WithSession role="owner">
      <ToastProvider>
        <PushContext value={PUSH}>
          <MemoryRouter>{children}</MemoryRouter>
        </PushContext>
      </ToastProvider>
    </WithSession>
  );
}

/** The dialog that fills a zone of a layout, as the layout editor holds it: a button opens it. */
function ZoneFillOpener() {
  const fill = useZoneFill({
    layoutName: 'Foyer band',
    playlists: [],
    stored: [],
    playlistIds: [ID(1), ID(2)],
    contentOf: () => null,
    onUse: noop,
  });
  return (
    <>
      <Button
        onClick={() => {
          fill.open(0);
        }}
      >
        Choose media or apps
      </Button>
      <LayoutZoneFill fill={fill} label="Main zone" />
    </>
  );
}

/** The details page's delete, as the page holds it: a button that opens the hook's dialog. */
function MediaDeleteOpener() {
  const remove = useMediaDelete({ media: media(1, 'image'), usage: null });
  return (
    <>
      <Button onClick={remove.ask}>Delete</Button>
      {remove.dialog}
    </>
  );
}

export function display(n: number, change: Partial<DisplayDto> = {}): DisplayDto {
  return {
    id: ID(n),
    siteId: ID(9),
    name: `Screen ${String(n)}`,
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
    ...change,
  };
}

export function playlist(n: number): PlaylistSummaryDto {
  return {
    id: ID(n),
    name: `Playlist ${String(n)}`,
    description: null,
    itemCount: 2,
    totalDurationMs: 20_000,
    kinds: ['image'],
    previewMediaIds: [],
    previewFit: null,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

export function schedule(n: number): ScheduleSummaryDto {
  return {
    id: ID(n),
    name: `Schedule ${String(n)}`,
    description: null,
    defaultPlaylist: { id: ID(8), name: 'Lobby loop' },
    eventCount: 0,
    assignedDisplayCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

export function layout(n: number): LayoutDto {
  return {
    id: ID(n),
    name: `Layout ${String(n)}`,
    description: null,
    zones: [
      {
        playlist: { id: ID(8), name: 'Menu' },
        name: null,
        x: 0,
        y: 0,
        width: 10_000,
        height: 8500,
      },
      {
        playlist: { id: ID(9), name: 'Ticker' },
        name: null,
        x: 0,
        y: 8500,
        width: 10_000,
        height: 1500,
      },
    ],
    assignedDisplayCount: 0,
    scheduleCount: 0,
    createdAt: T,
    updatedAt: T,
  };
}

export function tag(n: number, name: string, usageCount = 0): TagDto {
  return { id: ID(n), scope: 'media', name, colour: 'teal', usageCount };
}

export const MEMBER = (n: number, displayName: string, role: MemberDto['role']): MemberDto => ({
  id: ID(n),
  displayName,
  role,
  firstSignedInAt: T,
  removedAt: null,
});

export const INVITE: InviteDto = {
  id: ID(30),
  name: 'Ivy Invited',
  email: 'ivy@example.com',
  role: 'editor',
  invitedBy: ID(1),
  createdAt: T,
  expiresAt: '2099-01-01T00:00:00.000Z',
};

const FOLDERS: FoldersResource = {
  status: 'ready',
  folders: [{ id: ID(40), name: 'Menus', itemCount: 3 } satisfies FolderDto],
  byId: new Map([[ID(40), { id: ID(40), name: 'Menus', itemCount: 3 }]]),
  error: null,
  refreshError: null,
  reload: noop,
  added: () => undefined,
};

const MEDIA_TAGS: TagsResource = {
  scope: 'media',
  status: 'ready',
  tags: [tag(50, 'Breakfast', 2), tag(51, 'Lunch')],
  byId: new Map([
    [ID(50), tag(50, 'Breakfast', 2)],
    [ID(51), tag(51, 'Lunch')],
  ]),
  error: null,
  refreshError: null,
  reload: noop,
  added: () => undefined,
};

export const PUSH_PLAN: PushPlanResponse = {
  items: [
    {
      display: { id: ID(1), name: 'Lobby' },
      playlist: { id: ID(8), name: 'Lobby loop' },
      schedule: null,
      layout: null,
      state: 'never_pushed',
      issues: [],
      lastPushedAt: null,
    },
    {
      display: { id: ID(2), name: 'Reception' },
      playlist: { id: ID(8), name: 'Lobby loop' },
      schedule: null,
      layout: null,
      state: 'up_to_date',
      issues: [],
      lastPushedAt: T,
    },
    {
      display: { id: ID(3), name: 'Foyer' },
      playlist: null,
      schedule: null,
      layout: null,
      state: 'nothing_assigned',
      issues: [],
      lastPushedAt: null,
    },
  ],
  pendingCount: 1,
};

/** Nine screens with changes waiting, enough for the push dialog to have a search. */
export const LONG_PUSH_PLAN: PushPlanResponse = {
  items: Array.from({ length: 9 }, (_, i) => ({
    display: { id: ID(i + 1), name: i === 0 ? 'Kiosk' : `Shop ${String(i)}` },
    playlist: { id: ID(8), name: 'Lobby loop' },
    schedule: null,
    layout: null,
    state: 'changes',
    issues: [],
    lastPushedAt: T,
  })),
  pendingCount: 9,
};

/**
 * The plan with a parked screen (docs/licence-parked-screens-design.md section 3.9): its own
 * "Parked" group beside a blocked one.
 */
export const PARKED_PUSH_PLAN: PushPlanResponse = {
  items: [
    ...PUSH_PLAN.items,
    {
      display: { id: ID(4), name: 'Café' },
      playlist: { id: ID(9), name: 'Café loop' },
      schedule: null,
      layout: null,
      state: 'blocked',
      issues: [{ path: 'playlist', code: 'playlist_empty', message: 'The playlist has no items.' }],
      lastPushedAt: null,
    },
    {
      display: { id: ID(5), name: 'Bar' },
      playlist: { id: ID(8), name: 'Lobby loop' },
      schedule: null,
      layout: null,
      state: 'blocked',
      issues: [{ path: 'playlist', code: 'screen_parked', message: 'This screen is parked.' }],
      lastPushedAt: T,
    },
  ],
  pendingCount: 1,
};

/** A status view of a paired screen that is parked (parked screens section 3.1). */
export function parkedStatus(displayId: string): DeliveryStatusView {
  return {
    displayId,
    paired: true,
    registrationId: ID(5),
    desired: null,
    downloaded: null,
    active: null,
    playerState: 'playing',
    staging: null,
    lastHeartbeatAt: T,
    stale: false,
    staleAfterSeconds: 120,
    errors: [],
    summary: 'nothing_published',
    parked: true,
    parkedFrom: null,
    holdFrom: null,
    playerSoftware: null,
    reportedSound: null,
    asOf: T,
  };
}

export const ALERT_RECIPIENT: AlertRecipientDto = {
  id: ID(70),
  email: 'ops@example.com',
  status: 'confirmed',
  createdAt: T,
};

export const AUDIT_EVENT: AuditEventDto = {
  id: '1001',
  occurredAt: T,
  actorType: 'operator',
  actorId: ID(1),
  action: 'display.update',
  objectType: 'display',
  objectId: ID(1),
  result: 'success',
  detail: { fields: ['name'] },
};

const NO_NAMES: AuditNames = {
  display: new Map([[ID(1), 'Lobby']]),
  media: null,
  playlist: null,
  tag: null,
  folder: null,
  app: null,
  schedule: null,
  layout: null,
  tagScopes: null,
  member: new Map([
    [ID(1), { id: ID(1), displayName: 'Olive Owner', removed: false, renamedAt: null }],
  ]),
};

/** What a picker of content for given screens takes to push it as well. */
const PICKER_PUSH = {
  label: 'Push to 3 screens',
  description: 'Each screen gets what you choose in place of what it has now.',
  onConfirm: noop,
};

/** Fetches the lists a picker reads, for the screens a scan shows. */
function serveLists(): void {
  vi.mocked(api.listDisplays).mockResolvedValue([
    display(1, { name: 'Lobby', assignedPlaylist: { id: ID(8), name: 'Lobby loop' } }),
    display(2, { name: 'Reception' }),
  ]);
  vi.mocked(api.listDisplayStatuses).mockResolvedValue([]);
  vi.mocked(api.listTags).mockResolvedValue([]);
  vi.mocked(api.getPushPlan).mockResolvedValue(PUSH_PLAN);
  vi.mocked(api.listPlaylists).mockResolvedValue([playlist(8), playlist(9)]);
  vi.mocked(api.listSchedules).mockResolvedValue([schedule(1), schedule(2)]);
  vi.mocked(api.listLayouts).mockResolvedValue([layout(1), layout(2)]);
}

const dialog = (screen: ScreenLocators, name: string | RegExp) =>
  screen.getByRole('dialog', { name });

/**
 * One entry per source file that renders `<Dialog>`, `<ConfirmDialog>` or `<ModalSurface>`,
 * keyed by its path from apps/portal/src, with a scan of each dialog it renders. A file missing
 * here, or with fewer dialogs scanned than it renders, fails dialogs.a11y.test.tsx; a dialog that
 * a page holds is exported as a component of its own, or opened by `act`.
 */
export const DIALOG_SCANS: Readonly<Record<string, DialogEntry>> = {
  // ---- the kit ----
  'ui/Dialog.tsx': {
    scans: [
      {
        dialog: 'Dialog',
        name: 'form dialog',
        element: () => (
          <Host>
            <Dialog
              open
              onClose={noop}
              title="Rename the screen"
              description="The name shows in lists and on the dashboard."
              footer={
                <>
                  <Button onClick={noop}>Cancel</Button>
                  <Button variant="primary" onClick={noop}>
                    Save name
                  </Button>
                </>
              }
            >
              <Field label="Name">
                {(control) => <TextInput {...control} value="Lobby" onChange={noop} />}
              </Field>
            </Dialog>
          </Host>
        ),
      },
    ],
  },
  'ui/ConfirmDialog.tsx': {
    scans: [
      {
        dialog: 'ConfirmDialog',
        name: 'confirm dialog',
        element: () => (
          <Host>
            <ConfirmDialog
              open
              returnFocus="opener"
              title="Revoke this player?"
              confirmLabel="Revoke player"
              tone="danger"
              onConfirm={noop}
              onCancel={noop}
            >
              <p>
                The player paired with “Lobby” will lose access immediately. To use it again it must
                be paired with a new code.
              </p>
              <Banner tone="danger" title="The player was not revoked">
                <p>The server did not answer. Try again.</p>
              </Banner>
            </ConfirmDialog>
          </Host>
        ),
      },
    ],
  },
  'ui/WriteErrorNotice.tsx': {
    scans: [
      {
        // The confirmation of "Load the current version" after a 409 stale (D24, step 41c).
        dialog: 'stale-reload-dialog',
        name: 'load the current version dialog',
        element: () => (
          <Host>
            <WriteErrorNotice
              failure={{
                kind: 'stale',
                error: new ApiRequestError({
                  status: 409,
                  code: 'stale',
                  message: 'This playlist was saved after the version this change was made on.',
                  fromApi: true,
                }),
              }}
              {...documentWords('The draft was not saved', 'playlist')}
              onReload={noop}
              onDismiss={noop}
            />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Load the current version' }).click();
        },
        ready: (screen) => dialog(screen, 'Load the current version?'),
      },
    ],
  },
  'shell/Sidebar.tsx': {
    scans: [
      {
        dialog: 'tx-drawer',
        name: 'navigation drawer',
        element: () => (
          <MemoryRouter>
            <Sidebar
              drawer
              open
              onClose={noop}
              collapsed={false}
              onToggleCollapsed={noop}
              onNavigate={noop}
            />
          </MemoryRouter>
        ),
        ready: (screen) => dialog(screen, 'Navigation'),
      },
    ],
  },

  // ---- settings ----
  'features/settings/AddAlertAddressDialog.tsx': {
    scans: [
      {
        dialog: 'AddAlertAddressDialog',
        name: 'add alert address dialog',
        element: () => (
          <Host>
            <AddAlertAddressDialog open onClose={noop} onSaved={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/settings/DeleteTagDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteTagDialog',
        name: 'delete tag dialog',
        element: () => (
          <Host>
            <DeleteTagDialog
              onReread={noop}
              tag={tag(50, 'Breakfast', 2)}
              onClose={noop}
              onDeleted={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/settings/TagFormDialog.tsx': {
    scans: [
      {
        dialog: 'TagFormDialog',
        name: 'new tag dialog',
        element: () => (
          <Host>
            <TagFormDialog
              onReread={noop}
              target={{ mode: 'create', scope: 'media' }}
              tags={[tag(50, 'Breakfast', 2)]}
              onClose={noop}
              onSaved={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'TagFormDialog',
        name: 'edit tag dialog',
        element: () => (
          <Host>
            <TagFormDialog
              onReread={noop}
              target={{ mode: 'edit', tag: tag(50, 'Breakfast', 2), focus: 'name' }}
              tags={[tag(50, 'Breakfast', 2)]}
              onClose={noop}
              onSaved={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/settings/AlertsPage.tsx': {
    scans: [
      {
        dialog: 'RemoveAddressDialog',
        name: 'remove alert address dialog',
        element: () => (
          <Host>
            <RemoveAddressDialog
              recipient={ALERT_RECIPIENT}
              order={[ALERT_RECIPIENT.id]}
              onClose={noop}
              onRemoved={noop}
            />
          </Host>
        ),
      },
    ],
  },

  // ---- playlists ----
  'features/playlists/list/NewPlaylistDialog.tsx': {
    scans: [
      {
        dialog: 'NewPlaylistDialog',
        name: 'new playlist dialog',
        element: () => (
          <Host>
            <NewPlaylistDialog onReread={noop} open onClose={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/playlists/list/DeletePlaylistsDialog.tsx': {
    scans: [
      {
        dialog: 'DeletePlaylistsDialog',
        name: 'delete playlists dialog',
        element: () => (
          <Host>
            <DeletePlaylistsDialog
              targets={[playlist(8), playlist(9)]}
              onClose={noop}
              onDeleted={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/shared/AssignToScreens.tsx': {
    scans: [
      {
        // The picker is ScreenPickerDialog's; this file's own dialog is the result after it.
        dialog: 'AssignToScreens',
        name: 'assign result dialog',
        serve: () => {
          serveLists();
          vi.mocked(api.patchDisplay).mockResolvedValue(display(2, { name: 'Reception' }));
        },
        element: () => (
          <Host>
            <AssignToScreens kind="playlist" item={playlist(8)} onClose={noop} onAssigned={noop} />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('checkbox', { name: /Reception/ }).click();
          await screen.getByRole('button', { name: 'Assign only' }).click();
        },
        ready: (screen) => dialog(screen, 'Playlist assigned'),
      },
    ],
  },
  'features/playlists/editor/PlaylistPreviewDialog.tsx': {
    scans: [
      {
        dialog: 'PlaylistPreviewDialog',
        name: 'playlist preview',
        serve: () => {
          serveLists();
          vi.mocked(api.listSites).mockResolvedValue([
            { id: ID(9), name: 'Lobby', timezone: 'Australia/Melbourne' },
          ]);
        },
        element: () => (
          <Host>
            <PlaylistPreviewDialog
              items={[{ key: 'clock', source: 'app', app: app(1), durationText: '60' }]}
              onClose={noop}
            />
          </Host>
        ),
        ready: (screen) => screen.getByRole('button', { name: /Pause|Play/ }),
      },
    ],
  },
  'features/playlists/editor/PlaylistEditor.tsx': {
    scans: [
      {
        dialog: 'DiscardChangesDialog',
        name: 'discard playlist changes dialog',
        element: () => (
          <Host>
            <DiscardChangesDialog open savedName="Lobby loop" onConfirm={noop} onCancel={noop} />
          </Host>
        ),
      },
      {
        // After a 409 stale, Discard loads the current version and its dialog says so (FE-4).
        dialog: 'DiscardChangesDialog',
        name: 'discard playlist changes dialog after a stale save',
        element: () => (
          <Host>
            <DiscardChangesDialog
              open
              stale
              savedName="Lobby loop"
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
    ],
  },

  // ---- screens ----
  'features/displays/DeleteScreenDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteScreenDialog',
        name: 'delete screen dialog',
        element: () => (
          <Host>
            <DeleteScreenDialog
              screen={{ id: ID(1), name: 'Lobby', paired: true }}
              onClose={noop}
              onDeleted={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/displays/list/DeleteScreensDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteScreensDialog',
        name: 'delete screens dialog',
        element: () => (
          <Host>
            <DeleteScreensDialog
              targets={[
                { id: ID(1), name: 'Lobby', paired: true },
                { id: ID(2), name: 'Reception', paired: false },
              ]}
              onClose={noop}
              onDeleted={noop}
              rowFocus={{
                mode: 'bulk',
                order: [ID(1), ID(2)],
                row: () => null,
                primary: () => null,
              }}
            />
          </Host>
        ),
      },
    ],
  },
  'features/displays/list/ScreensList.tsx': {
    scans: [
      {
        dialog: 'RevokePlayerDialog',
        name: 'revoke player dialog',
        element: () => (
          <Host>
            <RevokePlayerDialog
              open
              screenName="Lobby"
              busy={false}
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/displays/detail/ScreenDetail.tsx': {
    scans: [
      {
        dialog: 'EndPairingDialog',
        name: 'end pairing dialog (paired)',
        element: () => (
          <Host>
            <EndPairingDialog
              open
              paired
              screenName="Lobby"
              busy={false}
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'EndPairingDialog',
        name: 'end pairing dialog (codes only)',
        element: () => (
          <Host>
            <EndPairingDialog
              open
              paired={false}
              screenName="Lobby"
              busy={false}
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
    ],
  },

  // ---- shared pickers ----
  'features/emergency/SendEmergencyDialog.tsx': {
    scans: [
      {
        dialog: 'SendEmergencyDialog',
        name: 'send emergency message dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <SendEmergencyDialog open onClose={noop} onSent={noop} onReread={noop} />
          </Host>
        ),
        ready: (screen) => screen.getByText(/Every screen of the organisation: 2 now/),
      },
      {
        dialog: 'SendEmergencyDialog',
        name: 'send emergency message dialog, choosing screens',
        serve: () => {
          serveLists();
          vi.mocked(api.listTags).mockResolvedValue([]);
        },
        element: () => (
          <Host>
            <SendEmergencyDialog open onClose={noop} onSent={noop} onReread={noop} />
          </Host>
        ),
        act: async (screen) => {
          await expect.element(screen.getByText(/Every screen of the organisation/)).toBeVisible();
          // The segment's radio button covers its label, as on the role cards: press it as a
          // click on the element, which is what pressing the segment does.
          const radio = screen
            .getByText('Choose screens')
            .element()
            .closest('label')
            ?.querySelector('input');
          if (radio instanceof HTMLElement) radio.click();
        },
        ready: (screen) => screen.getByText('Reception'),
      },
      {
        dialog: 'SendEmergencyDialog',
        name: 'send emergency message dialog, confirmation',
        serve: serveLists,
        element: () => (
          <Host>
            <SendEmergencyDialog open onClose={noop} onSent={noop} onReread={noop} />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByText(/Every screen of the organisation: 2 now/).click();
          await screen.getByRole('textbox', { name: /^Heading/ }).fill('Evacuate the building');
          await screen.getByRole('button', { name: 'Review' }).click();
        },
        ready: (screen) => screen.getByRole('button', { name: 'Show on 2 screens' }),
      },
      {
        // A message to a parked screen (shared decision 5; parked screens section 3.12): the
        // licence's limit over the form, its refusal at Review, and the chooser's caption.
        dialog: 'SendEmergencyDialog',
        name: 'send emergency message dialog, limited by the licence',
        serve: () => {
          serveLists();
          vi.mocked(api.listTags).mockResolvedValue([]);
          vi.mocked(api.listDisplayStatuses).mockResolvedValue([parkedStatus(ID(1))]);
        },
        element: () => (
          <Host>
            <SendEmergencyDialog open onClose={noop} onSent={noop} onReread={noop} />
          </Host>
        ),
        act: async (screen) => {
          await expect.element(screen.getByTestId('emergency-send-limit')).toBeVisible();
          // Ticking the parked screen in the chooser keeps the limit, with the refusal under it.
          const radio = screen
            .getByText('Choose screens')
            .element()
            .closest('label')
            ?.querySelector('input');
          if (radio instanceof HTMLElement) radio.click();
          await expect.element(screen.getByText(PARKED_CHOOSER_NOTE)).toBeVisible();
          await screen.getByRole('checkbox', { name: /Lobby/ }).click();
          await screen.getByRole('textbox', { name: /^Heading/ }).fill('Evacuate the building');
          // Longer than a parked screen takes: Review refuses it.
          await screen.getByTestId('emergency-send-duration').selectOptions('240');
          await screen.getByRole('button', { name: 'Review' }).click();
        },
        ready: (screen) => screen.getByTestId('emergency-send-limit').getByRole('alert'),
      },
    ],
  },
  'features/emergency/ClearEmergencyDialog.tsx': {
    scans: [
      {
        dialog: 'ClearEmergencyDialog',
        name: 'clear emergency message dialog',
        element: () => (
          <Host>
            <ClearEmergencyDialog
              message={summary()}
              onClose={noop}
              onCleared={noop}
              returnFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/shared/ScreenPickerDialog.tsx': {
    scans: [
      {
        dialog: 'ScreenPickerDialog',
        name: 'screen picker dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <ScreenPickerDialog open multiple onClose={noop} onConfirm={noop} />
          </Host>
        ),
        ready: (screen) => screen.getByText('Reception'),
      },
      {
        dialog: 'ScreenPickerDialog',
        name: 'screen picker dialog, to push a playlist',
        serve: serveLists,
        element: () => (
          <Host>
            <AssignToScreens kind="playlist" item={playlist(8)} onClose={noop} onAssigned={noop} />
          </Host>
        ),
        ready: (screen) => screen.getByText('Has this playlist, not pushed yet'),
      },
      {
        dialog: 'ScreenPickerDialog',
        name: 'screen picker dialog, ticked screens outside the search',
        serve: serveLists,
        element: () => (
          <Host>
            <ScreenPickerDialog open multiple onClose={noop} onConfirm={noop} />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('checkbox', { name: 'All screens' }).click();
          await screen.getByTestId('shared-screen-picker-search').fill('zzzz');
        },
        ready: (screen) => screen.getByText(/^Outside this search/),
      },
    ],
  },
  'features/shared/PlaylistPickerDialog.tsx': {
    scans: [
      {
        dialog: 'PlaylistPickerDialog',
        name: 'playlist picker dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <PlaylistPickerDialog open onClose={noop} onConfirm={noop} currentId={null} allowNone />
          </Host>
        ),
        ready: (screen) => screen.getByText('Playlist 9'),
      },
      {
        dialog: 'PlaylistPickerDialog',
        name: 'playlist picker dialog, to push',
        serve: serveLists,
        element: () => (
          <Host>
            <PlaylistPickerDialog open onClose={noop} onConfirm={noop} push={PICKER_PUSH} />
          </Host>
        ),
        ready: (screen) => screen.getByText('Playlist 9'),
      },
    ],
  },
  'features/shared/LibraryPickerDialog.tsx': {
    scans: [
      {
        dialog: 'LibraryPickerDialog',
        name: 'schedule picker dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <SchedulePickerDialog open onClose={noop} onConfirm={noop} />
          </Host>
        ),
        ready: (screen) => screen.getByText('Schedule 2'),
      },
      {
        dialog: 'LibraryPickerDialog',
        name: 'schedule picker dialog, to push',
        serve: serveLists,
        element: () => (
          <Host>
            <SchedulePickerDialog open onClose={noop} onConfirm={noop} push={PICKER_PUSH} />
          </Host>
        ),
        ready: (screen) => screen.getByText('Schedule 2'),
      },
      {
        dialog: 'LibraryPickerDialog',
        name: 'layout picker dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <LayoutPickerDialog open onClose={noop} onConfirm={noop} />
          </Host>
        ),
        ready: (screen) => screen.getByText('Layout 2'),
      },
    ],
  },
  'features/shared/TagsDialog.tsx': {
    scans: [
      {
        dialog: 'TagsDialog',
        name: 'tags dialog',
        element: () => (
          <Host>
            <TagsDialog
              open
              onClose={noop}
              items={[{ id: ID(60), name: 'file-1.png', tagIds: [ID(50)] }]}
              tags={MEDIA_TAGS}
              allowCreate
            />
          </Host>
        ),
        ready: (screen) => screen.getByText('Breakfast'),
      },
    ],
  },
  'features/shared/MoveToFolderDialog.tsx': {
    scans: [
      {
        dialog: 'MoveToFolderDialog',
        name: 'move to folder dialog',
        element: () => (
          <Host>
            <MoveToFolderDialog
              open
              onClose={noop}
              items={[{ id: ID(60), name: 'file-1.png', folderId: null }]}
              folders={FOLDERS}
              allowCreate
            />
          </Host>
        ),
        ready: (screen) => screen.getByText('Menus'),
      },
    ],
  },
  'shell/LeaveDialog.tsx': {
    scans: [
      {
        dialog: 'LeaveDialog',
        name: 'leave without saving dialog',
        element: () => (
          <Host>
            <LeaveDialog
              open
              objectName="Lobby loop"
              saving={false}
              signingOut={false}
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
    ],
  },

  // ---- schedules, layouts, apps ----
  'features/schedules/CreateScheduleDialog.tsx': {
    scans: [
      {
        dialog: 'CreateScheduleDialog',
        name: 'create schedule dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <CreateScheduleDialog onReread={noop} open onClose={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/schedules/DeleteScheduleDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteScheduleDialog',
        name: 'delete schedule dialog',
        element: () => (
          <Host>
            <DeleteScheduleDialog
              onReread={noop}
              schedule={{ id: ID(1), name: 'Schedule 1' }}
              onClose={noop}
              onDeleted={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/layouts/CreateLayoutDialog.tsx': {
    scans: [
      {
        dialog: 'CreateLayoutDialog',
        name: 'create layout dialog',
        serve: serveLists,
        element: () => (
          <Host>
            <CreateLayoutDialog onReread={noop} open onClose={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/layouts/LayoutZoneFill.tsx': {
    scans: [
      {
        dialog: 'LayoutZoneFill',
        name: 'media or apps for a zone dialog',
        serve: () => {
          vi.mocked(api.listMedia).mockResolvedValue({
            items: [media(1, 'image'), media(2, 'video')],
            storage: { usedBytes: 0, limitBytes: 1_000_000 },
          });
          vi.mocked(api.listApps).mockResolvedValue([app(3)]);
          vi.mocked(api.listTags).mockResolvedValue([]);
          vi.mocked(api.listFolders).mockResolvedValue([]);
        },
        element: () => (
          <Host>
            <ZoneFillOpener />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Choose media or apps' }).click();
          await screen.getByRole('button', { name: /^Add Clock 3/ }).click();
        },
        ready: (screen) => screen.getByText('1 item: Clock 3'),
      },
    ],
  },
  'features/layouts/DeleteLayoutDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteLayoutDialog',
        name: 'delete layout dialog',
        element: () => (
          <Host>
            <DeleteLayoutDialog
              onReread={noop}
              layout={{ id: ID(1), name: 'Layout 1', assignedDisplayCount: 0, scheduleCount: 0 }}
              onClose={noop}
              onDeleted={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
      {
        dialog: 'DeleteLayoutDialog',
        name: 'delete layout dialog, on a screen',
        element: () => (
          <Host>
            <DeleteLayoutDialog
              onReread={noop}
              layout={{ id: ID(1), name: 'Layout 1', assignedDisplayCount: 2, scheduleCount: 0 }}
              screens={[{ id: ID(2), name: 'Lobby' }]}
              onClose={noop}
              onDeleted={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
      {
        dialog: 'DeleteLayoutDialog',
        name: 'delete layout dialog, in a schedule',
        element: () => (
          <Host>
            <DeleteLayoutDialog
              onReread={noop}
              layout={{ id: ID(1), name: 'Layout 1', assignedDisplayCount: 0, scheduleCount: 2 }}
              onClose={noop}
              onDeleted={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/apps/CreateAppDialog.tsx': {
    scans: [
      {
        dialog: 'CreateAppDialog',
        name: 'create app dialog',
        element: () => (
          <Host>
            <CreateAppDialog onReread={noop} open onClose={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/apps/DeleteAppDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteAppDialog',
        name: 'delete app dialog',
        element: () => (
          <Host>
            <DeleteAppDialog
              onReread={noop}
              app={app(1) satisfies AppDto}
              onClose={noop}
              onDeleted={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },

  'features/apps/DirectoryGrid.tsx': {
    scans: [
      {
        dialog: 'directory-column-confirm',
        name: 'directory column dialog, remove',
        element: () => (
          <Host>
            <DirectoryGrid
              value={{
                columns: SQUARE_A_TO_G.columns,
                rows: SQUARE_A_TO_G.rows,
                sort: SQUARE_A_TO_G.sort,
              }}
              onChange={noop}
            />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByTestId('directory-column-1-remove').click();
        },
        ready: (screen) => dialog(screen, /^Remove /),
      },
      {
        dialog: 'directory-column-confirm',
        name: 'directory column dialog, change kind',
        element: () => (
          <Host>
            <DirectoryGrid
              value={{
                columns: SQUARE_A_TO_G.columns,
                rows: SQUARE_A_TO_G.rows,
                sort: SQUARE_A_TO_G.sort,
              }}
              onChange={noop}
            />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByTestId('directory-column-0-kind').selectOptions('text');
        },
        ready: (screen) => dialog(screen, /^Change /),
      },
    ],
  },
  'features/apps/DirectoryTableEditor.tsx': {
    scans: [
      {
        dialog: 'directory-import-dialog',
        name: 'directory import dialog',
        element: () => (
          <Host>
            <DirectoryTableEditor
              settings={CARLOW_HOUSE}
              errors={NO_APP_ERRORS}
              onChange={noop}
              locked={false}
              readOnly={false}
            />
          </Host>
        ),
        // Rows pasted from a spreadsheet into a cell: the summary comes before anything changes.
        act: async (screen) => {
          const cell = screen.getByTestId('directory-row-0-cell-1').element();
          const data = new DataTransfer();
          data.setData('text/plain', '3\tCedar Cafe\r\n4\tDelta Design\r\n');
          cell.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
          );
        },
        ready: (screen) => dialog(screen, 'Apply the pasted rows?'),
      },
    ],
  },

  // ---- web pages (CMS-18) ----
  'features/webPages/AddWebPageDialog.tsx': {
    scans: [
      {
        dialog: 'AddWebPageDialog',
        name: 'add web page dialog',
        element: () => (
          <Host>
            <AddWebPageDialog
              open
              images={WEB_PAGE_IMAGES}
              onClose={noop}
              onAdded={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/webPages/EditWebPageDialog.tsx': {
    scans: [
      {
        dialog: 'EditWebPageDialog',
        name: 'edit web page dialog',
        element: () => (
          <Host>
            <EditWebPageDialog
              page={webPage(5, { fallbackMediaId: ID(1) })}
              images={WEB_PAGE_IMAGES}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/webPages/DeleteWebPageDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteWebPageDialog',
        name: 'delete web page dialog',
        element: () => (
          <Host>
            <DeleteWebPageDialog
              page={webPage(5)}
              onClose={noop}
              onDeleted={noop}
              onReread={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },

  // ---- wayfinding maps (CMS-116) ----
  'features/wayfinding/CreateMapDialog.tsx': {
    scans: [
      {
        dialog: 'CreateMapDialog',
        name: 'create wayfinding map dialog',
        element: () => (
          <Host>
            <CreateMapDialog open sites={WAYFINDING_SITES} onClose={noop} onReread={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/AddWayfindingAppDialog.tsx': {
    scans: [
      {
        dialog: 'AddWayfindingAppDialog',
        name: 'add wayfinding app dialog',
        serve: serveWayfindingApp,
        element: () => (
          <Host>
            <AddWayfindingAppDialog
              open
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={noop}
              onClose={noop}
              onAdded={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'AddWayfindingAppDialog',
        name: 'add wayfinding app dialog, with the preview drawn',
        serve: serveWayfindingApp,
        element: () => (
          <Host>
            <AddWayfindingAppDialog
              open
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={noop}
              onClose={noop}
              onAdded={noop}
              onReread={noop}
            />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByTestId('wayfinding-app-map').selectOptions(WID(101));
          await expect.element(screen.getByTestId('wayfinding-app-place')).not.toBeDisabled();
          await screen.getByTestId('wayfinding-app-place').selectOptions('kiosk');
        },
        ready: (screen) => screen.getByTestId('wayfinding-screen-preview'),
      },
    ],
  },
  'features/wayfinding/RoomReturnsDialog.tsx': {
    scans: [
      {
        // PlaceEditor.test.tsx holds what it asks about, and what each answer does.
        dialog: 'RoomReturnsDialog',
        name: 'wayfinding room returns question',
        element: () => (
          <Host>
            <RoomReturnsDialog
              open
              rooms={[
                {
                  place: 'collection',
                  renames: false,
                  name: 'Key cupboard',
                  message:
                    'Visitors would also see the room “Key cupboard” (Ground), which “Collection” stands in.',
                },
              ]}
              cancel={{
                label: 'Cancel showing',
                words: 'If you cancel, this change is not made.',
              }}
              returnFocus="opener"
              onClearNames={noop}
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/RoomDialog.tsx': {
    scans: [
      {
        dialog: 'RoomDialog',
        name: 'wayfinding room dialog',
        element: () => (
          <Host>
            <RoomDialog
              open
              title="Change room Key cupboard"
              room={{ name: 'Key cupboard', audience: 'hidden' }}
              onApply={noop}
              onClose={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/StopDrawingDialog.tsx': {
    scans: [
      {
        dialog: 'ConfirmDialog',
        name: 'wayfinding stop drawing question',
        element: () => (
          <Host>
            <StopDrawingDialog
              does="stop drawing"
              name="New room"
              onConfirm={noop}
              onCancel={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/useAskBeforeDiscard.tsx': {
    scans: [
      {
        // The question a long form asks before it closes: here by itself, since a scan judges
        // one open dialog; WayfindingApps.test.tsx holds it over the Add and Edit forms.
        dialog: 'ConfirmDialog',
        name: 'wayfinding discard question',
        element: () => (
          <Host>
            <DiscardQuestionHost />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Cancel' }).click();
        },
        ready: (screen) => dialog(screen, 'Discard what you entered?'),
      },
    ],
  },
  'features/wayfinding/EditWayfindingAppDialog.tsx': {
    scans: [
      {
        dialog: 'EditWayfindingAppDialog',
        name: 'edit wayfinding app dialog, with touch on, no link and a small panel',
        serve: serveWayfindingApp,
        element: () => (
          <Host>
            <EditWayfindingAppDialog
              app={wayfindingApp(5, {
                mapId: WID(101),
                hereRef: 'kiosk',
                touch: { idleSeconds: 60, panelDiagonalMm: 483, panelLowerEdgeMm: null },
              })}
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={noop}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
        ready: (screen) => screen.getByTestId('wayfinding-app-panel-note'),
      },
      {
        dialog: 'EditWayfindingAppDialog',
        name: 'edit wayfinding app dialog',
        serve: serveWayfindingApp,
        element: () => (
          <Host>
            <EditWayfindingAppDialog
              app={wayfindingApp(5, { mapId: WID(101), hereRef: 'kiosk' })}
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={noop}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
        ready: (screen) => screen.getByTestId('wayfinding-screen-preview'),
      },
      {
        dialog: 'EditWayfindingAppDialog',
        name: 'edit wayfinding app dialog, the map no longer published',
        element: () => (
          <Host>
            <EditWayfindingAppDialog
              app={wayfindingApp(5, { mapId: WID(102), hereRef: 'kiosk' })}
              maps={WAYFINDING_APP_MAPS}
              onRereadMaps={noop}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
        ready: (screen) => screen.getByTestId('wayfinding-app-map-gone'),
      },
    ],
  },
  'features/wayfinding/DeleteWayfindingAppDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteWayfindingAppDialog',
        name: 'delete wayfinding app dialog',
        element: () => (
          <Host>
            <DeleteWayfindingAppDialog
              app={wayfindingApp(5)}
              onClose={noop}
              onDeleted={noop}
              onReread={noop}
              rowFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/MapDetailsDialog.tsx': {
    scans: [
      {
        dialog: 'MapDetailsDialog',
        name: 'wayfinding map details dialog',
        element: () => (
          <Host>
            <MapDetailsDialog
              map={wayfindingMap(1)}
              titleEditable
              sites={WAYFINDING_SITES}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'MapDetailsDialog',
        name: 'wayfinding map details dialog, public title read-only',
        element: () => (
          <Host>
            <MapDetailsDialog
              map={wayfindingMap(1)}
              titleEditable={false}
              sites={WAYFINDING_SITES}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/ImportMapDialog.tsx': {
    scans: [
      {
        dialog: 'ImportMapDialog',
        name: 'wayfinding import dialog',
        element: () => (
          <Host>
            <ImportMapDialog
              map={wayfindingMap(1)}
              onClose={noop}
              onImported={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'ImportMapDialog',
        name: 'wayfinding import dialog, faults listed',
        element: () => (
          <Host>
            <ImportMapDialog
              map={wayfindingMap(1)}
              onClose={noop}
              onImported={noop}
              onReread={noop}
            />
          </Host>
        ),
        act: async () => {
          const map = inventedMap();
          // A place far from every path, which the checker refuses.
          const places = map['places'] as { features: { geometry: { coordinates: number[] } }[] };
          const kiosk = places.features[1];
          if (kiosk !== undefined) kiosk.geometry.coordinates = [135.0009, -29.9996];
          const input = document.querySelector('[data-testid="wayfinding-import-file"]');
          if (!(input instanceof HTMLInputElement)) throw new Error('no file input');
          await userEvent.upload(
            input,
            new File([JSON.stringify(map)], 'yard.json', { type: 'application/json' }),
          );
        },
        ready: (screen) => screen.getByText(/Fix these faults in the map/),
      },
    ],
  },
  'features/wayfinding/PlaceListDialog.tsx': {
    scans: [
      {
        dialog: 'PlaceListDialog',
        name: 'wayfinding place list dialog',
        element: () => (
          <Host>
            <PlaceListDialog
              map={wayfindingMap(1)}
              base={{ checked: checkForEditing(inventedMap()).checked, versionsSeen: 1 }}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'PlaceListDialog',
        name: 'wayfinding place list dialog, rows listed',
        element: () => (
          <Host>
            <PlaceListDialog
              map={wayfindingMap(1)}
              base={{ checked: checkForEditing(inventedMap()).checked, versionsSeen: 1 }}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
        act: async () => {
          const input = document.querySelector('[data-testid="wayfinding-place-list-file"]');
          if (!(input instanceof HTMLInputElement)) throw new Error('no file input');
          await userEvent.upload(
            input,
            new File(['Reference,Name,Phone\nkiosk,Welcome desk,\nnowhere,Lost room,\n'], 'a.csv', {
              type: 'text/csv',
            }),
          );
        },
        ready: (screen) => screen.getByText('New name: Welcome desk'),
      },
      {
        dialog: 'PlaceListDialog',
        name: 'wayfinding place list dialog, reference removed since download',
        element: () => {
          const { map } = checkForEditing(inventedMap()).checked;
          const features = map.places.features.filter(
            ({ properties }) => properties.ref !== 'kiosk',
          );
          const { checked } = checkForEditing({ ...map, places: { ...map.places, features } });
          return (
            <Host>
              <PlaceListDialog
                map={wayfindingMap(1)}
                base={{ checked, versionsSeen: 2 }}
                onClose={noop}
                onSaved={noop}
                onReread={noop}
              />
            </Host>
          );
        },
        act: async (screen) => {
          await screen
            .getByTestId('wayfinding-place-list-paste')
            .fill('Reference,Name\nkiosk,Welcome desk\nfront-gate,North gate');
          await screen.getByRole('radio', { name: 'Left out (1)' }).click();
        },
        ready: (screen) => screen.getByText('The map has no place with the reference “kiosk”.'),
      },
      ...['new places', 'position refused'].map((state): DialogScan => ({
        dialog: 'PlaceListDialog',
        name: `wayfinding place list dialog, ${state}`,
        element: () => (
          <Host>
            <PlaceListDialog
              map={wayfindingMap(1)}
              base={{ checked: checkForEditing(inventedMap()).checked, versionsSeen: 1 }}
              onClose={noop}
              onSaved={noop}
              onReread={noop}
            />
          </Host>
        ),
        act: async (screen) => {
          await screen
            .getByTestId('wayfinding-place-list-paste')
            .fill(
              [
                'Reference,Name,Use,Lat,Lon',
                ',Studio,room,-30.0000,135.00010',
                'kiosk,Desk,shop,,',
                ',Unknown,room,-30.00001,',
                ',Back office,office,-30.00049,135.00020',
              ].join('\n'),
            );
          if (state === 'position refused')
            await screen.getByRole('button', { name: 'Save as draft' }).click();
          else await screen.getByRole('checkbox', { name: 'Select row 5, Back office' }).click();
        },
        ready: (screen) =>
          screen.getByText(state === 'position refused' ? 'Row 5 Back office' : /10 m off or more/),
      })),
    ],
  },
  'features/wayfinding/PublishMapDialog.tsx': {
    scans: [
      {
        dialog: 'PublishMapDialog',
        name: 'wayfinding publish dialog',
        serve: () => {
          vi.mocked(api.listWayfindingApps).mockResolvedValue([]);
          serveClosures();
        },
        element: () => (
          <Host>
            <PublishMapDialog
              nowPublishedAt={null}
              lastSeen={null}
              map={wayfindingMap(1)}
              target={{ version: wayfindingVersion(1), checked: inventedPreview() }}
              links={[]}
              zone="Australia/Sydney"
              onClose={noop}
              onPublished={noop}
              onStale={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'PublishMapDialog',
        name: 'wayfinding publish dialog, an earlier version again and what it leaves without a place',
        serve: () => {
          // What visitors see now has a loading dock.
          const map = inventedMap();
          const { features } = map['places'] as { features: { properties: object }[] };
          const dock = structuredClone(features[0]!);
          Object.assign(dock.properties, { ref: 'dock', name: 'Loading dock' });
          features.push(dock);
          vi.mocked(api.getWayfindingVersionDocument).mockResolvedValue(map);
          vi.mocked(api.listWayfindingApps).mockResolvedValue([
            wayfindingApp(5, { name: 'Loading dock screen', mapId: WID(101), hereRef: 'dock' }),
          ]);
          serveClosures();
        },
        ready: (screen) => screen.getByText('Loading dock screen'),
        element: () => (
          <Host>
            <PublishMapDialog
              nowPublishedAt={null}
              lastSeen={null}
              map={wayfindingMap(1, { publishedVersionId: WID(202) })}
              target={{
                version: wayfindingVersion(1, {
                  status: 'earlier',
                  publishedAt: '2026-12-19T02:00:00.000Z',
                }),
                checked: inventedPreview(),
              }}
              links={[wayfindingLink(1, { label: 'Dock sign', startRef: 'dock' })]}
              zone="Australia/Sydney"
              onClose={noop}
              onPublished={noop}
              onStale={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'PublishMapDialog',
        name: 'wayfinding publish dialog, preview read from the server',
        serve: () => {
          vi.mocked(api.getWayfindingVersionDocument).mockResolvedValue(inventedMap());
          vi.mocked(api.listWayfindingApps).mockResolvedValue([]);
          serveClosures();
        },
        ready: (screen) => screen.getByText('Left out as hidden'),
        element: () => (
          <Host>
            <PublishMapDialog
              nowPublishedAt={null}
              lastSeen={null}
              map={wayfindingMap(1)}
              target={{ version: wayfindingVersion(1), checked: null }}
              links={[]}
              zone="Australia/Sydney"
              onClose={noop}
              onPublished={noop}
              onStale={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'PublishMapDialog',
        name: 'wayfinding publish dialog, closures it would open again',
        serve: () => {
          vi.mocked(api.getWayfindingVersionDocument).mockImplementation((_map, version) => {
            const hall = inventedHall();
            if (version !== WID(202)) {
              const { features } = hall['paths'] as { features: { properties: object }[] };
              Object.assign(features[0]!.properties, { ref: 'west-a' });
              Object.assign(features[1]!.properties, { ref: 'upper' });
              Object.assign(features[3]!.properties, { ref: 'east' });
            }
            return Promise.resolve(hall);
          });
          vi.mocked(api.listWayfindingApps).mockResolvedValue([]);
          vi.mocked(api.listWayfindingClosures).mockResolvedValue({
            items: [
              wayfindingClosure(1, { connectorRefs: [], pathRefs: ['west', 'east'] }),
              wayfindingClosure(2),
            ],
            startRefs: [],
          });
        },
        ready: (screen) => screen.getByTestId('wayfinding-publish-kept'),
        element: () => (
          <Host>
            <PublishMapDialog
              map={wayfindingMap(1, { publishedVersionId: WID(202) })}
              target={{ version: wayfindingVersion(1), checked: null }}
              links={[]}
              zone="Australia/Sydney"
              nowPublishedAt={null}
              lastSeen={null}
              onClose={noop}
              onPublished={noop}
              onStale={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/CompareVersionDialog.tsx': {
    scans: [
      {
        dialog: 'CompareVersionDialog',
        name: 'wayfinding compare versions dialog',
        serve: () => {
          // By version, not by turn: StrictMode reads both twice.
          vi.mocked(api.getWayfindingVersionDocument).mockImplementation((_map, version) => {
            const map = inventedMap();
            if (version === WID(201)) (map['paths'] as { features: unknown[] }).features.pop();
            return Promise.resolve(map);
          });
        },
        ready: (screen) => screen.getByTestId('wayfinding-compare-lines'),
        element: () => (
          <Host>
            <CompareVersionDialog
              version={wayfindingVersion(1)}
              published={wayfindingVersion(2, { status: 'published' })}
              onClose={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/ExportMapDialog.tsx': {
    scans: [
      {
        dialog: 'ExportMapDialog',
        name: 'wayfinding download dialog, IMDF with its fields refused',
        act: async (screen) => {
          await screen.getByRole('radio', { name: 'IMDF' }).click();
          await screen.getByTestId('wayfinding-export-submit').click();
        },
        ready: (screen) => screen.getByText('Choose the kind of venue.'),
        element: () => (
          <Host>
            <ExportMapDialog map={wayfindingMap(1)} version={wayfindingVersion(1)} onClose={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/WithdrawMapDialog.tsx': {
    scans: [
      {
        dialog: 'WithdrawMapDialog',
        name: 'wayfinding withdraw dialog',
        element: () => (
          <Host>
            <WithdrawMapDialog
              map={wayfindingMap(1, { publishedVersionId: wayfindingVersion(1).id })}
              onClose={noop}
              onChanged={noop}
              onStale={noop}
              returnFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/DeleteMapDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteMapDialog',
        name: 'delete wayfinding map dialog',
        serve: serveClosures,
        element: deleteMapDialog,
      },
      {
        dialog: 'DeleteMapDialog',
        name: 'delete wayfinding map dialog, with closures',
        serve: () => {
          vi.mocked(api.listWayfindingClosures).mockResolvedValue({
            items: [wayfindingClosure(1), wayfindingClosure(2, { state: 'coming' })],
            startRefs: [],
          });
          vi.mocked(api.getWayfindingMapScreens).mockResolvedValue({
            current: 1,
            older: 1,
            olderScreens: [{ id: WID(7), name: 'Lobby screen' }],
            screens: ['Hall screen', 'Lobby screen'],
          });
        },
        ready: (screen) => screen.getByTestId('wayfinding-delete-closures'),
        element: deleteMapDialog,
      },
    ],
  },
  'features/wayfinding/CreateLinkDialog.tsx': {
    scans: [
      {
        dialog: 'CreateLinkDialog',
        name: 'make wayfinding link dialog',
        element: () => (
          <Host>
            <CreateLinkDialog
              map={wayfindingMap(1)}
              places={inventedPreview().preview.places}
              onClose={noop}
              onCreated={noop}
              onReread={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/LinkCodeDialog.tsx': {
    scans: [
      {
        dialog: 'LinkCodeDialog',
        name: 'wayfinding link code dialog',
        element: () => (
          <Host>
            <LinkCodeDialog
              link={wayfindingLink(1)}
              publicTitle="Campus 1"
              published={{ status: 'ready', data: inventedPreview() }}
              onClose={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'LinkCodeDialog',
        name: 'wayfinding link code dialog, a search over many places',
        element: () => {
          const checked = inventedPreview();
          const [gate] = checked.preview.places;
          const places = Array.from({ length: 12 }, (_, n) => ({
            ...gate!,
            ref: `gate-${String(n)}`,
          }));
          return (
            <Host>
              <LinkCodeDialog
                link={wayfindingLink(1, { startRef: 'gate-3' })}
                publicTitle="Campus 1"
                published={{
                  status: 'ready',
                  data: { ...checked, preview: { ...checked.preview, places } },
                }}
                onClose={noop}
              />
            </Host>
          );
        },
      },
      {
        dialog: 'LinkCodeDialog',
        name: 'wayfinding link code dialog, no map host',
        element: () => (
          <Host>
            <LinkCodeDialog
              link={wayfindingLink(1, { address: null })}
              publicTitle="Campus 1"
              published={{ status: 'ready', data: inventedPreview() }}
              onClose={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/RevokeLinkDialog.tsx': {
    scans: [
      {
        dialog: 'RevokeLinkDialog',
        name: 'revoke wayfinding link dialog',
        element: () => (
          <Host>
            <RevokeLinkDialog
              link={wayfindingLink(1)}
              onClose={noop}
              onRevoked={noop}
              returnFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },

  // ---- closures of a wayfinding map (step 5.2) ----
  'features/wayfinding/AddClosureDialog.tsx': {
    scans: [
      {
        dialog: 'AddClosureDialog',
        name: 'close part of a wayfinding map dialog',
        element: closureDialog,
        ready: (screen) => screen.getByTestId('wayfinding-closure-picture'),
      },
      {
        dialog: 'AddClosureDialog',
        name: 'close part of a wayfinding map dialog, what it cuts off',
        serve: serveClosures,
        element: closureDialog,
        act: async (screen) => {
          await screen.getByTestId('wayfinding-closure-item-connector:lift').click();
          await screen.getByTestId('wayfinding-closure-reason').selectOptions('works');
          await screen
            .getByTestId('wayfinding-closure-until')
            .fill(`${String(new Date().getUTCFullYear() + 1)}-01-10T09:00`);
          await screen.getByTestId('wayfinding-closure-submit').click();
          await screen.getByTestId('wayfinding-closure-confirm').click();
        },
        ready: (screen) => screen.getByTestId('wayfinding-closure-effect'),
      },
    ],
  },
  'features/wayfinding/EndClosureDialog.tsx': {
    scans: [
      {
        dialog: 'EndClosureDialog',
        name: 'end wayfinding closure dialog',
        element: () => (
          <Host>
            <EndClosureDialog
              closure={wayfindingClosure(1)}
              map={closureMapOf(inventedHall())}
              published
              closures={[wayfindingClosure(1), wayfindingClosure(2)]}
              zone="Australia/Sydney"
              onClose={noop}
              onEnded={noop}
              returnFocus="opener"
            />
          </Host>
        ),
      },
    ],
  },
  'features/wayfinding/EndAllClosuresDialog.tsx': {
    scans: [
      {
        dialog: 'EndAllClosuresDialog',
        name: 'end all wayfinding closures dialog',
        element: () => (
          <Host>
            <EndAllClosuresDialog
              closures={[
                wayfindingClosure(1),
                wayfindingClosure(2, { state: 'coming', connectorRefs: [], pathRefs: ['west'] }),
              ]}
              map={closureMapOf(inventedHall())}
              published
              onClose={noop}
              onEnded={noop}
            />
          </Host>
        ),
      },
    ],
  },

  // ---- push and activity ----
  'features/push/PushDialog.tsx': {
    scans: [
      {
        dialog: 'PushDialog',
        name: 'push dialog (plan)',
        element: () => (
          <Host>
            <PushDialog
              open
              onClose={noop}
              plan={PUSH_PLAN}
              planLoadedAt={Date.parse(T)}
              planError={null}
              reload={() => Promise.resolve()}
            />
          </Host>
        ),
        ready: (screen) => screen.getByText('Lobby'),
      },
      {
        dialog: 'PushDialog',
        name: 'push dialog (a parked screen)',
        element: () => (
          <Host>
            <PushDialog
              open
              onClose={noop}
              plan={PARKED_PUSH_PLAN}
              planLoadedAt={Date.parse(T)}
              planError={null}
              reload={() => Promise.resolve()}
            />
          </Host>
        ),
        ready: (screen) => screen.getByTestId('push-group-parked'),
      },
      {
        dialog: 'PushDialog',
        name: 'push dialog, ticked screens outside the search',
        element: () => (
          <Host>
            <PushDialog
              open
              onClose={noop}
              plan={LONG_PUSH_PLAN}
              planLoadedAt={Date.parse(T)}
              planError={null}
              reload={() => Promise.resolve()}
            />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByTestId('push-search').fill('Kiosk');
        },
        ready: (screen) => screen.getByText(/^Outside this search/),
      },
    ],
  },
  'features/audit/AuditDetailDialog.tsx': {
    scans: [
      {
        dialog: 'AuditDetailDialog',
        name: 'audit event dialog',
        element: () => (
          <Host>
            <AuditDetailDialog event={AUDIT_EVENT} names={NO_NAMES} onClose={noop} />
          </Host>
        ),
      },
    ],
  },

  // ---- people ----
  'features/users/InviteDialog.tsx': {
    scans: [
      {
        dialog: 'InviteDialog',
        name: 'invite dialog',
        element: () => (
          <Host>
            <InviteDialog
              open
              actorRole="owner"
              members={[MEMBER(1, 'Olive Owner', 'owner')]}
              invites={[INVITE]}
              onClose={noop}
              onSaved={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/users/RoleDialog.tsx': {
    scans: [
      {
        dialog: 'RoleDialog',
        name: 'change role dialog',
        element: () => (
          <Host>
            <RoleDialog
              member={MEMBER(3, 'Eddie Editor', 'editor')}
              actorRole="owner"
              invites={[]}
              onClose={noop}
              onChanged={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/users/NameDialog.tsx': {
    scans: [
      {
        dialog: 'NameDialog',
        name: 'change name dialog',
        element: () => (
          <Host>
            <NameDialog
              member={MEMBER(3, 'Eddie Editor', 'editor')}
              members={[MEMBER(1, 'Olive Owner', 'owner'), MEMBER(3, 'Eddie Editor', 'editor')]}
              invites={[]}
              onClose={noop}
              onChanged={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/users/UsersPage.tsx': {
    scans: [
      {
        dialog: 'SignOutDialog',
        name: 'sign out everywhere dialog',
        element: () => (
          <Host>
            <SignOutDialog
              member={MEMBER(3, 'Eddie Editor', 'editor')}
              onClose={noop}
              onChanged={noop}
              onDone={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'RemoveDialog',
        name: 'remove person dialog',
        element: () => (
          <Host>
            <RemoveDialog
              member={MEMBER(3, 'Eddie Editor', 'editor')}
              organisation="Example Cafe"
              invites={[]}
              rowFocus={{ mode: 'row', order: [ID(3)], row: () => null, primary: () => null }}
              onClose={noop}
              onChanged={noop}
              onDone={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'CancelInviteDialog',
        name: 'cancel invite dialog',
        element: () => (
          <Host>
            <CancelInviteDialog
              invite={INVITE}
              order={[INVITE.id]}
              onClose={noop}
              onChanged={noop}
              onDone={noop}
            />
          </Host>
        ),
      },
    ],
  },

  // ---- media ----
  'features/media/library/DeleteMediaDialog.tsx': {
    scans: [
      {
        dialog: 'DeleteMediaDialog',
        name: 'delete media dialog',
        element: () => (
          <Host>
            <DeleteMediaDialog
              targets={[media(1, 'image') satisfies MediaDto, media(2, 'video')]}
              onClose={noop}
              onDeleted={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/media/library/FolderDialogs.tsx': {
    scans: [
      {
        dialog: 'FolderNameDialog',
        name: 'new folder dialog',
        element: () => (
          <Host>
            <FolderNameDialog
              target={{ mode: 'create' }}
              folders={FOLDERS}
              onClose={noop}
              onDone={noop}
            />
          </Host>
        ),
      },
      {
        dialog: 'DeleteFolderDialog',
        name: 'delete folder dialog',
        element: () => (
          <Host>
            <DeleteFolderDialog
              folder={{ id: ID(40), name: 'Menus', itemCount: 3 }}
              folders={FOLDERS}
              onClose={noop}
              onDeleted={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/media/library/AddMediaDialog.tsx': {
    scans: [
      {
        dialog: 'AddMediaDialog',
        name: 'add media dialog',
        element: () => (
          <Host>
            <AddMediaDialog
              open
              onClose={noop}
              queue={{
                entries: [],
                uploaded: new Map(),
                addFiles: noop,
                cancel: noop,
                retry: noop,
                clearFinished: noop,
              }}
              listed={new Map()}
              maxUploadBytes={100_000_000}
              maxDocumentPages={50}
              dragging={false}
            />
          </Host>
        ),
      },
    ],
  },
  'features/playlists/editor/DocumentPagesDialog.tsx': {
    scans: [
      {
        dialog: 'DocumentPagesDialog',
        name: 'pages of a document item',
        element: () => (
          <Host>
            <DocumentPagesDialog
              open
              onClose={noop}
              documentId={ID(5)}
              name="Brochure"
              pageCount={3}
              pageDurationMs={10_000}
              exceptions={[
                { page: 2, durationMs: 0 },
                { page: 3, durationMs: 20_000 },
              ]}
              limits={DEFAULT_LIMITS}
              readOnly={false}
              onApply={noop}
            />
          </Host>
        ),
      },
    ],
  },
  'features/media/library/MediaLibrary.tsx': {
    scans: [
      {
        dialog: 'LeaveWhileUploadingDialog',
        name: 'leave while uploading dialog',
        element: () => (
          <Host>
            <LeaveWhileUploadingDialog open active={2} onConfirm={noop} onCancel={noop} />
          </Host>
        ),
      },
    ],
  },
  'features/media/detail/useMediaDelete.tsx': {
    scans: [
      {
        dialog: 'media-detail-delete-dialog',
        name: 'delete file dialog (details page)',
        element: () => (
          <Host>
            <MediaDeleteOpener />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Delete' }).click();
        },
        ready: (screen) => dialog(screen, 'Delete this file?'),
      },
    ],
  },

  // ---- development only ----
  'features/styleguide/ActionSections.tsx': {
    // Absent from production builds, but its dialogs are the kit's as a developer sees them.
    scans: [
      {
        dialog: 'New playlist',
        name: 'style guide: new playlist dialog',
        element: () => (
          <Host>
            <DialogSection />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'New playlist (480)' }).click();
        },
        ready: (screen) => dialog(screen, 'New playlist'),
      },
      {
        dialog: 'Push to screens',
        name: 'style guide: push to screens dialog',
        element: () => (
          <Host>
            <DialogSection />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Push to screens (640)' }).click();
        },
        ready: (screen) => dialog(screen, 'Push to screens'),
      },
      {
        dialog: 'Add media',
        name: 'style guide: add media dialog',
        element: () => (
          <Host>
            <DialogSection />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Add media (880)' }).click();
        },
        ready: (screen) => dialog(screen, 'Add media'),
      },
      {
        dialog: 'Delete this file?',
        name: 'style guide: delete this file dialog',
        element: () => (
          <Host>
            <DialogSection />
          </Host>
        ),
        act: async (screen) => {
          await screen.getByRole('button', { name: 'Delete file' }).click();
        },
        ready: (screen) => dialog(screen, 'Delete this file?'),
      },
    ],
  },
};

/** The names of every scan in the table, as the allow-list names them (without the prefix). */
export const DIALOG_SCAN_NAMES: readonly string[] = Object.values(DIALOG_SCANS).flatMap((entry) =>
  entry.scans.flatMap((scan) => [`${scan.name} (light)`, `${scan.name} (dark)`]),
);

/** The scan of that name, wherever in the table it is. */
export function scanNamed(name: string): DialogScan {
  for (const entry of Object.values(DIALOG_SCANS)) {
    const found = entry.scans.find((scan) => scan.name === name);
    if (found !== undefined) return found;
  }
  throw new Error(`no dialog scan is named ${name}`);
}
