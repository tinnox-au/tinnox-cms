// A map in a publication (docs/wayfinding-plan.md section 6.5, step 3.1): a draft that holds a
// wayfinding item is written as manifest version 7, field by field, and a push compares each of
// its fields with what the screen was last given. Resolving a playlist item into one is the
// push's (the second part of step 3.1); these tests put the resolved item into a draft.
import { describe, expect, it } from 'vitest';
import { ManifestV7Schema, isWayfindingItem } from '@tinnox/contracts';
import {
  ID,
  appsWithWeb,
  display,
  library,
  limits,
  playback,
  route,
} from './fixtures.test-support.ts';
import { checkCapabilities } from './capability.ts';
import { buildManifest, manifestVersionFor, planPublication } from './manifest.ts';
import { firstDraftManifestDifference } from './push.ts';
import type { DraftItem, PublicationDraft, ResolvedWayfindingItem } from './types.ts';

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
        message: `Item 2 is a map, which ${profile.label} cannot show.`,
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
