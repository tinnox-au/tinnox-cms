// Manifest version 8 (CMS-199, docs/portal-v2/schedule-event-dates.md section 3): version 7's
// shapes, with a first and a last day on every event of the schedule, and with the app types and
// settings of today; versions 1 to 7 unchanged and closed to both.
import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE,
  eventCovers,
  ManifestAppItemSchema,
  ManifestItemV7Schema,
  ManifestItemV8Schema,
  manifestPlaylists,
  ManifestSchema,
  ManifestV8Schema,
  manifestZones,
  MANIFEST_VERSIONS,
  parseManifest,
  StoredManifestSchema,
} from './index.ts';
import { wallAt } from './schedule.test-support.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const media = (n: number) => ({
  assetId: U(n),
  mediaType: 'image/png',
  kind: 'image',
  bytes: 10,
  sha256: 'ab'.repeat(32),
  durationMs: 5000,
  fit: 'contain',
  width: 4,
  height: 4,
  availableFrom: null,
  availableUntil: null,
});
const text = {
  kind: 'app',
  appId: U(60),
  durationMs: 5000,
  content: {
    type: 'text',
    settings: { heading: 'Menu', body: '', textColour: '#ffffff', backgroundColour: '#000000' },
  },
};
const map = {
  kind: 'wayfinding',
  appId: U(80),
  durationMs: 60_000,
  map: { assetId: U(81), bytes: 2048, sha256: 'cd'.repeat(32) },
  hereRef: 'main-gate',
  facingDegrees: 90,
  categories: [],
  code: null,
};
const header = {
  publicationId: U(2),
  displayId: U(3),
  createdAt: '2026-12-26T00:00:00.000Z',
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  muted: true,
  timeZone: 'Australia/Sydney',
  transition: 'cut',
  shuffle: false,
  rotation: 0,
  workingHours: null,
};
const CUT = { transition: 'cut', shuffle: false };
const event = (o: Record<string, unknown> = {}) => ({
  playlist: 1,
  days: [true, true, true, true, true, true, true],
  start: '09:00',
  end: '17:00',
  startDate: '2026-12-01',
  endDate: '2026-12-24',
  ...o,
});
const schedule = (...events: Record<string, unknown>[]) => ({
  playlists: [
    { count: 2, ...CUT },
    { count: 1, ...CUT },
  ],
  events,
});
const ZONES = [
  { rect: { x: 0, y: 0, width: 1440, height: 1080 }, count: 2, ...CUT },
  { rect: { x: 1440, y: 0, width: 480, height: 1080 }, count: 1, ...CUT },
];
const v8 = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...header,
  schemaVersion: 8,
  assets: [media(11), text, map],
  schedule: schedule(event()),
  ...o,
});
const without = (doc: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(doc).filter(([name]) => name !== key));
const flat = () => without(v8(), 'schedule');
/** Where version 8 refuses the document, each place once. */
const issuesOf = (doc: unknown): string[] => {
  const parsed = ManifestV8Schema.safeParse(doc);
  return parsed.success ? [] : [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
};

describe('manifest v8: version 7 with dates on the events', () => {
  it('accepts a schedule, zones or neither, through every entry point', () => {
    for (const doc of [v8(), flat(), { ...flat(), zones: ZONES }]) {
      expect(issuesOf(doc)).toEqual([]);
      expect(ManifestSchema.safeParse(doc).success).toBe(true);
      expect(parseManifest(doc, 8)).toMatchObject({ ok: true });
      expect(parseManifest(doc)).toMatchObject({ ok: true });
    }
    expect(issuesOf(v8({ zones: ZONES }))).toEqual(['zones']);
  });

  it('is the newest version, and unsupported to a player that reads up to 7', () => {
    expect(MANIFEST_VERSIONS.at(-1)).toBe(8);
    expect(parseManifest(v8(), 7)).toEqual({
      ok: false,
      reason: 'unsupported_version',
      message: 'manifest schemaVersion 8 is not supported (expected 1, 2, 3, 4, 5, 6 or 7)',
    });
  });

  it('is not a stored format of the device yet: a Linux release may read it only once it is complete', () => {
    // docs/portal-v2/schedule-event-dates.md section 4: the Linux player's step adds it, as level 4.
    for (const doc of [v8(), flat(), { ...flat(), zones: ZONES }]) {
      expect(StoredManifestSchema.safeParse(doc).success).toBe(false);
    }
  });

  it('gives back every field as it came', () => {
    const doc = v8({ schedule: schedule(event(), event({ endDate: null })) });
    expect(ManifestV8Schema.parse(doc)).toStrictEqual(doc);
  });

  it('says both dates on every event, null for no limit', () => {
    for (const dates of [
      { startDate: null, endDate: null },
      { startDate: '2026-12-01', endDate: null },
      { startDate: null, endDate: '2026-12-24' },
      { startDate: '2026-12-24', endDate: '2026-12-24' },
    ]) {
      expect(issuesOf(v8({ schedule: schedule(event(dates)) })), JSON.stringify(dates)).toEqual([]);
    }
    for (const key of ['startDate', 'endDate']) {
      expect(issuesOf(v8({ schedule: schedule(without(event(), key)) }))).toEqual([
        `schedule.events.0.${key}`,
      ]);
    }
  });

  it('refuses a last day before the first, a date that does not exist and a time of day', () => {
    const refused = (o: Record<string, unknown>) => issuesOf(v8({ schedule: schedule(event(o)) }));
    expect(refused({ startDate: '2026-12-25' })).toEqual(['schedule.events.0.endDate']);
    expect(refused({ startDate: '2026-02-30' })).toEqual(['schedule.events.0.startDate']);
    expect(refused({ endDate: '2026-12-24T17:00' })).toEqual(['schedule.events.0.endDate']);
    expect(refused({ endDate: '' })).toEqual(['schedule.events.0.endDate']);
  });

  it('keeps the checks of the weekly rule and of the playlists', () => {
    const refused = (o: Record<string, unknown>) => issuesOf(v8({ schedule: schedule(event(o)) }));
    expect(refused({ end: '09:00' })).toEqual(['schedule.events.0.end']);
    expect(refused({ playlist: 2 })).toEqual(['schedule.events.0.playlist']);
    expect(issuesOf(v8({ assets: [media(11), text] }))).toEqual(['schedule.playlists']);
    expect(issuesOf(v8({ schedule: { ...schedule(event()), extra: 1 } }))).toEqual(['schedule']);
    expect(refused({ extra: 1 })).toEqual(['schedule.events.0']);
    const events = (count: number) => Array.from({ length: count }, () => event());
    expect(issuesOf(v8({ schedule: schedule(...events(ABSOLUTE.maxScheduleEvents)) }))).toEqual([]);
    for (const count of [0, ABSOLUTE.maxScheduleEvents + 1]) {
      expect(issuesOf(v8({ schedule: schedule(...events(count)) }))).toEqual(['schedule.events']);
    }
  });

  it('leaves versions 4, 6 and 7 closed to dates, null ones too', () => {
    const assets = [media(11), text, media(12)];
    for (const schemaVersion of [4, 6, 7]) {
      const doc = (events: Record<string, unknown>) =>
        ManifestSchema.safeParse(v8({ schemaVersion, assets, schedule: schedule(events) })).success;
      expect(doc(without(without(event(), 'startDate'), 'endDate')), String(schemaVersion)).toBe(
        true,
      );
      expect(doc(event()), String(schemaVersion)).toBe(false);
      expect(doc(event({ startDate: null, endDate: null })), String(schemaVersion)).toBe(false);
    }
  });

  it('is the one version whose app item is the app content of today', () => {
    expect(ManifestItemV8Schema.options).toContain(ManifestAppItemSchema);
    // Its other items are version 7's own.
    expect(ManifestItemV8Schema.options.filter((o) => o !== ManifestAppItemSchema)).toEqual(
      ManifestItemV7Schema.options.filter((_, n) => n !== 1),
    );
  });

  it('gives its playlists, its zones and its dates to code without version branches', () => {
    const scheduled = ManifestSchema.parse(v8());
    expect(manifestPlaylists(scheduled).map(({ from, count }) => [from, count])).toEqual([
      [0, 2],
      [2, 1],
    ]);
    expect(manifestZones(scheduled)).toEqual([scheduled]);
    if (scheduled.schemaVersion !== 8 || scheduled.schedule === undefined) throw new Error('v8');
    const [only] = scheduled.schedule.events;
    if (only === undefined) throw new Error('one event');
    expect(eventCovers(only, wallAt('2026-12-24', '12:00'))).toBe(true);
    expect(eventCovers(only, wallAt('2026-12-25', '12:00'))).toBe(false);

    const zoned = ManifestSchema.parse({ ...flat(), zones: ZONES });
    const views = manifestZones(zoned);
    expect(views.map((view) => [view.schemaVersion, view.contentRect, view.assets])).toEqual([
      [8, ZONES[0]?.rect, zoned.assets.slice(0, 2)],
      [8, ZONES[1]?.rect, zoned.assets.slice(2)],
    ]);
    for (const view of views) expect(ManifestSchema.safeParse(view).success).toBe(true);
  });

  it('splits the zones of every version that may have them, so the next version cannot be forgotten', () => {
    const assets = [media(11), text, media(12)];
    for (const schemaVersion of MANIFEST_VERSIONS.filter((version) => version >= 6)) {
      const doc = ManifestSchema.parse({ ...flat(), schemaVersion, assets, zones: ZONES });
      expect(manifestZones(doc).map((view) => view.schemaVersion)).toEqual([
        schemaVersion,
        schemaVersion,
      ]);
    }
  });
});
