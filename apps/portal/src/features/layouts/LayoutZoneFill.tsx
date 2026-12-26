import { zoneInSentence } from '../../lib/layouts.ts';
import { countLabel } from '../../lib/listView.ts';
import { itemName } from '../../lib/playlistDraft.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Banner, Button, Dialog, Truncate } from '../../ui/index.ts';
import { LibraryCard } from '../playlists/editor/LibraryCard.tsx';
import { useLibrary } from '../playlists/editor/useLibrary.ts';
import type { ZoneFill } from './useZoneFill.ts';
import './layouts.css';

export interface LayoutZoneFillProps {
  readonly fill: ZoneFill;
  /** "Main zone", "Band", "Zone 3" (`zoneLabel`). */
  readonly label: string;
}

/** The library, read each time the dialog opens. */
function Library({ fill }: { readonly fill: ZoneFill }) {
  const { limits } = useSession();
  return (
    <LibraryCard
      {...useLibrary()}
      draft={fill.draft}
      limits={limits}
      dragSource={null}
      onAdd={fill.add}
      locked={false}
    />
  );
}

/**
 * Chooses the media and apps a zone plays, from the playlist editor's own library: each press adds
 * one, in the order they play. What it does is in `useZoneFill`. The footer counts them on one line
 * and names the last, which "Remove last" takes back, so that a choice moves neither button.
 */
export function LayoutZoneFill({ fill, label }: LayoutZoneFillProps) {
  const count = fill.draft.items.length;
  const last = fill.draft.items.at(-1);
  const none = last === undefined;
  const zone = zoneInSentence(label);
  return (
    <Dialog
      open={fill.opened}
      onClose={fill.close}
      size="lg"
      title={`Media or apps for ${zone}`}
      description="Saving the layout makes a new playlist of them, listed under Playlists. No other playlist is changed."
      testId="layout-fill-dialog"
      footerStart={
        <span className="tx-layout-fill__chosen">
          <Truncate data-testid="layout-fill-chosen">
            {none
              ? 'Nothing chosen yet'
              : `${countLabel(count)}${count > 1 ? ', last' : ''}: ${itemName(last)}`}
          </Truncate>
          <Button
            size="sm"
            variant="ghost"
            aria-disabled={none || undefined}
            onClick={fill.removeLast}
            data-testid="layout-fill-remove-last"
          >
            Remove last
          </Button>
        </span>
      }
      footer={
        <>
          <Button onClick={fill.close}>Cancel</Button>
          <Button
            variant="primary"
            aria-disabled={none || undefined}
            onClick={fill.use}
            data-testid="layout-fill-use"
          >
            Use in {zone}
          </Button>
        </>
      }
    >
      <div className="tx-stack tx-layout-fill">
        <p className="tx-visually-hidden" aria-live="polite" data-testid="layout-fill-announcer">
          <span key={fill.announcement.seq}>{fill.announcement.text}</span>
        </p>
        {fill.problem !== null && (
          <Banner tone="danger" live="assertive">
            {fill.problem}
          </Banner>
        )}
        <Library fill={fill} />
      </div>
    </Dialog>
  );
}
