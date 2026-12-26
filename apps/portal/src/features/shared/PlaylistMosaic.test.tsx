import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { PlaylistMosaic } from './PlaylistMosaic.tsx';

/** How a playlist with nothing to thumbnail is drawn (CMS-117, step 3.4). */
describe('PlaylistMosaic: a playlist that holds only a map', () => {
  it('shows a map in the placeholder’s place, and the usual placeholder for any other', async () => {
    const map = await render(<PlaylistMosaic mediaIds={[]} kinds={[]} holdsMap />);
    expect(map.container.querySelector('.lucide-map-pinned')).not.toBeNull();
    expect(map.container.querySelector('.lucide-list-video')).toBeNull();
    await map.unmount();
    const plain = await render(<PlaylistMosaic mediaIds={[]} kinds={[]} />);
    expect(plain.container.querySelector('.lucide-list-video')).not.toBeNull();
    expect(plain.container.querySelector('.lucide-map-pinned')).toBeNull();
  });
});
