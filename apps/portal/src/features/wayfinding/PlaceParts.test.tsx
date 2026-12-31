/**
 * Two parts of the place editor by themselves (CMS-156): the position fields, when what is typed
 * is not a number, and the picture, when another level is chosen. The editor as a whole is in
 * PlaceEditor.test.tsx.
 */
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { checkStoredDocument } from '../../lib/wayfinding.ts';
import { placeRows } from '../../lib/wayfindingPlaces.ts';
import { PlaceFields } from './PlaceFields.tsx';
import { PlacePicture } from './PlacePicture.tsx';
import { inventedHall } from './wayfinding.test-support.ts';

const noop = () => undefined;

/** The hall, its upper level drawn wider to the east than the ground: their middles differ. */
function hall(): CheckedWayfindingMap['map'] {
  const map = inventedHall();
  const { features } = map['levels'] as {
    features: { geometry: { coordinates: number[][][] } }[];
  };
  for (const corner of features[1]?.geometry.coordinates[0] ?? []) {
    if (corner[0] === 135.0011) corner[0] = 135.0031;
  }
  return checkStoredDocument(map).preview.map;
}

describe('the position fields', () => {
  it('say so while what is typed is not a number, and move nothing', async () => {
    const map = hall();
    const [row] = placeRows(map);
    if (row === undefined) throw new Error('hall');
    const onEdit = vi.fn();
    const screen = await render(
      <PlaceFields
        map={map}
        saved={row}
        row={row}
        locked={false}
        errors={new Map()}
        add={null}
        onEdit={onEdit}
      />,
    );
    const east = screen.getByTestId('place-east');
    const fault = screen.getByText('Type a number of metres, like 2.5 or -2.5.');
    await east.fill('2,5');
    await expect.element(fault).toBeVisible();
    await expect.element(east).toHaveAttribute('aria-invalid', 'true');
    expect(onEdit).not.toHaveBeenCalled();
    // A number half typed is no fault.
    for (const text of ['', '-', '-.']) {
      await east.fill(text);
      await expect.element(east).toHaveValue(text);
      expect(fault.query()).toBeNull();
    }
    await east.fill('2.5');
    await expect.poll(() => onEdit.mock.calls.length).toBe(1);
    expect(fault.query()).toBeNull();
  });
});

describe('the picture', () => {
  it('goes to the level chosen, not to where the level before was looked at', async () => {
    const map = hall();
    const picture = (levelRef: string) => (
      <PlacePicture
        map={map}
        areas={map.areas}
        drawing={null}
        levelRef={levelRef}
        rows={[]}
        selectedRef={null}
        changed={new Set()}
        locked={false}
        placing={false}
        onPlace={noop}
        onSelect={noop}
        onMove={noop}
      />
    );
    type Screen = Awaited<ReturnType<typeof render>>;
    const viewBox = (screen: Screen) =>
      screen.getByTestId('places-picture').element().getAttribute('viewBox');

    // The upper level, zoomed in once about its middle.
    const upper = await render(picture('1'));
    await upper.getByTestId('places-zoom-in').click();
    const expected = viewBox(upper);
    await upper.unmount();

    const screen = await render(picture('G'));
    await screen.getByTestId('places-zoom-in').click();
    const ground = viewBox(screen);
    expect(ground).not.toBe(expected);
    await screen.rerender(picture('1'));
    await expect.poll(() => viewBox(screen)).toBe(expected);
  });
});
