import { isWayfindingEmergencyKind } from '@tinnox/contracts';
import { applyWayfindingPlaceEdits } from '@tinnox/domain';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { inventedMap } from '../features/wayfinding/wayfinding.test-support.ts';
import { editsOf, readPlaceText } from './placeList.ts';
import { checkForEditing } from './wayfinding.ts';

it('no kept list removes, moves, hides or shows a place, or adds a public or emergency one', () => {
  const base = checkForEditing(inventedMap()).checked;
  const before = base.map.places.features;
  const row = fc.tuple(
    fc.constantFrom('', 'plant', 'kiosk', 'front-gate', 'unknown'),
    fc.constantFrom('room', 'shop', 'defibrillator', 'first aid', 'assembly point', 'unknown'),
    fc.constantFrom('public', 'hidden', ''),
    fc.integer({ min: 1, max: 55 }),
    fc.boolean(),
  );
  fc.assert(
    fc.property(fc.array(row, { maxLength: 16 }), (rows) => {
      const kept = new Set(['2']);
      const list = readPlaceText(
        [
          'Ref,Name,Use,Lat,Lon,Audience,Remove',
          ',New office,office,-30.00001,135.00011,public,yes',
          ...rows.map(([ref, use, audience, east, keep], i) => {
            if (keep) kept.add(String(i + 3));
            return `${ref},Test ${String(i)},${use},-30.00001,${(135 + east / 100000).toFixed(5)},${audience},yes`;
          }),
        ].join('\n'),
        base,
      );
      if (!list.ok) throw new Error('the list must read');
      const result = applyWayfindingPlaceEdits(base, editsOf(list.matches, kept));
      if (!result.ok) throw new Error('these positions are on the level and near a path');
      const after = result.checked.map.places.features;
      expect(after.length).toBeGreaterThan(before.length);
      for (const [index, place] of before.entries()) {
        const next = after[index];
        expect(next?.geometry).toEqual(place.geometry);
        expect(next?.properties).toEqual({
          ...place.properties,
          name: next?.properties.name,
          kind: next?.properties.kind,
        });
      }
      for (const { properties } of after.slice(before.length)) {
        expect(properties.audience).toBe('hidden');
        expect(isWayfindingEmergencyKind(properties.kind)).toBe(false);
      }
    }),
  );
});
