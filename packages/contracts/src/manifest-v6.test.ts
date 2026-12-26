// Manifest version 6 (CMS-18; docs/portal-v2/stage-c-web-pages.md section 4.1): versions 3, 4 and
// 5's shapes with one more item kind, `web`; versions 1 to 5 unchanged and closed to it.
import { describe, expect, it } from 'vitest';
import {
  isAppItem,
  isMediaItem,
  isWebItem,
  manifestItemFiles,
  manifestPlaylists,
  ManifestSchema,
  ManifestV3Schema,
  ManifestV4Schema,
  ManifestV5Schema,
  ManifestV6Schema,
  manifestZones,
  parseManifest,
  StoredManifestSchema,
  type ManifestItem,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SHA = 'ab'.repeat(32);

const media = (n: number, o: Record<string, unknown> = {}) => ({
  assetId: U(n),
  mediaType: 'image/png',
  kind: 'image',
  bytes: 10,
  sha256: SHA,
  durationMs: 5000,
  fit: 'contain',
  width: 4,
  height: 4,
  availableFrom: null,
  availableUntil: null,
  ...o,
});
const app = (n: number) => ({
  kind: 'app',
  appId: U(n),
  durationMs: 5000,
  content: {
    type: 'clock',
    settings: {
      hourCycle: '24',
      showSeconds: false,
      textColour: '#ffffff',
      backgroundColour: '#000000',
    },
  },
});
const FALLBACK = {
  assetId: U(90),
  mediaType: 'image/jpeg',
  bytes: 2048,
  sha256: 'cd'.repeat(32),
  fit: 'cover',
  width: 1920,
  height: 1080,
};
const web = (o: Record<string, unknown> = {}) => ({
  kind: 'web',
  appId: U(70),
  url: 'https://dashboard.example.com/board?id=7',
  pageWidthPx: 1920,
  durationMs: 60_000,
  fallback: FALLBACK,
  availableFrom: null,
  availableUntil: null,
  ...o,
});

const header = {
  publicationId: U(2),
  displayId: U(3),
  createdAt: '2026-12-13T00:00:00.000Z',
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  muted: true,
  timeZone: 'Australia/Sydney',
  transition: 'cut',
  shuffle: false,
  rotation: 0,
  workingHours: null,
};
const v6 = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...header,
  schemaVersion: 6,
  assets: [media(11), web(), app(12)],
  ...o,
});
const ZONES = [
  { rect: { x: 0, y: 0, width: 1440, height: 1080 }, count: 2, transition: 'cut', shuffle: false },
  {
    rect: { x: 1440, y: 0, width: 480, height: 1080 },
    count: 1,
    transition: 'fade',
    shuffle: true,
  },
];
const SCHEDULE = {
  playlists: [
    { count: 2, transition: 'cut', shuffle: false },
    { count: 1, transition: 'fade', shuffle: false },
  ],
  events: [
    {
      playlist: 1,
      days: [true, true, true, true, true, false, false],
      start: '09:00',
      end: '17:00',
    },
  ],
};

const issuesOf = (value: unknown): string[] => {
  const parsed = ManifestV6Schema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.') || i.message);
};

describe('manifest v6: the three shapes', () => {
  it('accepts flat items, a schedule or zones, through every entry point', () => {
    for (const value of [v6(), v6({ schedule: SCHEDULE }), v6({ zones: ZONES })]) {
      expect(issuesOf(value)).toEqual([]);
      expect(ManifestSchema.safeParse(value).success).toBe(true);
      expect(parseManifest(value)).toMatchObject({ ok: true, manifest: { schemaVersion: 6 } });
    }
  });

  it('refuses a schedule and zones together', () => {
    expect(issuesOf(v6({ schedule: SCHEDULE, zones: ZONES }))).toEqual(['zones']);
  });

  it('applies version 4 and 5 checks to their shapes', () => {
    expect(
      issuesOf(v6({ schedule: { ...SCHEDULE, playlists: SCHEDULE.playlists.slice(0, 1) } })),
    ).toContain('schedule.playlists');
    expect(issuesOf(v6({ zones: [ZONES[0], { ...ZONES[1], count: 2 }] }))).toEqual(['zones']);
    const overlapping = [
      ZONES[0],
      { ...ZONES[1], rect: { x: 1400, y: 0, width: 520, height: 1080 } },
    ];
    expect(issuesOf(v6({ zones: overlapping }))).toEqual(['zones.1.rect']);
  });

  it('takes null for neither schedule nor zones: absent is the only way to say none', () => {
    expect(issuesOf(v6({ schedule: null }))).toEqual(['schedule']);
    expect(issuesOf(v6({ zones: null }))).toEqual(['zones']);
  });

  it('accepts a manifest of web items only, and one without a fallback', () => {
    expect(issuesOf(v6({ assets: [web()] }))).toEqual([]);
    expect(issuesOf(v6({ assets: [web({ fallback: null })] }))).toEqual([]);
  });

  it('keeps every other field of version 3 required and the object strict', () => {
    const { timeZone: _dropped, ...noZone } = v6();
    expect(issuesOf(noZone)).toEqual(['timeZone']);
    expect(issuesOf(v6({ layoutId: U(5) }))).toEqual(['Unrecognized key: "layoutId"']);
  });
});

describe('manifest v6: the web item', () => {
  const itemIssues = (o: Record<string, unknown>) => issuesOf(v6({ assets: [web(o)] }));

  it('is strict and needs every field', () => {
    expect(itemIssues({ title: 'Board' })).toEqual(['assets.0']);
    for (const field of [
      'appId',
      'url',
      'pageWidthPx',
      'durationMs',
      'fallback',
      'availableFrom',
    ]) {
      const item: Record<string, unknown> = web();
      delete item[field];
      expect(issuesOf(v6({ assets: [item] })).length, field).toBeGreaterThan(0);
    }
  });

  it('takes the page width from 320 to 3840 whole pixels', () => {
    for (const pageWidthPx of [320, 1280, 1920, 3840])
      expect(itemIssues({ pageWidthPx })).toEqual([]);
    for (const pageWidthPx of [319, 3841, 1920.5, 0, '1920']) {
      expect(itemIssues({ pageWidthPx }).length, String(pageWidthPx)).toBeGreaterThan(0);
    }
  });

  it('takes a time on screen up to 24 hours', () => {
    expect(itemIssues({ durationMs: 86_400_000 })).toEqual([]);
    expect(itemIssues({ durationMs: 86_400_001 }).length).toBeGreaterThan(0);
    expect(itemIssues({ durationMs: 0 }).length).toBeGreaterThan(0);
  });

  it('takes only a canonical public https address', () => {
    for (const url of [
      'http://dashboard.example.com/',
      'https://dashboard.example.com', // not canonical: the href ends with a slash
      'HTTPS://dashboard.example.com/',
      'https://127.0.0.1/',
      'https://localhost/',
      'https://user@dashboard.example.com/',
      'https://dashboard.example.com:8443/',
      'javascript:alert(1)',
      `https://example.com/${'a'.repeat(2048)}`,
    ]) {
      expect(itemIssues({ url }).length, url).toBeGreaterThan(0);
    }
    // The end-to-end stack's names under .test read back (section 9).
    expect(itemIssues({ url: 'https://pages.test/dashboard' })).toEqual([]);
  });

  it('checks the availability window as a media item’s', () => {
    expect(
      itemIssues({ availableFrom: '2030-01-01T00:00', availableUntil: '2030-01-02T00:00' }),
    ).toEqual([]);
    expect(
      itemIssues({ availableFrom: '2030-01-02T00:00', availableUntil: '2030-01-01T00:00' }),
    ).toEqual(['assets.0.availableUntil']);
  });

  it('takes a JPEG or PNG fallback, strict, with every field', () => {
    expect(itemIssues({ fallback: { ...FALLBACK, mediaType: 'image/png' } })).toEqual([]);
    expect(
      itemIssues({ fallback: { ...FALLBACK, mediaType: 'video/mp4' } }).length,
    ).toBeGreaterThan(0);
    expect(itemIssues({ fallback: { ...FALLBACK, kind: 'image' } }).length).toBeGreaterThan(0);
    const { sha256: _dropped, ...noHash } = FALLBACK;
    expect(itemIssues({ fallback: noHash }).length).toBeGreaterThan(0);
    // The note's bare id is not enough to download and check the image.
    expect(itemIssues({ fallback: undefined, fallbackAssetId: U(90) }).length).toBeGreaterThan(0);
  });

  it('holds a fallback that repeats a media item to the same bytes', () => {
    const same = media(90, { mediaType: 'image/jpeg', bytes: 2048, sha256: FALLBACK.sha256 });
    expect(issuesOf(v6({ assets: [same, web()] }))).toEqual([]);
    expect(issuesOf(v6({ assets: [media(90), web()] }))).toEqual(['assets.1']);
    expect(issuesOf(v6({ assets: [web(), web({ fallback: { ...FALLBACK, bytes: 1 } })] }))).toEqual(
      ['assets.1'],
    );
  });
});

describe('versions 1 to 5 stay closed to web items', () => {
  const v3 = { ...header, schemaVersion: 3, assets: [media(11), app(12)] };
  it('refuses a web item in versions 3, 4 and 5', () => {
    expect(ManifestV3Schema.safeParse(v3).success).toBe(true);
    expect(ManifestV3Schema.safeParse({ ...v3, assets: [media(11), web()] }).success).toBe(false);
    expect(
      ManifestV4Schema.safeParse({
        ...v3,
        schemaVersion: 4,
        assets: [media(11), web(), app(12)],
        schedule: SCHEDULE,
      }).success,
    ).toBe(false);
    expect(
      ManifestV5Schema.safeParse({
        ...v3,
        schemaVersion: 5,
        assets: [media(11), web(), app(12)],
        zones: ZONES,
      }).success,
    ).toBe(false);
    expect(parseManifest({ ...v3, assets: [web()] })).toMatchObject({
      ok: false,
      reason: 'malformed',
    });
  });

  it('refuses a web page as a built-in app’s content', () => {
    const content = { type: 'web', settings: { url: 'https://example.com/', pageWidthPx: 1920 } };
    expect(ManifestV3Schema.safeParse({ ...v3, assets: [{ ...app(12), content }] }).success).toBe(
      false,
    );
  });
});

describe('manifest v6: the helpers', () => {
  const items = [media(11), web(), app(12), web({ fallback: null })] as ManifestItem[];

  it('isMediaItem is true for images and videos only', () => {
    expect(items.map(isMediaItem)).toEqual([true, false, false, false]);
    expect(isMediaItem(media(13, { kind: 'video', mediaType: 'video/mp4' }) as ManifestItem)).toBe(
      true,
    );
    // A kind added later is not media: the test is positive.
    expect(isMediaItem({ ...app(12), kind: 'future' } as unknown as ManifestItem)).toBe(false);
    expect(items.map(isAppItem)).toEqual([false, false, true, false]);
    expect(items.map(isWebItem)).toEqual([false, true, false, true]);
  });

  it('manifestItemFiles names a media item’s file and a web item’s fallback', () => {
    expect(items.map((item) => manifestItemFiles(item).map((f) => f.assetId))).toEqual([
      [U(11)],
      [U(90)],
      [],
      [],
    ]);
  });

  it('gives the playlists and zones of each shape', () => {
    const flat = ManifestSchema.parse(v6());
    expect(manifestPlaylists(flat)).toEqual([
      { from: 0, count: 3, transition: 'cut', shuffle: false },
    ]);
    expect(manifestZones(flat)).toEqual([flat]);

    const scheduled = ManifestSchema.parse(v6({ schedule: SCHEDULE }));
    expect(manifestPlaylists(scheduled).map((s) => [s.from, s.count])).toEqual([
      [0, 2],
      [2, 1],
    ]);
    expect(manifestZones(scheduled)).toEqual([scheduled]);

    const zoned = ManifestSchema.parse(v6({ zones: ZONES }));
    expect(manifestPlaylists(zoned).map((s) => [s.from, s.count, s.transition])).toEqual([
      [0, 2, 'cut'],
      [2, 1, 'fade'],
    ]);
    const views = manifestZones(zoned);
    expect(views.map((v) => v.schemaVersion)).toEqual([6, 6]);
    expect(views.map((v) => v.contentRect)).toEqual(ZONES.map((z) => z.rect));
    expect(views.map((v) => v.assets.length)).toEqual([2, 1]);
    // Each view is a valid flat version 6 manifest of its own, with no zones.
    for (const view of views) {
      expect('zones' in view).toBe(false);
      expect(issuesOf(view)).toEqual([]);
    }
  });
});

describe('parseManifest with the newest version its caller reads', () => {
  it('reports a newer document as unsupported, naming the versions the caller reads', () => {
    expect(parseManifest(v6(), 5)).toEqual({
      ok: false,
      reason: 'unsupported_version',
      message: 'manifest schemaVersion 6 is not supported (expected 1, 2, 3, 4 or 5)',
    });
    expect(parseManifest(v6())).toMatchObject({ ok: true });
    expect(parseManifest({ ...v6(), schemaVersion: 3, assets: [media(11)] }, 5)).toMatchObject({
      ok: true,
    });
  });

  it('reads every version in a stored record, version 6 included (stored-state level 2)', () => {
    // What a device writes is held by the level its supervisor writes
    // (DEVICE_STORED_MANIFEST_VERSION of @tinnox/player-state); this is what a record may hold.
    expect(StoredManifestSchema.safeParse(v6()).success).toBe(true);
    // Version 7 has its own shape (manifest-v7.test.ts): a version 6 body under 7 is not it.
    expect(StoredManifestSchema.safeParse({ ...v6(), schemaVersion: 8 }).success).toBe(false);
    expect(
      StoredManifestSchema.safeParse({ ...v6(), schemaVersion: 3, assets: [media(11), app(12)] })
        .success,
    ).toBe(true);
  });
});
