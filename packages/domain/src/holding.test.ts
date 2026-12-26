import { describe, expect, it } from 'vitest';
import { ManifestV3Schema } from '@tinnox/contracts';
import { HOLDING_APP_ID, holdingManifest, type HoldingDisplay } from './holding.ts';

// docs/licence-email-phase-design.md sections 6.2 and 6.3. The id and the checked manifest are
// the API's (apps/api/src/holding.test.ts).

const DISPLAY: HoldingDisplay = {
  id: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
  canvas: { width: 1080, height: 1920 },
  contentRect: { x: 0, y: 0, width: 1080, height: 1600 },
  rotation: 90,
  workingHours: [null, { start: '08:00', end: '18:00' }, null, null, null, null, null],
  timeZone: 'Australia/Perth',
};

describe('holdingManifest: the body without its id (section 6.3)', () => {
  it('is one text item, "Screen paused" in white on dark slate blue, on the screen\'s own canvas', () => {
    expect(holdingManifest(DISPLAY)).toEqual({
      schemaVersion: 3,
      displayId: DISPLAY.id,
      createdAt: '2026-12-18T00:00:00.000Z',
      canvas: { width: 1080, height: 1920 },
      contentRect: { x: 0, y: 0, width: 1080, height: 1600 },
      muted: true,
      timeZone: 'Australia/Perth',
      transition: 'cut',
      shuffle: false,
      rotation: 90,
      workingHours: [null, { start: '08:00', end: '18:00' }, null, null, null, null, null],
      assets: [
        {
          kind: 'app',
          appId: HOLDING_APP_ID,
          durationMs: 60000,
          content: {
            type: 'text',
            settings: {
              heading: 'Screen paused',
              body: 'The owner can turn it back on.',
              textColour: '#ffffff',
              backgroundColour: '#1e2a3a',
            },
          },
        },
      ],
    });
  });

  it('passes ManifestV3Schema once it has an id, and shares nothing with the screen row', () => {
    const body = holdingManifest(DISPLAY);
    const id = '00000000-0000-8000-8000-000000000001';
    expect(ManifestV3Schema.safeParse({ ...body, publicationId: id }).success).toBe(true);
    expect(body.contentRect).not.toBe(DISPLAY.contentRect);
    expect(body.workingHours?.[1]).not.toBe(DISPLAY.workingHours?.[1]);
  });
});
