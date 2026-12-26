// A root key on a YubiKey (yubikey.ts), against a stand-in for the helper (yubikey-sign.py) that
// answers as it does for a YubiKey whose slot 9c holds an Ed25519 key. What only a real YubiKey
// can show (that its signature is plain Ed25519 over the whole message, the PIN and the touch) was
// shown with a real YubiKey on 18 December 2026: docs/linux-player-update-design.md section 18.7.
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { chmod, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { readRoots, verifyKeySet } from '@tinnox/player-supervisor/update/keyset';
import { KEYSET_KIND, signedMessage } from '@tinnox/player-supervisor/update/release';
import { run } from './cli.ts';
import { signingKeyOf, type SigningKey } from './common.ts';
import { runAws } from './kms.ts';
import { newKey, specFor, temporaryDir } from './release-tool.test-support.ts';
import { buildKeySet, keySetBody, rootsFile, signKeySet } from './trust.ts';
import {
  helperErrorLine,
  helperRunner,
  readYubikeyRoot,
  YUBIKEY_HELPER,
  YUBIKEY_MESSAGE_MAX_BYTES,
  yubikeySigner,
  yubikeySigners,
  ykmanPython,
  type YubikeyRunner,
} from './yubikey.ts';

interface Call {
  readonly args: string[];
  readonly stdin: Buffer;
}

interface FakeYubikeys {
  readonly runner: YubikeyRunner;
  readonly calls: Call[];
  /** The key file of the same key, for comparison: a YubiKey's key is never in a file. */
  readonly keyOf: (serial: string) => SigningKey;
}

/**
 * YubiKeys plugged in, by serial number, each with an Ed25519 key made on it, PIN and touch
 * always. `about` changes what one reports, `signWith` the key it signs with.
 */
function fakeYubikeys(
  serials: readonly string[],
  options: { about?: Record<string, unknown>; signWith?: KeyObject; signature?: string } = {},
): FakeYubikeys {
  const keys = new Map(
    serials.map((serial) => [
      serial,
      signingKeyOf(generateKeyPairSync('ed25519').privateKey, 'a test key'),
    ]),
  );
  const calls: Call[] = [];
  const runner: YubikeyRunner = async (args, stdin) => {
    calls.push({ args: [...args], stdin: Buffer.from(stdin) });
    const key = keys.get(args[1] ?? '');
    if (key === undefined) throw new Error(`no YubiKey with serial ${args[1]} is plugged in`);
    if (args[0] === 'public') {
      return JSON.stringify({
        keyType: 'ED25519',
        generated: true,
        pinPolicy: 'ALWAYS',
        touchPolicy: 'ALWAYS',
        publicKey: key.base64,
        ...options.about,
      });
    }
    if (args[0] === 'sign') {
      if (args[2] !== key.base64) throw new Error('slot 9c does not hold the expected root key');
      const signer =
        options.signWith === undefined
          ? key
          : signingKeyOf(options.signWith, 'the wrong key for a test');
      const signature = options.signature ?? (await signer.sign(stdin)).toString('base64');
      return JSON.stringify({ signature });
    }
    throw new Error(`unknown form ${args[0]}`);
  };
  return {
    runner,
    calls,
    keyOf: (serial) => {
      const key = keys.get(serial);
      if (key === undefined) throw new Error(`no key for ${serial}`);
      return key;
    },
  };
}

const SERIALS = ['37008955', '37008956', '37008954'];

/** Three roots on three YubiKeys, any two needed. */
function hardwareRoots(fake: FakeYubikeys): Buffer {
  return rootsFile({
    roots: SERIALS.map((serial) => fake.keyOf(serial).base64),
    threshold: 2,
  });
}

const signCalls = (fake: FakeYubikeys): Call[] => fake.calls.filter((c) => c.args[0] === 'sign');

describe('[B19.11] a root key on a YubiKey', () => {
  it('signs a key set two YubiKeys make byte for byte the one their keys would, and a device takes it', async () => {
    const fake = fakeYubikeys(SERIALS);
    const roots = hardwareRoots(fake);
    const spec = specFor([newKey()]);
    const signers = await yubikeySigners([SERIALS[0]!, SERIALS[2]!], fake.runner);
    const { bytes, keySet } = await signKeySet({ spec, roots, rootKeys: signers });

    const files = buildKeySet({
      spec,
      roots,
      rootKeys: [fake.keyOf(SERIALS[0]!), fake.keyOf(SERIALS[2]!)],
    });
    expect(bytes.equals(files.bytes)).toBe(true);
    expect(keySet.version).toBe(1);
    const read = readRoots(roots);
    if (!read.ok) throw new Error('roots');
    expect(verifyKeySet(bytes, read.roots, null).ok).toBe(true);
  });

  it('reads each key first with no PIN, then asks for one signature over the prefix and line 2, naming the key it expects', async () => {
    const fake = fakeYubikeys(SERIALS);
    const roots = hardwareRoots(fake);
    const spec = specFor([newKey()]);
    const signers = await yubikeySigners([SERIALS[1]!, SERIALS[0]!], fake.runner);
    await signKeySet({ spec, roots, rootKeys: signers });
    const message = signedMessage(KEYSET_KIND, keySetBody(spec));
    expect(fake.calls.map((call) => call.args)).toEqual([
      ['public', SERIALS[1]],
      ['public', SERIALS[0]],
      ['sign', SERIALS[1], fake.keyOf(SERIALS[1]!).base64],
      ['sign', SERIALS[0], fake.keyOf(SERIALS[0]!).base64],
    ]);
    expect(fake.calls[0]!.stdin.length).toBe(0);
    expect(fake.calls[2]!.stdin.equals(message)).toBe(true);
    expect(fake.calls[3]!.stdin.equals(message)).toBe(true);
  });

  it.each([
    ['a key that is not Ed25519', { keyType: 'ECCP256' }, /is not an Ed25519 key/],
    ['an imported key, of which a copy may exist', { generated: false }, /was imported/],
    [
      'a key used without the PIN every time',
      { pinPolicy: 'ONCE' },
      /does not need the PIN and a touch at every use \(PIN ONCE, touch ALWAYS\)/,
    ],
    [
      'a key used without a touch every time',
      { touchPolicy: 'CACHED' },
      /does not need the PIN and a touch at every use \(PIN ALWAYS, touch CACHED\)/,
    ],
    ['no 32-byte public key', { publicKey: 'AAAA' }, /no 32-byte public key/],
  ])('refuses %s before it asks for any signature', async (_what, about, refusal) => {
    const fake = fakeYubikeys(SERIALS, { about });
    await expect(yubikeySigner(SERIALS[0]!, fake.runner)).rejects.toThrow(refusal);
    expect(signCalls(fake)).toEqual([]);
  });

  it('refuses a serial number that is not digits before the helper runs, and the same YubiKey or key twice', async () => {
    const fake = fakeYubikeys(SERIALS);
    await expect(readYubikeyRoot('37008955 --pin 123456', fake.runner)).rejects.toThrow(
      'a YubiKey is named by its serial number, digits only',
    );
    await expect(readYubikeyRoot('-1', fake.runner)).rejects.toThrow(/digits only/);
    expect(fake.calls).toEqual([]);
    await expect(yubikeySigners([SERIALS[0]!, SERIALS[0]!], fake.runner)).rejects.toThrow(
      'the same YubiKey is given twice',
    );
    // Two serial numbers that report one key: one key would count twice toward the threshold.
    const same = fakeYubikeys(['1'], {});
    const twice: YubikeyRunner = (args, stdin) =>
      same.runner([args[0]!, '1', ...args.slice(2)], stdin);
    await expect(yubikeySigners(['1', '2'], twice)).rejects.toThrow('the same key is given twice');
  });

  it('refuses a signature that does not verify with the key the YubiKey reported, or is not 64 bytes', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    for (const options of [{ signWith: other }, { signature: 'AAAA' }]) {
      const fake = fakeYubikeys(SERIALS, options);
      const roots = hardwareRoots(fake);
      const signers = await yubikeySigners([SERIALS[0]!, SERIALS[1]!], fake.runner);
      await expect(
        signKeySet({ spec: specFor([newKey()]), roots, rootKeys: signers }),
      ).rejects.toThrow(
        options.signWith === undefined
          ? `YubiKey ${SERIALS[0]} gave no 64-byte signature`
          : `the signature of key ${signers[0]!.keyId} does not verify with its key`,
      );
    }
  });

  it('asks no YubiKey to sign a set the device would refuse: not a root, too few roots, a version that does not follow', async () => {
    const fake = fakeYubikeys([...SERIALS, '99']);
    const roots = hardwareRoots(fake);
    const spec = specFor([newKey()]);
    const [a, b, , stranger] = await yubikeySigners([...SERIALS, '99'], fake.runner);

    await expect(signKeySet({ spec, roots, rootKeys: [a!, stranger!] })).rejects.toThrow(
      `the key ${stranger!.keyId} is not one of the roots`,
    );
    await expect(signKeySet({ spec, roots, rootKeys: [b!] })).rejects.toThrow(
      'the device would refuse this key set (threshold); 1 root(s) given and 2 are needed',
    );
    await expect(
      signKeySet({ spec: specFor([newKey()], { version: 2 }), roots, rootKeys: [a!, b!] }),
    ).rejects.toThrow('key set version 2 needs the set devices hold now (--held)');
    // A root this set revokes does not count toward its own threshold.
    const revoking = JSON.stringify({ ...JSON.parse(spec), revokedRoots: [a!.keyId] });
    await expect(signKeySet({ spec: revoking, roots, rootKeys: [a!, b!] })).rejects.toThrow(
      'the device would refuse this key set (threshold); 1 root(s) given and 2 are needed',
    );
    // A record the device would not read, found by a stand-in set before any PIN.
    const misspelt = spec.replace('"status":"active"', '"status":"actve"');
    await expect(signKeySet({ spec: misspelt, roots, rootKeys: [a!, b!] })).rejects.toThrow(
      'the device would refuse this key set (keyset)',
    );
    // A set that takes back what the held set revoked.
    const release = newKey();
    const heldSpec = specFor([release]).replace('"status":"active"', '"status":"revoked"');
    const held = buildKeySet({
      spec: heldSpec,
      roots,
      rootKeys: [fake.keyOf(SERIALS[0]!), fake.keyOf(SERIALS[1]!)],
    }).bytes;
    await expect(
      signKeySet({ spec: specFor([release], { version: 2 }), roots, rootKeys: [a!, b!], held }),
    ).rejects.toThrow('the device would refuse this key set (key_unrevoked)');
    expect(signCalls(fake)).toEqual([]);
  });

  it(`asks no YubiKey to sign a message over ${YUBIKEY_MESSAGE_MAX_BYTES} bytes, the most it signs`, async () => {
    const fake = fakeYubikeys(SERIALS);
    const roots = hardwareRoots(fake);
    const signers = await yubikeySigners([SERIALS[0]!, SERIALS[1]!], fake.runner);
    const spec = specFor(Array.from({ length: 16 }, () => newKey()));
    const length = signedMessage(KEYSET_KIND, keySetBody(spec)).length;
    expect(length).toBeGreaterThan(YUBIKEY_MESSAGE_MAX_BYTES);
    await expect(signKeySet({ spec, roots, rootKeys: signers })).rejects.toThrow(
      `the signed message is ${length} bytes; key ${signers[0]!.keyId} signs at most ${YUBIKEY_MESSAGE_MAX_BYTES}`,
    );
    expect(signCalls(fake)).toEqual([]);
  });
});

describe('[B19.11] keyset --root-yubikey and yubikey-key', () => {
  async function cli(argv: string[], runner: YubikeyRunner) {
    const lines: string[] = [];
    const code = await run(
      argv,
      {},
      (line) => lines.push(line),
      (line) => lines.push(line),
      runAws,
      runner,
    );
    return { code, text: lines.join('\n') };
  }

  async function inputs(fake: FakeYubikeys, spec: string) {
    const dir = await temporaryDir();
    await writeFile(join(dir, 'roots.json'), hardwareRoots(fake));
    await writeFile(join(dir, 'spec.json'), spec);
    return { dir, roots: join(dir, 'roots.json'), spec: join(dir, 'spec.json') };
  }

  it('signs a key set with two YubiKeys, and writes nothing when one gives a bad signature', async () => {
    const fake = fakeYubikeys(SERIALS);
    const files = await inputs(fake, specFor([newKey()]));
    const out = join(files.dir, 'keyset.json');
    const args = ['keyset', '--spec', files.spec, '--roots', files.roots, '--out', out];
    const signed = await cli(
      [...args, '--root-yubikey', SERIALS[0]!, '--root-yubikey', SERIALS[2]!],
      fake.runner,
    );
    expect(signed).toEqual({ code: 0, text: `wrote key set version 1 (1 keys) to ${out}` });
    const read = readRoots(await readFile(files.roots));
    if (!read.ok) throw new Error('roots');
    expect(verifyKeySet(await readFile(out), read.roots, null).ok).toBe(true);

    const bad = fakeYubikeys(SERIALS, { signWith: generateKeyPairSync('ed25519').privateKey });
    const badFiles = await inputs(bad, specFor([newKey()]));
    const badOut = join(badFiles.dir, 'keyset.json');
    const refused = await cli(
      [
        'keyset',
        '--spec',
        badFiles.spec,
        '--roots',
        badFiles.roots,
        '--out',
        badOut,
        '--root-yubikey',
        SERIALS[0]!,
        '--root-yubikey',
        SERIALS[1]!,
      ],
      bad.runner,
    );
    expect(refused.code).toBe(1);
    expect(refused.text).toMatch(/does not verify with its key/);
    await expect(stat(badOut)).rejects.toThrow(/ENOENT/);
  });

  it('names the Python that is given the PIN before any PIN, and asks for none when the set could not be written', async () => {
    const fake = fakeYubikeys(SERIALS);
    const runner = Object.assign(fake.runner, {
      interpreter: () => Promise.resolve('/opt/example/bin/python'),
    });
    const files = await inputs(fake, specFor([newKey()]));
    const out = join(files.dir, 'keyset.json');
    const args = ['keyset', '--spec', files.spec, '--roots', files.roots, '--out', out];
    const yubikeys = ['--root-yubikey', SERIALS[0]!, '--root-yubikey', SERIALS[1]!];
    expect(await cli([...args, ...yubikeys], runner)).toEqual({
      code: 0,
      text: [
        "YubiKey Manager's Python, which is given the PIN: /opt/example/bin/python",
        `wrote key set version 1 (1 keys) to ${out}`,
      ].join('\n'),
    });
    fake.calls.length = 0;
    expect(await cli([...args, ...yubikeys], runner)).toEqual({
      code: 1,
      text: `player-release: ${out} exists; give a path that does not`,
    });
    // A link that leads nowhere exists too, and a directory that is missing cannot take the set.
    const dangling = join(files.dir, 'dangling.json');
    await symlink(join(files.dir, 'nowhere'), dangling);
    const missing = join(files.dir, 'missing');
    for (const [target, refusal] of [
      [dangling, `${dangling} exists; give a path that does not`],
      [join(missing, 'keyset.json'), `${missing} is not a directory the key set can be written to`],
    ] as const) {
      const elsewhere = [...args.slice(0, -1), target];
      expect(await cli([...elsewhere, ...yubikeys], runner)).toEqual({
        code: 1,
        text: `player-release: ${refusal}`,
      });
    }
    expect(fake.calls).toEqual([]);
  });

  it('prints the public key and key id of the root on a YubiKey, asks for no signature, and refuses an imported key', async () => {
    const fake = fakeYubikeys(SERIALS);
    const key = fake.keyOf(SERIALS[1]!);
    expect(await cli(['yubikey-key', '--yubikey', SERIALS[1]!], fake.runner)).toEqual({
      code: 0,
      text: [
        `YubiKey ${SERIALS[1]}: Ed25519 key made on the YubiKey, PIN and touch at every use`,
        `public key: ${key.base64}`,
        `key id: ${key.keyId}`,
      ].join('\n'),
    });
    expect(signCalls(fake)).toEqual([]);
    const imported = fakeYubikeys(SERIALS, { about: { generated: false } });
    const refused = await cli(['yubikey-key', '--yubikey', SERIALS[1]!], imported.runner);
    expect(refused.code).toBe(1);
    expect(refused.text).toMatch(/was imported, not made on the YubiKey/);
  });
});

describe('[B19.11] the YubiKey helper and how it is run', () => {
  /** A stand-in interpreter: records its arguments and input, then answers as told. */
  async function fakePython(script: string): Promise<{ python: string; dir: string }> {
    const dir = await temporaryDir();
    const python = join(dir, 'python');
    await writeFile(python, `#!/bin/sh\n${script}\n`);
    await chmod(python, 0o755);
    return { python, dir };
  }

  it('runs the helper with ykman’s Python in isolated mode, gives it the message, and returns its answer', async () => {
    const { python, dir } = await fakePython(
      `printf '%s\\n' "$@" > "$(dirname "$0")/args"; cat > "$(dirname "$0")/stdin"; echo '{"ok":true}'`,
    );
    const runner = helperRunner({ TINNOX_YKMAN_PYTHON: python, PATH: '/usr/bin:/bin' });
    expect(await runner(['sign', '1', 'key'], Buffer.from('message'))).toBe('{"ok":true}\n');
    expect((await readFile(join(dir, 'args'), 'utf8')).split('\n')).toEqual([
      '-I',
      YUBIKEY_HELPER,
      'sign',
      '1',
      'key',
      '',
    ]);
    expect(await readFile(join(dir, 'stdin'), 'utf8')).toBe('message');
  });

  it('gives the helper none of the tool’s environment', async () => {
    const { python, dir } = await fakePython(
      `printf '%s|%s|%s' "\${HOME-unset}" "\${TINNOX_SECRET-unset}" "\${LANG-unset}" > "$(dirname "$0")/env"; echo '{}'`,
    );
    const runner = helperRunner({
      TINNOX_YKMAN_PYTHON: python,
      PATH: '/usr/bin:/bin',
      HOME: '/Users/someone',
      TINNOX_SECRET: 'not for the helper',
    });
    await runner(['public', '1'], Buffer.alloc(0));
    expect(await readFile(join(dir, 'env'), 'utf8')).toBe('unset|unset|C.UTF-8');
  });

  it('reports a refusal as the last line the helper wrote, printable and short', async () => {
    const { python } = await fakePython(
      `echo 'noise' >&2; echo 'wrong PIN; 2 tries left' >&2; exit 1`,
    );
    const runner = helperRunner({ TINNOX_YKMAN_PYTHON: python, PATH: '/usr/bin:/bin' });
    await expect(runner(['public', '1'], Buffer.alloc(0))).rejects.toThrow(
      'YubiKey: wrong PIN; 2 tries left',
    );
    expect(helperErrorLine('a\n\u001b[31mred\u0007\n\n')).toBe('?[31mred?');
    expect(helperErrorLine('')).toBe('no reason given');
    expect(helperErrorLine('x'.repeat(400))).toHaveLength(301);
  });

  it('finds ykman’s Python from the first line of ykman on the PATH, or refuses', async () => {
    const dir = await temporaryDir();
    await writeFile(join(dir, 'ykman'), '#!/opt/example/libexec/bin/python\nimport ykman\n');
    await chmod(join(dir, 'ykman'), 0o755);
    expect(await ykmanPython({ PATH: `relative${delimiter}${dir}` })).toBe(
      '/opt/example/libexec/bin/python',
    );
    await writeFile(join(dir, 'ykman'), '#!/usr/bin/env python3\n');
    await expect(ykmanPython({ PATH: dir })).rejects.toThrow(/set TINNOX_YKMAN_PYTHON/);
    await expect(ykmanPython({ PATH: await temporaryDir() })).rejects.toThrow(
      'YubiKey Manager (ykman) is not on the PATH',
    );
    // A package's ykman, first on the PATH under npm run, is skipped; so is a directory.
    const packages = join(await temporaryDir(), 'node_modules', '.bin');
    await mkdir(packages, { recursive: true });
    await writeFile(join(packages, 'ykman'), '#!/opt/package/bin/python\n');
    await chmod(join(packages, 'ykman'), 0o755);
    const folder = await temporaryDir();
    await mkdir(join(folder, 'ykman'));
    await writeFile(join(dir, 'ykman'), '#!/opt/example/libexec/bin/python\n');
    expect(await ykmanPython({ PATH: [packages, folder, dir].join(delimiter) })).toBe(
      '/opt/example/libexec/bin/python',
    );
    await expect(ykmanPython({ TINNOX_YKMAN_PYTHON: 'python3' })).rejects.toThrow(
      'TINNOX_YKMAN_PYTHON must be an absolute path',
    );
  });

  it('the helper itself refuses a malformed call before it reaches for any YubiKey', async () => {
    // Any Python 3 will do: the helper reads its arguments and input before it imports yubikit.
    const python3 = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], {
      encoding: 'utf8',
    }).trim();
    const runner = helperRunner({ TINNOX_YKMAN_PYTHON: python3, PATH: '/usr/bin:/bin' });
    await expect(runner(['public'], Buffer.alloc(0))).rejects.toThrow('YubiKey: usage:');
    await expect(runner(['public', '12a'], Buffer.alloc(0))).rejects.toThrow(
      'YubiKey: the serial number must be digits only',
    );
    await expect(runner(['sign', '1', 'AAAA'], Buffer.from('m'))).rejects.toThrow(
      'YubiKey: the expected public key is not the base64 of 32 bytes',
    );
    const key = Buffer.alloc(32, 1).toString('base64');
    await expect(runner(['sign', '1', key], Buffer.alloc(0))).rejects.toThrow(
      'YubiKey: no message to sign on standard input',
    );
    await expect(runner(['sign', '1', key], Buffer.alloc(3046))).rejects.toThrow(
      'YubiKey: the message is over 3045 bytes',
    );
  });
});

describe('[B19.11] the helper asks for a PIN only for the expected key, and tries it once', () => {
  const DRIVER = join(dirname(YUBIKEY_HELPER), 'yubikey-sign.test-support.py');
  const KEY = Buffer.alloc(32, 5).toString('base64');
  const OTHER = Buffer.alloc(32, 6).toString('base64');

  interface Driven {
    readonly answer?: { signature: string };
    readonly refusal?: string;
    readonly events: string[];
  }

  /** The helper's own code, with stand-ins for ykman, yubikit and the terminal. */
  function drive(scenario: Record<string, unknown>): Driven {
    const text = execFileSync('python3', ['-I', '-B', DRIVER, JSON.stringify(scenario)], {
      encoding: 'utf8',
    });
    return JSON.parse(text) as Driven;
  }

  const signing = (extra: Record<string, unknown> = {}) =>
    drive({ argv: ['sign', '1', KEY], key: KEY, message: 'the key set', ...extra });

  it('checks the key, asks for the PIN on the terminal, tries it, asks for a touch, then signs', () => {
    const driven = signing();
    expect(driven.refusal).toBeUndefined();
    expect(driven.answer).toEqual({ signature: Buffer.alloc(64, 7).toString('base64') });
    expect(driven.events).toEqual([
      'open',
      'metadata',
      'ask_pin',
      'verify_pin',
      'terminal: Touch YubiKey 1 now (its light blinks).',
      'sign 11',
      'close',
    ]);
  });

  it.each([
    [
      'another key in slot 9c',
      { key: OTHER },
      'does not hold the expected root key; no PIN was asked',
    ],
    ['a key that is not Ed25519', { keyType: 'ECCP256' }, 'does not hold the expected root key'],
    ['an imported key', { generated: false }, 'is not made on it with the PIN and a touch'],
    ['a key without the PIN every time', { pinPolicy: 'ONCE' }, 'with the PIN and a touch'],
    ['a key without a touch every time', { touchPolicy: 'NEVER' }, 'with the PIN and a touch'],
    ['a PIN that is blocked', { attempts: 0 }, 'is blocked; unblock it with the PUK first'],
  ])('asks for no PIN for %s', (_what, scenario, refusal) => {
    const driven = signing(scenario);
    expect(driven.refusal).toContain(refusal);
    expect(driven.events).not.toContain('ask_pin');
    expect(driven.events).not.toContain('verify_pin');
  });

  it('sends no PIN that is not 6 to 8 characters, so it costs no try', () => {
    for (const typed of ['', '12345', '123456789']) {
      const driven = signing({ typed });
      expect(driven.refusal).toBe(
        'a PIN is 6 to 8 characters; nothing was sent to YubiKey 1, so no try was used',
      );
      expect(driven.events).not.toContain('verify_pin');
    }
  });

  it('tries a wrong PIN once, says how many tries are left, and signs nothing', () => {
    const driven = signing({ typed: '000000' });
    expect(driven.refusal).toBe('wrong PIN for YubiKey 1; 2 tries left before it locks');
    expect(driven.events.filter((event) => event === 'verify_pin')).toHaveLength(1);
    expect(driven.events.some((event) => event.startsWith('sign'))).toBe(false);
  });

  it('says so when no touch came in time, and uses no YubiKey on an NFC reader', () => {
    expect(signing({ touch: false }).refusal).toBe(
      'YubiKey 1 did not sign (status 6982): no touch in time, or it refused; run again',
    );
    const nfc = drive({ argv: ['public', '1'], key: KEY, transport: 'NFC' });
    expect(nfc.refusal).toBe('YubiKey 1 is not on USB; a root signs plugged in, never over NFC');
    expect(nfc.events).toEqual(['open', 'close']);
  });

  // Three Python runs in one synchronous test: above the default 5 s on a loaded runner, and
  // above three of the harness's 10 s deadlines, so a hang is reported by the harness.
  it(
    'asks for the PIN on its terminal with echo off, never on standard input, and gives echo back when stopped',
    { timeout: 60_000 },
    () => {
      const TERMINAL = join(dirname(YUBIKEY_HELPER), 'yubikey-terminal.test-support.py');
      const onTerminal = (action: string) =>
        JSON.parse(
          execFileSync('python3', ['-I', '-B', TERMINAL, action], { encoding: 'utf8' }),
        ) as {
          prompt: boolean;
          echoWhileAsking: boolean;
          echoAfter: boolean;
          exit: number | string;
          shown: string;
        };
      const typed = onTerminal('pin');
      expect(typed).toMatchObject({
        prompt: true,
        echoWhileAsking: false,
        echoAfter: true,
        exit: 0,
      });
      expect(typed.shown).toContain('read 6 characters, the PIN');
      expect(typed.shown).not.toContain('135792');
      for (const signal of ['SIGTERM', 'SIGHUP']) {
        expect(onTerminal(signal)).toMatchObject({
          prompt: true,
          echoWhileAsking: false,
          echoAfter: true,
          exit: 3,
        });
      }
    },
  );

  it('reports the key and how it was made, with no PIN, for public', () => {
    const driven = drive({ argv: ['public', '1'], key: KEY, generated: false });
    expect(driven.answer).toEqual({
      keyType: 'ED25519',
      generated: false,
      pinPolicy: 'ALWAYS',
      touchPolicy: 'ALWAYS',
      publicKey: KEY,
    });
    expect(driven.events).toEqual(['open', 'metadata', 'close']);
  });
});
