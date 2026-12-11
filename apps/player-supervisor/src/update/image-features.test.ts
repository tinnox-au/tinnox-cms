// Image features (image-features.ts; docs/linux-player-update-design.md, section 17): the name's
// form, the image's file and each way it can be malformed, the inference for an image without
// one, and a release's needs, read only from bytes whose line 2 has the verified hash.
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  IMAGE_FEATURE_NAME,
  IMAGE_FEATURE_NAME_MAX,
  IMAGE_FEATURES_FILE,
  IMAGE_FEATURES_FILE_MAX_BYTES,
  imageFeaturesPath,
  INFERRED_FETCHER_FEATURE,
  isImageFeatureName,
  loadImageFeatures,
  MAX_IMAGE_FEATURES,
  missingImageFeature,
  NO_IMAGE_FEATURES,
  NO_NEEDS,
  parseImageFeaturesFile,
  readReleaseNeeds,
} from './image-features.ts';
import {
  encodeSignedFile,
  envelopeOf,
  makeTrust,
  manifestHashOf,
  releaseManifest,
  signRelease,
} from './release.test-support.ts';
import { readManifest, RELEASE_KIND, verifyRelease } from './release.ts';

const made: string[] = [];

/** An image's `/opt/tinnox`: a trust directory, and the place of the file beside it. */
async function imageDir(): Promise<{ trustDir: string; file: string }> {
  const base = await mkdtemp(join(tmpdir(), 'tinnox-features-'));
  made.push(base);
  const trustDir = join(base, 'trust');
  await mkdir(trustDir);
  return { trustDir, file: join(base, IMAGE_FEATURES_FILE) };
}

afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Sixteen names in byte order, each as long as a name may be. */
const sixteen = Array.from(
  { length: MAX_IMAGE_FEATURES },
  (_, index) => `${String.fromCharCode(0x61 + index).repeat(IMAGE_FEATURE_NAME_MAX - 2)}-1`,
);

describe('a feature name', () => {
  it.each([
    'fetcher-1',
    'display-mode-1',
    'chromium-unthrottled-1',
    'a-1',
    'h264-10',
    'a1-b2-3',
    `${'a'.repeat(IMAGE_FEATURE_NAME_MAX - 2)}-1`,
  ])('takes %s', (name) => {
    expect(isImageFeatureName(name)).toBe(true);
  });

  it.each([
    ['no version', 'fetcher'],
    ['version 0', 'fetcher-0'],
    ['a version with a leading zero', 'fetcher-01'],
    ['an upper-case letter', 'Fetcher-1'],
    ['an underscore', 'display_mode-1'],
    ['a leading digit', '1fetcher-1'],
    ['a leading hyphen', '-fetcher-1'],
    ['two hyphens together', 'display--mode-1'],
    ['a trailing hyphen', 'fetcher-1-'],
    ['a space', 'fetcher -1'],
    ['a line feed after it', 'fetcher-1\n'],
    ['a dot', 'fetcher-1.0'],
    ['nothing', ''],
    ['only a number', '1'],
    ['one character more than the longest', `${'a'.repeat(IMAGE_FEATURE_NAME_MAX - 1)}-1`],
  ])('refuses %s', (_what, name) => {
    expect(isImageFeatureName(name)).toBe(false);
  });

  it('is a string only', () => {
    for (const value of [1, null, undefined, ['fetcher-1'], { name: 'fetcher-1' }]) {
      expect(isImageFeatureName(value)).toBe(false);
    }
  });

  it('keeps the pattern and the limits every shipped supervisor reads with', () => {
    // A wire format (the module's header): the release tool reads with this module itself.
    expect(IMAGE_FEATURE_NAME.source).toBe('^[a-z][a-z0-9]*(-[a-z0-9]+)*-[1-9][0-9]*$');
    expect(IMAGE_FEATURE_NAME.flags).toBe('');
    expect(IMAGE_FEATURE_NAME_MAX).toBe(32);
    expect(MAX_IMAGE_FEATURES).toBe(16);
    expect(IMAGE_FEATURES_FILE_MAX_BYTES).toBe(528);
    expect(INFERRED_FETCHER_FEATURE).toBe('fetcher-1');
    expect(isImageFeatureName(INFERRED_FETCHER_FEATURE)).toBe(true);
  });

  describe('the copies in shell (infra/player-image)', () => {
    const IMAGE = new URL('../../../../infra/player-image/', import.meta.url);
    /** The part of a script from the line that holds `from` to the line that holds `to`. */
    async function section(file: string, from: string, to: string): Promise<string> {
      const text = await readFile(new URL(file, IMAGE), 'utf8');
      const [start, end] = [text.indexOf(from), text.indexOf(to)];
      expect([start >= 0, end > start], `${file}: its form check was not found`).toEqual([
        true,
        true,
      ]);
      return text.slice(start, end);
    }
    /** The one capture of `pattern` in `text`: found exactly once, or the test fails. */
    function only(text: string, pattern: RegExp, what: string): string {
      const found = [...text.matchAll(new RegExp(pattern.source, `g${pattern.flags}`))];
      expect(
        found.map((match) => match[1]),
        `${what}: once`,
      ).toHaveLength(1);
      return found[0]?.[1] ?? '';
    }
    /** The pattern as `grep -x -E` takes it: the whole line, so no anchors. */
    const unanchored = IMAGE_FEATURE_NAME.source.slice(1, -1);

    it('the image guard checks the same pattern, 528 bytes, 32 characters and 16 names', async () => {
      const guard = await section(
        'recipe/layer/tinnox-supervisor.d/hooks/postbuild20-check-supervisor',
        "feature_name='",
        'form=$(features_form)',
      );
      expect(only(guard, /^feature_name='([^'\n]*)'$/m, 'the pattern')).toBe(unanchored);
      // The pattern is used on whole lines (-x), as an extended expression (-E).
      expect(guard.match(/grep -avxEq? "\$feature_name" "\$features"/g)).toHaveLength(2);
      expect(Number(only(guard, /wc -c < "\$features"\) > ([0-9]+)\)/, 'the bytes'))).toBe(
        IMAGE_FEATURES_FILE_MAX_BYTES,
      );
      expect(Number(only(guard, /length\(\$0\) > ([0-9]+) /, 'the characters'))).toBe(
        IMAGE_FEATURE_NAME_MAX,
      );
      expect(Number(only(guard, /wc -l < "\$features"\) > ([0-9]+)\)/, 'the names'))).toBe(
        MAX_IMAGE_FEATURES,
      );
      // What it says of them names the same numbers.
      for (const said of [
        'more than 528 bytes',
        'longer than 32 characters',
        'more than 16 names',
      ]) {
        expect(guard).toContain(said);
      }
    });

    it('the image inspection checks the same pattern, 528 bytes, 32 characters and 16 names', async () => {
      const inspection = await section(
        'inspect-image.sh',
        'feature_file=$extract/tinnox/image-features',
        'image features file: not one feature name a line',
      );
      expect(only(inspection, /grep -avxEq "([^"\n]*)" "\$feature_file"/, 'the pattern')).toBe(
        unanchored,
      );
      expect(
        Number(only(inspection, /wc -c < "\$feature_file"\)" -le ([0-9]+) /, 'the bytes')),
      ).toBe(IMAGE_FEATURES_FILE_MAX_BYTES);
      expect(Number(only(inspection, /length\(\\\$0\) > ([0-9]+) /, 'the characters'))).toBe(
        IMAGE_FEATURE_NAME_MAX,
      );
      expect(
        Number(only(inspection, /wc -l < "\$feature_file"\)" -le ([0-9]+) /, 'the names')),
      ).toBe(MAX_IMAGE_FEATURES);
    });
  });
});

describe("the image's file", () => {
  const parse = (text: string) => parseImageFeaturesFile(Buffer.from(text, 'latin1'));

  it('is found beside the trust directory', () => {
    expect(imageFeaturesPath('/opt/tinnox/trust')).toBe('/opt/tinnox/image-features');
    expect(imageFeaturesPath('/opt/tinnox/trust/')).toBe('/opt/tinnox/image-features');
  });

  it('reads one name a line, sorted, each line ended by a line feed', () => {
    expect(parse('fetcher-1\n')).toEqual({ ok: true, names: ['fetcher-1'] });
    expect(parse('chromium-unthrottled-1\ndisplay-mode-1\nfetcher-1\n')).toEqual({
      ok: true,
      names: ['chromium-unthrottled-1', 'display-mode-1', 'fetcher-1'],
    });
    // Byte order: a digit before a letter, and a shorter name before the one it begins.
    expect(parse('a-1\na-10\na-2\na1-1\nab-1\n')).toMatchObject({ ok: true });
  });

  it('takes an empty file as an image with no feature, and the largest file there can be', () => {
    expect(parse('')).toEqual({ ok: true, names: [] });
    const largest = `${sixteen.join('\n')}\n`;
    expect(largest).toHaveLength(IMAGE_FEATURES_FILE_MAX_BYTES);
    expect(IMAGE_FEATURES_FILE_MAX_BYTES).toBe(528);
    expect(parse(largest)).toEqual({ ok: true, names: sixteen });
  });

  it.each([
    ['no line feed at the end', 'fetcher-1'],
    ['an empty line at the end', 'fetcher-1\n\n'],
    ['an empty line between', 'display-mode-1\n\nfetcher-1\n'],
    ['only a line feed', '\n'],
    ['a carriage return', 'fetcher-1\r\n'],
    ['a space after a name', 'fetcher-1 \n'],
    ['a space before a name', ' fetcher-1\n'],
    ['a comment', '# features\nfetcher-1\n'],
    ['a name that is not one', 'fetcher\n'],
    ['a name out of order', 'fetcher-1\ndisplay-mode-1\n'],
    ['a name twice', 'fetcher-1\nfetcher-1\n'],
    ['a byte that is not ASCII', 'fétcher-1\n'],
    ['a zero byte', 'fetcher-1\0\n'],
    ['a byte order mark', 'ï»¿fetcher-1\n'],
    ['two names on a line', 'display-mode-1 fetcher-1\n'],
    [
      'seventeen names',
      `${Array.from({ length: 17 }, (_, i) => `${String.fromCharCode(0x61 + i)}-1`).join('\n')}\n`,
    ],
  ])('refuses %s', (_what, text) => {
    expect(parse(text)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses a file over the bound by its length alone', () => {
    expect(parse(`${sixteen.join('\n')}\n\n`)).toEqual({ ok: false, reason: 'too_large' });
    expect(parseImageFeaturesFile(Buffer.alloc(4096, 0x61))).toEqual({
      ok: false,
      reason: 'too_large',
    });
  });

  it('reads a view into a larger buffer as its own bytes', () => {
    const whole = Buffer.from('xxfetcher-1\nyy', 'latin1');
    expect(parseImageFeaturesFile(whole.subarray(2, 12))).toEqual({
      ok: true,
      names: ['fetcher-1'],
    });
  });
});

describe('what the image has', () => {
  /** A file as the image has it but for its owner, whatever the umask of the run. */
  const OWN_0644 = { mode: 0o644 } as const;

  it('reads the file, whatever the socket says', async () => {
    const { trustDir, file } = await imageDir();
    await writeFile(file, 'display-mode-1\nfetcher-1\n', OWN_0644);
    for (const fetcherSocket of [true, false]) {
      expect(await loadImageFeatures({ trustDir, fetcherSocket })).toEqual({
        names: ['display-mode-1', 'fetcher-1'],
        source: 'file',
        fault: null,
      });
    }
  });

  it('an empty file is an image with no feature, also with a fetcher socket', async () => {
    const { trustDir, file } = await imageDir();
    await writeFile(file, '', OWN_0644);
    expect(await loadImageFeatures({ trustDir, fetcherSocket: true })).toEqual({
      names: [],
      source: 'file',
      fault: null,
    });
  });

  it('with no file, infers exactly the fetcher when its socket is set, and nothing otherwise', async () => {
    const { trustDir } = await imageDir();
    expect(await loadImageFeatures({ trustDir, fetcherSocket: true })).toEqual({
      names: ['fetcher-1'],
      source: 'inferred',
      fault: null,
    });
    expect(await loadImageFeatures({ trustDir, fetcherSocket: false })).toEqual({
      names: [],
      source: 'inferred',
      fault: null,
    });
    expect(NO_IMAGE_FEATURES).toEqual({ names: [], source: 'inferred', fault: null });
  });

  it('with no directory at all (a laptop), has no feature and no fault', async () => {
    const { trustDir } = await imageDir();
    expect(
      await loadImageFeatures({ trustDir: join(trustDir, 'gone', 'trust'), fetcherSocket: false }),
    ).toEqual({ names: [], source: 'inferred', fault: null });
  });

  it.each([
    ['a malformed file', 'fetcher-1', 'malformed'],
    ['a file that claims a name out of form', 'everything\n', 'malformed'],
    ['a file over the bound', `${'a-1\n'.repeat(200)}`, 'too_large'],
  ] as const)('treats %s as no file, and names the fault', async (_what, content, fault) => {
    const { trustDir, file } = await imageDir();
    await writeFile(file, content, OWN_0644);
    expect(await loadImageFeatures({ trustDir, fetcherSocket: true })).toEqual({
      names: ['fetcher-1'],
      source: 'inferred',
      fault,
    });
    expect(await loadImageFeatures({ trustDir, fetcherSocket: false })).toEqual({
      names: [],
      source: 'inferred',
      fault,
    });
  });

  it('follows no link and reads no directory: the same inference, fault not_regular', async () => {
    const linked = await imageDir();
    const real = join(linked.trustDir, 'real');
    await writeFile(real, 'display-mode-1\nfetcher-1\n');
    await symlink(real, linked.file);
    expect(await loadImageFeatures({ trustDir: linked.trustDir, fetcherSocket: false })).toEqual({
      names: [],
      source: 'inferred',
      fault: 'not_regular',
    });
    const directory = await imageDir();
    await mkdir(directory.file);
    expect(await loadImageFeatures({ trustDir: directory.trustDir, fetcherSocket: true })).toEqual({
      names: ['fetcher-1'],
      source: 'inferred',
      fault: 'not_regular',
    });
  });

  it('a read that fails is a fault of the read, never a rejection', async () => {
    // A path no file system takes: the read throws before it opens anything.
    expect(await loadImageFeatures({ trustDir: '/opt\0x/trust', fetcherSocket: true })).toEqual({
      names: ['fetcher-1'],
      source: 'inferred',
      fault: 'io',
    });
  });

  describe("the file's owner and mode", () => {
    const REGULAR = 0o100000;
    const DIRECTORY = 0o040755;
    /** A stat that says `uid` and `mode` of the file, and `trustUid` of the trust directory. */
    const statOf =
      (file: string, uid: number, mode: number, trustUid: number, asked: string[] = []) =>
      (path: string) => {
        asked.push(path);
        return Promise.resolve(
          path === file
            ? { uid, mode: REGULAR | mode, isFile: () => true }
            : { uid: trustUid, mode: DIRECTORY, isFile: () => false },
        );
      };
    /** A good file on the disk, and a loader that is told who owns it and the trust directory. */
    async function owned(uid: number, mode: number, trustUid = 0) {
      const { trustDir, file } = await imageDir();
      await writeFile(file, 'display-mode-1\nfetcher-1\n', OWN_0644);
      const asked: string[] = [];
      const image = await loadImageFeatures({
        trustDir,
        fetcherSocket: true,
        stat: statOf(file, uid, mode, trustUid, asked),
      });
      // The file first; the trust directory only for a file that is not root's.
      expect(asked).toEqual(uid === 0 ? [file] : [file, trustDir]);
      return image;
    }
    const FROM_FILE = { names: ['display-mode-1', 'fetcher-1'], source: 'file', fault: null };
    const REFUSED = { names: ['fetcher-1'], source: 'inferred', fault: 'owner_or_mode' };

    it.each([
      ["root's, 0644: the image's own", 0, 0o644, 0],
      ["root's, 0444", 0, 0o444, 0],
      ["root's, 0600", 0, 0o600, 0],
      ["root's, beside a trust directory of a developer", 0, 0o644, 501],
      ["a developer's, beside that developer's trust directory: a laptop", 501, 0o644, 501],
    ] as const)('believes a file that is %s', async (_what, uid, mode, trustUid) => {
      expect(await owned(uid, mode, trustUid)).toEqual(FROM_FILE);
    });

    it.each([
      ["the supervisor's own user's on an image, whose trust directory is root's", 942, 0o644, 0],
      ["another user's than the trust directory's", 1000, 0o644, 501],
      ["root's, and its group may write", 0, 0o664, 0],
      ["root's, and anyone may write", 0, 0o646, 0],
      ["root's, 0666", 0, 0o666, 0],
      ["a developer's beside their trust directory, and its group may write", 501, 0o664, 501],
      ["a developer's beside their trust directory, and anyone may write", 501, 0o602, 501],
    ] as const)('believes nothing of a file that is %s', async (_what, uid, mode, trustUid) => {
      expect(await owned(uid, mode, trustUid)).toEqual(REFUSED);
    });

    it('refuses for the owner before it reads a name: a malformed file says so only when it is trusted', async () => {
      const { trustDir, file } = await imageDir();
      await writeFile(file, 'everything\n', OWN_0644);
      const load = (uid: number) =>
        loadImageFeatures({ trustDir, fetcherSocket: false, stat: statOf(file, uid, 0o644, 0) });
      expect(await load(1000)).toEqual({ names: [], source: 'inferred', fault: 'owner_or_mode' });
      expect(await load(0)).toEqual({ names: [], source: 'inferred', fault: 'malformed' });
    });

    it('a path that is no file any more is not regular, and a check that fails is a fault of the read', async () => {
      const { trustDir, file } = await imageDir();
      await writeFile(file, 'fetcher-1\n', OWN_0644);
      expect(
        await loadImageFeatures({
          trustDir,
          fetcherSocket: false,
          stat: () => Promise.resolve({ uid: 0, mode: 0o120777, isFile: () => false }),
        }),
      ).toEqual({ names: [], source: 'inferred', fault: 'not_regular' });
      const gone = () => Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }));
      expect(await loadImageFeatures({ trustDir, fetcherSocket: true, stat: gone })).toEqual({
        names: ['fetcher-1'],
        source: 'inferred',
        fault: 'io',
      });
      // The trust directory's owner cannot be read: a file that is not root's is not believed.
      const noTrust = (path: string) =>
        path === file ? statOf(file, 501, 0o644, 501)(path) : gone();
      expect(await loadImageFeatures({ trustDir, fetcherSocket: true, stat: noTrust })).toEqual({
        names: ['fetcher-1'],
        source: 'inferred',
        fault: 'io',
      });
    });

    it('asks nothing of a file that is not there, or that the read refused', async () => {
      const stat = () => Promise.reject(new Error('not asked'));
      const none = await imageDir();
      expect(
        await loadImageFeatures({ trustDir: none.trustDir, fetcherSocket: true, stat }),
      ).toEqual({ names: ['fetcher-1'], source: 'inferred', fault: null });
      const large = await imageDir();
      await writeFile(large.file, 'a-1\n'.repeat(200), OWN_0644);
      expect(
        await loadImageFeatures({ trustDir: large.trustDir, fetcherSocket: false, stat }),
      ).toEqual({ names: [], source: 'inferred', fault: 'too_large' });
    });

    it('on the disk itself: a file of the owner of the trust directory is refused while others may write it, and taken at 0644', async () => {
      // No injection: the real lstat. The file and the trust directory are this user's (or
      // root's, in a container that runs as root), so the mode alone decides.
      const { trustDir, file } = await imageDir();
      await writeFile(file, 'fetcher-1\n', OWN_0644);
      for (const mode of [0o664, 0o646, 0o666]) {
        await chmod(file, mode);
        expect(await loadImageFeatures({ trustDir, fetcherSocket: false })).toEqual({
          names: [],
          source: 'inferred',
          fault: 'owner_or_mode',
        });
      }
      await chmod(file, 0o644);
      expect(await loadImageFeatures({ trustDir, fetcherSocket: false })).toEqual({
        names: ['fetcher-1'],
        source: 'file',
        fault: null,
      });
    });
  });
});

describe('what a release needs', () => {
  const trust = makeTrust();
  /** A signed release.json whose manifest has `overrides`, with its verified manifest hash. */
  const signed = (overrides: Record<string, unknown>) => {
    const bytes = signRelease(releaseManifest(undefined, overrides), [trust.releaseKey]);
    const verified = verifyRelease(bytes, trust.context('install'));
    if (!verified.ok) throw new Error(`the test release does not verify: ${verified.reason}`);
    return { bytes, hash: verified.manifestHash, manifest: verified.manifest };
  };
  const needsOf = (overrides: Record<string, unknown>) => {
    const { bytes, hash } = signed(overrides);
    return readReleaseNeeds(bytes, hash);
  };

  it('a release with no field, or an empty list, needs nothing', () => {
    expect(needsOf({})).toEqual({ kind: 'needs', names: [] });
    expect(needsOf({ imageFeatures: [] })).toEqual({ kind: 'needs', names: [] });
    expect(NO_NEEDS).toEqual({ kind: 'needs', names: [] });
  });

  it('reads the names in the order of the list, sorted or not, known or not', () => {
    expect(needsOf({ imageFeatures: ['fetcher-1'] })).toEqual({
      kind: 'needs',
      names: ['fetcher-1'],
    });
    expect(needsOf({ imageFeatures: ['fetcher-1', 'display-mode-1', 'hologram-7'] })).toEqual({
      kind: 'needs',
      names: ['fetcher-1', 'display-mode-1', 'hologram-7'],
    });
    expect(needsOf({ imageFeatures: sixteen })).toEqual({ kind: 'needs', names: sixteen });
  });

  it.each([
    ['null', null],
    ['a string', 'fetcher-1'],
    ['an object', { 'fetcher-1': true }],
    ['a number', 1],
    ['true', true],
    ['an entry that is not a string', ['fetcher-1', 1]],
    ['an entry that is null', [null]],
    ['a list in a list', [['fetcher-1']]],
    ['an entry that is not a name', ['fetcher']],
    ['an entry with a space', ['fetcher-1 ']],
    ['an entry too long', [`${'a'.repeat(IMAGE_FEATURE_NAME_MAX - 1)}-1`]],
    ['a name twice', ['fetcher-1', 'fetcher-1']],
    ['seventeen names', [...sixteen, 'z-1']],
  ])('a field that is %s is malformed', (_what, value) => {
    expect(needsOf({ imageFeatures: value })).toEqual({ kind: 'invalid' });
  });

  it('the frozen reader takes a manifest with the field, and gives the manifest it gives without', () => {
    const without = readManifest(releaseManifest());
    const withField = readManifest(releaseManifest(undefined, { imageFeatures: ['fetcher-1'] }));
    expect(without.ok).toBe(true);
    expect(withField).toEqual(without);
    // A malformed field too: the frozen reader does not look at it, the skip is this module's.
    expect(readManifest(releaseManifest(undefined, { imageFeatures: 'x' }))).toEqual(without);
    expect(signed({ imageFeatures: ['fetcher-1'] }).manifest).toEqual(signed({}).manifest);
  });

  it('reads the field at the top level only: one under `requires` is no need', () => {
    // The frozen reader refuses such a manifest, so no verified hash names one; had one, the
    // field under `requires` would still not be read as a need.
    const body = releaseManifest(undefined, {
      requires: { node: '22.0', launcher: 1, imageFeatures: ['fetcher-1'] },
    });
    expect(readManifest(body)).toMatchObject({ ok: false });
    expect(readReleaseNeeds(signRelease(body, [trust.releaseKey]), manifestHashOf(body))).toEqual({
      kind: 'needs',
      names: [],
    });
  });

  it('parses nothing of bytes whose line 2 has another hash than the verified one', () => {
    const wanted = signed({ imageFeatures: ['fetcher-1'] });
    const other = signed({ imageFeatures: ['display-mode-1'] });
    expect(readReleaseNeeds(other.bytes, wanted.hash)).toEqual({ kind: 'unverified' });
    expect(readReleaseNeeds(wanted.bytes, 'f'.repeat(64))).toEqual({ kind: 'unverified' });
    expect(readReleaseNeeds(wanted.bytes, '')).toEqual({ kind: 'unverified' });
    // A malformed field under another hash is `unverified` too, never `invalid`: not read.
    expect(readReleaseNeeds(signed({ imageFeatures: null }).bytes, wanted.hash)).toEqual({
      kind: 'unverified',
    });
  });

  it('needs no signature of its own: the hash is the proof, whoever wrote line 1', () => {
    const body = releaseManifest(undefined, { imageFeatures: ['fetcher-1'] });
    const unsigned = encodeSignedFile(envelopeOf(RELEASE_KIND, body, []), body);
    expect(readReleaseNeeds(unsigned, manifestHashOf(body))).toEqual({
      kind: 'needs',
      names: ['fetcher-1'],
    });
  });

  it('bytes that do not frame as a signed file are unverified', () => {
    const { bytes, hash } = signed({ imageFeatures: ['fetcher-1'] });
    expect(readReleaseNeeds(bytes.subarray(0, bytes.length - 1), hash)).toEqual({
      kind: 'unverified',
    });
    expect(readReleaseNeeds(Buffer.concat([bytes, Buffer.from('\n')]), hash)).toEqual({
      kind: 'unverified',
    });
    expect(readReleaseNeeds(Buffer.alloc(0), hash)).toEqual({ kind: 'unverified' });
    expect(readReleaseNeeds(Buffer.from('{"imageFeatures":["fetcher-1"]}\n'), hash)).toEqual({
      kind: 'unverified',
    });
  });

  it('a line 2 with the right hash that is no JSON object is unverified, not a skip', () => {
    for (const body of ['[1]', '"imageFeatures"', 'not json']) {
      const file = encodeSignedFile(envelopeOf(RELEASE_KIND, body, []), body);
      expect(readReleaseNeeds(file, manifestHashOf(body))).toEqual({ kind: 'unverified' });
    }
  });
});

describe('the first name the image lacks', () => {
  it('is null when the image has every name, and for no need', () => {
    expect(missingImageFeature([], [])).toBeNull();
    expect(missingImageFeature([], ['fetcher-1'])).toBeNull();
    expect(missingImageFeature(['fetcher-1'], ['display-mode-1', 'fetcher-1'])).toBeNull();
  });

  it("is the first in the release's order, not the image's", () => {
    expect(missingImageFeature(['fetcher-1'], [])).toBe('fetcher-1');
    expect(missingImageFeature(['fetcher-1', 'display-mode-1'], ['fetcher-1'])).toBe(
      'display-mode-1',
    );
    expect(missingImageFeature(['z-1', 'a-1'], [])).toBe('z-1');
  });

  it('compares whole names: a later version is another name', () => {
    expect(missingImageFeature(['fetcher-2'], ['fetcher-1'])).toBe('fetcher-2');
    expect(missingImageFeature(['fetcher-1'], ['fetcher-10'])).toBe('fetcher-1');
  });
});
