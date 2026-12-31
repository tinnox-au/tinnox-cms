// The stored-state level against the formats it stands for (design 7.3, "Held in CI").
//
// Everything the supervisor keeps on /data is described below as plain data, and the text of each
// description is pinned: one file for each, in a folder for the levels a release writes and reads
// (state-level-pins/writes-1-reads-1/records.txt and so on). A release names the level it writes
// (state-level.ts); a rollback is safe only while that number means the same bytes. So a change
// to a stored record, the state file's format, the media layout, the ladder file, a file of the
// update directory or a release directory's name fails here until the level is raised and the new
// levels get their own folder of pins in the same change. The notes (request.json, verdict.json)
// are pinned with them: the launcher that reads them never updates.
//
// The pins are text, not hashes, so a failure shows what changed: a new field of a record reads
// as a new field, and a change that is only how zod writes a JSON Schema (after an upgrade of
// zod) reads as that, and can be told apart. Either way a pin is replaced only with a decision:
// a new level for a format change, or a note in the pull request that the bytes on the disk are
// the same.
//
// What this does not see: a change of how a format is read or written that leaves the bytes of the
// samples below and the schemas as they are (for example a new rule inside a hand-written reader
// such as parseWindow on an input the samples do not use). Add the sample when you change one.
// The JSON Schema of a record leaves out every refinement (zod's `.refine`, `.superRefine` and
// `.transform`), and the manifest's checks are all refinements: so each stored schema is also run
// over fixed records, one manifest of each version and a near miss for each refinement, and what
// it answers is pinned (`recordProbes`). A new refinement needs its near miss here.
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ActiveVersionSchema,
  ClockRecordSchema,
  DEVICE_STORED_MANIFEST_VERSION,
  PairingRecordSchema,
  RegistrationRecordSchema,
  StagingRecordSchema,
  StoredErrorsSchema,
} from '@tinnox/player-state';
import { ASSET_MEDIA_TYPES, ASSET_STORE_NAME_PATTERN } from '@tinnox/player-state/asset-routes';
import {
  contractClock,
  contractError,
  contractManifest,
  contractPairing,
  contractRegistration,
  contractScheduledManifest,
  contractStaging,
} from '@tinnox/player-state/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MEDIA_DIR_NAME, MediaDirectory, PARTIAL_PREFIX } from '../file-asset-store.ts';
import { STATE_DIR_NAME } from '../file-state-store.ts';
import { encodeStateFile, STATE_FILE, STATE_PREVIOUS_FILE } from '../state-file.ts';
import { makeStateDirectory } from '../state.test-support.ts';
import {
  decodeLadderFile,
  encodeLadderFile,
  LADDER_DIR_NAME,
  LADDER_FILE,
} from '../watchdog-store.ts';
import { realFileOps } from './fs-ops.ts';
import { KEYSET_FILE } from './keyset.ts';
import {
  encodeRequest,
  encodeVerdict,
  readRequestBody,
  readVerdictBody,
  REQUEST_FILE,
  VERDICT_FILE,
} from './notes.ts';
import { releaseDirectoryName } from './release.ts';
import { ATTEMPT_FILE, parseWindow, WINDOW_FILE, writeLastAttempt } from './schedule.ts';
import { encodeRecordFile } from './selection-files.ts';
import {
  FACTORY,
  releaseId,
  sequenceOfId,
  statesCompatible,
  type Baseline,
  type Verdict,
} from './selection.ts';
import {
  fetchFile,
  PART_SUFFIX,
  STAGING_PREFIX,
  SYNCED_SUFFIX,
  TRASH_PREFIX,
  updatePaths,
  type FileSource,
} from './stage.ts';
import { STATE_READS, STATE_WRITES } from './state-level.ts';
import { BEFORE_TRIAL_FILE } from './trial-request.ts';

/**
 * The folder of pins, one below it for each pair of levels a release writes and reads
 * (state-level.ts). A folder is never edited once a release with those levels has shipped: a
 * format change takes two releases (the first reads the new level and still writes the old one),
 * and each gets its own folder, so a change that edits an existing one stands out in review.
 */
const PINS_DIR = fileURLToPath(new URL('./state-level-pins/', import.meta.url));

/** The folder of pins for a release that writes `writes` and reads `reads`. */
const levelsOf = (writes: number, reads: readonly number[]): string =>
  `writes-${writes}-reads-${[...reads].sort((a, b) => a - b).join('-')}`;

/** The pin files of `levels`, by name; empty when the folder is not there. */
const pinFiles = (levels: string): Promise<string[]> =>
  readdir(join(PINS_DIR, levels)).then(
    (names) => names.sort(),
    () => [],
  );

/** A description as the text that is pinned: keys sorted, one value a line where it helps. */
function pinText(value: unknown, indent = ''): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => `${inner}${pinText(item, inner)}`).join(',\n')}\n${indent}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (entries.length === 0) return '{}';
    return `{\n${entries
      .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${pinText(item, inner)}`)
      .join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** JSON with every object's keys sorted, so a description has one text. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const fingerprint = (description: unknown): string =>
  createHash('sha256').update(stable(description)).digest('hex');

const dirs: string[] = [];
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'state-level-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** The names and modes of a tree, as paths below `root`. */
async function tree(root: string, below = ''): Promise<string[]> {
  const found: string[] = [];
  for (const name of (await readdir(join(root, below))).sort()) {
    const path = below === '' ? name : `${below}/${name}`;
    const info = await stat(join(root, path));
    found.push(`${path} ${(info.mode & 0o7777).toString(8)}${info.isDirectory() ? ' dir' : ''}`);
    if (info.isDirectory()) found.push(...(await tree(root, path)));
  }
  return found;
}

/** Quotes, a backslash, a control character and line separators: the state file's escaping. */
const ESCAPED_NAME = 'Foyer "Nord" \\ – \u0007\u2028\u2029 大堂';

/**
 * The state file once every kind of record has been written through the store: the names of its
 * records, and its bytes.
 */
async function writtenStateFile(): Promise<{ names: string[]; bytes: string }> {
  const directory = await makeStateDirectory();
  try {
    const store = await directory.open();
    const registration = contractRegistration();
    await store.replaceRegistration({
      ...registration,
      display: { ...registration.display, name: ESCAPED_NAME },
    });
    await store.activate(
      contractRegistration().registrationId,
      contractManifest(1),
      '2026-11-14T03:02:00.000Z',
    );
    await store.putStaging(contractStaging(contractManifest(2)));
    await store.putErrors([contractError(1)]);
    await store.putPairing(contractPairing());
    await store.putClock(contractClock());
    await store.nextHeartbeatSeq(1_800_000_000_000);
    await store.close();
    return {
      names: Object.keys((await directory.recordsOnDisk()) ?? {}).sort(),
      bytes: (await readFile(join(directory.dir, STATE_FILE))).toString('utf8'),
    };
  } finally {
    await directory.remove();
  }
}

/** Each stored-record schema in JSON Schema form, plus the record names and the file's name. */
async function describeRecords(): Promise<unknown> {
  const schemas = {
    registration: RegistrationRecordSchema,
    activeVersion: ActiveVersionSchema,
    stagingVersion: StagingRecordSchema,
    errors: StoredErrorsSchema,
    pairing: PairingRecordSchema,
    clock: ClockRecordSchema,
  };
  return {
    names: (await writtenStateFile()).names,
    schemas: Object.fromEntries(
      Object.entries(schemas).map(([name, schema]) => [
        name,
        z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }),
      ]),
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// The refinements of the stored records, by probe.

type Probe = readonly [name: string, value: unknown];

const APP_ID = 'e5f6a7b8-0000-4000-8000-000000000001';
const textApp = (heading: string, body: string) => ({
  kind: 'app',
  appId: APP_ID,
  durationMs: 10_000,
  content: {
    type: 'text',
    settings: { heading, body, textColour: '#ffffff', backgroundColour: '#000000' },
  },
});
const HOURS = [{ start: '09:00', end: '17:00' }, null, null, null, null, null, null];

/** One manifest of each version, from the contract fixtures; every one the schema takes. */
type Fields = Record<string, unknown>;

function manifestsByVersion(): Readonly<
  Record<
    | 'v1'
    | 'v2'
    | 'v3'
    | 'v4'
    | 'v5'
    | 'v6'
    | 'v6scheduled'
    | 'v6zones'
    | 'v7'
    | 'v7scheduled'
    | 'v7zones'
    | 'v7touch',
    Fields
  >
> {
  const v1: Record<string, unknown> = { ...contractManifest(1) };
  const v4: Record<string, unknown> = { ...contractScheduledManifest(1) };
  const { schedule: _schedule, ...v4Body } = v4;
  const windowed = (v4['assets'] as Record<string, unknown>[]).map((asset, index) =>
    index === 0
      ? { ...asset, availableFrom: '2026-12-01T09:00', availableUntil: '2026-12-31T17:00' }
      : asset,
  );
  const v2 = { ...v4Body, schemaVersion: 2, workingHours: HOURS, assets: windowed.slice(0, 1) };
  const v3 = { ...v2, schemaVersion: 3, assets: [...windowed.slice(0, 1), textApp('Menu', '')] };
  const v5 = {
    ...v4Body,
    schemaVersion: 5,
    zones: [
      {
        rect: { x: 0, y: 0, width: 1920, height: 880 },
        count: 1,
        transition: 'cut',
        shuffle: false,
      },
      {
        rect: { x: 0, y: 880, width: 1920, height: 200 },
        count: 1,
        transition: 'fade',
        shuffle: true,
      },
    ],
  };
  // Version 6 (stored-state level 2): version 3's, 4's or 5's shape with a web item, whose
  // fallback image is a file of the manifest.
  const first = windowed[0] ?? {};
  const webItem = {
    kind: 'web',
    appId: APP_ID,
    url: 'https://pages.example.com/board?site=1',
    pageWidthPx: 1920,
    durationMs: 60_000,
    fallback: {
      assetId: first['assetId'],
      mediaType: first['mediaType'],
      bytes: first['bytes'],
      sha256: first['sha256'],
      fit: 'contain',
      width: 640,
      height: 360,
    },
    availableFrom: null,
    availableUntil: null,
  };
  const v6 = { ...v2, schemaVersion: 6, assets: [...windowed.slice(0, 1), webItem] };
  const v6scheduled = { ...v4, schemaVersion: 6, assets: [windowed[0], webItem] };
  const v6zones = {
    ...v5,
    schemaVersion: 6,
    assets: [windowed[0], { ...webItem, fallback: null }],
  };
  // Version 7 (stored-state level 3): version 6's shapes with a map, whose public document is a
  // file of the manifest, and a Directory app.
  const mapItem = {
    kind: 'wayfinding',
    appId: APP_ID,
    durationMs: 30_000,
    map: {
      assetId: 'e5f6a7b8-0000-4000-8000-000000000081',
      bytes: 2048,
      sha256: 'cd'.repeat(32),
    },
    hereRef: 'main-gate',
    facingDegrees: 90,
    categories: ['food', 'services'],
    code: `https://map.example.com/#t=${'A'.repeat(43)}`,
  };
  const directoryApp = {
    kind: 'app',
    appId: APP_ID,
    durationMs: 20_000,
    content: {
      type: 'directory',
      settings: {
        title: 'Level 1',
        columns: [{ kind: 'text', header: 'Tenant' }],
        rows: [['Reception']],
        sort: 'manual',
        titleBarColour: '#000000',
        titleTextColour: '#ffffff',
        headerRowColour: '#222222',
        headerTextColour: '#ffffff',
        rowStripeColour: '#111111',
        rowSlots: 'auto',
        textSize: 'auto',
        pageSeconds: 10,
        textColour: '#ffffff',
        backgroundColour: '#000000',
      },
    },
  };
  const v7 = { ...v2, schemaVersion: 7, assets: [...windowed.slice(0, 1), mapItem, directoryApp] };
  const v7scheduled = { ...v4, schemaVersion: 7, assets: [windowed[0], mapItem] };
  const v7zones = { ...v5, schemaVersion: 7, assets: [mapItem, directoryApp] };
  // The optional touch object (CMS-118): with the panel's size and height, and with neither given.
  const v7touch = {
    ...v2,
    schemaVersion: 7,
    assets: [
      { ...mapItem, touch: { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 } },
      { ...mapItem, touch: { idleSeconds: 180, panelDiagonalMm: null, panelLowerEdgeMm: null } },
    ],
  };
  return { v1, v2, v3, v4, v5, v6, v6scheduled, v6zones, v7, v7scheduled, v7zones, v7touch };
}

/** For each refinement a manifest passes through, a record that only it refuses. */
function manifestNearMisses(): Probe[] {
  const { v1, v2, v3, v4, v5, v6, v6scheduled, v6zones, v7 } = manifestsByVersion();
  const at = <T extends Record<string, unknown>>(base: T, changes: Record<string, unknown>) => ({
    ...base,
    ...changes,
  });
  const assets1 = v1['assets'] as Record<string, unknown>[];
  const asset2 = (v2['assets'] as Record<string, unknown>[])[0] ?? {};
  const schedule = v4['schedule'] as { playlists: unknown[]; events: Record<string, unknown>[] };
  const event = schedule.events[0] ?? {};
  const withEvent = (changes: Record<string, unknown>) =>
    at(v4, { schedule: { ...schedule, events: [{ ...event, ...changes }] } });
  const zones = v5['zones'] as Record<string, unknown>[];
  const [main, band] = zones;
  return [
    [
      'v1 content rectangle past the canvas',
      at(v1, { contentRect: { x: 10, y: 0, width: 1920, height: 1080 } }),
    ],
    [
      'v1 repeated asset with other bytes',
      at(v1, { assets: [...assets1, { ...assets1[0], bytes: 1 }] }),
    ],
    [
      'v2 window that ends before it starts',
      at(v2, {
        assets: [
          { ...asset2, availableFrom: '2026-12-31T17:00', availableUntil: '2026-12-01T09:00' },
        ],
      }),
    ],
    [
      'v2 date that does not exist',
      at(v2, { assets: [{ ...asset2, availableFrom: '2026-02-30T09:00' }] }),
    ],
    [
      'v2 working day that ends before it starts',
      at(v2, { workingHours: [{ start: '17:00', end: '09:00' }, ...HOURS.slice(1)] }),
    ],
    ['v2 no working day open', at(v2, { workingHours: HOURS.map(() => null) })],
    ['v3 text app with neither heading nor message', at(v3, { assets: [textApp('', '')] })],
    ['v3 text app trimmed', at(v3, { assets: [textApp(' Menu ', '')] })],
    ['v4 event on no day', withEvent({ days: [false, false, false, false, false, false, false] })],
    ['v4 event starting at 24:00', withEvent({ start: '24:00' })],
    ['v4 event ending at 00:00', withEvent({ end: '00:00' })],
    ['v4 event ending as it starts', withEvent({ start: '09:00', end: '09:00' })],
    ['v4 event naming no playlist', withEvent({ playlist: 2 })],
    [
      'v4 playlist counts that miss an asset',
      at(v4, {
        schedule: {
          ...schedule,
          playlists: [
            { count: 1, transition: 'cut', shuffle: false },
            { count: 2, transition: 'fade', shuffle: true },
          ],
        },
      }),
    ],
    ['v4 first playlist unlike the top level', at(v4, { transition: 'fade' })],
    ['v5 zone counts that miss an asset', at(v5, { zones: [{ ...main, count: 2 }, band] })],
    ['v5 first zone unlike the top level', at(v5, { shuffle: true })],
    [
      'v5 zone past the content rectangle',
      at(v5, { zones: [main, { ...band, rect: { x: 0, y: 900, width: 1920, height: 200 } }] }),
    ],
    [
      'v5 zones that overlap',
      at(v5, { zones: [main, { ...band, rect: { x: 0, y: 800, width: 1920, height: 200 } }] }),
    ],
    ['v6 a schedule and zones together', at(v6scheduled, { zones })],
    [
      'v6 fallback image with other bytes than the same asset',
      at(v6, {
        assets: (v6['assets'] as Record<string, unknown>[]).map((item) =>
          item['kind'] === 'web'
            ? { ...item, fallback: { ...(item['fallback'] as Fields), bytes: 1 } }
            : item,
        ),
      }),
    ],
    [
      'v6 web address that is not canonical',
      at(v6, {
        assets: (v6['assets'] as Record<string, unknown>[]).map((item) =>
          item['kind'] === 'web' ? { ...item, url: 'https://PAGES.example.com/board' } : item,
        ),
      }),
    ],
    ['v6 zone counts that miss an asset', at(v6zones, { zones: [{ ...main, count: 2 }, band] })],
    [
      'v7 map directory naming a category twice',
      at(v7, {
        assets: (v7['assets'] as Record<string, unknown>[]).map((item) =>
          item['kind'] === 'wayfinding' ? { ...item, categories: ['food', 'food'] } : item,
        ),
      }),
    ],
    [
      'v7 directory app with no text column',
      at(v7, {
        assets: (v7['assets'] as Record<string, unknown>[]).map((item) => {
          const content = item['content'] as { type: string; settings: Fields } | undefined;
          return content?.type === 'directory'
            ? {
                ...item,
                content: {
                  ...content,
                  settings: {
                    ...content.settings,
                    columns: [{ kind: 'arrow', header: 'Way' }],
                    rows: [['left']],
                  },
                },
              }
            : item;
        }),
      }),
    ],
  ];
}

/** What a schema answers for a probe: taken or not, what it gives, and the codes of its issues. */
function probe(schema: z.ZodType, value: unknown): unknown {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, issues: parsed.error.issues.map(({ code, path }) => ({ code, path })) };
}

/** Each stored schema over its records: the fixtures, and for the manifest each near miss. */
function recordProbes(): Record<string, Probe[]> {
  const manifests: Probe[] = [...Object.entries(manifestsByVersion()), ...manifestNearMisses()];
  const registration = contractRegistration();
  return {
    registration: [
      ['fixture', registration],
      ['revoked', { ...registration, deviceToken: null, revokedAt: '2026-11-14T04:00:00.000Z' }],
      // No refinement joins the content rectangle to the canvas here: pinned, so adding one shows.
      [
        'content rectangle past the canvas',
        {
          ...registration,
          display: {
            ...registration.display,
            contentRect: { x: 10, y: 0, width: 1920, height: 1080 },
          },
        },
      ],
    ],
    activeVersion: manifests.map(([name, manifest]) => [
      name,
      { manifest, activatedAt: '2026-11-14T03:02:00.000Z' },
    ]),
    stagingVersion: manifests.map(([name, manifest]) => [
      name,
      { ...contractStaging(contractManifest(1)), manifest, assetsTotal: 1 },
    ]),
    errors: [['fixture', [contractError(1), contractError(2)]]],
    pairing: [['fixture', contractPairing()]],
    clock: [['fixture', contractClock()]],
  };
}

const STORED_SCHEMAS: Readonly<Record<string, z.ZodType>> = {
  registration: RegistrationRecordSchema,
  activeVersion: ActiveVersionSchema,
  stagingVersion: StagingRecordSchema,
  errors: StoredErrorsSchema,
  pairing: PairingRecordSchema,
  clock: ClockRecordSchema,
};

function describeRecordProbes(): unknown {
  return Object.fromEntries(
    Object.entries(recordProbes()).map(([name, probes]) => {
      const schema = STORED_SCHEMAS[name];
      if (schema === undefined) throw new Error(`no schema for ${name}`);
      return [name, probes.map(([label, value]) => [label, probe(schema, value)])];
    }),
  );
}

/**
 * The state file: its names (the copy step S1 keeps before a trial among them), the header of an
 * empty file, and the bytes of one the store wrote with every kind of record, escapes included.
 */
async function describeStateFile(): Promise<unknown> {
  const written = await writtenStateFile();
  return {
    files: [STATE_DIR_NAME, STATE_FILE, STATE_PREVIOUS_FILE, BEFORE_TRIAL_FILE],
    encodedEmpty: encodeStateFile({}).toString('utf8'),
    written: written.bytes,
  };
}

/** The media layout: directory names, the write-in-progress prefix, and a store as it is on disk. */
async function describeMedia(): Promise<unknown> {
  const root = await scratch();
  // Every type this release may find on the disk: a map's too, which a release of the newest level
  // it reads writes (file-asset-store.ts, writableType).
  const media = await MediaDirectory.open(join(root, MEDIA_DIR_NAME), {
    log: () => undefined,
    reserveBytes: 0,
    freeBytes: async () => Number.MAX_SAFE_INTEGER,
    stateWrites: Math.max(...STATE_READS),
  });
  const store = media.store(
    '00000000-0000-4000-8000-000000000001_00000000-0000-4000-8000-000000000002',
  );
  // One file of each media type, each with its own content (the same hash would replace itself).
  const hashes: string[] = [];
  for (const type of ASSET_MEDIA_TYPES) {
    const content = Buffer.from(`state-level ${type}`);
    const sha256 = createHash('sha256').update(content).digest('hex');
    hashes.push(sha256);
    await store.put(sha256, type, new Blob([content]));
  }
  return {
    mediaDir: MEDIA_DIR_NAME,
    partialPrefix: PARTIAL_PREFIX,
    storeNamePattern: ASSET_STORE_NAME_PATTERN.source,
    mediaTypes: ASSET_MEDIA_TYPES,
    // The file names are `<sha256>.<extension>`; the modes are the store's own.
    layout: (await tree(root)).map((line) =>
      hashes.reduce((text, hash) => text.replace(hash, '<sha256>'), line),
    ),
  };
}

/** The ladder file: its place and the bytes of both flags, and how a reader takes them. */
function describeLadder(): unknown {
  const probes = [
    encodeLadderFile(true),
    encodeLadderFile(false),
    '{"format":1,"armed":true,"x":1}',
    '{"format":2,"armed":true}',
    '{"armed":true,"format":1}',
  ];
  return {
    place: [LADDER_DIR_NAME, LADDER_FILE],
    armed: encodeLadderFile(true),
    disarmed: encodeLadderFile(false),
    read: probes.map((text) => decodeLadderFile(text)),
  };
}

/** attempt.json as the supervisor writes it. */
async function describeAttempt(): Promise<unknown> {
  const dir = await scratch();
  await writeLastAttempt(dir, 1_800_000_000_000);
  return {
    name: ATTEMPT_FILE,
    files: await tree(dir),
    bytes: (await readFile(join(dir, ATTEMPT_FILE))).toString('utf8'),
    generic: encodeRecordFile('tinnox-player-attempt', { at: 1 }).toString('utf8'),
  };
}

/**
 * The update directory: the place of the download and of the key set the downloader accepted, the
 * names of a part and of its synced-length record, the record's content as a cut download writes
 * it, and how a record is read (the offset the next attempt continues from).
 */
async function describeDownloadLayout(): Promise<unknown> {
  const paths = updatePaths('/data/releases', '/data/update');
  const dir = await scratch();
  const content = Buffer.from('0123456789');
  const sha256 = createHash('sha256').update(content).digest('hex');
  const file = { path: 'bundle/probe', bytes: content.length, sha256 };
  const part = join(dir, `${sha256}${PART_SUFFIX}`);
  const record = join(dir, `${sha256}${SYNCED_SUFFIX}`);
  // A download that stops after 4 bytes: the part is synced and its length recorded.
  const cut: FileSource = async function* () {
    yield await Promise.resolve(content.subarray(0, 4));
  };
  await fetchFile(realFileOps, dir, file, cut);
  const written = await readFile(record, 'latin1');
  const resumedFrom: Record<string, number> = {};
  for (const text of ['4\n', '6\n', '7\n', '04\n', '4', ' 4\n', '-1\n', '4\n\n']) {
    await writeFile(part, content.subarray(0, 6));
    await writeFile(record, text, 'latin1');
    let from = -1;
    const nothing: FileSource = async function* (_file, offset) {
      from = offset;
      yield* await Promise.resolve([]);
    };
    await fetchFile(realFileOps, dir, file, nothing);
    resumedFrom[JSON.stringify(text)] = from;
  }
  return {
    releasesDir: paths.releasesDir,
    downloadRoot: paths.downloadRoot,
    keySet: join(dirname(paths.downloadRoot), KEYSET_FILE),
    partSuffix: PART_SUFFIX,
    syncedSuffix: SYNCED_SUFFIX,
    example: [`${paths.downloadRoot}/<manifestHash>/<sha256>${PART_SUFFIX}`],
    synced: written,
    resumedFrom,
  };
}

/** The names under releases/: an installed release, a stage in progress, a tree being removed. */
function describeReleaseNames(): unknown {
  const key = { sequence: 13, manifestHash: '0123456789abcdef'.repeat(4) };
  return {
    installed: releaseDirectoryName(key.sequence, key.manifestHash),
    id: releaseId(key),
    factory: [FACTORY, releaseId(null)],
    stagingPrefix: STAGING_PREFIX,
    trashPrefix: TRASH_PREFIX,
    read: [
      '13-0123456789ab',
      '013-0123456789ab',
      '13-0123456789AB',
      '13-0123456789a',
      'factory',
    ].map((name) => [name, sequenceOfId(name)]),
  };
}

/**
 * request.json and verdict.json: written by one release's supervisor, read by the launcher, which
 * never updates. The bytes of each kind, and how the reader takes near misses.
 */
function describeNotes(): unknown {
  const release = { sequence: 13, manifestHash: '0123456789abcdef'.repeat(4) };
  const baseline: Baseline = {
    registration: { stored: true, id: contractRegistration().registrationId },
    publication: { stored: true },
    alive: 'playing',
    unreadable: ['clock'],
  };
  const verdicts: Verdict[] = [
    { release, result: 'confirmed', reason: null },
    { release, result: 'failed', reason: 'reports' },
    { release, result: 'inconclusive', reason: null },
    { release: FACTORY, result: 'confirmed', reason: null },
  ];
  return {
    names: [REQUEST_FILE, VERDICT_FILE],
    request: encodeRequest({ release, baseline }).toString('utf8'),
    verdicts: verdicts.map((verdict) => encodeVerdict(verdict).toString('utf8')),
    readRequest: [
      { critical: [], release, baseline, later: 1 },
      { critical: ['later'], release, baseline, later: 1 },
      { critical: [], release },
    ].map((value) => readRequestBody(value)),
    readVerdict: [
      { critical: [], release, result: 'confirmed', reason: null, later: 1 },
      { critical: [], release, result: 'confirmed' },
      { critical: [], release, result: 'failed', reason: null },
      { critical: [], release, result: 'inconclusive', reason: 'revoked' },
      { critical: ['later'], release, result: 'confirmed', reason: null },
      { critical: [], release: 'factory', result: 'confirmed', reason: null },
    ].map((value) => readVerdictBody(value)),
  };
}

/** window.json: read only here (the device's setup writes it), but its format is the same level. */
function describeWindowFormat(): unknown {
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
  return {
    name: WINDOW_FILE,
    read: [
      '{"version":1,"start":"02:00","end":"05:00"}',
      '{"end":"05:00","start":"02:00","version":1}',
      '{"version":2,"start":"02:00","end":"05:00"}',
      '{"version":1,"start":"2:00","end":"05:00"}',
      '{"version":1,"start":"22:00","end":"01:00"}',
      '{"version":1,"start":"02:00","end":"02:20"}',
      '{"version":1,"start":"02:00","end":"05:00","zone":"x"}',
    ].map((text) => parseWindow(bytes(text))),
  };
}

const RAISE =
  'raise the level in apps/player-supervisor/src/update/state-level.ts (a format change takes two releases, design 7.3), then add the pins of the new levels as a new folder of state-level-pins/. If the diff shows only how the description is written (zod writes a JSON Schema another way) and the bytes on the disk are the same, say so in the pull request and replace the pin';

async function descriptions(): Promise<Record<string, unknown>> {
  return {
    records: await describeRecords(),
    recordProbes: describeRecordProbes(),
    stateFile: await describeStateFile(),
    media: await describeMedia(),
    ladder: describeLadder(),
    attempt: await describeAttempt(),
    downloadLayout: await describeDownloadLayout(),
    releaseNames: describeReleaseNames(),
    notes: describeNotes(),
    windowFormat: describeWindowFormat(),
  };
}

describe('[B19.5] the stored-state level', () => {
  it('has pins for the levels it writes and reads', async () => {
    const levels = levelsOf(STATE_WRITES, STATE_READS);
    expect(
      await pinFiles(levels),
      `no pins for "${levels}": add a folder of that name to state-level-pins/ (never edit the folder of levels a release shipped with)`,
    ).not.toEqual([]);
    for (const name of await readdir(PINS_DIR)) {
      expect(name).toMatch(/^writes-[1-9][0-9]*-reads-[0-9]+(-[0-9]+)*$/);
    }
  });

  // Writing real files and waiting for the disk can take more than five seconds in CI.
  it('pins every stored format, as text', { timeout: 30_000 }, async () => {
    const levels = levelsOf(STATE_WRITES, STATE_READS);
    const found = await descriptions();
    // Every format has its pin and no pin is left over: a file that is missing is not written
    // here as if it had always been there.
    expect(await pinFiles(levels)).toEqual(
      Object.keys(found)
        .map((name) => `${name}.txt`)
        .sort(),
    );
    for (const [name, description] of Object.entries(found)) {
      await expect(
        `${pinText(description)}\n`,
        `the stored format "${name}" changed: ${RAISE}`,
      ).toMatchFileSnapshot(join(PINS_DIR, levels, `${name}.txt`));
    }
  });

  it('stores under level 3 exactly the formats that the release before it, 0.10.0, reads', async () => {
    // A device goes back from this release to 0.10.0, which must read all that was stored. So a
    // format that changes here, an optional field too, needs a new level and not this folder
    // written again: 0.10.0 would refuse the record and the device would lose its content.
    const first = levelsOf(2, [1, 2, 3]);
    const second = levelsOf(3, [1, 2, 3]);
    expect(await pinFiles(first)).not.toEqual([]);
    expect(await pinFiles(second)).toEqual(await pinFiles(first));
    for (const name of await pinFiles(first)) {
      const [before, now] = await Promise.all(
        [first, second].map((levels) => readFile(join(PINS_DIR, levels, name), 'utf8')),
      );
      expect(now === before, `${second}/${name} differs from ${first}/${name}: ${RAISE}`).toBe(
        true,
      );
    }
  });

  it('reads a stored manifest of versions 1 to 6 exactly as release 0.9.0 does', async () => {
    // 0.9.0's own pins, which no change here may touch: its schema for each version, and what it
    // answers for each record. Version 7 came after it.
    const pinned = async (name: string): Promise<unknown> =>
      JSON.parse(await readFile(join(PINS_DIR, levelsOf(2, [1, 2]), `${name}.txt`), 'utf8'));
    const Described = z.looseObject({
      properties: z.looseObject({ manifest: z.object({ oneOf: z.array(z.unknown()) }) }),
    });
    const before = z
      .looseObject({
        schemas: z.looseObject({ activeVersion: Described, stagingVersion: Described }),
      })
      .parse(await pinned('records')).schemas;
    const answered = z
      .record(z.string(), z.array(z.tuple([z.string(), z.unknown()])))
      .parse(await pinned('recordProbes'));
    for (const name of ['activeVersion', 'stagingVersion'] as const) {
      const versions = before[name].properties.manifest.oneOf;
      expect(versions).toHaveLength(6);
      const schema = STORED_SCHEMAS[name];
      if (schema === undefined) throw new Error(`no schema for ${name}`);
      const now = Described.parse(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }));
      expect(now.properties.manifest.oneOf.slice(0, 6).map(stable)).toEqual(versions.map(stable));
      const probes = new Map(recordProbes()[name]);
      expect(answered[name]?.length).toBeGreaterThan(6);
      for (const [label, answer] of answered[name] ?? []) {
        expect(stable(probe(schema, probes.get(label))), `${name}: ${label}`).toBe(stable(answer));
      }
    }
  });

  it('writes a manifest version only once the level it writes holds it', () => {
    // Level 1 is manifest versions 1 to 5; level 2 adds version 6; level 3 adds version 7
    // (state-level.ts). The state routes refuse a write above DEVICE_STORED_MANIFEST_VERSION
    // (state-routes.test.ts), so the two numbers move together, in the second of the two
    // releases.
    expect(DEVICE_STORED_MANIFEST_VERSION).toBe(STATE_WRITES >= 3 ? 7 : STATE_WRITES >= 2 ? 6 : 5);
    expect([...STATE_READS]).toContain(STATE_WRITES);
    expect(Math.max(...STATE_READS)).toBe(3);
  });

  it('replaces, and goes back to, only the first release of level 3: 0.10.0, and none before it', () => {
    // The rule the supervisor and the launcher both apply to two manifests (selection.ts), on
    // this release's own numbers. 0.10.0 read levels 1 to 3 and wrote 2; 0.9.0 read 1 and 2 and
    // wrote 2; 0.8.0 read 1 and 2 and wrote 1; every release before 0.8.0 read and wrote level 1.
    const running = { reads: STATE_READS, writes: STATE_WRITES };
    const first = { reads: [1, 2, 3], writes: 2 };
    // Forward: this release offered to a device that runs the other one. Back: the other one
    // offered to a device that runs this release.
    expect(statesCompatible(first, running)).toBe(true);
    expect(statesCompatible(running, first)).toBe(true);
    for (const older of [
      { reads: [1, 2], writes: 2 },
      { reads: [1, 2], writes: 1 },
      { reads: [1], writes: 1 },
    ]) {
      expect(statesCompatible(older, running), JSON.stringify(older)).toBe(false);
      expect(statesCompatible(running, older), JSON.stringify(older)).toBe(false);
    }
  });

  it('writes one text for a description, whatever the order of its keys', () => {
    expect(pinText({ b: [1, { d: null, c: 'x' }], a: {} })).toBe(
      pinText({ a: {}, b: [1, { c: 'x', d: null }] }),
    );
    expect(pinText({ a: [], b: 'x' })).toBe('{\n  "a": [],\n  "b": "x"\n}');
  });

  it('takes every fixture and refuses each near miss by its refinement alone', () => {
    const misses = new Set(manifestNearMisses().map(([name]) => name));
    for (const [name, probes] of Object.entries(recordProbes())) {
      const schema = STORED_SCHEMAS[name];
      expect(schema, name).toBeDefined();
      for (const [label, value] of probes) {
        const parsed = schema?.safeParse(value);
        const refusedBy = parsed?.success === false ? parsed.error.issues.map((i) => i.code) : [];
        if (misses.has(label) && label !== 'v3 text app trimmed') {
          // Only a custom issue: the record is right in every other way, so the probe sees the
          // refinement and nothing else.
          expect(refusedBy.length, `${name}: ${label}`).toBeGreaterThan(0);
          expect(new Set(refusedBy), `${name}: ${label}`).toEqual(new Set(['custom']));
        } else {
          expect(refusedBy, `${name}: ${label}`).toEqual([]);
        }
      }
    }
  });

  it('sees a refinement that the JSON Schema leaves out', () => {
    // A release that adds a check to the stored manifest, here at least two assets.
    const stricter = ActiveVersionSchema.extend({
      manifest: ActiveVersionSchema.shape.manifest.refine((m) => m.assets.length > 1),
    });
    const json = (schema: z.ZodType) =>
      fingerprint(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }));
    expect(json(stricter)).toBe(json(ActiveVersionSchema));
    const probes = recordProbes()['activeVersion'] ?? [];
    const answers = (schema: z.ZodType) =>
      fingerprint(probes.map(([label, value]) => [label, probe(schema, value)]));
    expect(answers(stricter)).not.toBe(answers(ActiveVersionSchema));
  });

  it('keys the pins by both levels: a release that only widens what it reads gets its own folder', () => {
    expect(levelsOf(1, [1])).toBe('writes-1-reads-1');
    expect(levelsOf(1, [2, 1])).toBe('writes-1-reads-1-2');
    expect(levelsOf(1, [1, 2])).not.toBe(levelsOf(1, [1]));
  });

  it('sees a change of one schema', async () => {
    const changed = z
      .object({ floorMs: z.number().int(), offsetMs: z.number().int(), extra: z.string() })
      .strict();
    const before = fingerprint(
      z.toJSONSchema(ClockRecordSchema, { unrepresentable: 'any', io: 'output' }),
    );
    const after = fingerprint(z.toJSONSchema(changed, { unrepresentable: 'any', io: 'output' }));
    expect(after).not.toBe(before);
    // And a changed limit inside a field, which is the quiet kind.
    const looser = ClockRecordSchema.extend({ offsetMs: z.number().int() });
    expect(fingerprint(z.toJSONSchema(looser, { unrepresentable: 'any', io: 'output' }))).not.toBe(
      before,
    );
  });
});
