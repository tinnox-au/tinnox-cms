import { MANIFEST_SCHEMA_VERSION_V3, type ManifestV3 } from '@tinnox/contracts';
import type { DisplayTarget } from './types.ts';

// The holding screen (docs/licence-email-phase-design.md sections 6.2 and 6.3): a ready-made
// manifest version 3 of one text item, worked out from the screen's row and never stored. Pure.
// Its id, a hash of this body, is the API's (apps/api/src/holding.ts), which has node:crypto.

/** What the holding manifest takes from the screen: its canvas, rotation, zone and hours. */
export type HoldingDisplay = Pick<
  DisplayTarget,
  'id' | 'canvas' | 'contentRect' | 'rotation' | 'workingHours' | 'timeZone'
>;

/**
 * The app id of the holding item. The design names no value, and none is needed: a manifest's
 * app item carries its own content, so no player looks the id up, and no organisation's app has
 * it. A fixed version 8 UUID, worked out once as the holding id is (the first 128 bits of the
 * SHA-256 of "tinnox-holding-app/1", version and variant set) and written here;
 * apps/api/src/holding.test.ts checks the derivation.
 */
export const HOLDING_APP_ID = '5523501d-1622-8236-8a4a-4134cbf38e33';

/** The `createdAt` of holding version 1 (the design's approval, 2026-12-18). */
const HOLDING_CREATED_AT = '2026-12-18T00:00:00.000Z';

/** The holding screen's heading, which the e-mails that announce a hold quote (decision 23, 2d). */
export const HOLDING_HEADING = 'Screen paused';

/** The words and look of section 6.2 (final: decision 23, 2026-12-22; look: item 9). */
const HOLDING_TEXT = {
  heading: HOLDING_HEADING,
  body: 'The owner can turn it back on.',
  textColour: '#ffffff',
  backgroundColour: '#1e2a3a',
} as const;

const HOLDING_ITEM_MS = 60_000;

/** The holding manifest without its `publicationId`, which the API adds (apps/api/src/holding.ts). */
export type HoldingManifestBody = Omit<ManifestV3, 'publicationId'>;

/**
 * The holding manifest of `display` without its id (section 6.3): "Screen paused" on the
 * screen's own canvas, content rectangle, rotation, zone and working hours, copied field by field.
 * The same screen gives the same body. Not checked against the schema here: the API checks the
 * manifest with its id.
 */
export function holdingManifest(display: HoldingDisplay): HoldingManifestBody {
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION_V3,
    displayId: display.id,
    createdAt: HOLDING_CREATED_AT,
    canvas: { width: display.canvas.width, height: display.canvas.height },
    contentRect: display.contentRect === null ? null : { ...display.contentRect },
    muted: true,
    timeZone: display.timeZone,
    transition: 'cut',
    shuffle: false,
    rotation: display.rotation,
    workingHours:
      display.workingHours === null
        ? null
        : display.workingHours.map((day) => (day === null ? null : { ...day })),
    assets: [
      {
        kind: 'app',
        appId: HOLDING_APP_ID,
        durationMs: HOLDING_ITEM_MS,
        content: { type: 'text', settings: { ...HOLDING_TEXT } },
      },
    ],
  };
}
