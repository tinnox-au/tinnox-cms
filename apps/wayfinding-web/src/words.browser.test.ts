// What the page says in words, beside what it draws (CMS-243).
import { beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { stopPagesAfterEach } from './app.test-support.ts';
import { byId, openCentre, placeCalled } from './centre.test-support.ts';
import type { Fix } from './core/session.ts';
import './styles.css';

stopPagesAfterEach();
beforeEach(() => page.viewport(390, 844));

describe('where the dot is', () => {
  it('is said beside the accuracy, not announced, and not in the address', async () => {
    let onFix: (fix: Fix) => void = () => undefined;
    await openCentre('', {
      positionWatch: {
        start: (tell) => {
          onFix = tell;
          return () => undefined;
        },
      },
    });
    const address = location.href;
    byId('locate').click();
    const at = (name: string) => {
      const [lon = 0, lat = 0] = placeCalled(name).geometry.coordinates;
      onFix({ lon, lat, accuracyM: 5, at: Date.now() });
      return byId('position-near');
    };
    for (const name of ['Main Gate', 'Loading Dock']) {
      const line = at(name);
      expect(line.checkVisibility()).toBe(true);
      expect(line.querySelector('.name')?.textContent).toBe(name);
      expect(line.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    }
    expect(location.href).toBe(address);
  });
});
