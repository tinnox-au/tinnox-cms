/// <reference types="node" />
import { createHash } from 'node:crypto';
import type { AppContent } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  EVERY_DAY,
  ID,
  WEEKDAYS,
  appsWithWeb,
  bandZones,
  display,
  planLayout,
  planSchedule,
  type FixturePlaylist,
} from './fixtures.test-support.ts';
import { buildManifest, type PlanPublicationResult } from './manifest.ts';
import type { AppRecord, DraftItem, PublicationDraft, ResolvedWayfindingItem } from './types.ts';

// Manifest version 8 (CMS-199) changes nothing for content without dates and without its new app
// settings: the document a screen gets is the one it got before, byte for byte. The digests are
// of what the code gave before version 8 (commit 98c51af1), over drafts of every version from 1
// to 7. A change here is a change for every screen; if it is meant, record the digests again
// from the code before it.

const TEXT_ID = '55555555-5555-4555-8555-000000000041';
const DIRECTORY_ID = '55555555-5555-4555-8555-000000000042';
const text: AppContent = {
  type: 'text',
  settings: {
    heading: 'Welcome',
    body: 'Level 2, turn left',
    textColour: '#ffffff',
    backgroundColour: '#1d1d1f',
  },
};
const directory: AppContent = {
  type: 'directory',
  settings: {
    title: 'Level 1',
    columns: [{ kind: 'text', header: 'Tenant' }],
    rows: [['Acme Pty Ltd'], ['Brightside Legal']],
    sort: 'manual',
    textColour: '#ffffff',
    backgroundColour: '#000000',
    titleBarColour: '#000000',
    titleTextColour: '#ffffff',
    headerRowColour: '#222222',
    headerTextColour: '#ffffff',
    rowStripeColour: '#111111',
    rowSlots: 'auto',
    textSize: 'auto',
    pageSeconds: 10,
  },
};
const appsById = new Map<string, AppRecord>([
  ...appsWithWeb(),
  [TEXT_ID, { id: TEXT_ID, content: text }],
  [DIRECTORY_ID, { id: DIRECTORY_ID, content: directory }],
]);
const MAP: ResolvedWayfindingItem = {
  kind: 'wayfinding',
  appId: '55555555-5555-4555-8555-000000000030',
  durationMs: 60_000,
  map: { assetId: '66666666-6666-4666-8666-000000000001', bytes: 2048, sha256: 'cd'.repeat(32) },
  hereRef: 'main-gate',
  facingDegrees: 90,
  categories: ['food'],
  code: null,
};

const image: DraftItem = { mediaId: ID.jpeg, durationMs: 5000, fit: null };
const video: DraftItem = { mediaId: ID.video, durationMs: null, fit: 'cover' };
const app = (appId: string): DraftItem => ({ appId, durationMs: 60_000 });

const options = {
  display: display({
    rotation: 90,
    workingHours: [1, 2, 3, 4, 5, 6, 7].map(() => ({ start: '08:00', end: '18:00' })),
  }),
  appsById,
  webPagesEnabled: true,
  directoryEnabled: true,
};
const lists = (...items: readonly DraftItem[][]): Record<string, FixturePlaylist> => {
  const ids = [ID.listDefault, ID.listLunch, ID.listEvening];
  return Object.fromEntries(
    items.map((list, n) => [
      ids[n] ?? '',
      { name: 'List', items: list, playback: { transition: 'fade', shuffle: n === 1 } },
    ]),
  );
};
const draftOf = (plan: PlanPublicationResult): PublicationDraft => {
  if (!plan.ok) throw new Error(plan.issues.map((issue) => issue.message).join('; '));
  return plan.draft;
};
const flat = (items: readonly DraftItem[], plain = false) =>
  draftOf(
    planSchedule(
      plain ? { [ID.listDefault]: { name: 'List', items } } : lists([...items]),
      { defaultPlaylistId: ID.listDefault, events: [] },
      plain ? { appsById } : options,
    ),
  );
const scheduled = (...items: readonly DraftItem[][]) =>
  draftOf(
    planSchedule(
      lists(...items),
      {
        defaultPlaylistId: ID.listDefault,
        events: [
          { playlistId: ID.listLunch, days: WEEKDAYS, start: '11:30', end: '14:00' },
          { playlistId: ID.listEvening, days: EVERY_DAY, start: '22:00', end: '02:00' },
          { playlistId: ID.listDefault, days: WEEKDAYS, start: '12:00', end: '24:00' },
        ],
      },
      options,
    ),
  );
const zoned = (...items: readonly DraftItem[][]) =>
  draftOf(planLayout(lists(...items), bandZones(20, ID.listDefault, ID.listLunch), options));
const withMap = (draft: PublicationDraft): PublicationDraft => ({
  ...draft,
  items: [...draft.items, MAP],
});

const written = (draft: PublicationDraft) => {
  const manifest = buildManifest(draft, {
    publicationId: ID.pubA,
    createdAt: new Date('2026-12-26T00:00:00Z'),
  });
  const wire = JSON.stringify(manifest);
  const digest = createHash('sha256').update(wire).digest('hex').slice(0, 16);
  return [manifest.schemaVersion, wire.length, digest].join(' ');
};

describe('content without dates', () => {
  it('is written in the version and the bytes it had before version 8', () => {
    expect({
      'an image, every option at its default': written(flat([image], true)),
      'an image and a video with options and hours': written(flat([image, video])),
      'a text app and a clock': written(flat([image, app(TEXT_ID), app(ID.clock)])),
      'a schedule': written(scheduled([image, video], [app(TEXT_ID)], [image])),
      'a layout': written(zoned([image, video], [app(TEXT_ID)])),
      'a web page': written(flat([image, app(ID.web), app(TEXT_ID)])),
      'a schedule with a web page': written(scheduled([image], [app(ID.web)], [app(TEXT_ID)])),
      'a layout with a web page': written(zoned([app(ID.otherWeb)], [app(TEXT_ID)])),
      'a directory': written(flat([app(DIRECTORY_ID), app(TEXT_ID)])),
      'a schedule with a directory': written(
        scheduled([image], [app(DIRECTORY_ID)], [app(TEXT_ID), app(ID.web)]),
      ),
      'a layout with a directory': written(zoned([app(DIRECTORY_ID)], [app(TEXT_ID)])),
      'a map': written(withMap(flat([image, app(TEXT_ID)]))),
    }).toMatchInlineSnapshot(`
      {
        "a directory": "7 1286 620b7773fe79792d",
        "a layout": "5 1560 85a808981ae47bb4",
        "a layout with a directory": "7 1487 57fd0070feeb0422",
        "a layout with a web page": "6 1197 5fb3058fc94d8bcb",
        "a map": "7 1383 bc0b6a97291e092d",
        "a schedule": "4 2096 0506ef11694d5ca4",
        "a schedule with a directory": "7 2451 a4f10cad986ea6dd",
        "a schedule with a web page": "6 1954 154634a27420def5",
        "a text app and a clock": "3 1284 e1c075092422f938",
        "a web page": "6 1502 71ca22b735bd0fea",
        "an image and a video with options and hours": "2 1139 3ed72bd0ef444946",
        "an image, every option at its default": "1 487 0cab717f962bc085",
      }
    `);
  });
});
