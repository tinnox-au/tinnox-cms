// Manifest version 7 (docs/wayfinding-plan.md section 6.5, step 3.1): version 6's shapes with one
// more item kind, `wayfinding`; versions 1 to 6 unchanged and closed to it.
import { describe, expect, it } from 'vitest';
import {
  isAppItem,
  isMediaItem,
  isWayfindingItem,
  isWebItem,
  LIBRARY_APP_TYPES,
  APP_TYPES,
  manifestItemDownloads,
  manifestItemFiles,
  ManifestSchema,
  ManifestV6Schema,
  ManifestV7Schema,
  MANIFEST_VERSIONS,
  parseManifest,
  PUBLISH_REJECTION_CODES,
  StoredManifestSchema,
  WayfindingAppCreateSchema,
  WayfindingAppPatchSchema,
  WayfindingScreenSettingsSchema,
  type ManifestItem,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SHA = 'ab'.repeat(32);

const media = (n: number) => ({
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
});
const web = () => ({
  kind: 'web',
  appId: U(70),
  url: 'https://dashboard.example.com/board?id=7',
  pageWidthPx: 1920,
  durationMs: 60_000,
  fallback: null,
  availableFrom: null,
  availableUntil: null,
});
const CODE = `https://map.example.com/#t=${'A'.repeat(43)}`;
const wayfinding = (o: Record<string, unknown> = {}) => ({
  kind: 'wayfinding',
  appId: U(80),
  durationMs: 60_000,
  map: { assetId: U(81), bytes: 2048, sha256: 'cd'.repeat(32) },
  hereRef: 'main-gate',
  facingDegrees: 90,
  categories: ['food', 'services'],
  code: CODE,
  ...o,
});
const header = {
  publicationId: U(2),
  displayId: U(3),
  createdAt: '2026-12-21T00:00:00.000Z',
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  muted: true,
  timeZone: 'Australia/Sydney',
  transition: 'cut',
  shuffle: false,
  rotation: 0,
  workingHours: null,
};
const v7 = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...header,
  schemaVersion: 7,
  assets: [media(11), wayfinding(), web()],
  ...o,
});
const itemIssues = (item: Record<string, unknown>): string[] => {
  const parsed = ManifestV7Schema.safeParse(v7({ assets: [item] }));
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.') || i.message);
};

describe('manifest v7: version 6 with the wayfinding item', () => {
  it('accepts flat items, a schedule or zones, through every entry point', () => {
    const zones = [
      {
        rect: { x: 0, y: 0, width: 1440, height: 1080 },
        count: 2,
        transition: 'cut',
        shuffle: false,
      },
      {
        rect: { x: 1440, y: 0, width: 480, height: 1080 },
        count: 1,
        transition: 'cut',
        shuffle: false,
      },
    ];
    const schedule = {
      playlists: [
        { count: 2, transition: 'cut', shuffle: false },
        { count: 1, transition: 'cut', shuffle: false },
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
    for (const doc of [v7(), v7({ zones }), v7({ schedule }), v7({ assets: [wayfinding()] })]) {
      expect(ManifestV7Schema.safeParse(doc).success).toBe(true);
      expect(ManifestSchema.safeParse(doc).success).toBe(true);
      expect(parseManifest(doc, 7)).toMatchObject({ ok: true });
    }
    expect(ManifestV7Schema.safeParse(v7({ zones, schedule })).success).toBe(false);
  });

  it('is the newest version, and version 6 stays closed to the item', () => {
    expect(MANIFEST_VERSIONS.at(-1)).toBe(7);
    expect(ManifestV6Schema.safeParse(v7({ schemaVersion: 6 })).success).toBe(false);
    expect(
      ManifestV6Schema.safeParse(v7({ schemaVersion: 6, assets: [media(11), web()] })).success,
    ).toBe(true);
  });

  it('is unsupported to a caller that reads up to 6, which a released player is', () => {
    expect(parseManifest(v7(), 6)).toEqual({
      ok: false,
      reason: 'unsupported_version',
      message: 'manifest schemaVersion 7 is not supported (expected 1, 2, 3, 4, 5 or 6)',
    });
    // The default is the newest version the contract has: the server's own readers pass nothing.
    expect(parseManifest(v7())).toMatchObject({ ok: true });
  });

  it('is a stored format of level 3: a stored record reads it (step 3.3)', () => {
    // What a device writes is held by the level its supervisor writes
    // (DEVICE_STORED_MANIFEST_VERSION of @tinnox/player-state, still 6 in the first of the two
    // releases); this is what a record may hold.
    expect(StoredManifestSchema.safeParse(v7()).success).toBe(true);
    expect(StoredManifestSchema.safeParse({ ...v7(), schemaVersion: 8 }).success).toBe(false);
    expect(
      StoredManifestSchema.safeParse(v7({ schemaVersion: 6, assets: [media(11), web()] })).success,
    ).toBe(true);
  });
});

describe('manifest v7: the wayfinding item', () => {
  it('is strict and needs every field', () => {
    expect(itemIssues(wayfinding())).toEqual([]);
    expect(itemIssues(wayfinding({ extra: 1 }))).not.toEqual([]);
    for (const key of [
      'appId',
      'durationMs',
      'map',
      'hereRef',
      'facingDegrees',
      'categories',
      'code',
    ]) {
      const item: Record<string, unknown> = wayfinding();
      delete item[key];
      expect(itemIssues(item), key).not.toEqual([]);
    }
  });

  it('names its map by id, size and SHA-256, up to the size a map document may have', () => {
    const map = { assetId: U(81), bytes: 2, sha256: SHA };
    expect(itemIssues(wayfinding({ map }))).toEqual([]);
    expect(itemIssues(wayfinding({ map: { ...map, bytes: 8 * 1024 * 1024 } }))).toEqual([]);
    expect(itemIssues(wayfinding({ map: { ...map, bytes: 8 * 1024 * 1024 + 1 } }))).not.toEqual([]);
    expect(itemIssues(wayfinding({ map: { ...map, bytes: 1 } }))).not.toEqual([]);
    expect(itemIssues(wayfinding({ map: { ...map, sha256: 'AB'.repeat(32) } }))).not.toEqual([]);
    expect(itemIssues(wayfinding({ map: { ...map, mediaType: 'application/json' } }))).not.toEqual(
      [],
    );
  });

  it('faces a whole number of degrees from 0 to 359', () => {
    for (const ok of [0, 359]) expect(itemIssues(wayfinding({ facingDegrees: ok }))).toEqual([]);
    for (const bad of [-1, 360, 90.5, '90']) {
      expect(itemIssues(wayfinding({ facingDegrees: bad })), String(bad)).not.toEqual([]);
    }
  });

  it('may say that the map takes touch: all three facts, whole numbers within their bounds, and no other', () => {
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    for (const ok of [
      touch,
      { idleSeconds: 30, panelDiagonalMm: 250, panelLowerEdgeMm: 0 },
      { idleSeconds: 180, panelDiagonalMm: 3000, panelLowerEdgeMm: 2000 },
      { ...touch, panelDiagonalMm: null },
      { ...touch, panelLowerEdgeMm: null },
    ]) {
      expect(itemIssues(wayfinding({ touch: ok })), JSON.stringify(ok)).toEqual([]);
    }
    for (const bad of [
      { ...touch, idleSeconds: 29 },
      { ...touch, idleSeconds: 181 },
      { ...touch, idleSeconds: 60.5 },
      { ...touch, idleSeconds: null },
      { ...touch, idleSeconds: '60' },
      { ...touch, panelDiagonalMm: 249 },
      { ...touch, panelDiagonalMm: 3001 },
      { ...touch, panelDiagonalMm: 1092.2 },
      { ...touch, panelLowerEdgeMm: -1 },
      { ...touch, panelLowerEdgeMm: 2001 },
      { ...touch, panelLowerEdgeMm: 800.5 },
      { panelDiagonalMm: 1092, panelLowerEdgeMm: 800 },
      { idleSeconds: 60, panelLowerEdgeMm: 800 },
      { idleSeconds: 60, panelDiagonalMm: 1092 },
      { ...touch, warnSeconds: 20 },
      {},
      null,
      true,
    ]) {
      expect(itemIssues(wayfinding({ touch: bad })), JSON.stringify(bad)).not.toEqual([]);
    }
  });

  it('is given back as it came, with the touch object and without it', () => {
    const items = [
      wayfinding(),
      wayfinding({ touch: { idleSeconds: 60, panelDiagonalMm: null, panelLowerEdgeMm: null } }),
    ];
    // As text: an absent object is not written as `undefined` or null.
    const text = JSON.stringify(v7({ assets: items }));
    expect(JSON.stringify(ManifestV7Schema.parse(JSON.parse(text)).assets)).toBe(
      JSON.stringify(items),
    );
  });

  it('takes a place reference, and the known categories at most once each', () => {
    expect(itemIssues(wayfinding({ hereRef: 'B1.G-01' }))).toEqual([]);
    expect(itemIssues(wayfinding({ hereRef: 'main gate' }))).not.toEqual([]);
    expect(itemIssues(wayfinding({ hereRef: '' }))).not.toEqual([]);
    expect(itemIssues(wayfinding({ categories: [] }))).toEqual([]);
    expect(itemIssues(wayfinding({ categories: ['food', 'food'] }))).not.toEqual([]);
    expect(itemIssues(wayfinding({ categories: ['weapons'] }))).not.toEqual([]);
  });

  it('carries a link’s address on an https host with the token in the fragment, or no code', () => {
    expect(itemIssues(wayfinding({ code: null }))).toEqual([]);
    for (const bad of [
      `http://map.example.com/#t=${'A'.repeat(43)}`,
      `https://map.example.com/#t=${'A'.repeat(42)}`,
      `https://map.example.com/?t=${'A'.repeat(43)}`,
      `https://map.example.com/x#t=${'A'.repeat(43)}`,
      `https://user@map.example.com/#t=${'A'.repeat(43)}`,
      `https://map.example.com/#t=${'A'.repeat(43)}&from=x`,
      'javascript:alert(1)',
      '',
    ]) {
      expect(itemIssues(wayfinding({ code: bad })), bad).not.toEqual([]);
    }
    // http is this machine's only, where a development or test stack's map host is.
    for (const local of [
      'http://localhost:5177',
      'http://localhost',
      'http://127.0.0.1:5175',
      'http://[::1]:5175',
    ]) {
      expect(itemIssues(wayfinding({ code: `${local}/#t=${'A'.repeat(43)}` })), local).toEqual([]);
    }
    for (const far of [
      'http://localhost.example.com',
      'http://10.0.0.5:5177',
      'http://map.localhost',
      'http://[::2]:5175',
      // No host at all, an empty label, a label that starts or ends with a hyphen.
      'https://.',
      'https://a..b',
      'https://-a.example.com',
      'https://a-.example.com',
      // A port that starts with a zero, and one too long.
      'https://map.example.com:0443',
      'https://map.example.com:123456',
    ]) {
      expect(itemIssues(wayfinding({ code: `${far}/#t=${'A'.repeat(43)}` })), far).not.toEqual([]);
    }
    // A host with a port is a development or test host: the address is the link's own.
    expect(
      itemIssues(wayfinding({ code: `https://map.localhost:8443/#t=${'A'.repeat(43)}` })),
    ).toEqual([]);
  });
});

describe('manifest v7: the helpers', () => {
  const items = ManifestV7Schema.parse(v7()).assets as ManifestItem[];

  it('tells a wayfinding item from every other kind', () => {
    expect(items.map(isWayfindingItem)).toEqual([false, true, false]);
    expect(items.map(isMediaItem)).toEqual([true, false, false]);
    expect(items.map(isAppItem)).toEqual([false, false, false]);
    expect(items.map(isWebItem)).toEqual([false, false, true]);
  });

  it('names no media file for a wayfinding item: its map is not a media asset', () => {
    expect(items.map((item) => manifestItemFiles(item).length)).toEqual([1, 0, 0]);
  });

  it('names the map among the files a player downloads, as JSON', () => {
    const files = items.map((item) =>
      manifestItemDownloads(item).map(({ assetId, mediaType, bytes, sha256 }) => ({
        assetId,
        mediaType,
        bytes,
        sha256,
      })),
    );
    expect(files).toEqual([
      [{ assetId: U(11), mediaType: 'image/png', bytes: 10, sha256: SHA }],
      [{ assetId: U(81), mediaType: 'application/json', bytes: 2048, sha256: 'cd'.repeat(32) }],
      [],
    ]);
  });
});

describe('the wayfinding app', () => {
  it('is an app row’s type, and not a built-in app', () => {
    expect(LIBRARY_APP_TYPES).toContain('wayfinding');
    expect(APP_TYPES).not.toContain('wayfinding');
  });

  it('stores the map, the place, the direction, the categories and the link, strictly', () => {
    const settings = {
      mapId: U(1),
      hereRef: 'main-gate',
      facingDegrees: 0,
      categories: [],
      linkId: null,
    };
    expect(WayfindingScreenSettingsSchema.safeParse(settings).success).toBe(true);
    expect(WayfindingScreenSettingsSchema.safeParse({ ...settings, linkId: U(2) }).success).toBe(
      true,
    );
    expect(WayfindingScreenSettingsSchema.safeParse({ ...settings, token: 'x' }).success).toBe(
      false,
    );
    expect(WayfindingScreenSettingsSchema.safeParse({ ...settings, mapId: 'map' }).success).toBe(
      false,
    );
  });
});

describe('the touch setting of a Wayfinding app', () => {
  const settings = {
    mapId: U(1),
    hereRef: 'main-gate',
    facingDegrees: 0,
    categories: [],
    linkId: null,
  };
  const create = { name: 'Kiosk', ...settings };
  const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };

  it('is off for an app stored before it existed, and for one created without it', () => {
    expect(WayfindingScreenSettingsSchema.parse(settings).touch).toBeNull();
    expect(WayfindingAppCreateSchema.parse(create).touch).toBeUndefined();
  });

  it('needs the panel’s size, within the manifest’s bounds, and takes nothing else', () => {
    for (const ok of [
      null,
      touch,
      { idleSeconds: 30, panelDiagonalMm: 250, panelLowerEdgeMm: 0 },
      { idleSeconds: 180, panelDiagonalMm: 3000, panelLowerEdgeMm: 2000 },
      { ...touch, panelLowerEdgeMm: null },
    ]) {
      expect(WayfindingScreenSettingsSchema.safeParse({ ...settings, touch: ok }).success).toBe(
        true,
      );
      expect(WayfindingAppCreateSchema.safeParse({ ...create, touch: ok }).success).toBe(true);
      expect(WayfindingAppPatchSchema.safeParse({ touch: ok }).success).toBe(true);
    }
    for (const bad of [
      { idleSeconds: 60 },
      { ...touch, panelDiagonalMm: null },
      { ...touch, panelDiagonalMm: 249 },
      { ...touch, panelDiagonalMm: 3001 },
      { ...touch, panelDiagonalMm: 396.2 },
      { ...touch, panelLowerEdgeMm: 2001 },
      { ...touch, idleSeconds: 29 },
      { ...touch, idleSeconds: 181 },
      { panelDiagonalMm: 1092, panelLowerEdgeMm: 800 },
      { idleSeconds: 60, panelDiagonalMm: 1092 },
      { ...touch, speech: true },
      true,
      {},
    ]) {
      const said = JSON.stringify(bad);
      expect(
        WayfindingScreenSettingsSchema.safeParse({ ...settings, touch: bad }).success,
        said,
      ).toBe(false);
      expect(WayfindingAppCreateSchema.safeParse({ ...create, touch: bad }).success, said).toBe(
        false,
      );
      expect(WayfindingAppPatchSchema.safeParse({ touch: bad }).success, said).toBe(false);
    }
  });

  it('is left alone by an edit that does not name it', () => {
    expect(WayfindingAppPatchSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
  });
});

describe('the publish codes', () => {
  it('are shorter than a token looks: an audit row carries them, and its scan takes 32 characters for one', () => {
    // scripts/lib/audit-row-scan.ts flags 32 or more characters of letters, digits, "-" and "_".
    for (const code of PUBLISH_REJECTION_CODES) expect(code.length, code).toBeLessThan(32);
  });
});
