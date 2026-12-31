import type { DeliveryStatusView, DisplayDto, PairingClaimResponse } from '@tinnox/contracts';
import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { releaseAll } from '../../../hooks/useDraftSave.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import { assignedContent } from '../../../lib/assignedContent.ts';
import { writeFailureOf } from '../../../lib/writeFailure.ts';
import {
  endPairingWords,
  revokeOutcomeText,
  SCREEN_STATUS_POLL_MS,
  screenDetailSearch,
  screenDetailTabOf,
  type ScreenDetailOpenTabId,
} from '../../../lib/screenDetail.ts';
import { pairAfterwardsText, pairAgainLimit } from '../../../lib/licence.ts';
import { playbackReportPathFor } from '../../../lib/playbackReport.ts';
import { muteWords, soundCaseOf, soundIsOn } from '../../../lib/screenSound.ts';
import {
  useCan,
  useCanOnceGiven,
  useRefreshSession,
  useSession,
} from '../../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../../shell/EditorPage.tsx';
import { ChartColumn } from '../../../ui/icons.ts';
import {
  ButtonLink,
  ConfirmDialog,
  ErrorNotice,
  useToast,
  WriteErrorNotice,
} from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import { useNewTag, useTags } from '../../shared/index.ts';
import { DeleteScreenDialog, type ScreenToDelete } from '../DeleteScreenDialog.tsx';
import { ContentCard } from './ContentCard.tsx';
import { DetailsCard } from './DetailsCard.tsx';
import { MuteButton } from './MuteButton.tsx';
import { ScreenTabs } from './ScreenTabs.tsx';
import { SummaryCard } from './SummaryCard.tsx';
import type { RevokeOrigin, RevokeState, ScreenDetailData } from './types.ts';
import { useAssignedPlaylist } from './useAssignedPlaylist.ts';
import { useScreenDrafts } from './useScreenDrafts.ts';
import './screenDetail.css';

export type { ScreenDetailData } from './types.ts';

export interface ScreenDetailProps {
  readonly data: ScreenDetailData;
  /** Set when reading the screen again failed; `data` is then the last good answer. */
  readonly refreshError: unknown;
  readonly back: { readonly to: string; readonly label: string };
  /** Reads the screen again. */
  readonly onReload: () => void;
  /** Replaces the screen with what a save answered. */
  readonly onChanged: (data: ScreenDetailData) => void;
}

/** The loaded screen page. `DisplayDetailPage` renders it once the screen has been read. */
export function ScreenDetail({ data, refreshError, back, onReload, onChanged }: ScreenDetailProps) {
  const { display, site } = data;
  const push = usePush();
  const refreshSession = useRefreshSession();
  const toast = useToast();
  const navigate = useNavigate();
  const tags = useTags('display');
  const assigned = useAssignedPlaylist(display);
  const [params, setParams] = useSearchParams();
  const tab = screenDetailTabOf(params.get('tab'));

  // ---- What the member may change, per section: once given, it stays (useCanOnceGiven) ----
  // `screen.pair` covers pairing (an add) and revoking (a removal, which a read-only organisation
  // may still make; licence spec 6.1; MIXED_KEY_REMOVALS['screen.pair']): the code form follows
  // `pairing`, revoking `canRevoke`.
  const canRevoke = useCan('screen.pair', 'remove');
  // Muting is never refused for a licence: `POST /api/displays/:id/mute` of
  // MIXED_KEY_REMOVALS['screen.setup']. Turning sound on and the volume are changes.
  const canMute = useCan('screen.setup', 'remove');
  const canSetUp = useCanOnceGiven('screen.setup');
  const readOnly = {
    details: !useCanOnceGiven('screen.details'),
    canvas: !canSetUp,
    mute: !canSetUp && !canMute,
    volume: !canSetUp,
    pairing: !useCanOnceGiven('screen.pair'),
    // Putting tags on a screen is part of its details; creating one needs screen.setup.
    tags: !useCanOnceGiven('screen.details'),
    workingHours: !useCanOnceGiven('screen.hours'),
    alerts: !useCanOnceGiven('screen.alerts'),
  };
  const selectTab = (next: ScreenDetailOpenTabId) => {
    setParams(new URLSearchParams(screenDetailSearch(window.location.search.slice(1), next)), {
      replace: true,
      preventScrollReset: true,
    });
  };

  // ---- Status, read every 5 s so the stale flag flips without a reload ----
  const [statusKey, setStatusKey] = useState(0);
  const loadStatus = useCallback(
    (signal: AbortSignal): Promise<DeliveryStatusView> => {
      // statusKey changes after pairing or revoking, so the status is read at once.
      void statusKey;
      return api.getDisplayStatus(display.id, signal);
    },
    [display.id, statusKey],
  );
  const status = useLoad(loadStatus, SCREEN_STATUS_POLL_MS);
  const reloadStatus = status.reload;
  const reported = status.state.status === 'ready' ? status.state.data : null;

  const changed = (next: DisplayDto) => {
    // Two forms can be on their way at once, and their answers can cross: an older one would put
    // back what the newer change replaced (a screen shown as muted that is on).
    if (Date.parse(next.updatedAt) < Date.parse(display.updatedAt)) onReload();
    else onChanged({ display: next, site });
  };

  // ---- Pairing and revoking change the player, so the status is read at once ----
  const afterPlayerChange = useCallback(() => {
    onReload();
    setStatusKey((value) => value + 1);
  }, [onReload]);
  /**
   * The player is gone, or may be. That may unpark another screen, so the push plan is read again
   * too, and the session, whose licence counts the screens in use.
   */
  const afterPlayerGone = () => {
    afterPlayerChange();
    push.refresh();
    refreshSession();
  };
  /** The answer of the last pairing claim that went through, for the Pairing tab to show. */
  const [claim, setClaim] = useState<PairingClaimResponse | null>(null);

  // ---- Drafts and their saves, kept here so switching tabs keeps both (FCX-03) ----
  const drafts = useScreenDrafts({
    display,
    status: reported,
    onChanged: changed,
    onTagsStale: tags.reload,
    onPaired: (answer) => {
      setClaim(answer);
      afterPlayerChange();
    },
    onReread: afterPlayerChange,
    readOnly,
  });

  // The status is read every 5 s, the screen itself is not. When the player starts to report
  // something other than the setting shown here, somebody else may have changed it, so the screen
  // is read again: else this page would wait for a report that never comes, and offer no Mute for
  // a screen that somebody else turned on.
  const reportedSound = reported?.reportedSound ?? null;
  const reportIsStale = reported?.stale ?? true;
  const rereadIfOther = useEffectEvent(() => {
    if (reported !== null && soundCaseOf(display.sound, reported, null) === 'waiting') onReload();
  });
  useEffect(() => {
    rereadIfOther();
  }, [reportedSound, reportIsStale]);

  const dirty = drafts.forms.some((draft) => draft.dirty);
  // A tag created in the Tags tab's picker joins the tags draft. Kept here with the other drafts:
  // the tab unmounts when another opens, and the create's answer must still land (FCX-03).
  const newTag = useNewTag(tags, {
    readOnly: !canSetUp,
    onCreated: (created) => {
      if (!drafts.tags.draft.includes(created.id)) {
        drafts.tags.edit([...drafts.tags.draft, created.id]);
      }
    },
  });
  const allDrafts = [...drafts.all, newTag] as const;

  // With no player paired, the same request cancels a pairing code accepted but not yet collected.
  const paired = display.player !== null;
  const [revoke, setRevoke] = useState<RevokeState | null>(null);
  const askRevoke = (origin: RevokeOrigin) => {
    setRevoke({ origin, confirming: true, busy: false, failure: null, result: null });
  };
  const runRevoke = () => {
    if (revoke === null || revoke.busy) return;
    const origin = revoke.origin;
    setRevoke({ origin, confirming: true, busy: true, failure: null, result: null });
    api
      .revokePlayer(display.id)
      .then((result) => {
        setRevoke({
          origin,
          confirming: false,
          busy: false,
          failure: null,
          result: revokeOutcomeText(result.revokedRegistrationId, result.cancelledPairingCount),
        });
        afterPlayerGone();
      })
      .catch((error: unknown) => {
        const failure = writeFailureOf(error);
        setRevoke({ origin, confirming: false, busy: false, failure, result: null });
        // The player may or may not have been revoked: the screen says which (SCR-11).
        if (failure.kind === 'unconfirmed') afterPlayerGone();
      });
  };
  const dismissRevoke = () => {
    setRevoke((current) => (current === null || current.busy ? current : null));
  };

  const [deleting, setDeleting] = useState<ScreenToDelete | null>(null);
  const canReadReport = useCan('report.read');
  // Also while it is not known whether sound was turned on: a mute may be repeated at will.
  const offersMute =
    canMute && (soundIsOn(display.sound) || drafts.mute.failure?.kind === 'unconfirmed');

  return (
    <EditorPage
      title={display.name}
      back={back}
      drafts={allDrafts}
      actions={
        offersMute || canReadReport ? (
          <>
            {offersMute && <MuteButton form={drafts.mute} />}
            {/* The playback report filtered to this screen (CMS-16, section 8.1). */}
            {canReadReport && (
              <ButtonLink
                variant="ghost"
                icon={ChartColumn}
                to={playbackReportPathFor(display.id)}
                data-testid="screen-detail-playback-report"
              >
                {/* Beside Mute, a phone has no room for both names and "Unsaved changes". */}
                <span className={offersMute ? 'tx-visually-hidden-phone' : undefined}>
                  Playback report
                </span>
              </ButtonLink>
            )}
          </>
        ) : undefined
      }
      status={
        dirty ? (
          <span role="status" data-testid="screen-detail-unsaved">
            Unsaved changes
          </span>
        ) : undefined
      }
    >
      <div className="tx-stack">
        {refreshError !== null && (
          <ErrorNotice
            error={refreshError}
            title="The screen could not be refreshed"
            onRetry={onReload}
          />
        )}
        {/* The header's Mute works on every tab; the Sound tab shows its failure itself. */}
        {tab !== 'sound' && (
          <WriteErrorNotice
            failure={drafts.mute.failure}
            {...muteWords(drafts.mute.draft)}
            onDismiss={drafts.mute.dismissFailure}
          />
        )}
        <div className="tx-editor tx-editor--even tx-screen-detail" data-testid="screen-detail">
          <div className="tx-screen-detail__aside">
            <SummaryCard
              display={display}
              assigned={assigned.state}
              status={status.state}
              onReloadStatus={reloadStatus}
              onPush={() => {
                push.openDialog({
                  only: [display.id],
                  preselect: [display.id],
                  // Nothing to send with nothing assigned: the dialog says so.
                  send: assignedContent(display) ?? undefined,
                });
                // Someone else may have changed the content since: then nothing is sent.
                onReload();
              }}
              onRevoke={() => {
                askRevoke('summary');
              }}
              onShowPairing={() => {
                selectTab('pairing');
              }}
              onDelete={() => {
                // As on the list, the 5 s status counts too (SDC-06): a player may have
                // collected its credential since the screen was read.
                const reported = status.state.status === 'ready' && status.state.data.paired;
                setDeleting({ id: display.id, name: display.name, paired: paired || reported });
              }}
              canPair={!readOnly.pairing}
              canRevoke={canRevoke}
              revoke={revoke?.origin === 'summary' ? revoke : null}
              onDismissRevoke={dismissRevoke}
            />
          </div>
          <DetailsCard display={display} site={site} form={drafts.details} />
          <div className="tx-editor__full">
            <ContentCard
              display={display}
              assigned={assigned.state}
              onReloadAssigned={assigned.reload}
              form={drafts.content}
            />
          </div>
          <div className="tx-screen-detail__tabs">
            <ScreenTabs
              tab={tab}
              onTab={selectTab}
              display={display}
              site={site}
              status={status.state}
              onReloadStatus={reloadStatus}
              tags={tags}
              drafts={drafts}
              newTag={newTag}
              claim={claim}
              onRevoke={() => {
                askRevoke('pairing');
              }}
              revoke={revoke?.origin === 'pairing' ? revoke : null}
              onDismissRevoke={dismissRevoke}
              pairingReadOnly={readOnly.pairing}
              soundReadOnly={!canSetUp}
              canMute={canMute}
              canRevoke={canRevoke}
            />
          </div>
        </div>
      </div>

      <EndPairingDialog
        open={revoke?.confirming === true}
        paired={paired}
        screenName={display.name}
        busy={revoke?.busy === true}
        onConfirm={runRevoke}
        onCancel={dismissRevoke}
      />

      <DeleteScreenDialog
        screen={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(screen, alreadyGone) => {
          releaseAll(allDrafts);
          push.refresh();
          refreshSession();
          void navigate('/screens');
          if (alreadyGone) toast.info(`${screen.name} was already deleted`);
          else toast.success(`${screen.name} deleted`);
        }}
        // The server may have deleted it: everything about it is read again.
        onUnsure={afterPlayerGone}
        rowFocus="opener"
      />
    </EditorPage>
  );
}

/**
 * The confirmation of ending a screen's pairing: revoking its player when one is paired, else
 * cancelling the pairing codes no player has collected yet.
 */
export function EndPairingDialog({
  open,
  paired,
  screenName,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  /** A player is paired with the screen. */
  readonly paired: boolean;
  readonly screenName: string;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const endPairing = endPairingWords(paired);
  const { licence } = useSession();
  const again = pairAgainLimit(licence, 1);
  return (
    <ConfirmDialog
      open={open}
      returnFocus="opener"
      title={endPairing.dialogTitle}
      confirmLabel={endPairing.confirmLabel}
      cancelLabel={endPairing.cancelLabel}
      tone={paired ? 'danger' : 'default'}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {paired ? (
        <p>
          The player paired with <strong>{screenName}</strong> will lose access immediately. To use
          it again it must be paired with a new code. Content it already cached stays on the device
          until it is reset there. Every pairing code accepted for this screen that no player has
          collected yet is cancelled too.{again !== null && ` ${again}`}
        </p>
      ) : (
        <p>
          This applies to the whole screen: every pairing code accepted for{' '}
          <strong>{screenName}</strong> that no player has collected yet will stop working. If a
          player has collected its credential in the meantime, that credential is revoked.{' '}
          {pairAfterwardsText(licence)}
        </p>
      )}
    </ConfirmDialog>
  );
}
