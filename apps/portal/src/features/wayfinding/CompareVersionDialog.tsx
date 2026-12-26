import type { WayfindingVersionDto } from '@tinnox/contracts';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { storedMap, versionDifference, type LayerChanges } from '../../lib/wayfindingHistory.ts';
import { Button, Dialog, ErrorNotice } from '../../ui/index.ts';
import './wayfinding.css';

export interface CompareVersionDialogProps {
  /** The version to compare with the published one; null keeps the dialog closed. */
  readonly version: WayfindingVersionDto | null;
  readonly published: WayfindingVersionDto | null;
  readonly onClose: () => void;
}

/**
 * What changed between a version and the published one, in counts (plan 9, step 5.3). Both
 * documents are read whole, hidden features included, so it is for `map.write`; what it shows is
 * counts alone.
 */
export function CompareVersionDialog({ version, published, onClose }: CompareVersionDialogProps) {
  const pair = version === null || published === null ? null : { version, published };
  const [shown, setShown] = useState(pair);
  if (pair !== null && (pair.version !== shown?.version || pair.published !== shown.published)) {
    setShown(pair);
  }
  // Nothing is published any more (a withdrawal the page has just read): the window closes, and
  // the page is told, or it would open by itself when a version is published again.
  const orphaned = version !== null && published === null;
  useEffect(() => {
    if (orphaned) onClose();
  }, [orphaned, onClose]);
  return (
    <Dialog
      open={pair !== null}
      onClose={onClose}
      size="md"
      title="What changed"
      description={
        shown === null
          ? undefined
          : `The version imported ${formatTimestamp(shown.version.importedAt)}, compared with the one visitors see now, imported ${formatTimestamp(shown.published.importedAt)}.`
      }
      testId="wayfinding-compare-dialog"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {shown !== null && (
        // Keyed: a read of other versions starts from nothing, never from the last answer.
        <Difference key={`${shown.version.id} ${shown.published.id}`} {...shown} />
      )}
    </Dialog>
  );
}

function Difference({
  version,
  published,
}: {
  readonly version: WayfindingVersionDto;
  readonly published: WayfindingVersionDto;
}) {
  const { mapId, id } = version;
  const publishedId = published.id;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [now, other] = await Promise.all([
        api.getWayfindingVersionDocument(mapId, publishedId, signal),
        api.getWayfindingVersionDocument(mapId, id, signal),
      ]);
      return versionDifference(storedMap(now), storedMap(other));
    },
    [mapId, id, publishedId],
  );
  const { state, reload } = useLoad(load);
  if (state.status === 'error') {
    return (
      <ErrorNotice
        error={state.error}
        title="The versions could not be compared"
        onRetry={reload}
      />
    );
  }
  // One live region from the reading to the answer, so a screen reader hears the answer.
  return (
    <div role="status">
      <Answer lines={state.status === 'ready' ? state.data : null} />
    </div>
  );
}

function Answer({ lines }: { readonly lines: readonly LayerChanges[] | null }) {
  if (lines === null) return <p className="tx-muted">Comparing the two versions…</p>;
  if (lines.length === 0) return <p>This version and the published one hold the same map.</p>;
  return (
    <>
      <p>This version has, against the published one:</p>
      <ul className="tx-wf-changes" data-testid="wayfinding-compare-lines">
        {lines.map((line) => (
          <li key={line.layer}>
            <strong>{line.layer}:</strong> {line.changes.join(', ')}
          </li>
        ))}
      </ul>
      <p className="tx-small tx-muted">
        Hidden features are counted too. A path without a reference that was drawn another way
        counts as one removed and one added.
      </p>
    </>
  );
}
