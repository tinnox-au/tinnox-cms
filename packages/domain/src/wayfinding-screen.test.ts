// A map in a publication (docs/wayfinding-plan.md section 6.5, step 3.1): a draft that holds a
// wayfinding item is written as manifest version 7, field by field, and a push compares each of
// its fields with what the screen was last given. The first tests put a resolved item into a
// draft; the last describe has the playlist rule that resolves a Wayfinding app into one.
import { describe, expect, it } from 'vitest';
import { ManifestV7Schema, isWayfindingItem } from '@tinnox/contracts';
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
import { validatePlaylist } from './playlist.ts';
import { checkCapabilities } from './capability.ts';
import {
  buildManifest,
  manifestAssetIds,
  manifestStorageBytes,
  manifestVersionFor,
  planPublication,
} from './manifest.ts';
import { firstDraftManifestDifference } from './push.ts';
import type {
  AppRecord,
  DraftItem,
  PublicationDraft,
  ResolvedWayfindingItem,
  WayfindingAppRecord,
} from './types.ts';

const identity = {
  publicationId: '33333333-3333-4333-8333-000000000007',
  createdAt: new Date('2026-12-21T00:00:00Z'),
};
const MAP: ResolvedWayfindingItem = {
  kind: 'wayfinding',
  appId: '55555555-5555-4555-8555-000000000030',
  durationMs: 60_000,
  map: { assetId: '66666666-6666-4666-8666-000000000001', bytes: 2048, sha256: 'cd'.repeat(32) },
  hereRef: 'main-gate',
  facingDegrees: 90,
  categories: ['food', 'services'],
  code: `https://map.example.com/#t=${'A'.repeat(43)}`,
};

/** A planned draft of `items`, with `map` put after them. */
function draftWith(
  items: readonly DraftItem[],
  map: ResolvedWayfindingItem = MAP,
): PublicationDraft {
  const planned = planPublication({
    display: display(),
    items,
    mediaById: library(),
    appsById: appsWithWeb(),
    limits,
    playback,
    route: route(),
    webPagesEnabled: true,
  });
  if (!planned.ok) throw new Error(planned.issues.map((issue) => issue.message).join('; '));
  return { ...planned.draft, items: [...planned.draft.items, map] };
}
const image: DraftItem = { mediaId: ID.jpeg, durationMs: 5000, fit: null };
const clock: DraftItem = { appId: ID.clock, durationMs: 60_000 };
const web: DraftItem = { appId: ID.web, durationMs: 60_000 };

describe('a route and a map', () => {
  it('shows it when the route has maps, and refuses it by its position when the route has none', () => {
    const draft = draftWith([image]);
    const profile = route().capabilities();
    expect(profile.wayfinding).toBe(true);
    expect(checkCapabilities(draft, profile)).toEqual([]);
    expect(checkCapabilities(draft, { ...profile, wayfinding: false })).toEqual([
      {
        index: 1,
        code: 'wayfinding_not_enabled',
        message: `Item 2 is a Wayfinding app, which ${profile.label} cannot show.`,
      },
    ]);
  });
});

describe('a draft with a map', () => {
  it('needs manifest version 7, whatever else it holds, and no other draft does', () => {
    for (const items of [[image], [image, clock], [image, web]]) {
      expect(manifestVersionFor(draftWith(items))).toBe(7);
    }
    const { items } = draftWith([image, web]);
    expect(manifestVersionFor({ ...draftWith([image, web]), items: items.slice(0, -1) })).toBe(6);
  });

  it('is written as a version 7 manifest that parses, the item copied field by field', () => {
    const draft = draftWith([image, clock]);
    const manifest = buildManifest(draft, identity);
    expect(ManifestV7Schema.parse(manifest)).toEqual(manifest);
    expect(manifest.assets.map((item) => item.kind)).toEqual(['image', 'app', 'wayfinding']);
    expect(manifest.assets[2]).toEqual(MAP);
    // A copy: the manifest never shares the draft's objects.
    const written = manifest.assets.find(isWayfindingItem);
    expect(written?.map).not.toBe(MAP.map);
    expect(written?.categories).not.toBe(MAP.categories);
  });

  it('names the map among the files a player downloads, and counts its bytes once', () => {
    const twice = { ...draftWith([image]), items: [...draftWith([image]).items, MAP] };
    const manifest = buildManifest(twice, identity);
    expect(manifestAssetIds(manifest)).toEqual([ID.jpeg, MAP.map.assetId]);
    // The image's 120 000 bytes (the library fixture) and the map's 2048, once.
    expect(manifestStorageBytes(manifest)).toBe(120_000 + 2048);
  });

  it('is the same content as the manifest it was written into', () => {
    const draft = draftWith([image, clock]);
    expect(firstDraftManifestDifference(draft, buildManifest(draft, identity))).toBeNull();
  });

  it.each<[string, Partial<ResolvedWayfindingItem>]>([
    ['appId', { appId: '55555555-5555-4555-8555-000000000031' }],
    ['durationMs', { durationMs: 30_000 }],
    ['map', { map: { ...MAP.map, assetId: '66666666-6666-4666-8666-000000000002' } }],
    ['map', { map: { ...MAP.map, sha256: 'ef'.repeat(32) } }],
    ['map', { map: { ...MAP.map, bytes: 4096 } }],
    ['hereRef', { hereRef: 'north-door' }],
    ['facingDegrees', { facingDegrees: 270 }],
    ['categories', { categories: ['food'] }],
    ['categories', { categories: ['services', 'food'] }],
    ['touch', { touch: { idleSeconds: 60, panelDiagonalMm: null, panelLowerEdgeMm: null } }],
    ['code', { code: null }],
    ['code', { code: `https://map.example.com/#t=${'B'.repeat(43)}` }],
  ])('offers a push when its %s changed', (field, change) => {
    const manifest = buildManifest(draftWith([image]), identity);
    expect(
      firstDraftManifestDifference(draftWith([image], { ...MAP, ...change }), manifest),
    ).toEqual({
      kind: 'item',
      index: 1,
      field,
    });
  });

  it('carries the touch object into the manifest, and writes no key for a map without one', () => {
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    const written = buildManifest(draftWith([image], { ...MAP, touch }), identity).assets[1];
    expect(written).toEqual({ ...MAP, touch });
    const without = buildManifest(draftWith([image]), identity).assets[1] ?? {};
    // The same keys in the same order as before the object existed, so the same bytes.
    expect(Object.keys(without)).toEqual([
      'kind',
      'appId',
      'durationMs',
      'map',
      'hereRef',
      'facingDegrees',
      'categories',
      'code',
    ]);
  });

  it('offers a push when touch was switched off, or one of its three facts changed', () => {
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    const pushed = buildManifest(draftWith([image], { ...MAP, touch }), identity);
    const difference = (map: ResolvedWayfindingItem) =>
      firstDraftManifestDifference(draftWith([image], map), pushed);
    expect(difference({ ...MAP, touch: { ...touch } })).toBeNull();
    const changed = { kind: 'item', index: 1, field: 'touch' };
    expect(difference(MAP)).toEqual(changed);
    expect(difference({ ...MAP, touch: { ...touch, idleSeconds: 90 } })).toEqual(changed);
    expect(difference({ ...MAP, touch: { ...touch, panelDiagonalMm: null } })).toEqual(changed);
    expect(difference({ ...MAP, touch: { ...touch, panelLowerEdgeMm: 850 } })).toEqual(changed);
    expect(difference({ ...MAP, touch: { ...touch, panelLowerEdgeMm: null } })).toEqual(changed);
  });

  it('offers a push when a map took the place of another kind of item, and the other way', () => {
    const withMap = draftWith([image]);
    const withClock = { ...withMap, items: draftWith([image, clock]).items.slice(0, 2) };
    expect(firstDraftManifestDifference(withClock, buildManifest(withMap, identity))).toEqual({
      kind: 'playback',
      field: 'schemaVersion',
    });
    // Same version, a map where a web page was.
    const webThenMap = draftWith([web]);
    const mapThenMap = { ...webThenMap, items: [MAP, MAP] };
    expect(firstDraftManifestDifference(mapThenMap, buildManifest(webThenMap, identity))).toEqual({
      kind: 'item',
      index: 0,
      field: 'kind',
    });
  });

  it('offers a push when a map and a media item changed places', () => {
    // Same version, same count: only the map's own test of the kind tells them apart, in both
    // directions (a map where an image was, an image where the map was).
    const draft = draftWith([image]);
    const [first, second] = draft.items;
    if (first === undefined || second === undefined) throw new Error('two items expected');
    const swapped = { ...draft, items: [second, first] };
    expect(firstDraftManifestDifference(swapped, buildManifest(draft, identity))).toEqual({
      kind: 'item',
      index: 0,
      field: 'kind',
    });
    expect(firstDraftManifestDifference(draft, buildManifest(swapped, identity))).toEqual({
      kind: 'item',
      index: 0,
      field: 'kind',
    });
  });
});

// ------------------------------------------------- a Wayfinding app in a playlist (the push)

const APP_ID = '55555555-5555-4555-8555-000000000040';
const { kind: _kind, appId: _appId, durationMs: _durationMs, ...RESOLVED } = MAP;
const mapApp = (
  resolved: WayfindingAppRecord['resolved'] = { ok: true, ...RESOLVED },
  id = APP_ID,
): WayfindingAppRecord => ({ id, wayfinding: true, resolved });
const withApp = (...records: WayfindingAppRecord[]): Map<string, AppRecord> => {
  const all = appsWithWeb();
  for (const record of records) all.set(record.id, record);
  return all;
};
const mapItem: DraftItem = { appId: APP_ID, durationMs: 60_000 };
const planWith = (items: readonly DraftItem[], appsById: ReadonlyMap<string, AppRecord>) =>
  planPublication({
    display: display(),
    items,
    mediaById: library(),
    appsById,
    limits,
    playback,
    route: route(),
  });

describe('a Wayfinding app in a playlist', () => {
  it('is pushed as the map item its row resolved to, in a version 7 manifest', () => {
    const planned = planWith([image, mapItem], withApp(mapApp()));
    if (!planned.ok) throw new Error(planned.issues.map((issue) => issue.message).join('; '));
    expect(planned.draft.items[1]).toEqual({ ...MAP, appId: APP_ID });
    expect(manifestVersionFor(planned.draft)).toBe(7);
    expect(buildManifest(planned.draft, identity).assets[1]).toEqual({ ...MAP, appId: APP_ID });
  });

  it('is pushed with the touch object its row resolved to', () => {
    const touch = { idleSeconds: 45, panelDiagonalMm: null, panelLowerEdgeMm: 850 };
    const planned = planWith([mapItem], withApp(mapApp({ ok: true, ...RESOLVED, touch })));
    if (!planned.ok) throw new Error(planned.issues.map((issue) => issue.message).join('; '));
    expect(planned.draft.items[0]).toEqual({ ...MAP, appId: APP_ID, touch });
  });

  it.each([
    [
      'not_enabled',
      'wayfinding_not_enabled',
      'Item 2 is a Wayfinding app, and wayfinding is not switched on for this organisation. Ask TINNOX to turn it on.',
    ],
    [
      'map_unavailable',
      'wayfinding_map_unavailable',
      'Item 2 is a Wayfinding app whose map was deleted or has nothing published. Publish the map, or choose another map for the Wayfinding app.',
    ],
    [
      'place_hidden',
      'wayfinding_place_hidden',
      'Item 2 is a Wayfinding app whose "You are here" place is not on the published map. Choose another place for the Wayfinding app.',
    ],
    [
      'link_unavailable',
      'wayfinding_link_unavailable',
      'Item 2 is a Wayfinding app whose link was revoked or cannot be shown. Choose another link for the Wayfinding app, or none.',
    ],
  ] as const)('is refused a push when its app is %s, by its position', (problem, code, message) => {
    const planned = planWith([image, mapItem], withApp(mapApp({ ok: false, problem })));
    expect(planned.ok).toBe(false);
    if (planned.ok) return;
    // The whole sentence: never the place, the token or an id.
    expect(planned.issues).toEqual([{ index: 1, code, message }]);
    for (const secret of [MAP.hereRef, 'AAAA', MAP.map.assetId]) {
      expect(planned.issues[0]?.message).not.toContain(secret);
    }
  });

  it('is saved in a playlist whatever its app names, and held to an app’s time on screen', () => {
    const apps = withApp(mapApp({ ok: false, problem: 'link_unavailable' }));
    const draft = { mode: 'draft' } as const;
    expect(validatePlaylist([image, mapItem], library(), apps, limits, draft)).toEqual([]);
    const tooLong = { appId: APP_ID, durationMs: limits.maxImageItemDurationMs + 1 };
    expect(validatePlaylist([tooLong], library(), apps, limits, draft)).toMatchObject([
      { index: 0, code: 'duration_out_of_range' },
    ]);
    expect(validatePlaylist([tooLong], library(), apps, limits, draft)[0]?.message).toContain(
      'Wayfinding apps must be shown for',
    );
  });

  it('plays in one zone of a layout only: a second zone with a map is named', () => {
    const other = '55555555-5555-4555-8555-000000000041';
    const apps = withApp(mapApp(), mapApp({ ok: true, ...RESOLVED }, other));
    const lists = (band: DraftItem): Record<string, FixturePlaylist> => ({
      [ID.listDefault]: { name: 'Main', items: [mapItem] },
      [ID.listBand]: { name: 'Band', items: [band] },
    });
    const zones = bandZones(20, ID.listDefault, ID.listBand);
    expect(planLayout(lists(image), zones, { appsById: apps }).ok).toBe(true);
    const two = planLayout(lists({ appId: other, durationMs: 60_000 }), zones, { appsById: apps });
    expect(two.ok).toBe(false);
    if (two.ok) return;
    expect(two.issues).toMatchObject([
      { index: null, code: 'wayfinding_in_two_zones', path: 'zones[1].playlist' },
    ]);
  });
});

describe('a map with touch on and a web page in one publication', () => {
  const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
  const on = withApp(mapApp({ ok: true, ...RESOLVED, touch }));
  const off = withApp(mapApp());
  const playlist = (...items: DraftItem[]): FixturePlaylist => ({ name: 'Foyer', items });
  const MESSAGE =
    'A Wayfinding app with touch on cannot be sent to a screen together with a web page. Remove every web page, or switch touch off in the Wayfinding app.';

  // Where the two can meet: one playlist, two of a schedule, two zones of a layout.
  const zones = bandZones(20, ID.listDefault, ID.listBand);
  const lunch = {
    defaultPlaylistId: ID.listDefault,
    events: [{ playlistId: ID.listLunch, days: WEEKDAYS, start: '11:30', end: '14:00' }],
  };
  const plans = (first: DraftItem, second: DraftItem, appsById: Map<string, AppRecord>) => {
    const options = { appsById, webPagesEnabled: true };
    return {
      playlist: planSchedule(
        { [ID.listDefault]: playlist(first, image, second) },
        { defaultPlaylistId: ID.listDefault, events: [] },
        options,
      ),
      schedule: planSchedule(
        { [ID.listDefault]: playlist(first), [ID.listLunch]: playlist(image, second) },
        lunch,
        options,
      ),
      layout: planLayout(
        { [ID.listDefault]: playlist(first), [ID.listBand]: playlist(image, second) },
        zones,
        options,
      ),
    };
  };

  it('[B29.6] is refused in a playlist, a schedule and a layout, whichever comes first, in one sentence', () => {
    for (const [first, second] of [
      [mapItem, web],
      [web, mapItem],
    ] as const) {
      const refused = plans(first, second, on);
      const issue = { index: null, code: 'wayfinding_touch_with_web' };
      expect(refused.playlist).toEqual({
        ok: false,
        issues: [
          {
            ...issue,
            path: 'default.playlist',
            message: `In playlist "Foyer": ${MESSAGE}`,
          },
        ],
      });
      expect(refused.schedule).toEqual({
        ok: false,
        issues: [{ ...issue, path: 'schedule', message: MESSAGE }],
      });
      expect(refused.layout).toEqual({
        ok: false,
        issues: [{ ...issue, path: 'layout', message: MESSAGE }],
      });
    }
  });

  it('[B29.6] is refused when it is pushed as a playlist of its own', () => {
    const planned = planPublication({
      display: display(),
      items: [mapItem, web],
      mediaById: library(),
      appsById: on,
      limits,
      playback,
      route: route(),
      webPagesEnabled: true,
    });
    expect(planned).toEqual({
      ok: false,
      issues: [{ index: null, code: 'wayfinding_touch_with_web', message: MESSAGE }],
    });
  });

  it('is no matter with touch off, and a touch map plays beside anything that is no web page', () => {
    for (const planned of Object.values(plans(mapItem, web, off))) expect(planned.ok).toBe(true);
    for (const planned of Object.values(plans(mapItem, clock, on))) expect(planned.ok).toBe(true);
  });
});
