// A directory in a publication (CMS-142; docs/portal-v2/directory-app-plan.md section 6.4,
// decision Q7 a): an app item whose content is a directory rides in manifest version 7, which
// released players do not read; versions 3 to 6 keep the six app types they were released with.
import { describe, expect, it } from 'vitest';
import { ManifestV7Schema, type AppContent } from '@tinnox/contracts';
import {
  ID,
  appsWithWeb,
  bandZones,
  display,
  library,
  limits,
  planLayout,
  planSchedule,
  playback,
  route,
  WEEKDAYS,
  type FixturePlaylist,
} from './fixtures.test-support.ts';
import {
  buildManifest,
  manifestVersionFor,
  planPublication,
  type PlanPublicationResult,
} from './manifest.ts';
import { firstDraftManifestDifference } from './push.ts';
import type { AppRecord, DraftItem, PublicationDraft, ResolvedWayfindingItem } from './types.ts';

const DIRECTORY_ID = '55555555-5555-4555-8555-000000000040';
const directoryContent: AppContent = {
  type: 'directory',
  settings: {
    title: 'Level 1',
    columns: [
      { kind: 'text', header: 'LVL' },
      { kind: 'text', header: 'Tenant' },
    ],
    rows: [
      ['1', 'Acme Pty Ltd'],
      ['2', 'Brightside Legal'],
    ],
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
  [DIRECTORY_ID, { id: DIRECTORY_ID, content: directoryContent }],
]);

const image: DraftItem = { mediaId: ID.jpeg, durationMs: 5000, fit: null };
const clock: DraftItem = { appId: ID.clock, durationMs: 60_000 };
const directory: DraftItem = { appId: DIRECTORY_ID, durationMs: 60_000 };
const web: DraftItem = { appId: ID.web, durationMs: 60_000 };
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
const identity = {
  publicationId: ID.pubA,
  createdAt: new Date('2026-12-21T00:00:00Z'),
};

function draftOf(plan: PlanPublicationResult): PublicationDraft {
  if (!plan.ok) throw new Error(plan.issues.map((issue) => issue.message).join('; '));
  return plan.draft;
}
const flat = (items: readonly DraftItem[]) =>
  draftOf(
    planPublication({
      display: display(),
      items,
      mediaById: library(),
      appsById,
      limits,
      playback,
      route: route(),
      webPagesEnabled: true,
      directoryEnabled: true,
    }),
  );
/** A flat draft of `items` with a map put after them, as the push resolves one. */
const withMap = (items: readonly DraftItem[]): PublicationDraft => {
  const draft = flat(items);
  return { ...draft, items: [...draft.items, MAP] };
};
const playlists = (main: readonly DraftItem[], other: readonly DraftItem[]) => {
  const list = (items: readonly DraftItem[]): FixturePlaylist => ({ name: 'List', items });
  return { [ID.listDefault]: list(main), [ID.listBand]: list(other) };
};
const scheduled = (main: readonly DraftItem[], other: readonly DraftItem[]) =>
  draftOf(
    planSchedule(
      playlists(main, other),
      {
        defaultPlaylistId: ID.listDefault,
        events: [{ playlistId: ID.listBand, days: WEEKDAYS, start: '09:00', end: '17:00' }],
      },
      { appsById, directoryEnabled: true },
    ),
  );
const zoned = (main: readonly DraftItem[], other: readonly DraftItem[]) =>
  draftOf(
    planLayout(playlists(main, other), bandZones(20, ID.listDefault, ID.listBand), {
      appsById,
      directoryEnabled: true,
    }),
  );

describe('a draft with a directory', () => {
  it.each([
    ['flat', flat([image, directory])],
    ['with a schedule', scheduled([image], [directory])],
    ['with zones', zoned([image], [clock, directory])],
    ['with a web page', flat([web, directory])],
    ['with a map', withMap([image, directory])],
  ])('is written as manifest version 7 when %s', (_, draft) => {
    expect(manifestVersionFor(draft)).toBe(7);
    const manifest = buildManifest(draft, identity);
    expect(ManifestV7Schema.parse(manifest)).toEqual(manifest);
    expect(
      manifest.assets.find((item) => item.kind === 'app' && item.appId === DIRECTORY_ID),
    ).toMatchObject({ content: directoryContent });
    expect(firstDraftManifestDifference(draft, manifest)).toBeNull();
  });

  it('leaves every draft of the other six app types at the version it had', () => {
    expect(manifestVersionFor(flat([image, clock]))).toBe(3);
    expect(manifestVersionFor(scheduled([image], [clock]))).toBe(4);
    expect(manifestVersionFor(zoned([image], [clock]))).toBe(5);
  });
});

describe('the environment switch (DIRECTORY_APPS_ENABLED; plan section 11, 2026-12-22)', () => {
  const plan = (items: readonly DraftItem[], directoryEnabled?: boolean) =>
    planPublication({
      display: display(),
      items,
      mediaById: library(),
      appsById,
      limits,
      playback,
      route: route(),
      ...(directoryEnabled === undefined ? {} : { directoryEnabled }),
    });

  it.each([false, undefined])('refuses every directory item while it is %s', (enabled) => {
    const result = plan([image, directory, clock, directory], enabled);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => [issue.index, issue.code])).toEqual([
      [1, 'directory_not_enabled'],
      [3, 'directory_not_enabled'],
    ]);
  });

  it('lets a draft with no directory through while it is off, and a directory while it is on', () => {
    expect(plan([image, clock], false).ok).toBe(true);
    expect(plan([image, directory], true).ok).toBe(true);
  });
});
