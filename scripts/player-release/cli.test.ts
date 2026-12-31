import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRoots, verifyKeySet } from '@tinnox/player-supervisor/update/keyset';
import { checkReleaseTree } from '@tinnox/player-supervisor/update/tree-check';
import { IMAGE_PRODUCT } from './build.ts';
import { run, USAGE } from './cli.ts';
import {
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
import { signRelease } from './sign.ts';

/** Runs a command and returns its exit code and every line it printed. */
async function cli(argv: string[], env: Record<string, string> = {}) {
  const lines: string[] = [];
  const code = await run(
    argv,
    env,
    (line) => lines.push(line),
    (line) => lines.push(line),
  );
  return { code, text: lines.join('\n') };
}

const publicKeyIn = (text: string): string => /public key: (\S+)/.exec(text)?.[1] ?? '';

describe('the release tool', () => {
  it('makes keys, roots and a key set, signs a release and publishes both', async () => {
    const keys = await temporaryDir();
    const files = await temporaryDir();
    const made: string[] = [];
    for (const name of ['root-1', 'root-2', 'root-3', 'release']) {
      const result = await cli(['keygen', '--out', join(keys, `${name}.pem`)]);
      expect(result.code, result.text).toBe(0);
      expect(result.text).not.toMatch(/PRIVATE KEY-/);
      made.push(publicKeyIn(result.text));
    }
    const [root1, root2, root3, release] = made;

    const roots = join(files, 'roots.json');
    const rootArgs = [root1, root2, root3].flatMap((key) => ['--root', key ?? '']);
    expect((await cli(['roots', ...rootArgs, '--threshold', '2', '--out', roots])).code).toBe(0);

    const spec = join(files, 'spec.json');
    await writeFile(
      spec,
      JSON.stringify({
        version: 1,
        keys: [
          {
            key: release,
            status: 'active',
            sequences: { from: 1, to: 100 },
            products: [IMAGE_PRODUCT],
            environments: [ORIGIN],
          },
        ],
      }),
    );
    const keyset = join(files, 'keyset.json');
    const signedSet = await cli(
      ['keyset', '--spec', spec, '--roots', roots, '--root-key-file', join(keys, 'root-1.pem')],
      { TINNOX_ROOT_KEY_FILE: join(keys, 'root-3.pem') },
    );
    expect(signedSet.code, signedSet.text).toBe(1);
    expect(signedSet.text).toMatch(/--out is required/);
    const written = await cli(
      [
        'keyset',
        ...['--spec', spec, '--roots', roots, '--out', keyset],
        ...['--root-key-file', join(keys, 'root-1.pem')],
      ],
      { TINNOX_ROOT_KEY_FILE: join(keys, 'root-3.pem') },
    );
    expect(written.code, written.text).toBe(0);
    const parsedRoots = readRoots(await readFile(roots));
    if (!parsedRoots.ok) throw new Error('roots');
    const keySet = verifyKeySet(await readFile(keyset), parsedRoots.roots, null);
    if (!keySet.ok) throw new Error(keySet.reason);

    // A key set above version 1 needs the one devices hold.
    const spec2 = join(files, 'spec-2.json');
    await writeFile(spec2, (await readFile(spec, 'utf8')).replace('"version":1', '"version":2'));
    const keyset2 = join(files, 'keyset-2.json');
    const setArgs = [
      ...['keyset', '--spec', spec2, '--roots', roots, '--out', keyset2],
      ...['--root-key-file', join(keys, 'root-1.pem'), '--root-key-file', join(keys, 'root-2.pem')],
    ];
    const unheld = await cli(setArgs);
    expect(unheld.code).toBe(1);
    expect(unheld.text).toMatch(/key set version 2 needs the set devices hold now \(--held\)/);
    const followed = await cli([...setArgs, '--held', keyset]);
    expect(followed.code, followed.text).toBe(0);

    const built = await builtTree();
    const before = await readFile(join(built.dir, 'release.json'));
    // A root key is never a release key; the key set and its roots are always given.
    const asRoot = await cli(['sign', built.dir, '--roots', roots, '--keyset', keyset], {
      TINNOX_RELEASE_KEY_FILE: join(keys, 'root-1.pem'),
    });
    expect(asRoot.code).toBe(1);
    expect(asRoot.text).toMatch(/is a root; a root signs key sets, never a release/);
    const releaseKey = { TINNOX_RELEASE_KEY_FILE: join(keys, 'release.pem') };
    expect((await cli(['sign', built.dir], releaseKey)).text).toBe(
      'player-release: --roots is required',
    );
    expect((await cli(['sign', built.dir, '--roots', roots], releaseKey)).text).toBe(
      'player-release: --keyset is required',
    );
    expect(await readFile(join(built.dir, 'release.json'))).toEqual(before);

    const signed = await cli(['sign', built.dir, '--roots', roots, '--keyset', keyset], {
      TINNOX_RELEASE_KEY_FILE: join(keys, 'release.pem'),
    });
    expect(signed.code, signed.text).toBe(0);
    expect(signed.text).toContain(`installs as 7-${built.manifestHash.slice(0, 12)}`);
    const tree = await checkReleaseTree(built.dir, {
      keySet: keySet.keySet,
      purpose: 'install',
      product: IMAGE_PRODUCT,
      environment: ORIGIN,
      nodeVersion: IMAGE_NODE_VERSION,
      checkName: false,
    });
    expect(tree.ok).toBe(true);

    const base = await temporaryDir();
    const published = await cli([
      'publish',
      '--base',
      base,
      '--tree',
      built.dir,
      '--keyset',
      keyset,
    ]);
    expect(published.code, published.text).toBe(0);
    expect(await readFile(join(base, IMAGE_PRODUCT, 'keyset-1'))).toEqual(await readFile(keyset));
    expect(await readFile(join(base, IMAGE_PRODUCT, '7', 'release.json'))).toEqual(
      await readFile(join(built.dir, 'release.json')),
    );
  });

  it('keyset revokes a key only with --first-published or --strand-devices, and says what each does not show', async () => {
    const dir = await temporaryDir();
    const [oldKey, freshKey] = [newKey(), newKey()];
    const { rootKeys, roots, keySet } = trustFor([oldKey, freshKey]);
    const path = (name: string) => join(dir, name);
    await writeFile(path('roots.json'), roots);
    await writeFile(path('held'), keySet);
    const spec = specFor([oldKey, freshKey], { version: 2 });
    await writeFile(path('spec.json'), spec.replace('"active"', '"revoked"'));
    const rootArgs: string[] = [];
    for (const [index, key] of rootKeys.slice(0, 2).entries()) {
      const file = path(`root-${index}.pem`);
      await writeFile(file, key.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
        mode: 0o600,
      });
      rootArgs.push('--root-key-file', file);
    }
    const built = await builtTree();
    await signRelease({ dir: built.dir, keys: [freshKey] });
    const release = join(built.dir, 'release.json');
    const keyset = (name: string, ...options: string[]) =>
      cli([
        ...['keyset', '--spec', path('spec.json'), '--roots', path('roots.json')],
        ...['--held', path('held'), '--out', path(name), ...rootArgs, ...options],
      ]);

    const bare = await keyset('bare');
    expect(bare.code).toBe(1);
    expect(bare.text).toContain('Keep the key as retired until every screen reports');
    const both = await keyset('both', '--strand-devices', '--first-published', release);
    expect(both).toEqual({
      code: 1,
      text: 'player-release: --strand-devices takes no --first-published',
    });
    for (const name of ['bare', 'both']) {
      await expect(readFile(path(name))).rejects.toThrow('ENOENT');
    }

    const judged = await keyset('judged', '--first-published', release);
    expect(judged.code, judged.text).toBe(0);
    expect(judged.text).toContain(`no longer start: ${oldKey.keyId} (revoked)`);
    expect(judged.text).toContain('1 release file(s) judged, not the copies on devices');

    const stranding = await keyset('stranding', '--strand-devices');
    expect(stranding.code, stranding.text).toBe(0);
    expect(stranding.text.split('\n')[0]).toContain('NO RELEASE IS CHECKED');
    expect(stranding.text).not.toContain('judged');

    // Nothing newly revoked: the flag is refused, not ignored.
    await writeFile(path('spec.json'), spec);
    const idle = await keyset('idle', '--strand-devices');
    expect(idle.code).toBe(1);
    expect(idle.text).toContain('--strand-devices has nothing to do');
    await expect(readFile(path('idle'))).rejects.toThrow('ENOENT');
  });

  it('refuses to sign with no key unless told --unsigned', async () => {
    const built = await builtTree();
    const refused = await cli(['sign', built.dir]);
    expect(refused).toEqual({
      code: 1,
      text: 'player-release: no key: give --key-file or --kms-key, set TINNOX_RELEASE_KEY_FILE or TINNOX_RELEASE_KMS_KEY, or say --unsigned',
    });
    expect((await cli(['sign', built.dir, '--unsigned', '--roots', 'roots.json'])).text).toBe(
      'player-release: --unsigned takes no --roots or --keyset',
    );
    expect((await cli(['sign', built.dir, '--unsigned'])).code).toBe(0);
  });

  it('refuses a build with no --min-sequence or --file-host, before building anything', async () => {
    const out = join(await temporaryDir(), 'release');
    const args = ['build', '--origin', ORIGIN, '--sequence', '3', '--version', '0.1.0'];
    const noMinimum = await cli([...args, '--file-host', FILE_BASE, '--out', out]);
    expect(noMinimum).toEqual({ code: 1, text: 'player-release: --min-sequence is required' });
    const noHost = await cli([...args, '--min-sequence', '1', '--out', out]);
    expect(noHost).toEqual({ code: 1, text: 'player-release: --file-host is required' });
    const badHost = await cli([
      ...args,
      '--min-sequence',
      '1',
      '--file-host',
      'http://x.test',
      '--out',
      out,
    ]);
    expect(badHost.text).toMatch(/^player-release: the file host must be https/);
  });

  it('refuses a build that names an image feature nobody knows, or one twice, before building anything', async () => {
    const out = join(await temporaryDir(), 'release');
    const args = [
      'build',
      ...['--origin', ORIGIN, '--file-host', FILE_BASE, '--sequence', '3', '--version', '0.1.0'],
      ...['--min-sequence', '1', '--out', out],
    ];
    expect(await cli([...args, '--image-feature', 'fetcher-2'])).toEqual({
      code: 1,
      text: 'player-release: "fetcher-2" is not a known image feature (known: chromium-unthrottled-1, display-mode-1, fetcher-1, touch-1, web-frame-1, web-window-1; scripts/player-release/features.ts)',
    });
    expect(
      await cli([...args, '--image-feature', 'fetcher-1', '--image-feature', 'fetcher-1']),
    ).toEqual({ code: 1, text: 'player-release: the image feature "fetcher-1" is named twice' });
    expect((await cli([...args, '--image-feature', 'Fetcher'])).text).toMatch(
      /^player-release: "Fetcher" is not an image feature name/,
    );
    await expect(readFile(join(out, 'release.json'))).rejects.toThrow(/ENOENT/);
  });

  it('refuses a build that needs a reserved image feature unless --allow-reserved-feature is given', async () => {
    const out = join(await temporaryDir(), 'release');
    // The file host is refused after the features are judged, and before anything is built: so
    // the next refusal shows that the feature was let through, with no build.
    const args = [
      'build',
      ...['--origin', ORIGIN, '--file-host', 'http://x.test', '--sequence', '3'],
      ...['--version', '0.1.0', '--min-sequence', '1', '--out', out],
    ];
    const reserved =
      /^player-release: "display-mode-1" is a reserved image feature: no image has it yet, so every device would skip this release\. Give --allow-reserved-feature only to build a release for a test of the skip$/;
    const refused = await cli([...args, '--image-feature', 'display-mode-1']);
    expect(refused.code).toBe(1);
    expect(refused.text).toMatch(reserved);
    expect(
      (await cli([...args, '--image-feature', 'fetcher-1', '--image-feature', 'display-mode-1']))
        .text,
    ).toMatch(reserved);
    const allowed = [...args, '--image-feature', 'display-mode-1', '--allow-reserved-feature'];
    expect((await cli(allowed)).text).toMatch(/^player-release: the file host must be https/);
    // The option allows a reserved name only: an unknown one stays refused, and a name an image
    // has never needed it.
    expect(
      (await cli([...args, '--image-feature', 'fetcher-2', '--allow-reserved-feature'])).text,
    ).toMatch(/^player-release: "fetcher-2" is not a known image feature/);
    expect((await cli([...args, '--image-feature', 'fetcher-1'])).text).toMatch(
      /^player-release: the file host must be https/,
    );
    expect(USAGE).toContain('[--image-feature <name>]... [--allow-reserved-feature]');
    await expect(readFile(join(out, 'release.json'))).rejects.toThrow(/ENOENT/);
  });

  it('refuses a manifest whose image features build would not write before a key is read or AWS is asked', async () => {
    const built = await builtTree(['fetcher-1']);
    await rewriteManifest(
      built.dir,
      '"imageFeatures":["fetcher-1"]',
      '"imageFeatures":["fetcher-2"]',
    );
    const files = await temporaryDir();
    const trust = trustFor([newKey()]);
    await writeFile(join(files, 'roots.json'), trust.roots);
    await writeFile(join(files, 'keyset.json'), trust.keySet);
    const asked: string[][] = [];
    const lines: string[] = [];
    const code = await run(
      [
        ...['sign', built.dir],
        ...['--roots', join(files, 'roots.json'), '--keyset', join(files, 'keyset.json')],
        // A key file that is not there and a key in AWS KMS: neither is come to.
        ...['--key-file', join(files, 'none.pem')],
        ...['--kms-key', 'arn:aws:kms:ap-southeast-2:123456789012:alias/tinnox-player-release-x'],
      ],
      {},
      (line) => lines.push(line),
      (line) => lines.push(line),
      (args) => {
        asked.push([...args]);
        return Promise.reject(new Error('AWS was asked'));
      },
    );
    expect(code, lines.join('\n')).toBe(1);
    expect(lines).toEqual([
      'player-release: the manifest\'s image features are refused: "fetcher-2" is not a known image feature (known: chromium-unthrottled-1, display-mode-1, fetcher-1, touch-1, web-frame-1, web-window-1; scripts/player-release/features.ts)',
    ]);
    expect(asked).toEqual([]);
  });

  it('says which image features a signed release needs, and nothing of them for one that needs none', async () => {
    const needing = await builtTree(['fetcher-1', 'chromium-unthrottled-1']);
    const signed = await cli(['sign', needing.dir, '--unsigned']);
    expect(signed.code, signed.text).toBe(0);
    expect(signed.text.split('\n').at(-1)).toBe(
      'image features needed: chromium-unthrottled-1, fetcher-1; a device whose image lacks one skips this release',
    );
    const plain = await cli(['sign', (await builtTree()).dir, '--unsigned']);
    expect(plain.code, plain.text).toBe(0);
    expect(plain.text).not.toContain('image features');
  });

  it('prints the usage for no command, and one line for an unknown option', async () => {
    expect((await cli([])).code).toBe(2);
    const unknown = await cli(['keygen', '--key', 'x']);
    expect(unknown.code).toBe(1);
    expect(unknown.text).toMatch(/^player-release: Unknown option '--key'/);
  });
});
