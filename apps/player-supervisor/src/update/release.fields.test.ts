// What the frozen readers do with a body that is signed correctly and wrong: every field of a
// release's manifest and of a key set removed, replaced by each of a fixed list of odd values,
// given twice, and, in a list, doubled. The readers (release.ts, keyset.ts) go into the device
// image and cannot be fixed there, and only the signing side or a leaked key could send such a
// body.
//
// The tables below are those of release.fields.md, written from the text of
// docs/linux-player-update-design.md and not from the readers; the last tests hold the two to the
// same fields. A verdict is the reason a reader must give, or `taken`. `odd` and `cases` are what the design
// says. `open` and `openCases` are where it says nothing, or something else: today's answer,
// named so that a change of it is seen. Nothing here is random: every body is listed.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  acceptKeySet,
  verifyKeySet,
  type KeySet,
  type KeySetRefusal,
  type KeySetResult,
} from './keyset.ts';
import {
  readUnsignedRelease,
  verifyRelease,
  type ReleaseManifest,
  type ReleaseRefusal,
} from './release.ts';
import {
  keySetBody,
  makeKey,
  makeTrust,
  signKeySet,
  signRelease,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
  type TestKey,
} from './release.test-support.ts';

type Json = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------
// The odd values, as JSON text: each is made from the right value of the field it replaces.

const text = (value: unknown): string => JSON.stringify(value);

const ODD = {
  null: () => 'null',
  true: () => 'true',
  'an empty string': () => '""',
  'a plain string': () => '"x"',
  'a control character at its end': (good: unknown) =>
    text(typeof good === 'string' ? `${good}\u0007` : 'x\u0007'),
  '5,000 letters': () => text('a'.repeat(5000)),
  'its own text in a string': (good: unknown) => text(text(good)),
  '0': () => '0',
  '-1': () => '-1',
  '1.5': () => '1.5',
  '2 to the power of 53': () => '9007199254740992',
  'a number past every range': () => '1e400',
  'an empty list': () => '[]',
  'itself in a list': (good: unknown) => text([good]),
  'a list of lists 10,000 deep': () => '['.repeat(10_000) + ']'.repeat(10_000),
  'an empty object': () => '{}',
  'itself two objects deep': (good: unknown) => text({ a: { b: good } }),
} as const;
type Odd = keyof typeof ODD;
const ODD_NAMES = Object.keys(ODD) as Odd[];
/** One more, which is not JSON: the body is then no body, whichever field it is in. */
const BARE_CONTROL = '"x\u0007"';
const ODD_COUNT = ODD_NAMES.length + 1;

// ---------------------------------------------------------------------------------------------
// The form of a table.

/** The device's product and environment in a case where they are not the usual ones. */
interface Device {
  readonly product?: string;
  readonly environment?: string;
}

/** What is wrong with the body, the change to a copy of the good one that makes it so. */
type Case<Verdict> = readonly [
  says: string,
  change: (body: Json) => void,
  verdict: Verdict,
  device?: Device,
];

interface Row<Verdict> {
  /** `[]` is each entry of a list; `line 2` is the whole body. */
  readonly field: string;
  readonly optional?: true;
  /** The reason for the field removed and for every odd value not named below. */
  readonly refusedAs: Verdict;
  readonly odd?: Partial<Record<Odd, Verdict>>;
  readonly open?: Partial<Record<Odd, Verdict>>;
  /** The field removed, where its own absence is not what decides. */
  readonly openRemoved?: Verdict;
  /** An object: what a field nobody knows beside its own gives. */
  readonly unknownField?: Verdict;
  /** What the field's name in `critical` gives; `taken` when not named here. */
  readonly namedCritical?: Verdict;
  readonly cases?: readonly Case<Verdict>[];
  readonly openCases?: readonly Case<Verdict>[];
}

/** One body, and the verdict the table gives it. */
interface Body<Verdict> {
  readonly says: string;
  readonly line2: string;
  readonly verdict: Verdict;
  readonly device?: Device | undefined;
}

/** Strings in the place of a name or a version whose form the design does not give. */
const badForm = <Verdict>(verdict: Verdict) => ({
  'an empty string': verdict,
  'a control character at its end': verdict,
  '5,000 letters': verdict,
  'its own text in a string': verdict,
});

// ---------------------------------------------------------------------------------------------
// From a table to its bodies.

type Path = readonly (string | number)[];

const at = (value: unknown, path: Path): unknown =>
  path.reduce<unknown>((inner, key) => (inner as Record<string | number, unknown>)[key], value);

/** Every place a field is at in the good body: `files[].path` is one place for each file. */
function placesOf(good: Json, field: string): Path[] {
  if (field === LINE_2) return [[]];
  let places: Path[] = [[]];
  for (const step of field.replaceAll('[]', '.[]').split('.')) {
    places = places.flatMap((place) =>
      step === '[]'
        ? (at(good, place) as unknown[]).map((_, index) => [...place, index])
        : [[...place, step]],
    );
  }
  return places;
}
const LINE_2 = 'line 2';
/** What a failure says of a verdict that is not the design's. */
const OPEN = ' (left open by the design)';

const changed = (good: Json, change: (body: Json) => void): string => {
  const body = structuredClone(good);
  change(body);
  return text(body);
};

/** The good body with the JSON text at one place replaced by `json`, or that place's field gone. */
function withJson(good: Json, place: Path, json: string | null): string {
  const last = place.at(-1);
  if (last === undefined) return json ?? '';
  const mark = '@here@';
  return changed(good, (body) => {
    const parent = at(body, place.slice(0, -1)) as Record<string | number, unknown>;
    if (json === null) delete parent[last];
    else parent[last] = mark;
  }).replace(text(mark), () => json ?? '');
}

function* bodiesOf<Verdict>(
  good: Json,
  row: Row<Verdict>,
  taken: Verdict,
  notJson: Verdict,
): Generator<Body<Verdict>> {
  for (const place of placesOf(good, row.field)) {
    const name = place.join('.') || LINE_2;
    const value = at(good, place);
    const entry = typeof place.at(-1) === 'number';
    for (const odd of ODD_NAMES) {
      const open = row.open?.[odd];
      const verdict = open ?? row.odd?.[odd] ?? row.refusedAs;
      const says = `${name} is ${odd}${open === undefined ? '' : OPEN}`;
      yield { says, line2: withJson(good, place, ODD[odd](value)), verdict };
    }
    yield {
      says: `${name} is a string with a bare control character`,
      line2: withJson(good, place, BARE_CONTROL),
      verdict: notJson,
    };
    if (place.length > 0 && !entry) {
      yield {
        says: `${name} is removed${row.openRemoved === undefined ? '' : OPEN}`,
        line2: withJson(good, place, null),
        verdict: row.openRemoved ?? (row.optional ? taken : row.refusedAs),
      };
      // JSON.parse keeps the last of two values under one key, and the device goes by that one.
      const key = text(place.at(-1));
      const nullVerdict = row.open?.null ?? row.odd?.null ?? row.refusedAs;
      yield {
        says: `${name} is given twice, wrong and then right`,
        line2: withJson(good, place, `null,${key}:${text(value)}`),
        verdict: taken,
      };
      yield {
        says: `${name} is given twice, right and then wrong`,
        line2: withJson(good, place, `${text(value)},${key}:null`),
        verdict: nullVerdict,
      };
    }
    if (row.unknownField !== undefined) {
      yield {
        says: `${name} has a field nobody knows`,
        line2: withJson(good, place, text({ ...(value as Json), zz: { a: [1] } })),
        verdict: row.unknownField,
      };
    }
  }
  if (row.field !== LINE_2 && !row.field.endsWith('[]')) {
    const name = row.field.replaceAll('[]', '');
    yield {
      // How `critical` names a field inside another one is not in the design.
      says: `critical names ${name}${name.includes('.') ? OPEN : ''}`,
      line2: changed(good, (body) => (body['critical'] = [name])),
      verdict: row.namedCritical ?? taken,
    };
  }
  for (const [says, change, verdict, device] of row.cases ?? []) {
    yield { says, line2: changed(good, change), verdict, device };
  }
  for (const [says, change, verdict, device] of row.openCases ?? []) {
    yield { says: `${says}${OPEN}`, line2: changed(good, change), verdict, device };
  }
}

/** A body's text, short enough for a failure to show. */
const shown = (line2: string): string =>
  line2.length <= 1500 ? line2 : `${line2.slice(0, 1500)}… (${line2.length} characters)`;

/** `read` in words: `taken`, `taken, but changed`, the reason, or what it threw. */
function answerOf<Value>(
  line2: string,
  read: () => { ok: true; value: Value } | { ok: false; reason: string },
  expected: (line2: string) => unknown,
): string {
  try {
    const result = read();
    if (!result.ok) return result.reason;
    return isDeepStrictEqual(result.value, expected(line2)) ? 'taken' : 'taken, but changed';
  } catch (error) {
    return `threw ${String(error)}`;
  }
}

/** A list of `length` entries, each made from its index. */
const filled = <Entry>(length: number, entry: (index: number) => Entry): Entry[] =>
  Array.from({ length }, (_, index) => entry(index));

// ---------------------------------------------------------------------------------------------
// The release manifest.

type ReleaseVerdict = ReleaseRefusal | 'taken';

const PAGE = 'bundle/index.html';
const sha = 'ab'.repeat(32);
const file = (path: string, bytes = 1): Json => ({ path, bytes, sha256: sha });
const REQUIRED = [file('supervisor/main.js', 20), file('supervisor/package.json', 30)];
const MIB = 1024 * 1024;

/** The example of the design's section 3.1, with a whole list of files and every field set. */
const RELEASE: Json = {
  format: 'tinnox-player-release',
  formatVersion: 1,
  critical: ['state.reads', 'requires'],
  product: TEST_PRODUCT,
  environment: TEST_ENVIRONMENT,
  sequence: 12,
  version: '0.5.0',
  issuedAt: '2026-12-10T03:00:00Z',
  minSequence: 9,
  state: { reads: [1, 2], writes: 1 },
  requires: { node: '24.23', launcher: 1 },
  imageFeatures: ['fetcher-1'],
  totalBytes: 1092,
  files: [file(PAGE, 1042), ...REQUIRED],
};
/** The device's Node, and the sequences its release key may sign. */
const NODE = '24.23.0';
const KEY_FROM = 10;
const KEY_TO = 1000;

const set =
  (field: string, value: unknown) =>
  (body: Json): void => {
    const path = field.split('.');
    (at(body, path.slice(0, -1)) as Json)[path.at(-1) ?? ''] = value;
  };

/** The two required files and these, with the sum that belongs to them. */
const files =
  (more: readonly Json[], required: readonly Json[] = REQUIRED) =>
  (body: Json): void => {
    const list = [...required, ...more];
    body['files'] = list;
    body['totalBytes'] = list.reduce((sum, entry) => sum + (entry['bytes'] as number), 0);
  };
const path = (
  says: string,
  value: string,
  verdict: ReleaseVerdict = 'files',
): Case<ReleaseVerdict> => [`a path ${says}`, files([file(value)]), verdict];

const RELEASE_TABLE: readonly Row<ReleaseVerdict>[] = [
  {
    field: LINE_2,
    refusedAs: 'manifest',
    unknownField: 'taken',
    cases: [
      [
        'critical names a field nobody knows, and it is there',
        (body) => Object.assign(body, { critical: ['zz'], zz: 1 }),
        'critical',
      ],
      ['line 2 is 256 KiB', padTo(256 * 1024), 'taken'],
      ['line 2 is 256 KiB and a byte', padTo(256 * 1024 + 1), 'too_large'],
    ],
  },
  {
    field: 'format',
    refusedAs: 'manifest',
    cases: [['the format of a key set', set('format', 'tinnox-player-keyset'), 'manifest']],
  },
  {
    field: 'formatVersion',
    refusedAs: 'format_version',
    cases: [['format version 2', set('formatVersion', 2), 'format_version']],
  },
  {
    field: 'critical',
    refusedAs: 'manifest',
    odd: { 'an empty list': 'taken' },
    openCases: [
      ['a name twice', set('critical', ['files', 'files']), 'taken'],
      [
        '32 names',
        set(
          'critical',
          filled(32, () => 'files'),
        ),
        'taken',
      ],
      [
        '33 names',
        set(
          'critical',
          filled(33, () => 'files'),
        ),
        'manifest',
      ],
    ],
  },
  {
    field: 'critical[]',
    refusedAs: 'manifest',
    odd: { 'a plain string': 'critical' },
    open: badForm('manifest'),
  },
  {
    field: 'product',
    refusedAs: 'manifest',
    odd: { 'a plain string': 'wrong_product' },
    open: badForm('manifest'),
    cases: [
      [
        "the device's product, which the key may not sign for",
        set('product', 'player-device-other'),
        'key_product',
        { product: 'player-device-other' },
      ],
    ],
  },
  {
    field: 'environment',
    refusedAs: 'manifest',
    odd: { 'a plain string': 'wrong_environment' },
    open: { ...badForm('manifest'), 'its own text in a string': 'wrong_environment' },
    cases: [
      [
        "the device's environment, which the key may not sign for",
        set('environment', 'https://other.example.test'),
        'key_environment',
        { environment: 'https://other.example.test' },
      ],
    ],
  },
  {
    field: 'sequence',
    refusedAs: 'manifest',
    open: { '0': 'manifest' },
    cases: [
      ["the first of the key's range", set('sequence', KEY_FROM), 'taken'],
      ["one below the key's range", set('sequence', KEY_FROM - 1), 'out_of_range'],
      ["the last of the key's range", set('sequence', KEY_TO), 'taken'],
      ["one above the key's range", set('sequence', KEY_TO + 1), 'out_of_range'],
      // 15 digits: section 14.2.
      [
        'the highest of 15 digits, above the range',
        set('sequence', 999_999_999_999_999),
        'out_of_range',
      ],
      ['16 digits', set('sequence', 1_000_000_000_000_000), 'manifest'],
    ],
  },
  {
    field: 'version',
    refusedAs: 'manifest',
    open: { ...badForm('manifest'), 'a plain string': 'taken' },
    openCases: [
      ['64 characters', set('version', '1'.repeat(64)), 'taken'],
      ['65 characters', set('version', '1'.repeat(65)), 'manifest'],
      ['a space in it', set('version', '0.5.0 beta'), 'manifest'],
      ['a sign at its start', set('version', '-0.5.0'), 'manifest'],
    ],
  },
  {
    field: 'issuedAt',
    refusedAs: 'manifest',
    open: { ...badForm('manifest'), 'a plain string': 'taken' },
    openCases: [
      ['no date', set('issuedAt', '2026-99-99'), 'taken'],
      ['64 characters', set('issuedAt', '1'.repeat(64)), 'taken'],
      ['65 characters', set('issuedAt', '1'.repeat(65)), 'manifest'],
      ['a space in it', set('issuedAt', '10 December'), 'manifest'],
    ],
  },
  {
    field: 'minSequence',
    refusedAs: 'manifest',
    open: { '0': 'taken' },
    cases: [
      ['its own sequence', set('minSequence', 12), 'taken'],
      ['above its own sequence', set('minSequence', 13), 'min_sequence'],
    ],
  },
  { field: 'state', refusedAs: 'state', unknownField: 'taken' },
  {
    field: 'state.reads',
    refusedAs: 'state',
    open: { 'an empty list': 'state' },
    openCases: [
      ['without the level it writes', set('state.reads', [2]), 'state'],
      ['a level twice', set('state.reads', [1, 2, 1]), 'state'],
      [
        '16 levels',
        set(
          'state.reads',
          filled(16, (index) => index + 1),
        ),
        'taken',
      ],
      [
        '17 levels',
        set(
          'state.reads',
          filled(17, (index) => index + 1),
        ),
        'state',
      ],
      ['level 1,000,000', set('state.reads', [1, 1_000_000]), 'taken'],
      ['level 1,000,001', set('state.reads', [1, 1_000_001]), 'state'],
    ],
  },
  { field: 'state.reads[]', refusedAs: 'state', open: { '0': 'state' } },
  {
    field: 'state.writes',
    refusedAs: 'state',
    open: { '0': 'state' },
    cases: [['the other level it reads', set('state.writes', 2), 'taken']],
  },
  { field: 'requires', refusedAs: 'requires', unknownField: 'requires' },
  {
    field: 'requires.node',
    refusedAs: 'requires',
    cases: [
      ['a later minor version', set('requires.node', '24.24'), 'requires_unmet'],
      ['a later major version', set('requires.node', '25.0'), 'requires_unmet'],
      ['an earlier major version', set('requires.node', '23.99'), 'taken'],
      ['a range', set('requires.node', '>=24.23'), 'requires'],
    ],
    openCases: [
      ['a major version alone', set('requires.node', '24'), 'taken'],
      ['three numbers', set('requires.node', '24.23.0'), 'taken'],
      ['a later patch version', set('requires.node', '24.23.1'), 'requires_unmet'],
      ['four numbers', set('requires.node', '24.23.0.0'), 'requires'],
      ['a letter before it', set('requires.node', 'v24.23'), 'requires'],
      ['five digits', set('requires.node', '10000'), 'requires'],
    ],
  },
  {
    field: 'requires.launcher',
    refusedAs: 'requires',
    open: { '0': 'requires' },
    cases: [['a later protocol', set('requires.launcher', 2), 'requires_unmet']],
    openCases: [['protocol 1,000,001', set('requires.launcher', 1_000_001), 'requires']],
  },
  {
    field: 'totalBytes',
    refusedAs: 'total_bytes',
    cases: [
      ['one more than the sum', set('totalBytes', 1093), 'total_bytes'],
      ['one less than the sum', set('totalBytes', 1091), 'total_bytes'],
      [
        '64 MiB in all',
        files([file('bundle/a', 32 * MIB), file('bundle/b', 32 * MIB - 50)]),
        'taken',
      ],
      [
        '64 MiB and a byte in all',
        files([file('bundle/a', 32 * MIB), file('bundle/b', 32 * MIB - 49)]),
        'total_bytes',
      ],
    ],
  },
  {
    field: 'files',
    refusedAs: 'files',
    cases: [
      ['200 files', files(filled(198, (index) => file(`bundle/f${index}`))), 'taken'],
      ['201 files', files(filled(199, (index) => file(`bundle/f${index}`))), 'files'],
      ['a file twice', files([file('bundle/a'), file('bundle/a')]), 'files'],
      ['without supervisor/main.js', files([file('bundle/a')], REQUIRED.slice(1)), 'files'],
      ['without supervisor/package.json', files([file('bundle/a')], REQUIRED.slice(0, 1)), 'files'],
      [
        'supervisor/Main.js in the place of supervisor/main.js',
        files([file('supervisor/Main.js')], REQUIRED.slice(1)),
        'files',
      ],
      [
        'supervisor/package.JSON in the place of supervisor/package.json',
        files([file('supervisor/package.JSON')], REQUIRED.slice(0, 1)),
        'files',
      ],
    ],
    openCases: [
      ['a path twice in other letter cases', files([file('bundle/a'), file('bundle/A')]), 'files'],
      [
        'a path that is a file and a directory',
        files([file('bundle/a'), file('bundle/a/b')]),
        'files',
      ],
    ],
  },
  { field: 'files[]', refusedAs: 'files', unknownField: 'taken' },
  {
    field: 'files[].path',
    refusedAs: 'files',
    cases: [
      path('of every character a segment may hold', 'bundle/_a/B-9._@+~-', 'taken'),
      path('under another directory', 'launcher/main.js'),
      path('that is release.json', 'release.json'),
      path('that is a top directory', 'bundle'),
      path('from the root', '/bundle/a'),
      path('with a step up', 'bundle/../supervisor/a'),
      path('with a dot segment', 'bundle/./a'),
      path('with an empty segment', 'bundle//a'),
      path('with a slash at its end', 'bundle/a/'),
      path('of a dot file', 'bundle/.a'),
      path('with a backslash', 'bundle/a\\b'),
      path('with a colon', 'bundle/a:b'),
      path('with a space', 'bundle/a b'),
      path('with a zero byte', 'bundle/a\0'),
      path('with a letter outside ASCII', 'bundle/é'),
    ],
    openCases: [
      path('of 16 segments', `bundle/${'a/'.repeat(14)}a`, 'taken'),
      path('of 17 segments', `bundle/${'a/'.repeat(15)}a`),
      path('of 512 characters', `bundle/${'a'.repeat(505)}`, 'taken'),
      path('of 513 characters', `bundle/${'a'.repeat(506)}`),
    ],
  },
  {
    field: 'files[].bytes',
    refusedAs: 'files',
    // A whole number, but the sum is then another one.
    odd: { '0': 'total_bytes' },
    cases: [['one file above 64 MiB', files([file('bundle/a', 64 * MIB + 1)]), 'files']],
    openCases: [['an empty file', files([file('bundle/a', 0)]), 'taken']],
  },
  {
    field: 'files[].sha256',
    refusedAs: 'files',
    cases: [
      ['63 characters', set('files.0.sha256', sha.slice(1)), 'files'],
      ['65 characters', set('files.0.sha256', `${sha}a`), 'files'],
      ['64 characters that are not hex', set('files.0.sha256', 'g'.repeat(64)), 'files'],
    ],
    openCases: [['hex in capitals', set('files.0.sha256', sha.toUpperCase()), 'files']],
  },
  {
    // Section 17.2: the frozen reader drops it, whatever it holds.
    field: 'imageFeatures',
    optional: true,
    refusedAs: 'taken',
    namedCritical: 'critical',
  },
];

/** Line 2 as long as `bytes`, by a field nobody knows. */
function padTo(bytes: number): (body: Json) => void {
  return (body) => {
    body['zz'] = '';
    body['zz'] = 'a'.repeat(bytes - Buffer.byteLength(text(body)));
  };
}

/** The reasons that compare a release with the device or its key: the factory release has neither. */
const OF_THE_DEVICE: ReadonlySet<ReleaseVerdict> = new Set<ReleaseVerdict>([
  'wrong_product',
  'wrong_environment',
  'key_product',
  'key_environment',
  'out_of_range',
  'requires_unmet',
]);

/** The manifest a reader must return: the fields of the last table, as the body has them. */
function manifestIn(line2: string): unknown {
  const body = JSON.parse(line2) as ReleaseManifest;
  const { product, environment, sequence, version, issuedAt, minSequence, totalBytes } = body;
  return {
    product,
    environment,
    sequence,
    version,
    issuedAt,
    minSequence,
    totalBytes,
    state: { reads: body.state.reads, writes: body.state.writes },
    requires: { node: body.requires.node, launcher: body.requires.launcher },
    files: body.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })),
  };
}

const trust = makeTrust();
const rootSigners = trust.rootKeys.slice(0, 2);

/** A key set that two roots signed, as a device holds it. */
function held(body: Json): KeySet {
  const result = verifyKeySet(signKeySet(body, rootSigners), trust.roots, null);
  if (!result.ok) throw new Error(`the key set to hold is refused: ${result.reason}`);
  return result.keySet;
}

const releaseKeySet = held(
  keySetBody({ version: 1, keys: [{ key: trust.releaseKey, from: KEY_FROM, to: KEY_TO }] }),
);

/** The answers that differ from the table, each with the body that shows it. */
function wrongReleaseAnswers(body: Body<ReleaseVerdict>): string[] {
  const bytes = signRelease(body.line2, [trust.releaseKey]);
  const readers = (['install', 'start'] as const).map((purpose) => ({
    reader: `to ${purpose}`,
    verdict: body.verdict,
    read: () =>
      verifyRelease(bytes, {
        keySet: releaseKeySet,
        purpose,
        product: TEST_PRODUCT,
        environment: TEST_ENVIRONMENT,
        nodeVersion: NODE,
        ...body.device,
      }),
  }));
  const factory = {
    reader: 'as the factory release',
    verdict: OF_THE_DEVICE.has(body.verdict) ? ('taken' as const) : body.verdict,
    read: () => readUnsignedRelease(bytes),
  };
  return [...readers, factory].flatMap(({ reader, verdict, read }) => {
    const answer = answerOf(
      body.line2,
      () => {
        const result = read();
        return result.ok ? { ok: true, value: result.manifest } : result;
      },
      manifestIn,
    );
    return answer === verdict
      ? []
      : [`${body.says}, ${reader}: ${answer}, not ${verdict}: ${shown(body.line2)}`];
  });
}

// ---------------------------------------------------------------------------------------------
// The key set.

type KeySetAnswer = KeySetRefusal | 'taken';
/** One verdict, or one for a set read by itself and one for a set that replaces a held one. */
type KeySetVerdict =
  KeySetAnswer | { readonly alone: KeySetAnswer; readonly fetched: KeySetAnswer };

const onlyFetched = (fetched: KeySetAnswer): KeySetVerdict => ({ alone: 'taken', fetched });

const keys = { active: trust.releaseKey, retired: makeKey(), revoked: makeKey() };
const [, , thirdRoot] = trust.rootKeys as [TestKey, TestKey, TestKey];
const HELD_VERSION = 2;

const KEY_SET: Json = keySetBody({
  version: HELD_VERSION + 1,
  minSequence: 5,
  revokedRoots: [thirdRoot],
  keys: [
    { key: keys.active, from: 1, to: 1000 },
    { key: keys.retired, status: 'retired', from: 1001, to: 2000 },
    { key: keys.revoked, status: 'revoked' },
  ],
  extra: {
    critical: ['keys.sequences', 'limits'],
    limits: { healthyWithinMs: 150_000, verdictLimitMs: 180_000, hangAfterMs: 90_000 },
  },
});
const heldKeySet = held({ ...KEY_SET, version: HELD_VERSION });

const names = (length: number): string[] => filled(length, (index) => `name-${index}`);
const base64 = (bytes: number): string => Buffer.alloc(bytes, 7).toString('base64');
const keyIds = (length: number): string[] => [
  thirdRoot.keyId,
  ...filled(length - 1, (index) => index.toString(16).padStart(16, '0')),
];
const moreKeys = (more: number) => (body: Json) =>
  (body['keys'] as unknown[]).push(
    ...filled(more, () => ({ ...(at(KEY_SET, ['keys', 0]) as Json), key: makeKey().base64 })),
  );
const limits = (healthyWithinMs: number, verdictLimitMs: number, hangAfterMs: number) =>
  set('limits', { healthyWithinMs, verdictLimitMs, hangAfterMs });

const KEY_SET_TABLE: readonly Row<KeySetVerdict>[] = [
  {
    field: LINE_2,
    refusedAs: 'keyset',
    unknownField: 'taken',
    cases: [
      [
        'critical names a field nobody knows, and it is there',
        (body) => Object.assign(body, { critical: ['zz'], zz: 1 }),
        'critical',
      ],
      ['line 2 is 64 KiB', padTo(64 * 1024), 'taken'],
      ['line 2 is 64 KiB and a byte', padTo(64 * 1024 + 1), 'too_large'],
    ],
  },
  {
    field: 'format',
    refusedAs: 'keyset',
    cases: [['the format of a release', set('format', 'tinnox-player-release'), 'keyset']],
  },
  {
    field: 'formatVersion',
    refusedAs: 'format_version',
    cases: [['format version 2', set('formatVersion', 2), 'format_version']],
  },
  {
    field: 'critical',
    refusedAs: 'keyset',
    odd: { 'an empty list': 'taken' },
    openCases: [
      ['a name twice', set('critical', ['keys', 'keys']), 'taken'],
      [
        '32 names',
        set(
          'critical',
          filled(32, () => 'keys'),
        ),
        'taken',
      ],
      [
        '33 names',
        set(
          'critical',
          filled(33, () => 'keys'),
        ),
        'keyset',
      ],
    ],
  },
  {
    field: 'critical[]',
    refusedAs: 'keyset',
    odd: { 'a plain string': 'critical' },
    open: badForm('keyset'),
  },
  {
    field: 'version',
    refusedAs: 'keyset',
    open: { '0': 'keyset' },
    cases: [
      ['the version held', set('version', HELD_VERSION), onlyFetched('version_not_newer')],
      [
        'a version below the one held',
        set('version', HELD_VERSION - 1),
        onlyFetched('version_not_newer'),
      ],
      ['64 above', set('version', HELD_VERSION + 64), 'taken'],
      ['65 above', set('version', HELD_VERSION + 65), onlyFetched('version_step')],
    ],
    openCases: [
      [
        'the highest safe whole number',
        set('version', Number.MAX_SAFE_INTEGER),
        onlyFetched('version_step'),
      ],
    ],
  },
  {
    field: 'minSequence',
    refusedAs: 'keyset',
    // A floor of 0 is none: below the floor held.
    odd: { '0': onlyFetched('min_sequence_lowered') },
    cases: [
      ['below the floor held', set('minSequence', 4), onlyFetched('min_sequence_lowered')],
      ['the highest of 15 digits', set('minSequence', 999_999_999_999_999), 'taken'],
      ['16 digits', set('minSequence', 1_000_000_000_000_000), 'keyset'],
    ],
  },
  {
    field: 'revokedRoots',
    refusedAs: 'keyset',
    odd: { 'an empty list': onlyFetched('revocation_dropped') },
    cases: [
      [
        'another root than the one held as revoked',
        set('revokedRoots', ['0'.repeat(16)]),
        onlyFetched('revocation_dropped'),
      ],
      [
        'a root that signed the set',
        set('revokedRoots', [thirdRoot.keyId, trust.rootKeys[0]!.keyId]),
        'threshold',
      ],
    ],
    openCases: [
      ['a root twice', set('revokedRoots', [thirdRoot.keyId, thirdRoot.keyId]), 'taken'],
      ['a root nobody knows', set('revokedRoots', [thirdRoot.keyId, '0'.repeat(16)]), 'taken'],
      ['16 roots', set('revokedRoots', keyIds(16)), 'taken'],
      ['17 roots', set('revokedRoots', keyIds(17)), 'keyset'],
    ],
  },
  {
    field: 'revokedRoots[]',
    refusedAs: 'keyset',
    cases: [
      ['15 characters', set('revokedRoots', [thirdRoot.keyId, '0'.repeat(15)]), 'keyset'],
      ['17 characters', set('revokedRoots', [thirdRoot.keyId, '0'.repeat(17)]), 'keyset'],
    ],
    openCases: [
      ['hex in capitals', set('revokedRoots', [thirdRoot.keyId, 'AB'.repeat(8)]), 'keyset'],
    ],
  },
  {
    field: 'keys',
    refusedAs: 'keyset',
    open: { 'an empty list': 'keyset' },
    cases: [
      ['16 keys', moreKeys(13), 'taken'],
      ['17 keys', moreKeys(14), 'keyset'],
      [
        'without the key held as revoked',
        (body) => (body['keys'] as unknown[]).pop(),
        onlyFetched('revocation_dropped'),
      ],
    ],
    openCases: [
      [
        'a key twice',
        (body) => (body['keys'] as unknown[]).push(at(KEY_SET, ['keys', 0])),
        'keyset',
      ],
      [
        'a key twice, with two statuses',
        (body) =>
          (body['keys'] as unknown[]).push({
            ...(at(KEY_SET, ['keys', 2]) as Json),
            status: 'active',
          }),
        'keyset',
      ],
    ],
  },
  { field: 'keys[]', refusedAs: 'keyset', unknownField: 'taken' },
  {
    field: 'keys[].key',
    refusedAs: 'keyset',
    cases: [
      ['31 bytes', set('keys.0.key', base64(31)), 'keyset'],
      ['33 bytes', set('keys.0.key', base64(33)), 'keyset'],
    ],
    openCases: [
      // Under it a signature verifies that no private key made: release.fields.md, at its end.
      [
        'a key of small order',
        set('keys.0.key', Buffer.from([1, ...Buffer.alloc(31)]).toString('base64')),
        'taken',
      ],
      ['base64 without its padding', set('keys.0.key', base64(32).replace('=', '')), 'keyset'],
      [
        'base64 for an address',
        set('keys.0.key', Buffer.alloc(32, 0xff).toString('base64').replaceAll('/', '_')),
        'keyset',
      ],
    ],
  },
  {
    field: 'keys[].algorithm',
    refusedAs: 'keyset',
    // The record is kept with no key to verify by: `verifies` of keySetIn.
    open: { ...badForm('keyset'), 'a plain string': 'taken' },
    openCases: [
      [
        'another algorithm, a key of 1,024 bytes',
        (body) => {
          set('keys.0.algorithm', 'other-algorithm')(body);
          set('keys.0.key', base64(1024))(body);
        },
        'taken',
      ],
      [
        'another algorithm, a key of 1,025 bytes',
        (body) => {
          set('keys.0.algorithm', 'other-algorithm')(body);
          set('keys.0.key', base64(1025))(body);
        },
        'keyset',
      ],
      ['Ed25519 in capitals', set('keys.0.algorithm', 'Ed25519'), 'keyset'],
      ['32 letters', set('keys.0.algorithm', 'a'.repeat(32)), 'taken'],
      ['33 letters', set('keys.0.algorithm', 'a'.repeat(33)), 'keyset'],
    ],
  },
  {
    field: 'keys[].status',
    refusedAs: 'keyset',
    cases: [
      ['active in capitals', set('keys.0.status', 'ACTIVE'), 'keyset'],
      ['active again after revoked', set('keys.2.status', 'active'), onlyFetched('key_unrevoked')],
      ['retired after revoked', set('keys.2.status', 'retired'), onlyFetched('key_unrevoked')],
    ],
  },
  {
    field: 'keys[].sequences',
    refusedAs: 'keyset',
    cases: [
      ['one sequence alone', set('keys.0.sequences', { from: 7, to: 7 }), 'taken'],
      ['an end below its start', set('keys.0.sequences', { from: 8, to: 7 }), 'keyset'],
    ],
    openCases: [['a field nobody knows', set('keys.0.sequences.zz', 1), 'keyset']],
  },
  {
    field: 'keys[].sequences.from',
    refusedAs: 'keyset',
    open: { '0': 'keyset' },
    namedCritical: 'critical',
  },
  {
    field: 'keys[].sequences.to',
    refusedAs: 'keyset',
    namedCritical: 'critical',
    cases: [
      ['the highest of 15 digits', set('keys.0.sequences.to', 999_999_999_999_999), 'taken'],
      ['16 digits', set('keys.0.sequences.to', 1_000_000_000_000_000), 'keyset'],
    ],
  },
  {
    field: 'keys[].products',
    refusedAs: 'keyset',
    open: { 'an empty list': 'keyset' },
    openCases: [
      ['a product twice', set('keys.0.products', [TEST_PRODUCT, TEST_PRODUCT]), 'taken'],
      ['16 products', set('keys.0.products', names(16)), 'taken'],
      ['17 products', set('keys.0.products', names(17)), 'keyset'],
    ],
  },
  {
    field: 'keys[].products[]',
    refusedAs: 'keyset',
    odd: { 'a plain string': 'taken' },
    open: badForm('keyset'),
  },
  {
    field: 'keys[].environments',
    refusedAs: 'keyset',
    open: { 'an empty list': 'keyset' },
    openCases: [
      [
        'an environment twice',
        set('keys.0.environments', [TEST_ENVIRONMENT, TEST_ENVIRONMENT]),
        'taken',
      ],
      ['16 environments', set('keys.0.environments', names(16)), 'taken'],
      ['17 environments', set('keys.0.environments', names(17)), 'keyset'],
    ],
  },
  {
    field: 'keys[].environments[]',
    refusedAs: 'keyset',
    open: {
      ...badForm('keyset'),
      'a plain string': 'taken',
      'its own text in a string': 'taken',
    },
  },
  {
    field: 'limits',
    optional: true,
    refusedAs: 'keyset',
    unknownField: 'taken',
    open: { 'an empty object': 'taken', 'itself two objects deep': 'taken' },
    cases: [
      ["the design's values", limits(100_000, 120_000, 60_000), 'taken'],
      ['five times them', limits(500_000, 600_000, 300_000), 'taken'],
    ],
    openCases: [
      // The design's own bounds allow this one: release.fields.md lists it as a difference.
      [
        'a verdict limit less than 20 s above the healthy window',
        limits(150_000, 169_999, 60_000),
        'keyset',
      ],
      ['a verdict limit 20 s above the healthy window', limits(150_000, 170_000, 60_000), 'taken'],
    ],
  },
  {
    field: 'limits.healthyWithinMs',
    optional: true,
    refusedAs: 'keyset',
    cases: [
      ['a millisecond below', limits(99_999, 120_000, 60_000), 'keyset'],
      ['a millisecond above five times', limits(500_001, 600_000, 60_000), 'keyset'],
    ],
  },
  {
    // Without it the limit is the design's 120 s, which is not 20 s above the window of 150 s.
    field: 'limits.verdictLimitMs',
    optional: true,
    refusedAs: 'keyset',
    openRemoved: 'keyset',
    cases: [
      ['a millisecond below', limits(100_000, 119_999, 60_000), 'keyset'],
      ['a millisecond above five times', limits(100_000, 600_001, 60_000), 'keyset'],
    ],
  },
  {
    field: 'limits.hangAfterMs',
    optional: true,
    refusedAs: 'keyset',
    cases: [
      ['a millisecond below', limits(100_000, 120_000, 59_999), 'keyset'],
      ['a millisecond above five times', limits(100_000, 120_000, 300_001), 'keyset'],
    ],
  },
];

const fieldsOf = (keySet: KeySet) => ({
  version: keySet.version,
  minSequence: keySet.minSequence,
  revokedRoots: [...keySet.revokedRoots].sort(),
  keys: [...keySet.keys.values()].map(({ publicKey, ...record }) => ({
    ...record,
    verifies: publicKey !== null,
  })),
  limits: { ...keySet.limits },
});

/** The key set a reader must return, from the body. A limit it leaves out is the design's. */
function keySetIn(line2: string): unknown {
  const body = JSON.parse(line2) as {
    version: number;
    minSequence: number;
    revokedRoots: string[];
    keys: (Json & { key: string; algorithm: string })[];
    limits?: { healthyWithinMs?: number; verdictLimitMs?: number; hangAfterMs?: number };
  };
  return {
    version: body.version,
    minSequence: body.minSequence,
    revokedRoots: [...new Set(body.revokedRoots)].sort(),
    keys: body.keys.map((record) => ({
      keyId: createHash('sha256')
        .update(Buffer.from(record.key, 'base64'))
        .digest('hex')
        .slice(0, 16),
      algorithm: record.algorithm,
      verifies: record.algorithm === 'ed25519',
      status: record['status'],
      sequences: record['sequences'],
      products: record['products'],
      environments: record['environments'],
    })),
    limits: {
      healthyWithinMs: body.limits?.healthyWithinMs ?? 100_000,
      verdictLimitMs: body.limits?.verdictLimitMs ?? 120_000,
      hangAfterMs: body.limits?.hangAfterMs ?? 60_000,
    },
  };
}

function wrongKeySetAnswers(body: Body<KeySetVerdict>): string[] {
  const bytes = signKeySet(body.line2, rootSigners);
  const { verdict } = body;
  const both = typeof verdict === 'string' ? { alone: verdict, fetched: verdict } : verdict;
  const readers: [string, KeySetAnswer, () => KeySetResult][] = [
    ['by itself', both.alone, () => verifyKeySet(bytes, trust.roots, null)],
    ['to replace the one held', both.fetched, () => acceptKeySet(bytes, trust.roots, heldKeySet)],
  ];
  return readers.flatMap(([reader, expected, read]) => {
    const answer = answerOf(
      body.line2,
      () => {
        const result = read();
        return result.ok ? { ok: true, value: fieldsOf(result.keySet) } : result;
      },
      keySetIn,
    );
    return answer === expected
      ? []
      : [`${body.says}, ${reader}: ${answer}, not ${expected}: ${shown(body.line2)}`];
  });
}

// ---------------------------------------------------------------------------------------------

const releaseBodies = RELEASE_TABLE.map((row) => ({
  field: row.field,
  bodies: [...bodiesOf(RELEASE, row, 'taken', 'manifest')],
}));
const keySetBodies = KEY_SET_TABLE.map((row) => ({
  field: row.field,
  bodies: [...bodiesOf(KEY_SET, row, 'taken', 'keyset')],
}));

const bounds = (rows: readonly { bodies: readonly unknown[] }[]): string =>
  `${rows.length} rows, ${ODD_COUNT} odd values, ${rows.reduce((sum, row) => sum + row.bodies.length, 0)} bodies`;
const verdictsIn = (
  rows: readonly { bodies: readonly Body<KeySetVerdict | ReleaseVerdict>[] }[],
): string[] => {
  const all = rows.flatMap(({ bodies }) => bodies.map(({ verdict }) => verdict));
  return [
    ...new Set(all.flatMap((one) => (typeof one === 'string' ? one : [one.alone, one.fetched]))),
  ].sort();
};
const counted = ({ field, bodies }: { field: string; bodies: readonly unknown[] }) =>
  [`${field} (${bodies.length} bodies)`, bodies] as const;

describe(`a release signed correctly with one thing wrong in it: ${bounds(releaseBodies)}`, () => {
  it('the good one is taken to install, to start and as the factory release', () => {
    const good = { says: 'the good release', line2: text(RELEASE), verdict: 'taken' } as const;
    expect(wrongReleaseAnswers(good)).toEqual([]);
  });

  it.each(releaseBodies.map(counted))(
    '%s: never throws, never takes what the table refuses, and names the reason of the table',
    (_, bodies) => {
      const wrong = (bodies as Body<ReleaseVerdict>[]).flatMap((body) => wrongReleaseAnswers(body));
      expect(wrong).toEqual([]);
    },
  );

  it('the table holds every reason that a signed manifest can give, and no other', () => {
    expect(verdictsIn(releaseBodies)).toEqual([
      'critical',
      'files',
      'format_version',
      'key_environment',
      'key_product',
      'manifest',
      'min_sequence',
      'out_of_range',
      'requires',
      'requires_unmet',
      'state',
      'taken',
      'too_large',
      'total_bytes',
      'wrong_environment',
      'wrong_product',
    ]);
  });
});

describe(`a key set signed correctly with one thing wrong in it: ${bounds(keySetBodies)}`, () => {
  it('the good one is taken by itself and to replace the one held', () => {
    const good = { says: 'the good key set', line2: text(KEY_SET), verdict: 'taken' } as const;
    expect(wrongKeySetAnswers(good)).toEqual([]);
  });

  it.each(keySetBodies.map(counted))(
    '%s: never throws, never takes what the table refuses, and names the reason of the table',
    (_, bodies) => {
      const wrong = (bodies as Body<KeySetVerdict>[]).flatMap((body) => wrongKeySetAnswers(body));
      expect(wrong).toEqual([]);
    },
  );

  it('the table holds every reason that a signed key set can give, and no other', () => {
    expect(verdictsIn(keySetBodies)).toEqual([
      'critical',
      'format_version',
      'key_unrevoked',
      'keyset',
      'min_sequence_lowered',
      'revocation_dropped',
      'taken',
      'threshold',
      'too_large',
      'version_not_newer',
      'version_step',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------

/** The field, whether it is required and its reason, of each row of a table of release.fields.md. */
async function rowsOfTheDocument(heading: string): Promise<string[]> {
  const document = await readFile(new URL('./release.fields.md', import.meta.url), 'utf8');
  const from = document.indexOf(`\n## ${heading}\n`);
  if (from === -1) throw new Error(`release.fields.md has no table "${heading}"`);
  const table = document.slice(document.indexOf('\n|', from) + 1);
  return table
    .slice(0, table.indexOf('\n\n'))
    .split('\n')
    .slice(2)
    .map((line) => {
      const [, field = '', required = '', , refusedAs = ''] = line.split('|');
      return [field, required, refusedAs].map((cell) => cell.replaceAll('`', '').trim()).join(', ');
    });
}

describe('the tables of this test and of release.fields.md', () => {
  const rowsOf = (table: readonly Row<KeySetVerdict | ReleaseVerdict>[]) =>
    table.map(
      ({ field, optional, refusedAs }) =>
        `${field}, ${optional ? 'no' : 'yes'}, ${typeof refusedAs === 'string' ? refusedAs : refusedAs.fetched}`,
    );

  it('name the same fields of a release, required and refused alike', async () => {
    expect(await rowsOfTheDocument('The manifest of a release')).toEqual(rowsOf(RELEASE_TABLE));
  });

  it('name the same fields of a key set, required and refused alike', async () => {
    expect(await rowsOfTheDocument('A key set')).toEqual(rowsOf(KEY_SET_TABLE));
  });
});
