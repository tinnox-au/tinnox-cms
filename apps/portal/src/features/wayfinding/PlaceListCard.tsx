import type { WayfindingMapDto, WayfindingVersionDto } from '@tinnox/contracts';
import { writeWayfindingPlaceList } from '@tinnox/domain';
import { useEffect, useRef, useState } from 'react';
import { isAbort } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { PLACE_LIST_FILE_NAME } from '../../lib/placeList.ts';
import { checkForEditing, type CheckedHere } from '../../lib/wayfinding.ts';
import { startingVersions } from '../../lib/wayfindingPlaces.ts';
import { Button, Card, CardHeader, ErrorNotice } from '../../ui/index.ts';
import { CloudUpload, Download } from '../../ui/icons.ts';
import { saveCsv } from '../reports/saveCsv.ts';
import { isFull, VersionLimitNotice } from './VersionLimitNotice.tsx';
import { PlaceListDialog, type PlaceListBase } from './PlaceListDialog.tsx';
import './wayfinding.css';

export interface PlaceListCardProps {
  readonly map: WayfindingMapDto;
  /** Every version of the map; nothing is shown for a map with none. A change starts from `startingVersions` of them. */
  readonly versions: readonly WayfindingVersionDto[];
  /** Whether the map can be changed now. The download is a read and stays; so does a list that is open. */
  readonly canWrite: boolean;
  readonly onSaved: (version: WayfindingVersionDto, checked: CheckedHere) => void;
  readonly onReread: () => void;
}

/**
 * A map's places as a spreadsheet (`map.write`; plan step 5.6): download them, change names and
 * uses or add places, and take the list in again. A read-only or switched-off organisation gets the
 * download alone, and a list that was open when that came stays until the member closes it: the
 * API refuses its save and says why. The version's document is read only when a button is
 * pressed: it can be large, and it holds hidden places, which is why only `map.write` reads it.
 */
export function PlaceListCard({ map, versions, canWrite, onSaved, onReread }: PlaceListCardProps) {
  const version = startingVersions(versions).start;
  const [busy, setBusy] = useState<'update' | 'download' | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [base, setBase] = useState<PlaceListBase | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );

  const read = async (what: 'update' | 'download') => {
    if (busy !== null || version === null) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(what);
    setFailure(null);
    try {
      const { checked } = checkForEditing(
        await api.getWayfindingVersionDocument(map.id, version.id, controller.signal),
      );
      if (controller.signal.aborted) return;
      if (what === 'update') {
        // Not over a window the member opened meanwhile: a dropped file would go to both.
        if (document.querySelector('dialog:modal') === null) {
          setBase({ checked, versionsSeen: versions.length });
        }
      } else {
        await saveCsv(PLACE_LIST_FILE_NAME, new Blob([writeWayfindingPlaceList(checked.map)]));
      }
    } catch (error) {
      if (!isAbort(error)) setFailure(error);
    }
    setBusy(null);
  };

  if (version === null) return null;
  return (
    <Card as="section" aria-labelledby="wayfinding-place-list-title">
      <CardHeader
        id="wayfinding-place-list-title"
        title="Places as a spreadsheet"
        description={`${
          canWrite
            ? 'Download the places, change names and uses or add places with coordinates, then update the map from the spreadsheet.'
            : 'Download the places with their names and uses.'
        } The file also holds the places hidden from visitors, so share it with care.`}
      />
      <div className="tx-cluster">
        <Button
          size="sm"
          icon={Download}
          busy={busy === 'download'}
          onClick={() => {
            void read('download');
          }}
          data-testid="wayfinding-place-list-download"
        >
          Download places as CSV
        </Button>
        {canWrite && (
          <Button
            size="sm"
            icon={CloudUpload}
            busy={busy === 'update'}
            aria-disabled={isFull(versions.length) || undefined}
            onClick={() => {
              void read('update');
            }}
            data-testid="wayfinding-place-list-open"
          >
            Update from a list
          </Button>
        )}
      </div>
      {canWrite && <VersionLimitNotice used={versions.length} />}
      {failure !== null && (
        <ErrorNotice error={failure} title="The map’s places could not be read" />
      )}
      <PlaceListDialog
        map={map}
        base={base}
        onClose={() => {
          setBase(null);
        }}
        onSaved={onSaved}
        onReread={onReread}
      />
    </Card>
  );
}
