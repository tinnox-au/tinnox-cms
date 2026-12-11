// The parent's handling of a real child process over a real pipe (CMS-17,
// docs/portal-v2/stage-c-documents.md section 5.2): what it sends is collected, and its whole
// process group is killed whatever it did. The children here are small Node programs, started
// plain; the confined start is proven where Landlock exists, in
// tests/integration/media-worker-documents.test.ts.
import { mkdtempSync, openSync, closeSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import type { CollectJob } from './collect.ts';
import { runChild, type ChildCommand } from './confine.ts';

const JOB_ID = '6d0b5f4e-3c1a-4b7e-9a51-0c2d3e4f5a6b';
const job: CollectJob = {
  jobId: JOB_ID,
  documents: true,
  limits: {
    maxBytes: 1_000_000,
    maxImageSidePx: 8192,
    maxImagePixels: 40_000_000,
    maxVideoWidthPx: 3840,
    maxVideoHeightPx: 2160,
    maxVideoDurationMs: 600_000,
    maxDocumentPages: 3,
    timeoutMs: 30_000,
  },
};
const dir = mkdtempSync(join(tmpdir(), 'tinnox-confine-'));
const input = openSync(import.meta.filename, 'r');
afterAll(() => {
  closeSync(input);
  rmSync(dir, { recursive: true, force: true });
});

/** A child's program: `frame(type, payload)` writes one frame, `result(o)` a result frame. */
const PRELUDE = `
const frame = (type, payload = Buffer.alloc(0)) => {
  const header = Buffer.alloc(5); header.write(type); header.writeUInt32BE(payload.length, 1);
  process.stdout.write(Buffer.concat([header, payload]));
};
const result = (o) => frame('R', Buffer.from(JSON.stringify({ result: o, hasAudio: false })));
const image = { schemaVersion: 1, jobId: '${JOB_ID}', outcome: 'accepted', kind: 'image',
  mimeType: 'image/jpeg', width: 4, height: 3, durationMs: null, codec: null };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
// A process the child leaves behind, in its own group; its pid goes to the file named.
const leave = (file) => {
  const other = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  require('node:fs').writeFileSync(file, String(other.pid));
};
`;
const child = (code: string, ...args: string[]): ChildCommand => ({
  file: process.execPath,
  args: ['-e', PRELUDE + code, '--', ...args],
});
const nowhere = { page: () => Promise.resolve() };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function gone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 100 && alive(pid); tries += 1) await sleep(20);
  return !alive(pid);
}
async function pidIn(file: string): Promise<number> {
  for (let tries = 0; tries < 200 && !existsSync(file); tries += 1) await sleep(20);
  return Number(readFileSync(file, 'utf8'));
}

describe('a job’s child over a real pipe', () => {
  it('gives what an honest child sent', async () => {
    const outcome = await runChild(
      child(`frame('T', jpeg); result(image);`),
      input,
      job,
      nowhere,
      10_000,
    );
    expect(outcome.collected).toMatchObject({ kind: 'result', result: { kind: 'image' } });
    expect(outcome.exitCode).toBe(0);
  });

  it('gives the child the job’s file as its standard input, and an empty environment', async () => {
    const outcome = await runChild(
      child(`
        const first = require('node:fs').readFileSync(0, 'utf8').slice(0, 2);
        result({ ...image, width: Object.keys(process.env).filter((k) => k !== '__CF_USER_TEXT_ENCODING').length + 1,
                 height: first === '//' ? 1 : 2 });`),
      input,
      job,
      nowhere,
      10_000,
    );
    // Width 1: no variable but the one macOS adds itself. Height 1: this file's first bytes.
    expect(outcome.collected).toMatchObject({ kind: 'result', result: { width: 1, height: 1 } });
  });

  it('kills the child and what it started when the job’s time is up', async () => {
    const file = join(dir, 'timeout.pid');
    const started = Date.now();
    const outcome = await runChild(
      child(`leave(process.argv.at(-1)); setInterval(() => {}, 1000);`, file),
      input,
      job,
      nowhere,
      1_500,
    );
    expect(outcome.collected).toBe('timeout');
    expect(outcome.signal).toBe('SIGKILL');
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(await gone(await pidIn(file))).toBe(true);
  });

  it('kills what a child left running after its result', async () => {
    const file = join(dir, 'left.pid');
    const outcome = await runChild(
      child(
        `leave(process.argv.at(-1)); result(image); setTimeout(() => process.exit(0), 300);`,
        file,
      ),
      input,
      job,
      nowhere,
      10_000,
    );
    expect(outcome.collected).toMatchObject({ kind: 'result' });
    expect(await gone(await pidIn(file))).toBe(true);
  });

  it('stops a child that floods the pipe, at the first bytes that are not a frame', async () => {
    const started = Date.now();
    const outcome = await runChild(
      child(`const junk = Buffer.alloc(65536, 120);
             const more = () => { while (process.stdout.write(junk)); process.stdout.once('drain', more); };
             more();`),
      input,
      job,
      nowhere,
      20_000,
    );
    expect(outcome.collected).toMatchObject({ kind: 'violation', reason: 'unknown frame type' });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('stops a child that claims a frame over its cap, without reading the frame', async () => {
    const outcome = await runChild(
      child(`const header = Buffer.alloc(5); header.write('P'); header.writeUInt32BE(0x7fffffff, 1);
             process.stdout.write(header); setInterval(() => process.stdout.write(Buffer.alloc(65536)), 1);`),
      input,
      job,
      nowhere,
      20_000,
    );
    expect(outcome.collected).toMatchObject({ kind: 'violation', reason: 'oversize P frame' });
  });

  it('drops what a child writes to standard error, however much', async () => {
    const outcome = await runChild(
      child(`process.stderr.write(Buffer.alloc(4 * 1024 * 1024, 101), () => result(image));`),
      input,
      job,
      nowhere,
      20_000,
    );
    expect(outcome.collected).toMatchObject({ kind: 'result' });
    expect(outcome.stderrBytes).toBe(4 * 1024 * 1024);
  });

  it('reports a child that died without a result', async () => {
    const outcome = await runChild(child(`process.exit(122);`), input, job, nowhere, 10_000);
    expect(outcome.collected).toMatchObject({
      kind: 'violation',
      reason: 'the child ended without a result',
    });
    expect(outcome.exitCode).toBe(122);
  });

  it('reports a program that cannot be started as a child with no result', async () => {
    const outcome = await runChild(
      { file: join(dir, 'no-such-helper'), args: [] },
      input,
      job,
      nowhere,
      10_000,
    );
    expect(outcome.collected).toMatchObject({ kind: 'violation' });
    expect(outcome.exitCode).toBeNull();
  });
});
