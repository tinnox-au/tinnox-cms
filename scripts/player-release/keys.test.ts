import { generateKeyPairSync } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { keyIdOf } from '@tinnox/player-supervisor/update/release';
import { REPO_ROOT } from './build.ts';
import { generateKeyFile, readKeyFile, readKeyFiles } from './keys.ts';
import { temporaryDir } from './release-tool.test-support.ts';

describe('generateKeyFile', () => {
  it('writes the private key with mode 0600 and returns the public key and its key id', async () => {
    const path = join(await temporaryDir(), 'release.pem');
    const made = await generateKeyFile(path);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(made.keyId).toBe(keyIdOf(Buffer.from(made.base64, 'base64')));
    const key = await readKeyFile(path);
    expect(key).toMatchObject({ keyId: made.keyId, base64: made.base64 });
  });

  // The repository is found from the tool's own place, so these pass in a copy with no .git.
  it('refuses a path inside the repository, and writes nothing', async () => {
    const path = join(REPO_ROOT, 'scripts', 'player-release', 'refused.pem');
    await expect(generateKeyFile(path)).rejects.toThrow(/is inside the repository /);
    await expect(lstat(path)).rejects.toThrow();
  });

  it('refuses a path inside the repository reached through a link', async () => {
    const dir = await temporaryDir();
    await symlink(join(REPO_ROOT, 'scripts'), join(dir, 'link'));
    await expect(generateKeyFile(join(dir, 'link', 'refused.pem'))).rejects.toThrow(
      /is inside the repository /,
    );
    await expect(lstat(join(REPO_ROOT, 'scripts', 'refused.pem'))).rejects.toThrow();
  });

  it('refuses a path inside any other git working tree, a checkout or a worktree', async () => {
    for (const make of [
      (git: string) => mkdir(git),
      (git: string) => writeFile(git, 'gitdir: /elsewhere\n'),
    ]) {
      const tree = await temporaryDir();
      await make(join(tree, '.git'));
      await mkdir(join(tree, 'keys'));
      await expect(generateKeyFile(join(tree, 'keys', 'refused.pem'))).rejects.toThrow(
        `is inside the git working tree ${await realpath(tree)}`,
      );
      await expect(lstat(join(tree, 'keys', 'refused.pem'))).rejects.toThrow();
    }
  });

  it('refuses a file that exists, and leaves it as it was', async () => {
    const path = join(await temporaryDir(), 'release.pem');
    await writeFile(path, 'kept');
    await expect(generateKeyFile(path)).rejects.toThrow(/exists; give a path that does not/);
    expect((await stat(path)).size).toBe(4);
  });
});

describe('readKeyFile', () => {
  it('refuses a file inside the repository, reached through a link', async () => {
    const link = join(await temporaryDir(), 'key.pem');
    await symlink(join(REPO_ROOT, 'package.json'), link);
    await expect(readKeyFile(link)).rejects.toThrow(/is inside the repository /);
  });

  it('refuses a key file that group or others may open, without reading it', async () => {
    const path = join(await temporaryDir(), 'release.pem');
    const made = await generateKeyFile(path);
    for (const mode of [0o640, 0o604, 0o620]) {
      await chmod(path, mode);
      await expect(readKeyFile(path)).rejects.toThrow(
        `the key file ${path} is open to group or others (mode ${mode.toString(8)}); chmod 600 it`,
      );
    }
    await chmod(path, 0o400);
    expect((await readKeyFile(path)).keyId).toBe(made.keyId);
  });

  it('refuses a key that is not Ed25519, and a file that is not a key, without its content', async () => {
    const dir = await temporaryDir();
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    await writeFile(join(dir, 'ec.pem'), ec.export({ format: 'pem', type: 'pkcs8' }), {
      mode: 0o600,
    });
    await expect(readKeyFile(join(dir, 'ec.pem'))).rejects.toThrow(/is not an Ed25519 private key/);
    await writeFile(join(dir, 'text.pem'), 'secret words', { mode: 0o600 });
    await expect(readKeyFile(join(dir, 'text.pem'))).rejects.toThrow(
      new RegExp(`^the key file ${join(dir, 'text.pem')} is not a PEM private key$`),
    );
  });

  it('refuses the same key twice', async () => {
    const path = join(await temporaryDir(), 'release.pem');
    await generateKeyFile(path);
    await expect(readKeyFiles([path, path])).rejects.toThrow('the same key is given twice');
  });
});
