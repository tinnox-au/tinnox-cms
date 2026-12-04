// The stored-state level against the formats it stands for (design 7.3, "Held in CI").
//
// Everything the supervisor keeps on /data is described below as plain data, and a SHA-256 of each
// description is pinned. A release names the level it writes (state-level.ts); a rollback is safe
// only while that number means the same bytes. So a change to a stored record, the state file's
// format, the media layout, the ladder file or a file of the update directory fails here until the
// level is raised and the pin is updated in the same change.
//
// What this does not see: a change of how a format is read or written that leaves the bytes of the
// samples below and the schemas as they are (for example a new rule inside a hand-written reader
// such as parseWindow on an input the samples do not use). Add the sample when you change one.
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ActiveVersionSchema,
  ClockRecordSchema,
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
import { ATTEMPT_FILE, parseWindow, WINDOW_FILE, writeLastAttempt } from './schedule.ts';
import { encodeRecordFile } from './selection-files.ts';
import { PART_SUFFIX, SYNCED_SUFFIX, updatePaths } from './stage.ts';
import { STATE_READS, STATE_WRITES } from './state-level.ts';

/**
 * The pinned fingerprints, for state level 1. Change one only with a new level in state-level.ts:
 * a format change takes two releases (the first reads the new level and still writes the old one).
 */
const PINNED_LEVEL = 1;
const PINS: Readonly<Record<string, string>> = {
  records: '8eba9e42d8929c9f4176791bf7ae894384e70f6a50092df632278dcea8f0d6d5',
  stateFile: 'fc7a5a3863d51397e0efc780ee91e0e93bbc76588a227cfe5b1bb358241c3b7f',
  media: 'f7cadbbe3a438eb9bde5cf6d70988d3813278f6a0404b6b00c2a8bbfb02eec86',
  ladder: 'a6396bd9fe0ebb8abb6663eaec9674b637eb7d64b28f6822d44381714e5da012',
  attempt: '68eef9d5c686a4c05436ef6b8eb417bfdd0c6856bbb3722dc094fb6bd3c5ed1a',
  downloadLayout: '5dbca22538ed9a1cff324cdadc53b4f961866d901cdc511ad4c1ad9c760299f3',
  windowFormat: '76d235f43c11c91e744bb50bb60046f080ccbde69b48fddcaf611d793c522afd',
};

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

/** The names of the records the state file holds once every kind of record has been written. */
async function recordNames(): Promise<string[]> {
  const directory = await makeStateDirectory();
  try {
    const store = await directory.open();
    await store.replaceRegistration(contractRegistration());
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
    return Object.keys((await directory.recordsOnDisk()) ?? {}).sort();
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
    names: await recordNames(),
    schemas: Object.fromEntries(
      Object.entries(schemas).map(([name, schema]) => [
        name,
        z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }),
      ]),
    ),
  };
}

/** The state file's header (format name and version) and its file names, from the encoder. */
function describeStateFile(): unknown {
  const bytes = encodeStateFile({}).toString('utf8');
  return {
    files: [STATE_DIR_NAME, STATE_FILE, STATE_PREVIOUS_FILE],
    encodedEmpty: bytes,
  };
}

/** The media layout: directory names, the write-in-progress prefix, and a store as it is on disk. */
async function describeMedia(): Promise<unknown> {
  const root = await scratch();
  const media = await MediaDirectory.open(join(root, MEDIA_DIR_NAME), {
    log: () => undefined,
    reserveBytes: 0,
    freeBytes: async () => Number.MAX_SAFE_INTEGER,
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

/** The download directory: its place and the names of a part, a finished file and the record. */
function describeDownloadLayout(): unknown {
  const paths = updatePaths('/data');
  return {
    releasesDir: paths.releasesDir,
    downloadRoot: paths.downloadRoot,
    partSuffix: PART_SUFFIX,
    syncedSuffix: SYNCED_SUFFIX,
    // `<sha256>.synced` holds a decimal length and a line feed (stage.ts, SYNCED_RECORD).
    example: [`${paths.downloadRoot}/<manifestHash>/<sha256>${PART_SUFFIX}`],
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
  'raise the level in apps/player-supervisor/src/update/state-level.ts (a format change takes two releases, design 7.3), then update the pin';

async function descriptions(): Promise<Record<string, unknown>> {
  return {
    records: await describeRecords(),
    stateFile: describeStateFile(),
    media: await describeMedia(),
    ladder: describeLadder(),
    attempt: await describeAttempt(),
    downloadLayout: describeDownloadLayout(),
    windowFormat: describeWindowFormat(),
  };
}

describe('the stored-state level', () => {
  it('is the level the pins were made for', () => {
    expect(STATE_WRITES, `the pins are for level ${PINNED_LEVEL}: ${RAISE}`).toBe(PINNED_LEVEL);
    expect(STATE_READS).toContain(PINNED_LEVEL);
  });

  it('pins every stored format', async () => {
    const found = await descriptions();
    expect(Object.keys(found).sort()).toEqual(Object.keys(PINS).sort());
    for (const [name, description] of Object.entries(found)) {
      expect(fingerprint(description), `the stored format "${name}" changed: ${RAISE}`).toBe(
        PINS[name],
      );
    }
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
