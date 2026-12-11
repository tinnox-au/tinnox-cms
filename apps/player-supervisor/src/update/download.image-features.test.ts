// [CMS-82] Brick guards on the image-feature skip in the download (download.ts; design section
// 17.5), beside the cases of download.test.ts. A skip is decided on what a release.json says, so
// each guard here is on what may be read, and on who is never skipped:
//
//   - A line 2 nobody verified is never read for its needs. The reader (readReleaseNeeds) is
//     watched: for a release.json with a bad signature, or a signed one the API did not name, it
//     is not called at all; for a staged release.json whose bytes no longer hash to the verified
//     manifest hash it is called and says `unverified`. None of them is a skip, in either
//     direction: bytes nobody signed can neither skip a good release nor stage a skipped one.
//   - A repair is never skipped, whatever the release needs and whatever the image has; nor is
//     anything in repair mode, nor a release this device confirmed before.
//   - The list a device infers (no file: the fetcher when its socket is set, else nothing; a
//     file it cannot use: the same) decides the skip as a file's list does, from the real loader.
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decideDownload,
  Downloader,
  RETRY_FIRST_MS,
  RUNNING_STATE,
  SKIP_REASONS,
  type DecideFacts,
  type DownloaderDeps,
} from './download.ts';
import { startFakeHost, VirtualClock, type FakeHost } from './fake-host.test-support.ts';
import { realFileOps } from './fs-ops.ts';
import type * as ImageFeaturesModule from './image-features.ts';
import {
  IMAGE_FEATURES_FILE,
  imageFeaturesPath,
  loadImageFeatures,
  readReleaseNeeds,
  type ImageFeatures,
} from './image-features.ts';
import {
  encodeSignedFile,
  makeTrust,
  releaseManifest,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
} from './release.test-support.ts';
import { readManifest, RELEASE_FILE } from './release.ts';
import { EMPTY_MARKS, EMPTY_SELECTION, type ReleaseKey } from './selection.ts';
import {
  cleanup,
  makeDevice,
  nextFiles,
  signedRelease,
  type Device,
  type TestRelease,
} from './stage.test-support.ts';
import { checkReleaseTree } from './tree-check.ts';

// The module as it is, with its reader of a release's needs watched: what it was given, and what
// it answered.
vi.mock('./image-features.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof ImageFeaturesModule>();
  return { ...actual, readReleaseNeeds: vi.fn(actual.readReleaseNeeds) };
});
const needsReader = vi.mocked(readReleaseNeeds);

const TOKEN = 'A'.repeat(43);
const NOWHERE = 'http://127.0.0.1:9/nowhere';
const releasePath = (release: TestRelease) =>
  `/${TEST_PRODUCT}/${release.key.sequence}/release.json`;

let device: Device;
let host: FakeHost;
let events: { event: string; fields: Record<string, unknown> }[];
const downloaders: Downloader[] = [];

beforeEach(async () => {
  device = await makeDevice();
  host = await startFakeHost();
  events = [];
  needsReader.mockClear();
});

afterEach(async () => {
  for (const downloader of downloaders.splice(0)) await downloader.stop();
  await host.close();
  await cleanup(device);
});

function downloader(extra: Partial<DownloaderDeps> = {}): Downloader {
  const made = new Downloader({
    fileBase: host.fileBase,
    apiOrigin: host.apiOrigin,
    product: TEST_PRODUCT,
    environment: TEST_ENVIRONMENT,
    trustDir: device.trustDir,
    updateDir: device.updateDir,
    releasesDir: device.paths.releasesDir,
    running: { key: device.old.key, state: RUNNING_STATE },
    keepFreeBytes: 0,
    record: (event, fields = {}) => events.push({ event, fields }),
    token: () => Promise.resolve(TOKEN),
    // Held: a retry waits for the test, so each case sees one attempt.
    clock: new VirtualClock({ holdSleeps: true }),
    rateBytesPerSecond: Number.POSITIVE_INFINITY,
    ...extra,
  });
  downloaders.push(made);
  return made;
}

/** One check of the pointer and the attempt it starts, to its end. */
async function attemptOf(d: Downloader): Promise<void> {
  await d.check();
  await d.settled();
}

const named = (event: string) => events.filter((e) => e.event === event);
const imageWith = (...names: string[]): ImageFeatures => ({ names, source: 'file', fault: null });
/** Release 13 with `imageFeatures` in its signed manifest. */
const needing = (imageFeatures: unknown, trust = device.trust) =>
  signedRelease(trust, 13, nextFiles(), { imageFeatures });

async function expectStaged(release: TestRelease): Promise<void> {
  const tree = await checkReleaseTree(join(device.paths.releasesDir, release.id), {
    ...device.context,
    purpose: 'start',
  });
  expect(tree).toMatchObject({ ok: true, manifestHash: release.key.manifestHash });
}

/** What the reader of the needs answered, each time it was asked in this test. */
const readerAnswers = () =>
  needsReader.mock.results.map((result) => (result.type === 'return' ? result.value : result.type));

describe('[CMS-82] a line 2 nobody verified is never read for its needs', () => {
  it.each([
    ['a need the image lacks', ['display-mode-1']],
    ['a need the image has', ['fetcher-1']],
    ['a malformed list', 'everything'],
  ])(
    'a release.json signed by a key the device does not hold, with %s: rejected for its signature, its needs not read',
    async (_what, imageFeatures) => {
      // The same manifest, so the hash the API names, under a signature no key of the set made.
      const named13 = needing(imageFeatures);
      const forged = needing(imageFeatures, makeTrust());
      expect(forged.key).toEqual(named13.key);
      await host.publishRelease(forged);
      host.offer(named13.key);
      const d = downloader({ imageFeatures: imageWith('fetcher-1') });
      await attemptOf(d);
      expect(d.status()).toMatchObject({
        phase: 'retrying',
        last: { result: 'rejected', sequence: 13, reason: 'signature' },
      });
      expect(named('update_rejected')).toEqual([
        {
          event: 'update_rejected',
          fields: {
            sequence: 13,
            step: 'manifest',
            reason: 'signature',
            retryInMs: RETRY_FIRST_MS,
          },
        },
      ]);
      // Not a skip, not a stage: the list of an unverified file decided nothing.
      expect(named('update_refused')).toEqual([]);
      expect(named('update_staged')).toEqual([]);
      expect(needsReader).not.toHaveBeenCalled();
      expect(d.waiting()).toBeNull();
      expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(named13)]);
    },
  );

  it('a good signature over another line 2: the needs written into the file afterwards are not read', async () => {
    // Line 1 of the signed release, and a line 2 of the same length that needs something else.
    const signed = needing(['fetcher-1']);
    const [envelope = '', body = ''] = Buffer.from(signed.release.bytes)
      .toString('utf8')
      .split('\n');
    const edited = body.replace('"fetcher-1"', '"fetcher-2"');
    expect(edited).not.toBe(body);
    expect(edited).toHaveLength(body.length);
    const tampered: TestRelease = {
      ...signed,
      release: { ...signed.release, bytes: encodeSignedFile(envelope, edited) },
    };
    await host.publishRelease(tampered);
    host.offer(signed.key);
    const d = downloader({ imageFeatures: imageWith('fetcher-1') });
    await attemptOf(d);
    expect(d.status().last).toEqual({ result: 'rejected', sequence: 13, reason: 'signature' });
    expect(named('update_refused')).toEqual([]);
    expect(needsReader).not.toHaveBeenCalled();
    expect(d.waiting()).toBeNull();
  });

  it('a signed release the API did not name is rejected as that, whatever it needs', async () => {
    // Under the device's own key, so it verifies; but the API named the release with no needs.
    const served = needing('everything');
    await host.publishRelease(served);
    host.offer(device.next.key);
    expect(served.key.manifestHash).not.toBe(device.next.key.manifestHash);
    const d = downloader({ imageFeatures: imageWith() });
    await attemptOf(d);
    expect(d.status().last).toEqual({ result: 'rejected', sequence: 13, reason: 'not_named' });
    expect(named('update_refused')).toEqual([]);
    expect(needsReader).not.toHaveBeenCalled();
  });

  describe('a staged release.json that is no longer the verified one', () => {
    /** Stages `release` in a run whose image has all it needs, and ends that run. */
    async function stagedBefore(release: TestRelease, image: ImageFeatures): Promise<void> {
      await host.publishRelease(release);
      host.offer(release.key);
      const first = downloader({ clock: new VirtualClock(), imageFeatures: image });
      await attemptOf(first);
      expect(first.waiting()?.key).toEqual(release.key);
      await first.stop();
      await expectStaged(release);
      events = [];
      needsReader.mockClear();
    }
    /** The disk, but the read of a staged release.json for its needs gives `bytes`. */
    const rereadAs = (bytes: Uint8Array): DownloaderDeps['fs'] => ({
      ...realFileOps,
      read: (path, position, length) =>
        path.startsWith(device.paths.releasesDir) && path.endsWith(RELEASE_FILE)
          ? Promise.resolve(Buffer.from(bytes))
          : realFileOps.read(path, position, length),
    });

    it.each([
      ['needs a feature the image lacks', ['display-mode-2']],
      ['has a malformed list', ['display mode 1']],
    ])(
      'bytes swapped in after the tree check, of a signed release that %s, do not skip a release the image can run',
      async (_what, otherNeeds) => {
        // The staged release needs what the image has. The file read back is a signed
        // release.json of the same length and another manifest: read without the hash, it would
        // skip the release, and the page would report a skip nobody signed for this release.
        const release = needing(['display-mode-1']);
        const other = needing(otherNeeds);
        expect(other.release.bytes).toHaveLength(release.release.bytes.length);
        expect(other.key.manifestHash).not.toBe(release.key.manifestHash);
        await stagedBefore(release, imageWith('display-mode-1'));
        const d = downloader({
          fileBase: NOWHERE,
          imageFeatures: imageWith('display-mode-1'),
          fs: rereadAs(other.release.bytes),
        });
        await attemptOf(d);
        // A failed attempt, tried again with the ordinary backoff: never a skip.
        expect(d.status()).toMatchObject({
          phase: 'retrying',
          retryAt: RETRY_FIRST_MS,
          last: { result: 'failed', sequence: 13, reason: 'unreadable' },
        });
        expect(named('update_refused')).toEqual([]);
        expect(d.waiting()).toBeNull();
        // The reader was handed the swapped bytes with the verified hash, and read nothing.
        expect(needsReader).toHaveBeenCalledTimes(1);
        expect(needsReader.mock.calls[0]?.[1]).toBe(release.key.manifestHash);
        expect(readerAnswers()).toEqual([{ kind: 'unverified' }]);
      },
    );

    it('a release.json changed on the disk between two runs is not the staged release: its list decides nothing', async () => {
      // Under the final name of release 13 now lies the release.json of another signed manifest,
      // whose list is malformed. The tree is no longer the release the API names, so the host is
      // asked and the verified bytes it serves are the only ones read: the release's own needs.
      // Read from the disk without the hash, the list would skip a release the image can run.
      const release = needing(['display-mode-1']);
      const other = needing('everything');
      await stagedBefore(release, imageWith('display-mode-1'));
      // A staged file is read-only: made writable as a fault of the card or another program would.
      const onDisk = join(device.paths.releasesDir, release.id, RELEASE_FILE);
      await chmod(onDisk, 0o600);
      await writeFile(onDisk, other.release.bytes);
      const d = downloader({ imageFeatures: imageWith('display-mode-1') });
      await attemptOf(d);
      expect(named('update_refused')).toEqual([]);
      // The directory was damage under the release's name: fetched again whole, and staged.
      expect(named('update_staged')).toEqual([
        { event: 'update_staged', fields: { sequence: 13, already: false, repair: false } },
      ]);
      expect(d.waiting()).toMatchObject({ key: release.key, repair: false });
      await expectStaged(release);
      // Every time the reader was asked, it was with bytes that hash to the named release.
      expect(needsReader.mock.calls.length).toBeGreaterThan(0);
      for (const [bytes, hash] of needsReader.mock.calls) {
        expect(hash).toBe(release.key.manifestHash);
        expect(Buffer.from(bytes).equals(release.release.bytes)).toBe(true);
      }
      expect(new Set(readerAnswers().map((answer) => JSON.stringify(answer)))).toEqual(
        new Set([JSON.stringify({ kind: 'needs', names: ['display-mode-1'] })]),
      );
    });
  });
});

describe('[CMS-82] a repair is never skipped (design 17.5): every repair, every unmet need', () => {
  const HASH = 'c'.repeat(64);
  const key: ReleaseKey = { sequence: 13, manifestHash: HASH };
  const manifest = (() => {
    const read = readManifest(releaseManifest(undefined, { sequence: 13 }));
    if (!read.ok) throw new Error(read.reason);
    return read.manifest;
  })();
  const running = { key: { sequence: 12, manifestHash: 'd'.repeat(64) }, state: RUNNING_STATE };
  const base = { selection: EMPTY_SELECTION, marks: EMPTY_MARKS, running, keySetFloor: 0 };
  const confirmed = { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] };

  /**
   * Every way a release is not judged on the image's features: the selection's repair target,
   * anything in repair mode, and a release confirmed before in either mode.
   */
  const repairs: readonly (readonly [string, Partial<DecideFacts>])[] = [
    [
      'the damaged current release',
      { selection: { ...EMPTY_SELECTION, current: key, currentDamaged: true } },
    ],
    ['the demoted release', { selection: { ...EMPTY_SELECTION, demoted: key } }],
    ['a confirmed release in repair mode', { marks: confirmed, repairMode: true }],
    [
      'the damaged current release, in repair mode',
      {
        selection: { ...EMPTY_SELECTION, current: key, currentDamaged: true },
        marks: confirmed,
        repairMode: true,
      },
    ],
  ];
  /** Every way a release's needs are not met by the image. */
  const unmet: readonly (readonly [string, Partial<DecideFacts>])[] = [
    ['a need, and an image with no feature', { needs: { kind: 'needs', names: ['fetcher-1'] } }],
    [
      'a need the image lacks among those it has',
      {
        needs: { kind: 'needs', names: ['fetcher-1', 'display-mode-1'] },
        imageFeatures: ['fetcher-1'],
      },
    ],
    [
      'a name nobody knows',
      { needs: { kind: 'needs', names: ['hologram-7'] }, imageFeatures: ['fetcher-1'] },
    ],
    ['a malformed list', { needs: { kind: 'invalid' }, imageFeatures: ['fetcher-1'] }],
    ['a malformed list, and an image with no feature', { needs: { kind: 'invalid' } }],
  ];
  const cases = repairs.flatMap(([repair, role]) =>
    unmet.map(([need, needs]) => [repair, need, role, needs] as const),
  );

  it.each(cases)('%s, with %s, is installed as a repair', (_repair, _need, role, needs) => {
    expect(decideDownload(manifest, HASH, { ...base, ...role, ...needs })).toEqual({
      kind: 'install',
      repair: true,
    });
  });

  /** Those that are no repair and still never a skip: installed as a trial, as before 17. */
  const exempt: readonly (readonly [string, Partial<DecideFacts>])[] = [
    ['a release confirmed before, outside repair mode', { marks: confirmed }],
    [
      // Not the repair target: that is the current release, which runs. Only `demoted` names it.
      'the demoted release while another is current, outside repair mode',
      { selection: { ...EMPTY_SELECTION, current: running.key, demoted: key } },
    ],
    ['a release repair mode does not find confirmed', { repairMode: true }],
    [
      'a release in repair mode when nothing recorded could be read',
      { selection: null, marks: null, repairMode: true },
    ],
  ];
  const exemptCases = exempt.flatMap(([name, role]) =>
    unmet.map(([need, needs]) => [name, need, role, needs] as const),
  );

  it.each(exemptCases)('%s, with %s, is installed and not skipped', (_name, _need, role, needs) => {
    expect(decideDownload(manifest, HASH, { ...base, ...role, ...needs })).toEqual({
      kind: 'install',
      repair: false,
    });
  });

  /** An ordinary install: nothing recorded names the release, or what is recorded names another. */
  const ordinary: readonly (readonly [string, Partial<DecideFacts>])[] = [
    ['nothing recorded', {}],
    ['nothing that could be read', { selection: null, marks: null }],
    [
      'another release confirmed, of its sequence',
      {
        marks: {
          ...EMPTY_MARKS,
          confirmed: [{ release: { ...key, manifestHash: 'e'.repeat(64) }, minSequence: 1 }],
        },
      },
    ],
    [
      'another release demoted, of its sequence, while a third is current',
      {
        selection: {
          ...EMPTY_SELECTION,
          current: running.key,
          demoted: { ...key, manifestHash: 'e'.repeat(64) },
        },
      },
    ],
    ['repair mode named and off', { repairMode: false }],
  ];
  const ordinaryCases = ordinary.flatMap(([name, role]) =>
    unmet.map(([need, needs]) => [name, need, role, needs] as const),
  );

  it.each(ordinaryCases)(
    'the same release as an ordinary install (%s), with %s, is a skip',
    (_name, _need, role, needs) => {
      // The other half: these needs do skip, so the cases above pass for the exemption alone.
      const decision = decideDownload(manifest, HASH, { ...base, ...role, ...needs });
      expect(decision.kind).toBe('refused');
      expect(SKIP_REASONS).toContain(decision.kind === 'refused' ? decision.reason : null);
    },
  );
});

describe('[CMS-82] the list a device infers decides the skip (design 17.4)', () => {
  /** What main.ts loads at a start: the device's own trust directory, and whether a socket is set. */
  const loaded = (fetcherSocket: boolean) =>
    loadImageFeatures({ trustDir: device.trustDir, fetcherSocket });
  async function offered(imageFeatures: unknown): Promise<TestRelease> {
    const release = needing(imageFeatures);
    await host.publishRelease(release);
    host.offer(release.key);
    return release;
  }

  it('no file and a fetcher socket: exactly fetcher-1, so a release that needs it is staged', async () => {
    const image = await loaded(true);
    expect(image).toEqual({ names: ['fetcher-1'], source: 'inferred', fault: null });
    const release = await offered(['fetcher-1']);
    const d = downloader({ clock: new VirtualClock(), imageFeatures: image });
    await attemptOf(d);
    expect(d.waiting()).toMatchObject({ key: release.key, repair: false });
    await expectStaged(release);
  });

  it('no file and a fetcher socket: nothing but fetcher-1, so any other need is a skip', async () => {
    const image = await loaded(true);
    await offered(['display-mode-1', 'fetcher-1']);
    const d = downloader({ imageFeatures: image });
    await attemptOf(d);
    expect(named('update_refused')).toEqual([
      {
        event: 'update_refused',
        fields: {
          sequence: 13,
          reason: 'image_feature',
          feature: 'display-mode-1',
          source: 'inferred',
        },
      },
    ]);
    expect(d.waiting()).toBeNull();
  });

  it('no file and no socket (a laptop, a pilot image): no feature, so a release that needs the fetcher is a skip', async () => {
    const image = await loaded(false);
    expect(image).toEqual({ names: [], source: 'inferred', fault: null });
    const release = await offered(['fetcher-1']);
    const d = downloader({ imageFeatures: image });
    await attemptOf(d);
    expect(named('update_refused')[0]?.fields).toEqual({
      sequence: 13,
      reason: 'image_feature',
      feature: 'fetcher-1',
      source: 'inferred',
    });
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(release)]);
  });

  it('a file the device cannot use claims nothing: the inference, and a skip for what only the file named', async () => {
    // Both names are real, but the file is out of order: none of it is believed.
    expect(imageFeaturesPath(device.trustDir)).toBe(join(device.base, IMAGE_FEATURES_FILE));
    await writeFile(join(device.base, IMAGE_FEATURES_FILE), 'fetcher-1\ndisplay-mode-1\n', {
      mode: 0o644,
    });
    const image = await loaded(true);
    expect(image).toEqual({ names: ['fetcher-1'], source: 'inferred', fault: 'malformed' });
    expect(await loaded(false)).toEqual({ names: [], source: 'inferred', fault: 'malformed' });
    await offered(['display-mode-1']);
    const d = downloader({ imageFeatures: image });
    await attemptOf(d);
    expect(named('update_refused')[0]?.fields).toEqual({
      sequence: 13,
      reason: 'image_feature',
      feature: 'display-mode-1',
      source: 'inferred',
    });
  });

  it('a release that needs nothing is staged on every such image', async () => {
    for (const image of [await loaded(false), await loaded(true)]) {
      const d = downloader({ clock: new VirtualClock(), imageFeatures: image });
      await host.publishRelease(device.next);
      host.offer(device.next.key);
      await attemptOf(d);
      expect(d.waiting()?.key).toEqual(device.next.key);
      await d.stop();
    }
    expect(named('update_refused')).toEqual([]);
  });
});
