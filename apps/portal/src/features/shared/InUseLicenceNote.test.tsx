/**
 * The note under an in-use refusal while the organisation is read-only (licence spec 7; Michael,
 * 2026-12-17: "Explain it in the portal"), in the delete dialogs that InUseList.test.tsx does not
 * cover: a web page, one file and several from the library, a file from its own page, and several
 * playlists. The note sits inside the refusal's alert, so it is announced with it; it is shown only
 * for an in-use refusal, and only while the organisation is not active. One playlist a screen uses
 * has the note before the request too, where an active organisation reads what to do first.
 */
import type { LicenceSummary, MediaDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ApiRequestError, type ClientErrorCode } from '../../api/client.ts';
import { playlist } from '../../dialogScans.test-support.tsx';
import { media, webPage } from '../../lib/mediaLibrary.test-support.ts';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRYOUT_LICENCE,
  WithSession,
} from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { useMediaDelete } from '../media/detail/useMediaDelete.tsx';
import { DeleteMediaDialog } from '../media/library/DeleteMediaDialog.tsx';
import { DeletePlaylistsDialog } from '../playlists/list/DeletePlaylistsDialog.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { DeleteWebPageDialog } from '../webPages/DeleteWebPageDialog.tsx';

const { deleteMedia, deletePlaylist, deleteWebPage } = vi.hoisted(() => ({
  deleteMedia: vi.fn<(id: string) => Promise<void>>(),
  deletePlaylist: vi.fn<(id: string) => Promise<void>>(),
  deleteWebPage: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock('../../api/index.ts', () => ({ api: { deleteMedia, deletePlaylist, deleteWebPage } }));

afterEach(() => {
  vi.resetAllMocks();
});

const NOTE_TRYOUT =
  'While this organisation is read-only, it can delete only what is not in use, because taking something out of use is a change too. A licence lets it change the rest.';
const NOTE_LOCKED =
  'While this organisation is read-only, it can delete only what is not in use, because taking something out of use is a change too. A renewed licence lets it change the rest.';

/** A refusal as the API sends it. */
function refusal(
  status: number,
  code: ClientErrorCode,
  details: { path: string; message: string }[] = [],
) {
  return new ApiRequestError({
    status,
    code,
    message: `Refused: ${code}.`,
    details,
    fromApi: true,
  });
}

const IN_USE = {
  media: () => refusal(409, 'media_in_use', [{ path: 'playlist', message: 'Lobby loop' }]),
  playlist: () => refusal(409, 'playlist_in_use', [{ path: 'display', message: 'Lobby' }]),
  webPage: () => refusal(409, 'app_in_use', [{ path: 'playlist', message: 'Lobby loop' }]),
};
/** Not about being in use: a refusal by role, which the note must not explain. */
const OTHER = () => refusal(403, 'forbidden');

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const close = () => undefined;
const IMAGE: MediaDto = media(1, 'image', { name: 'Breakfast menu', usageCount: 1 });
const VIDEO: MediaDto = media(2, 'video', { name: 'Welcome reel', usageCount: 1 });
const PLAYLISTS: readonly PlaylistSummaryDto[] = [playlist(8), playlist(9)];

function frame(licence: LicenceSummary, children: ReactNode) {
  return render(
    <WithSession role="editor" licence={licence}>
      <ToastProvider>
        <MemoryRouter>
          <PushContext value={PUSH}>{children}</PushContext>
        </MemoryRouter>
      </ToastProvider>
    </WithSession>,
  );
}

/** The file page's delete (useMediaDelete), opened. */
function MediaPageDelete() {
  const remove = useMediaDelete({ media: IMAGE, usage: null });
  const [asked, setAsked] = useState(false);
  if (!asked) {
    return (
      <button
        type="button"
        onClick={() => {
          setAsked(true);
          remove.ask();
        }}
      >
        Delete this file
      </button>
    );
  }
  return remove.dialog;
}

/** Each place: how its delete is refused with `error`, and how it is opened and confirmed. */
const PLACES: readonly {
  readonly what: string;
  readonly refuse: (error: () => ApiRequestError) => void;
  readonly dialog: ReactNode;
  readonly confirm: (screen: Awaited<ReturnType<typeof frame>>) => Promise<void>;
  readonly inUse: () => ApiRequestError;
}[] = [
  {
    what: 'web page',
    refuse: (error) => deleteWebPage.mockRejectedValue(error()),
    dialog: (
      <DeleteWebPageDialog
        page={webPage(3)}
        onClose={close}
        onDeleted={close}
        rowFocus="opener"
        onReread={close}
      />
    ),
    confirm: async (screen) => {
      await screen.getByTestId('web-pages-delete-dialog-confirm').click();
    },
    inUse: IN_USE.webPage,
  },
  {
    what: 'one file from the library',
    refuse: (error) => deleteMedia.mockRejectedValue(error()),
    dialog: <DeleteMediaDialog targets={[IMAGE]} onClose={close} onDeleted={close} />,
    confirm: async (screen) => {
      await screen.getByTestId('media-library-delete-confirm').click();
    },
    inUse: IN_USE.media,
  },
  {
    what: 'several files from the library',
    refuse: (error) => deleteMedia.mockRejectedValue(error()),
    dialog: <DeleteMediaDialog targets={[IMAGE, VIDEO]} onClose={close} onDeleted={close} />,
    confirm: async (screen) => {
      await screen.getByTestId('media-library-delete-confirm').click();
    },
    inUse: IN_USE.media,
  },
  {
    what: 'a file from its own page',
    refuse: (error) => deleteMedia.mockRejectedValue(error()),
    dialog: <MediaPageDelete />,
    confirm: async (screen) => {
      await screen.getByRole('button', { name: 'Delete this file' }).click();
      await screen.getByRole('button', { name: 'Delete file' }).click();
    },
    inUse: IN_USE.media,
  },
  {
    what: 'several playlists',
    refuse: (error) => deletePlaylist.mockRejectedValue(error()),
    dialog: <DeletePlaylistsDialog targets={PLAYLISTS} onClose={close} onDeleted={close} />,
    confirm: async (screen) => {
      await screen.getByTestId('playlists-delete-confirm').click();
    },
    inUse: IN_USE.playlist,
  },
];

describe('the in-use note of a read-only organisation, in every other delete (licence spec 7)', () => {
  it.each(PLACES)(
    '$what: inside the refusal, in a try-out, when locked and after a trial',
    async ({ refuse, dialog, confirm, inUse }) => {
      for (const [licence, words] of [
        [TRYOUT_LICENCE, NOTE_TRYOUT],
        [LOCKED_LICENCE, NOTE_LOCKED],
        // After a trial alone there is no licence to renew: as for a try-out.
        [TRIAL_ENDED_LICENCE, NOTE_TRYOUT],
      ] as const) {
        refuse(inUse);
        const screen = await frame(licence, dialog);
        await confirm(screen);
        const note = screen.getByTestId('in-use-licence-note');
        await expect.element(note).toHaveTextContent(words);
        // Part of the refusal's alert: announced and seen with it.
        expect(note.element().closest('[role="alert"]')).not.toBeNull();
        await screen.unmount();
      }
    },
  );

  it.each(PLACES)(
    '$what: nothing of it while the organisation is active',
    async ({ refuse, dialog, confirm, inUse }) => {
      refuse(inUse);
      const screen = await frame(ACTIVE_LICENCE, dialog);
      await confirm(screen);
      await expect.element(screen.getByRole('alert').first()).toBeVisible();
      expect(screen.getByTestId('in-use-licence-note').query()).toBeNull();
    },
  );

  it.each(PLACES)(
    '$what: nothing of it under a refusal that is not about being in use',
    async ({ refuse, dialog, confirm }) => {
      refuse(OTHER);
      const screen = await frame(TRYOUT_LICENCE, dialog);
      await confirm(screen);
      await expect.element(screen.getByRole('alert').first()).toBeVisible();
      expect(screen.getByTestId('in-use-licence-note').query()).toBeNull();
    },
  );
});

describe('deleting one playlist that a screen has assigned, before the request', () => {
  const FACT = 'A playlist cannot be deleted while a screen has it assigned.';
  const ASSIGNED = { ...playlist(8), assignedDisplayCount: 1 };

  async function warning(screen: Awaited<ReturnType<typeof frame>>) {
    const fact = screen.getByText(/^A playlist cannot be deleted while/);
    await expect.element(fact).toBeVisible();
    return fact.element().closest('.tx-banner')?.textContent;
  }

  it.each([
    ['in a try-out', TRYOUT_LICENCE, NOTE_TRYOUT],
    ['when locked', LOCKED_LICENCE, NOTE_LOCKED],
    ['locked after a trial', TRIAL_ENDED_LICENCE, NOTE_TRYOUT],
  ])('says %s what can be deleted, not to assign other content', async (_state, licence, words) => {
    const screen = await frame(
      licence,
      <DeletePlaylistsDialog targets={[ASSIGNED]} onClose={close} onDeleted={close} />,
    );
    expect(await warning(screen)).toBe(`Assigned to 1 screen${FACT}${words}`);
  });

  it('says to assign other content first while the organisation is active', async () => {
    const screen = await frame(
      ACTIVE_LICENCE,
      <DeletePlaylistsDialog targets={[ASSIGNED]} onClose={close} onDeleted={close} />,
    );
    expect(await warning(screen)).toBe(
      `Assigned to 1 screen${FACT} Assign other content there first, or this delete will be refused.`,
    );
  });

  it('says of several, in every state, which of them will be refused', async () => {
    for (const licence of [ACTIVE_LICENCE, LOCKED_LICENCE]) {
      const screen = await frame(
        licence,
        <DeletePlaylistsDialog
          targets={[ASSIGNED, playlist(9)]}
          onClose={close}
          onDeleted={close}
        />,
      );
      expect(await warning(screen)).toBe(
        `1 of these is assigned to screens${FACT} Those will be refused and stay as they are; the others will be deleted.`,
      );
      await screen.unmount();
    }
  });
});
