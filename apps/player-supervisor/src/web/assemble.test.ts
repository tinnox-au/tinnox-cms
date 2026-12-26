// What the supervisor tells the page of the image's features, from the image's own list alone.
import { describe, expect, it } from 'vitest';
import { WebStatusResponseSchema } from '@tinnox/player-state/web-routes';
import { AliveTracker } from '../alive.ts';
import { captureLog } from '../state.test-support.ts';
import { assembleWebWindow } from './assemble.ts';

const assembled = async (imageFeatures: readonly string[]) => {
  const captured = captureLog();
  const window = await assembleWebWindow({
    config: { window: null, rules: { ownDomains: [], extraAllowedSuffix: null } },
    imageFeatures,
    trustDir: null,
    bundleDir: '/unused',
    dataDir: '/unused',
    alive: new AliveTracker(),
    elapsed: () => 0,
    log: captured.log,
    triggerOf: () => () => Promise.resolve(),
  });
  return { status: await window.status(), captured };
};

describe('[CMS-118] touch, as the status answers it', () => {
  it('is true exactly when the image lists touch-1, and brings no web feature with it', async () => {
    const touch = await assembled(['fetcher-1', 'touch-1']);
    expect(WebStatusResponseSchema.parse(touch.status).features).toEqual({
      'web-window-1': false,
      'web-frame-1': false,
      'touch-1': true,
    });
  });

  it('[B29.4] is false on an image without the name, with a later version of it, or with no list', async () => {
    for (const listed of [['fetcher-1', 'web-frame-1', 'web-window-1'], ['touch-2'], []]) {
      const { status } = await assembled(listed);
      expect(status.features['touch-1'], listed.join(' ')).toBe(false);
    }
  });

  it('is false on an image that lists it beside a web feature, and the log says why', async () => {
    for (const web of [['web-frame-1'], ['web-window-1'], ['web-frame-1', 'web-window-1']]) {
      const { status, captured } = await assembled(['fetcher-1', 'touch-1', ...web]);
      expect(status.features['touch-1'], web.join(' ')).toBe(false);
      expect(status.features['web-frame-1']).toBe(web.includes('web-frame-1'));
      expect(captured.events().find(({ event }) => event === 'web_features')).toMatchObject({
        touch: false,
        touchBesideWeb: true,
      });
    }
    const alone = await assembled(['fetcher-1', 'touch-1']);
    expect(alone.captured.events().find(({ event }) => event === 'web_features')).toMatchObject({
      touch: true,
      touchBesideWeb: false,
    });
  });
});
