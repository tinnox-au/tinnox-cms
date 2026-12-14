/**
 * Publishing a web page (CMS-18, build step 6; docs/portal-v2/stage-c-web-pages.md sections 4.1,
 * 4.3 and 6): a web item resolved into manifest version 6 behind both switches, the route's
 * capability and the one-zone rule, its fallback image a file of the manifest, and its address in
 * the manifest and in no issue.
 */
import { describe, expect, it } from 'vitest';
import {
  ManifestV6Schema,
  manifestItemFiles,
  type CapabilityProfile,
  type Manifest,
} from '@tinnox/contracts';
import { checkCapabilities } from './capability.ts';
import {
  EVERY_DAY,
  ID,
  OTHER_WEB_URL,
  WEB_URL,
  appsWithWeb,
  bandZones,
  display,
  fallbackRecord,
  library,
  limits,
  planLayout,
  planSchedule,
  playback,
  route,
  webPage,
  type FixturePlaylist,
} from './fixtures.test-support.ts';
import {
  buildManifest,
  manifestAssetIds,
  manifestVersionFor,
  planPublication,
  type PlanPublicationResult,
} from './manifest.ts';
import type { PlannedPublication } from './planned.ts';
import { webFallbackOf } from './playlist.ts';
import type { AppRecord, DraftItem, MediaRecord, PublishIssue } from './types.ts';

const image = (mediaId: string): DraftItem => ({ mediaId, durationMs: 5000, fit: null });
const app = (appId: string, durationMs = 60_000): DraftItem => ({ appId, durationMs });
const identity = {
  publicationId: '33333333-3333-4333-8333-000000000006',
  createdAt: new Date('2026-12-14T00:00:00Z'),
};

function plan(
  items: readonly DraftItem[],
  options: {
    webPagesEnabled?: boolean;
    appsById?: ReadonlyMap<string, AppRecord>;
    mediaById?: ReadonlyMap<string, MediaRecord>;
    profile?: Partial<CapabilityProfile>;
    defaultFit?: 'contain' | 'cover';
  } = {},
): PlanPublicationResult {
  const base = route();
  const profile = { ...base.capabilities(), ...options.profile };
  return planPublication({
    display: display({ defaultFit: options.defaultFit ?? 'contain' }),
    items,
    mediaById: options.mediaById ?? library(),
    appsById: options.appsById ?? appsWithWeb(),
    limits,
    playback,
    route: { capabilities: () => profile, validate: (d) => checkCapabilities(d, profile) },
    ...(options.webPagesEnabled === undefined ? {} : { webPagesEnabled: options.webPagesEnabled }),
  });
}

function planned(result: PlanPublicationResult): PlannedPublication {
  if (!result.ok) throw new Error(`refused: ${result.issues.map((i) => i.code).join(', ')}`);
  return result.draft;
}

function issuesOf(result: PlanPublicationResult): readonly PublishIssue[] {
  if (result.ok) throw new Error('expected a refusal');
  return result.issues;
}

/** No issue names a web page's address or its host (section 2.3). */
function expectNoAddress(issues: readonly PublishIssue[]): void {
  for (const issue of issues) {
    for (const secret of [WEB_URL, OTHER_WEB_URL, 'example.com', 'example.org', 'share=']) {
      expect(issue.message).not.toContain(secret);
      expect(issue.path ?? '').not.toContain(secret);
    }
  }
}

describe('a web item at publish (CMS-18 section 4.1)', () => {
  it('is refused while either switch is off, and by default, never naming the address', () => {
    for (const result of [
      plan([image(ID.jpeg), app(ID.web)]),
      plan([image(ID.jpeg), app(ID.web)], { webPagesEnabled: false }),
    ]) {
      const issues = issuesOf(result);
      expect(issues.map((i) => [i.index, i.code])).toEqual([[1, 'web_pages_not_enabled']]);
      expectNoAddress(issues);
    }
  });

  it('is resolved with both switches on: the stored address and width, the item time, the fallback image', () => {
    const draft = planned(plan([image(ID.jpeg), app(ID.web, 90_000)], { webPagesEnabled: true }));
    expect(draft.items[1]).toEqual({
      kind: 'web',
      appId: ID.web,
      url: WEB_URL,
      pageWidthPx: 1280,
      durationMs: 90_000,
      fallback: {
        assetId: ID.fallback,
        mediaType: 'image/png',
        bytes: 2048,
        sha256: 'd'.repeat(64),
        fit: 'contain',
        width: 1920,
        height: 1080,
      },
      availableFrom: null,
      availableUntil: null,
    });
  });

  it('gives the fallback image the screen’s default fit, as an image item without a fit of its own', () => {
    const draft = planned(plan([app(ID.web)], { webPagesEnabled: true, defaultFit: 'cover' }));
    const [item] = draft.items;
    expect(item?.kind === 'web' ? item.fallback?.fit : undefined).toBe('cover');
  });

  it('writes no window: a web page stores none, and its fallback image’s own window is not the page’s', () => {
    const windowed = { ...fallbackRecord, availableUntil: '2026-01-01T00:00' };
    const appsById = new Map<string, AppRecord>([[ID.web, webPage(ID.web, windowed)]]);
    const [item] = planned(plan([app(ID.web)], { webPagesEnabled: true, appsById })).items;
    expect(item).toMatchObject({ kind: 'web', availableFrom: null, availableUntil: null });
  });

  it('carries a null fallback for a web page that names none', () => {
    const [item] = planned(plan([app(ID.otherWeb)], { webPagesEnabled: true })).items;
    expect(item).toMatchObject({ kind: 'web', url: OTHER_WEB_URL, fallback: null });
  });

  it('is written as a version 6 manifest that parses, whose files include the fallback image', () => {
    const draft = planned(
      plan([image(ID.jpeg), app(ID.web), app(ID.clock), app(ID.otherWeb)], {
        webPagesEnabled: true,
      }),
    );
    expect(manifestVersionFor(draft)).toBe(6);
    const manifest = buildManifest(draft, identity);
    expect(ManifestV6Schema.parse(manifest)).toEqual(manifest);
    expect(manifestAssetIds(manifest)).toEqual([ID.jpeg, ID.fallback]);
    expect(manifest.assets.flatMap(manifestItemFiles).map((f) => f.assetId)).toEqual([
      ID.jpeg,
      ID.fallback,
    ]);
  });

  it('refuses a fallback image that was deleted, or that is not a ready JPEG or PNG image', () => {
    const cases: [MediaRecord | null, string][] = [
      [null, 'media_missing'],
      [{ ...fallbackRecord, status: 'processing' }, 'media_not_ready'],
      [{ ...fallbackRecord, kind: 'video', mimeType: 'video/mp4' }, 'media_not_ready'],
      [{ ...fallbackRecord, mimeType: 'image/webp' as never }, 'media_not_ready'],
      [{ ...fallbackRecord, sha256: null }, 'media_not_ready'],
      [{ ...fallbackRecord, id: ID.jpeg }, 'media_missing'],
    ];
    for (const [fallback, code] of cases) {
      const record = webPage(ID.web, fallback, { fallbackMediaId: ID.fallback });
      const appsById = new Map<string, AppRecord>([[ID.web, record]]);
      const issues = issuesOf(plan([app(ID.web)], { webPagesEnabled: true, appsById }));
      expect(issues.map((i) => [i.index, i.code])).toEqual([[0, code]]);
      expectNoAddress(issues);
    }
  });

  it('webFallbackOf: none, found, missing', () => {
    expect(webFallbackOf(webPage(ID.web, null), 'contain')).toEqual({ ok: true, fallback: null });
    expect(webFallbackOf(webPage(ID.web), 'cover')).toMatchObject({
      ok: true,
      fallback: { assetId: ID.fallback, fit: 'cover' },
    });
    expect(
      webFallbackOf(webPage(ID.web, null, { fallbackMediaId: ID.fallback }), 'contain'),
    ).toEqual({ ok: false, problem: 'missing' });
  });

  it('is refused on a route without web pages, whatever the switches say', () => {
    const issues = issuesOf(
      plan([image(ID.jpeg), app(ID.web)], { webPagesEnabled: true, profile: { webPages: false } }),
    );
    expect(issues.map((i) => [i.index, i.code])).toEqual([[1, 'web_pages_not_enabled']]);
    expectNoAddress(issues);
  });

  it('judges the fallback image against the route as an image item: its type, fit and size', () => {
    const issues = issuesOf(
      plan([app(ID.web)], {
        webPagesEnabled: true,
        profile: { mediaTypes: ['image/jpeg'], fitModes: ['cover'], maxAssetBytes: 1024 },
      }),
    );
    expect(issues.map((i) => [i.index, i.code])).toEqual([
      [0, 'unsupported_media_type'],
      [0, 'unsupported_fit'],
      [0, 'asset_too_large'],
    ]);
    expectNoAddress(issues);
  });

  it('counts a web item once against the route’s item limit', () => {
    const items = [app(ID.web), app(ID.otherWeb), image(ID.jpeg)];
    expect(plan(items, { webPagesEnabled: true, profile: { maxItems: 3 } }).ok).toBe(true);
    expect(
      issuesOf(plan(items, { webPagesEnabled: true, profile: { maxItems: 2 } })).map((i) => i.code),
    ).toEqual(['too_many_items']);
  });
});

describe('a publication with no web item keeps its manifest version (section 4.1)', () => {
  it('is version 1, 3, 4 or 5 as before, with the switches on', () => {
    const v = (result: PlanPublicationResult) => manifestVersionFor(planned(result));
    expect(v(plan([image(ID.jpeg)], { webPagesEnabled: true }))).toBe(1);
    expect(v(plan([image(ID.jpeg), app(ID.clock)], { webPagesEnabled: true }))).toBe(3);
    const lists: Record<string, FixturePlaylist> = {
      [ID.listDefault]: { name: 'Default', items: [image(ID.jpeg)] },
      [ID.listBand]: { name: 'Band', items: [app(ID.clock)] },
    };
    expect(
      v(
        planSchedule(
          lists,
          {
            defaultPlaylistId: ID.listDefault,
            events: [{ playlistId: ID.listBand, days: EVERY_DAY, start: '09:00', end: '10:00' }],
          },
          { webPagesEnabled: true, appsById: appsWithWeb() },
        ),
      ),
    ).toBe(4);
    expect(
      v(
        planLayout(lists, bandZones(15, ID.listDefault, ID.listBand), {
          webPagesEnabled: true,
          appsById: appsWithWeb(),
        }),
      ),
    ).toBe(5);
  });
});

describe('web items in a schedule and a layout (sections 4.3 and 6)', () => {
  const lists = (band: readonly DraftItem[]): Record<string, FixturePlaylist> => ({
    [ID.listDefault]: { name: 'Default', items: [image(ID.jpeg), app(ID.web)] },
    [ID.listBand]: { name: 'Band', items: band },
  });

  it('writes version 6 with a schedule', () => {
    const draft = planned(
      planSchedule(
        lists([app(ID.otherWeb)]),
        {
          defaultPlaylistId: ID.listDefault,
          events: [{ playlistId: ID.listBand, days: EVERY_DAY, start: '09:00', end: '10:00' }],
        },
        { webPagesEnabled: true, appsById: appsWithWeb() },
      ),
    );
    const manifest: Manifest = buildManifest(draft, identity);
    expect(manifest.schemaVersion).toBe(6);
    expect('schedule' in manifest && manifest.schedule !== undefined).toBe(true);
  });

  it('refuses a schedule’s web item while a switch is off, at the playlist that holds it', () => {
    const issues = issuesOf(
      planSchedule(
        lists([image(ID.png)]),
        { defaultPlaylistId: ID.listDefault, events: [] },
        { appsById: appsWithWeb() },
      ),
    );
    expect(issues.map((i) => [i.code, i.path])).toEqual([
      ['web_pages_not_enabled', 'default.items[1]'],
    ]);
    expectNoAddress(issues);
  });

  it('takes web items in one zone of a layout, as version 6 with zones', () => {
    const draft = planned(
      planLayout(lists([app(ID.clock)]), bandZones(15, ID.listDefault, ID.listBand), {
        webPagesEnabled: true,
        appsById: appsWithWeb(),
      }),
    );
    const manifest = buildManifest(draft, identity);
    expect(manifest.schemaVersion).toBe(6);
    expect('zones' in manifest ? manifest.zones?.length : 0).toBe(2);
  });

  it('refuses web items in more than one zone, naming every zone after the first', () => {
    const issues = issuesOf(
      planLayout(lists([app(ID.otherWeb)]), bandZones(15, ID.listDefault, ID.listBand), {
        webPagesEnabled: true,
        appsById: appsWithWeb(),
      }),
    );
    expect(issues.map((i) => [i.code, i.path])).toEqual([
      ['web_in_more_than_one_zone', 'zones[1].playlist'],
    ]);
    expect(issues[0]?.message).toBe(
      "Zone 2 of the layout plays a web page, and so does zone 1. Web pages can play in one zone of a layout only: remove them from the other zones' playlists, or assign other content.",
    );
    expectNoAddress(issues);
  });

  it('refuses one playlist with a web page in two zones', () => {
    const issues = issuesOf(
      planLayout(lists([]), bandZones(15, ID.listDefault, ID.listDefault), {
        webPagesEnabled: true,
        appsById: appsWithWeb(),
      }),
    );
    expect(issues.map((i) => i.code)).toEqual(['web_in_more_than_one_zone']);
  });

  it('refuses a layout’s web item while a switch is off before the zone rule', () => {
    const issues = issuesOf(
      planLayout(lists([app(ID.otherWeb)]), bandZones(15, ID.listDefault, ID.listBand), {
        appsById: appsWithWeb(),
      }),
    );
    expect(issues.map((i) => [i.code, i.path])).toEqual([
      ['web_pages_not_enabled', 'zones[0].items[1]'],
      ['web_pages_not_enabled', 'zones[1].items[0]'],
    ]);
  });
});
