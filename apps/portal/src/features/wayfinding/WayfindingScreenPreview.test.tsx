/**
 * The wayfinding screen's preview (CMS-117, step 3.2): the portal draws a public document with
 * the player's own checker, route finder and drawing. The map is the invented yard of
 * wayfinding.test-support.ts, its public part derived as a publish derives it.
 */
import { WayfindingMapV2Schema } from '@tinnox/contracts';
import { checkWayfindingMapV2, deriveWayfindingPublicMap } from '@tinnox/domain';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { WayfindingScreenPreview } from './WayfindingScreenPreview.tsx';
import { inventedMap } from './wayfinding.test-support.ts';

/** The yard's public part, with the front gate listed under Services. */
function publicYard(): unknown {
  const map = WayfindingMapV2Schema.parse(inventedMap());
  const gate = map.places.features[0];
  if (gate !== undefined) gate.properties.category = 'services';
  const checked = checkWayfindingMapV2(map);
  if (!checked.ok) throw new Error('the invented yard no longer checks');
  return JSON.parse(JSON.stringify(deriveWayfindingPublicMap(checked.checked))) as unknown;
}

const NONE: readonly never[] = [];

function Frame({ document }: { document: unknown }) {
  return (
    <div style={{ position: 'relative', width: 960, height: 540 }}>
      <WayfindingScreenPreview
        document={document}
        hereRef="kiosk"
        facingDegrees={90}
        categories={NONE}
        code={null}
      />
    </div>
  );
}

/** The preview's text. It is aria-hidden (a picture of a screen), so it is read off the DOM. */
function previewText(): string {
  return document.querySelector('[data-testid="wayfinding-screen-preview"]')?.textContent ?? '';
}

describe('WayfindingScreenPreview', () => {
  it('draws the map at "You are here" with its directory', async () => {
    const screen = await render(<Frame document={publicYard()} />);
    const preview = screen.getByTestId('wayfinding-screen-preview');
    await expect.element(preview).toHaveAttribute('data-state', 'drawn');
    await expect.poll(previewText).toContain('You are here');
    expect(previewText()).toContain('Ground');
    expect(previewText()).toContain('Front gate');
    expect(previewText()).toContain('Services');
  });

  it('says only that the map cannot be shown for a document that is not public', async () => {
    const screen = await render(<Frame document={inventedMap()} />);
    const preview = screen.getByTestId('wayfinding-screen-preview');
    await expect.element(preview).toHaveAttribute('data-state', 'cannot-show');
    expect(previewText()).toBe('This map cannot be shown.');
  });

  it('counts the emergency places the screen does not list among those not listed', async () => {
    const map = WayfindingMapV2Schema.parse(inventedMap());
    const [gate] = map.places.features;
    for (let n = 0; n < 8 && gate !== undefined; n += 1) {
      const place = structuredClone(gate);
      Object.assign(place.properties, { ref: `aid-${String(n)}`, kind: 'first_aid' });
      map.places.features.push(place);
    }
    const checked = checkWayfindingMapV2(map);
    if (!checked.ok) throw new Error('the invented yard no longer checks');
    const onListed = vi.fn();
    await render(
      <WayfindingScreenPreview
        document={JSON.parse(JSON.stringify(deriveWayfindingPublicMap(checked.checked))) as unknown}
        hereRef="kiosk"
        facingDegrees={90}
        categories={NONE}
        code={null}
        onListed={onListed}
      />,
    );
    // The six emergency places a screen lists, and the front gate.
    await expect.poll(() => onListed.mock.lastCall).toEqual([{ rows: 7, notListed: 2 }]);
  });

  it('takes the drawing away when it is removed', async () => {
    const screen = await render(<Frame document={publicYard()} />);
    await expect.poll(previewText).toContain('You are here');
    await screen.unmount();
    expect(document.body.textContent).not.toContain('You are here');
  });
});
