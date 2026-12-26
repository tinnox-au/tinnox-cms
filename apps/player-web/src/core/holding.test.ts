// The holding manifest (docs/licence-email-phase-design.md section 6.3) through the player's own
// parser, with zod set up as the built player's is: vite.config.ts maps every `zod` import to
// zodJitless.ts, so it is imported first here, before any schema is built. What the player then
// draws, and how it changes over and back, is in src/app.browser.test.ts.
import '../zodJitless.ts';
import { parseManifest } from '@tinnox/contracts';
import { holdingManifest, type HoldingDisplay } from '@tinnox/domain';
import { afterEach, expect, it, vi } from 'vitest';
import { DISPLAY_ID } from './fakes.test-support.ts';
import { PLAYER_MANIFEST_VERSION } from './staging.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const DISPLAY: HoldingDisplay = {
  id: DISPLAY_ID,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  rotation: 0,
  workingHours: null,
  timeZone: 'Australia/Sydney',
};

it.each<[string, HoldingDisplay]>([
  ['a plain screen', DISPLAY],
  [
    'a turned screen with a content rectangle and working hours',
    {
      ...DISPLAY,
      contentRect: { x: 0, y: 0, width: 1600, height: 900 },
      rotation: 90,
      workingHours: [null, { start: '08:00', end: '18:00' }, null, null, null, null, null],
    },
  ],
])('reads the holding manifest of %s, compiling no parser', (_name, display) => {
  // The player's Content-Security-Policy refuses this; zod without `jitless` tries it.
  const compiled = vi.fn(function () {
    throw new EvalError('refused by the policy');
  });
  vi.stubGlobal('Function', compiled);
  // A version 8 id, as apps/api/src/holding.ts makes it, and the bytes as they are served.
  const manifest = {
    ...holdingManifest(display),
    publicationId: '9c1f0b7e-52d4-8a36-b0c8-6e7f1a2b3c4d',
  };
  const served: unknown = JSON.parse(JSON.stringify(manifest));

  expect(parseManifest(served, PLAYER_MANIFEST_VERSION)).toEqual({ ok: true, manifest });
  expect(compiled).not.toHaveBeenCalled();
});
