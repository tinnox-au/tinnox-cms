// The files between the supervisor and root's web-window service (root-files.ts): their bytes,
// which build step 5's shell reads and writes, and the rule that the supervisor believes the
// window's state only from a file root owns.
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeWebLease,
  encodeWebRequest,
  parseWebState,
  readWebState,
  WEB_LEASE_FILE,
  WEB_REQUEST_FILE,
  WebRequestFiles,
} from './root-files.ts';

const ME = userInfo().uid;
const ADDRESS = 'https://pages.example.com/board?site=1&key=s3cret';

const dirs: string[] = [];
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'web-root-files-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('the request and the lease, as root reads them', () => {
  it('writes a request as six fixed lines, whatever the action', () => {
    expect(
      encodeWebRequest(7, { action: 'prepare', ticket: 4242, pageWidthPx: 1920, url: ADDRESS }),
    ).toBe(
      `tinnox-web-request 1\nseq 7\naction prepare\nticket 4242\nwidth 1920\nurl ${ADDRESS}\n`,
    );
    expect(encodeWebRequest(8, { action: 'show', ticket: 4242 })).toBe(
      'tinnox-web-request 1\nseq 8\naction show\nticket 4242\nwidth 0\nurl -\n',
    );
    expect(encodeWebRequest(9, { action: 'stop' })).toBe(
      'tinnox-web-request 1\nseq 9\naction stop\nticket 0\nwidth 0\nurl -\n',
    );
  });

  it('refuses an address that would break the file into other lines', () => {
    for (const url of ['https://a.example.com/\nwidth 1', 'https://a.example.com/ x', '', 'é']) {
      expect(() =>
        encodeWebRequest(1, { action: 'prepare', ticket: 1, pageWidthPx: 320, url }),
      ).toThrow('not one ASCII line');
    }
  });

  it('writes a lease as four fixed lines', () => {
    expect(encodeWebLease({ ticket: 4242, phase: 'shown', beat: 3 })).toBe(
      'tinnox-web-lease 1\nticket 4242\nphase shown\nbeat 3\n',
    );
  });

  it('keeps the newest request and the lease in a directory of its own, replaced whole', async () => {
    const dir = join(await scratch(), 'web');
    let triggers = 0;
    const files = new WebRequestFiles({
      dir,
      trigger: () => {
        triggers += 1;
        return Promise.resolve();
      },
      onTriggerFailed: () => undefined,
    });
    await files.lease({ ticket: 5, phase: 'prepared', beat: 1 });
    await files.submit({ action: 'prepare', ticket: 5, pageWidthPx: 1280, url: ADDRESS });
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(dir, WEB_REQUEST_FILE))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(dir, WEB_REQUEST_FILE), 'utf8')).toBe(
      `tinnox-web-request 1\nseq 1\naction prepare\nticket 5\nwidth 1280\nurl ${ADDRESS}\n`,
    );
    expect(await readFile(join(dir, WEB_LEASE_FILE), 'utf8')).toContain('phase prepared');

    await files.submit({ action: 'stop' });
    await files.lease(null);
    expect(await readFile(join(dir, WEB_REQUEST_FILE), 'utf8')).toContain('seq 2\naction stop');
    await expect(stat(join(dir, WEB_LEASE_FILE))).rejects.toMatchObject({ code: 'ENOENT' });
    await files.settled();
    expect(triggers).toBe(2);
  });

  it('tells root again when a request was written while the command still ran', async () => {
    const dir = await scratch();
    const running: (() => void)[] = [];
    const failures: string[] = [];
    const files = new WebRequestFiles({
      dir,
      trigger: () =>
        new Promise<void>((resolve, reject) => {
          running.push(() => {
            if (running.length === 2)
              reject(Object.assign(new Error('x'), { reason: 'exit', code: 1 }));
            else resolve();
          });
        }),
      onTriggerFailed: (reason, code) => failures.push(`${reason} ${String(code)}`),
    });
    await files.submit({ action: 'show', ticket: 1 });
    await files.submit({ action: 'stop' });
    await files.submit({ action: 'stop' });
    // One command runs; the two requests written meanwhile ask for one more, not two.
    expect(running).toHaveLength(1);
    running[0]?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(running).toHaveLength(2);
    running[1]?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(running).toHaveLength(2);
    // A command that fails is reported by a reason and a code, and stops nothing.
    expect(failures).toEqual(['exit 1']);
  });
});

describe('the state file, as the supervisor reads it', () => {
  it('reads one line: a state and the ticket it is of', () => {
    expect(parseWebState('ready 4398046511105\n')).toEqual({
      state: 'ready',
      ticket: 4398046511105,
    });
    expect(parseWebState('none 0\n')).toEqual({ state: 'none', ticket: 0 });
    for (const text of [
      'ready 12',
      'ready 12\n\n',
      'ready  12\n',
      'READY 12\n',
      'ready 012\n',
      'ready -1\n',
      'ready 12 x\n',
      'ready\n',
      'loading 12\n',
      ' ready 12\n',
      'ready 12\r\n',
      `ready ${'9'.repeat(17)}\n`,
      '',
    ]) {
      expect(parseWebState(text), JSON.stringify(text)).toBeNull();
    }
  });

  async function stateFile(text = 'showing 12\n', mode = 0o644) {
    const dir = join(await scratch(), 'state');
    await mkdir(dir, { mode: 0o755 });
    const path = join(dir, 'state');
    await writeFile(path, text, { mode });
    await chmod(path, mode);
    return { dir, path };
  }

  it('believes a regular file of an allowed owner that nobody else may write', async () => {
    const { path } = await stateFile();
    expect(await readWebState(path, [0, ME])).toEqual({
      ok: true,
      state: { state: 'showing', ticket: 12 },
    });
  });

  it('[B23.4] believes nothing the web browser’s user could have written: another owner, a writable file or directory, a link', async () => {
    const { dir, path } = await stateFile();
    // Not root's: on a device the only allowed owner is root, and this file is the test user's.
    expect(await readWebState(path, [0])).toEqual({ ok: false, fault: 'directory' });

    const writable = await stateFile('showing 12\n', 0o664);
    expect(await readWebState(writable.path, [0, ME])).toEqual({
      ok: false,
      fault: 'owner_or_mode',
    });
    const forAll = await stateFile('showing 12\n', 0o646);
    expect(await readWebState(forAll.path, [0, ME])).toEqual({ ok: false, fault: 'owner_or_mode' });

    // A directory others may write: they could put another file in the state file's place.
    await chmod(dir, 0o777);
    expect(await readWebState(path, [0, ME])).toEqual({ ok: false, fault: 'directory' });
    await chmod(dir, 0o755);

    // A link to a file that says `showing`, in the state file's place.
    const linked = join(dir, 'linked');
    await symlink(path, linked);
    expect(await readWebState(linked, [0, ME])).toEqual({ ok: false, fault: 'not_regular' });
    expect(await readWebState(dir, [0, ME])).toMatchObject({ ok: false });
  });

  it('reads a missing, an oversized or a malformed file as no state', async () => {
    const { dir, path } = await stateFile('ready 12\n');
    expect(await readWebState(join(dir, 'absent'), [ME])).toEqual({ ok: false, fault: 'missing' });
    await writeFile(path, `ready 12\n${' '.repeat(80)}`);
    expect(await readWebState(path, [ME])).toEqual({ ok: false, fault: 'too_large' });
    await writeFile(path, 'ready twelve\n');
    expect(await readWebState(path, [ME])).toEqual({ ok: false, fault: 'malformed' });
  });
});
