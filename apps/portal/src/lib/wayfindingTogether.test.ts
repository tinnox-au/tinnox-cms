/**
 * Where the parts of phase 5 meet (CMS-155; docs/wayfinding-plan.md section 14.44): places changed
 * in the editor (5.1) or by a list (5.6), counted by the history (5.3), and the map downloaded and
 * imported again (5.4).
 */
import { applyWayfindingPlaceEdits, writeWayfindingPlaceList } from '@tinnox/domain';
import type { WayfindingMapV2, WayfindingPlaceEdit } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { inventedMap, withRoom } from '../features/wayfinding/wayfinding.test-support.ts';
import { editsOf, readPlaceText } from './placeList.ts';
import { checkForEditing, checkPickedFiles } from './wayfinding.ts';
import { geojsonFile } from './wayfindingExport.ts';
import { storedMap, versionDifference } from './wayfindingHistory.ts';

const base = checkForEditing(withRoom(inventedMap(), 'Visitor kiosk')).checked;
const before = storedMap(withRoom(inventedMap(), 'Visitor kiosk'));

function edited(edits: readonly WayfindingPlaceEdit[]): WayfindingMapV2 {
  const result = applyWayfindingPlaceEdits(base, edits);
  if (!result.ok) throw new Error('the edits were refused');
  return storedMap(JSON.parse(JSON.stringify(result.checked.map)));
}

const byEditor = edited([
  { edit: 'name', ref: 'kiosk', to: 'Welcome desk' },
  { edit: 'kind', ref: 'kiosk', to: 'cafe' },
]);

/** The same two changes, made in the downloaded list. */
function byList(): WayfindingMapV2 {
  const text = writeWayfindingPlaceList(base.map).replace(
    /Visitor kiosk([^\n]*?)[Ii]nformation/,
    'Welcome desk$1Café',
  );
  const read = readPlaceText(text, base);
  if (!read.ok) throw new Error('the list was refused');
  const changes = read.matches.filter(({ outcome }) => outcome === 'change');
  return edited(editsOf(changes, new Set(changes.map(({ row }) => String(row)))));
}

describe('the parts of phase 5 together', () => {
  it('a list and the editor make the same document of the same changes', () => {
    expect(JSON.stringify(byList())).toBe(JSON.stringify(byEditor));
  });

  it('the history counts them alike: the place, and the room that follows its name', () => {
    const lines = [
      { layer: 'Areas', changes: ['1 renamed'] },
      { layer: 'Places', changes: ['1 renamed', '1 changed in another way'] },
    ];
    expect(versionDifference(before, byEditor)).toEqual(lines);
    expect(versionDifference(before, byList())).toEqual(lines);
  });

  it('a map downloaded after such changes imports again as the same map, for a list to change next', () => {
    const check = checkPickedFiles([{ name: 'map.geojson', text: geojsonFile(byEditor) }]);
    if (!check.ok) throw new Error('the file was refused');
    expect(versionDifference(byEditor, storedMap(check.checked.map))).toEqual([]);
    const again = readPlaceText(writeWayfindingPlaceList(byEditor), check.checked);
    expect(again.ok && again.matches.map(({ outcome }) => outcome)).toEqual([
      'unchanged',
      'unchanged',
      'unchanged',
    ]);
  });
});
