// The image check (image-check.ts), the build guard's reading of the trust files and the factory
// release with the device's own readers: what it passes, and each refusal.
import { appendFile, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { assembleRelease, IMAGE_PRODUCT } from './build.ts';
import { checkImage as checkOnThisNode, main, type ImageUnderCheck } from './image-check.ts';
import {
  buildInputs,
  builtTree,
  FILE_BASE,
  IMAGE_NODE_VERSION,
  newKey,
  ORIGIN,
  rewriteManifest,
  specFor,
  temporaryDir,
  trustFor,
} from './release-tool.test-support.ts';
import { IMAGE_NODE } from './tree.ts';
import { buildKeySet, rootsFile } from './trust.ts';

/** The check as build.sh runs it on the build host: judged against the image's Node. */
const checkImage = (image: ImageUnderCheck) =>
  checkOnThisNode({ nodeVersion: IMAGE_NODE_VERSION, ...image });

/**
 * A trust directory holding `roots` and `keySet`, and beside it, as on the device, the image's
 * list of features: `features`, or no file for null.
 */
async function trustDir(
  files: { roots: Buffer; keySet: Buffer },
  features: string | null = 'fetcher-1\n',
): Promise<string> {
  const dir = join(await temporaryDir(), 'trust');
  await mkdir(dir);
  await writeFile(join(dir, 'roots.json'), files.roots);
  await writeFile(join(dir, 'keyset.json'), files.keySet);
  if (features !== null) await writeFile(featuresFileOf(dir), features);
  return dir;
}

/** Where the image's list of features is for the trust directory `dir`. */
const featuresFileOf = (dir: string): string => join(dirname(dir), 'image-features');

/** One development root (DEC-39) and key set version 1, signed by it, naming a release key. */
function developmentTrust(): { roots: Buffer; keySet: Buffer } {
  const root = newKey();
  const roots = rootsFile({ roots: [], developmentRoots: [root.base64], threshold: 1 });
  const { bytes } = buildKeySet({ spec: specFor([newKey()]), rootKeys: [root], roots });
  return { roots, keySet: bytes };
}

describe('the image check', () => {
  it('passes the trust files and the factory release of a field image, and says what it read', async () => {
    const factory = await builtTree();
    const result = await checkImage({
      trustDir: await trustDir(trustFor([newKey()])),
      factoryDir: factory.dir,
      product: IMAGE_PRODUCT,
      environment: ORIGIN,
      variant: 'field',
      trustDevelopmentRoot: false,
    });
    expect(result.refusal).toBeNull();
    expect(result.lines).toEqual([
      'roots: 3, threshold 2, development roots: 0',
      'image features: fetcher-1',
      `factory: sequence 7, version 0.5.0, manifest ${factory.manifestHash}, 6 files, ${factory.totalBytes} bytes, state writes 2, node ${IMAGE_NODE}, launcher protocol 1`,
      'key set: version 1, 1 keys, 1 active for this image above sequence 7, floor 0',
    ]);
  });

  it('refuses a development root in a field image (RES-110) and takes it in a test image', async () => {
    const factory = await builtTree();
    const trust = await trustDir(developmentTrust());
    const field = await checkImage({
      trustDir: trust,
      factoryDir: factory.dir,
      product: IMAGE_PRODUCT,
      environment: ORIGIN,
      variant: 'field',
      trustDevelopmentRoot: false,
    });
    expect(field.refusal).toMatch(
      /development root, which a field image refuses unless tinnox\.trust_development_root is y/,
    );
    const test = await checkImage({
      trustDir: trust,
      factoryDir: factory.dir,
      product: IMAGE_PRODUCT,
      environment: ORIGIN,
      variant: 'test',
      trustDevelopmentRoot: false,
    });
    expect(test.refusal).toBeNull();
    expect(test.lines[0]).toBe('roots: 1, threshold 1, development roots: 1');
  });

  it('takes a development root in a field image only with the switch, and says so (RES-110)', async () => {
    const factory = await builtTree();
    const development = await trustDir(developmentTrust());
    const pilot = await checkImage({
      trustDir: development,
      factoryDir: factory.dir,
      product: IMAGE_PRODUCT,
      environment: ORIGIN,
      variant: 'field',
      trustDevelopmentRoot: true,
    });
    expect(pilot.refusal).toBeNull();
    expect(pilot.lines.slice(0, 2)).toEqual([
      'roots: 1, threshold 1, development roots: 1',
      'a field image that trusts a development root: tinnox.trust_development_root is y',
    ]);
    // The switch with no development root to trust is a mistake, on either build.
    const hardware = await trustDir(trustFor([newKey()]));
    for (const variant of ['field', 'test'] as const) {
      expect(
        (
          await checkImage({
            trustDir: hardware,
            factoryDir: factory.dir,
            product: IMAGE_PRODUCT,
            environment: ORIGIN,
            variant,
            trustDevelopmentRoot: true,
          })
        ).refusal,
      ).toBe(
        'tinnox.trust_development_root is y, but roots.json lists no development root: set it to n',
      );
    }
  });

  it('refuses roots it cannot read, and a key set that does not count under them', async () => {
    const factory = await builtTree();
    const missing = join(await temporaryDir(), 'none');
    expect(
      (
        await checkImage({
          trustDir: missing,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe('roots.json cannot be read (missing)');
    const garbled = await trustDir({ roots: Buffer.from('{}\n'), keySet: Buffer.from('') });
    expect(
      (
        await checkImage({
          trustDir: garbled,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe('roots.json is not a roots file the device reads');
    // Another set of roots signed the key set.
    const other = await trustDir({
      roots: trustFor([newKey()]).roots,
      keySet: trustFor([newKey()]).keySet,
    });
    expect(
      (
        await checkImage({
          trustDir: other,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toMatch(/^keyset\.json does not count under these roots \(threshold\)$/);
  });

  it('refuses a key set that could never admit an update for this image', async () => {
    const factory = await builtTree();
    // The release key's range ends at the factory's own sequence.
    const ended = await trustDir(trustFor([newKey()], { to: 7 }));
    expect(
      (
        await checkImage({
          trustDir: ended,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toMatch(
      /names no active release key .* above sequence 7: the device could never install an update$/,
    );
    // The image talks to another origin than the key set's.
    const elsewhere = await assembleRelease({
      ...(await buildInputs({
        'index.html': `<!doctype html><meta http-equiv="Content-Security-Policy" content="connect-src 'self' https://other.example.test; frame-src https:;"><title>p</title>`,
      })),
      environment: 'https://other.example.test',
      fileBase: FILE_BASE,
      sequence: 2,
      version: '1',
      minSequence: 0,
    });
    const trust = await trustDir(trustFor([newKey()]));
    expect(
      (
        await checkImage({
          trustDir: trust,
          factoryDir: elsewhere.dir,
          product: IMAGE_PRODUCT,
          environment: 'https://other.example.test',
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toMatch(/names no active release key/);
  });

  it('refuses a damaged factory release, or one for another product, environment or Node', async () => {
    const trust = await trustDir(trustFor([newKey()]));
    const factory = await builtTree();
    expect(
      (
        await checkImage({
          trustDir: trust,
          factoryDir: factory.dir,
          product: 'player-other',
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe('the factory release is for the product player-device-linux, not player-other');
    expect(
      (
        await checkImage({
          trustDir: trust,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: 'https://other.example.test',
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe('the factory release is for another environment than https://other.example.test');
    const later = await assembleRelease({
      ...(await buildInputs()),
      environment: ORIGIN,
      fileBase: FILE_BASE,
      sequence: 3,
      version: '1',
      minSequence: 0,
      node: '99',
    });
    expect(
      (
        await checkImage({
          trustDir: trust,
          factoryDir: later.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toMatch(/^the factory release needs Node 99 and launcher protocol 1; this is Node /);
    // Off the device, the image's Node decides, not the Node that runs the check.
    expect(
      (
        await checkImage({
          trustDir: trust,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
          nodeVersion: '24.22.9',
        })
      ).refusal,
    ).toBe(
      `the factory release needs Node ${IMAGE_NODE} and launcher protocol 1; this is Node 24.22.9`,
    );
    expect(
      (
        await checkOnThisNode({
          trustDir: trust,
          factoryDir: later.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe(
      `the factory release needs Node 99 and launcher protocol 1; this is Node ${process.versions.node}`,
    );
    await appendFile(join(factory.dir, 'supervisor', 'main.js'), '\n');
    expect(
      (
        await checkImage({
          trustDir: trust,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'test',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe("the factory release fails the device's check (size_mismatch)");
  });

  it('reads the image features beside the trust directory, and refuses a missing list or one the device cannot read', async () => {
    const factory = await builtTree();
    const check = async (features: string | null) =>
      checkImage({
        trustDir: await trustDir(trustFor([newKey()]), features),
        factoryDir: factory.dir,
        product: IMAGE_PRODUCT,
        environment: ORIGIN,
        variant: 'field',
        trustDevelopmentRoot: false,
      });
    // An image with no feature says so with an empty file; one with every known feature lists them.
    const none = await check('');
    expect(none.refusal).toBeNull();
    expect(none.lines[1]).toBe('image features: none');
    const all = await check('chromium-unthrottled-1\ndisplay-mode-1\nfetcher-1\n');
    expect(all.refusal).toBeNull();
    expect(all.lines[1]).toBe('image features: chromium-unthrottled-1, display-mode-1, fetcher-1');

    // A device infers from the socket when the file is missing; a new image must have the file.
    expect((await check(null)).refusal).toBe(
      'image-features, beside the trust directory, cannot be read (missing)',
    );
    for (const [features, reason] of [
      ['fetcher-1', 'malformed'], // no line feed at the end
      ['fetcher-1\n\n', 'malformed'], // an empty line
      ['fetcher-1\r\n', 'malformed'],
      [' fetcher-1\n', 'malformed'],
      ['# features\nfetcher-1\n', 'malformed'],
      ['Fetcher-1\n', 'malformed'],
      ['fetcher-1\ndisplay-mode-1\n', 'malformed'], // not sorted
      ['fetcher-1\nfetcher-1\n', 'malformed'], // a name twice
      [`${'a'.repeat(31)}-1\n`, 'malformed'], // 33 characters
      // 17 names, sorted, in 71 bytes: one more than a list holds.
      [
        `${Array.from({ length: 17 }, (_, n) => `a-${n + 1}`)
          .sort()
          .join('\n')}\n`,
        'malformed',
      ],
    ] as const) {
      expect((await check(features)).refusal, JSON.stringify(features)).toBe(
        `image-features is not a list the device reads (${reason}): one feature name a line, each line ended by a line feed, sorted by byte value, none twice`,
      );
    }
    // 583 bytes: the file holds at most 528, and no more of it is read.
    expect((await check('fetcher-1\n'.repeat(53))).refusal).toBe(
      'image-features, beside the trust directory, cannot be read (too_large)',
    );
    // A link is never followed, as on the device.
    const linked = await trustDir(trustFor([newKey()]));
    const target = join(await temporaryDir(), 'features');
    await writeFile(target, 'fetcher-1\n');
    await rm(featuresFileOf(linked));
    await symlink(target, featuresFileOf(linked));
    expect(
      (
        await checkImage({
          trustDir: linked,
          factoryDir: factory.dir,
          product: IMAGE_PRODUCT,
          environment: ORIGIN,
          variant: 'field',
          trustDevelopmentRoot: false,
        })
      ).refusal,
    ).toBe('image-features, beside the trust directory, cannot be read (not_regular)');
  });

  it('refuses an image that lists a feature the release tool does not know', async () => {
    const factory = await builtTree();
    for (const features of ['fetcher-2\n', 'display-mode-1\nfeather-1\nfetcher-1\n']) {
      const result = await checkImage({
        trustDir: await trustDir(trustFor([newKey()]), features),
        factoryDir: factory.dir,
        product: IMAGE_PRODUCT,
        environment: ORIGIN,
        variant: 'test',
        trustDevelopmentRoot: false,
      });
      expect(result.refusal).toMatch(
        /^image-features: "fe(tcher-2|ather-1)" is not a known image feature \(known: chromium-unthrottled-1, display-mode-1, fetcher-1, web-frame-1, web-window-1; /,
      );
      // Refused before the line that would have said what the image has.
      expect(result.lines.some((line) => line.startsWith('image features'))).toBe(false);
    }
  });

  it('refuses a factory release that needs an image feature the image does not list', async () => {
    const check = async (factoryDir: string, features: string) =>
      checkImage({
        trustDir: await trustDir(trustFor([newKey()]), features),
        factoryDir,
        product: IMAGE_PRODUCT,
        environment: ORIGIN,
        variant: 'field',
        trustDevelopmentRoot: false,
      });
    const factory = await builtTree(['fetcher-1', 'display-mode-1']);
    const passed = await check(factory.dir, 'chromium-unthrottled-1\ndisplay-mode-1\nfetcher-1\n');
    expect(passed.refusal).toBeNull();
    // The device starts its factory release whatever it needs, so the build is the only stop.
    expect((await check(factory.dir, '')).refusal).toBe(
      'the factory release needs the image feature display-mode-1, which image-features does not list: a device would start a release its image cannot run',
    );
    expect((await check(factory.dir, 'display-mode-1\n')).refusal).toMatch(
      /^the factory release needs the image feature fetcher-1, which image-features does not list/,
    );
    expect((await check(factory.dir, 'chromium-unthrottled-1\n')).refusal).toMatch(
      /^the factory release needs the image feature display-mode-1,/,
    );
    // A release that needs nothing fits an image with nothing.
    expect((await check((await builtTree()).dir, '')).refusal).toBeNull();
  });

  it('refuses a factory release whose list of needs the device cannot read, or names a feature no image has', async () => {
    const check = async (factoryDir: string) =>
      checkImage({
        trustDir: await trustDir(
          trustFor([newKey()]),
          'chromium-unthrottled-1\ndisplay-mode-1\nfetcher-1\n',
        ),
        factoryDir,
        product: IMAGE_PRODUCT,
        environment: ORIGIN,
        variant: 'field',
        trustDevelopmentRoot: false,
      });
    // Written past the builder: the frozen tree check drops the field and passes each of these.
    for (const field of [
      '"imageFeatures":"fetcher-1"',
      '"imageFeatures":null',
      '"imageFeatures":["fetcher-1","fetcher-1"]',
      '"imageFeatures":["Fetcher-1"]',
      '"imageFeatures":["fetcher-1",1]',
      `"imageFeatures":[${Array.from({ length: 17 }, (_, n) => `"fetcher-${n + 1}"`).join(',')}]`,
    ]) {
      const factory = await builtTree(['fetcher-1']);
      await rewriteManifest(factory.dir, '"imageFeatures":["fetcher-1"]', field);
      expect((await check(factory.dir)).refusal, field).toBe(
        'the factory release names the image features it needs in a form the device cannot read',
      );
    }
    const unknown = await builtTree(['fetcher-1']);
    await rewriteManifest(
      unknown.dir,
      '"imageFeatures":["fetcher-1"]',
      '"imageFeatures":["fetcher-2"]',
    );
    expect((await check(unknown.dir)).refusal).toMatch(
      /^the factory release needs the image feature fetcher-2, which image-features does not list/,
    );
    // An empty list is a release that needs nothing, to the device and so here.
    const empty = await builtTree(['fetcher-1']);
    await rewriteManifest(empty.dir, '"imageFeatures":["fetcher-1"]', '"imageFeatures":[]');
    expect((await check(empty.dir)).refusal).toBeNull();
  });

  it('as a command: 64 for a wrong call, 1 for a refusal, 0 and its lines for an image that passes', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const factory = await builtTree();
      const trust = await trustDir(developmentTrust());
      const node = IMAGE_NODE_VERSION;
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN])).toBe(64);
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'other', 'n'])).toBe(64);
      // The switch is never taken as n by default.
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'field'])).toBe(64);
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'field', 'yes'])).toBe(64);
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'field', 'n', '24'])).toBe(64);
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'field', 'n', node, 'x'])).toBe(
        64,
      );
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'field', 'n', node])).toBe(1);
      expect(err).toHaveBeenCalledWith(
        expect.stringMatching(/^image-check: refused: roots\.json holds a development root/),
      );
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'field', 'y', node])).toBe(0);
      out.mockClear();
      expect(await main([trust, factory.dir, IMAGE_PRODUCT, ORIGIN, 'test', 'n', node])).toBe(0);
      expect(out.mock.calls.map(([line]) => String(line)).at(-1)).toBe('image-check: ok\n');
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  });
});
