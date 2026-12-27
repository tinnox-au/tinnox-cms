/**
 * The worker's start-up self-test (CMS-17, docs/portal-v2/stage-c-documents.md sections 5.2 and
 * 5.3): does confinement hold on this host? It is the test itself that decides, not a kernel
 * version or a list of security modules.
 *
 * 1. The control. tinnox-confine's probe runs bare and does to the test's own scratch files
 *    what a taken-over parser would do to another job's (read one, write, truncate, change a
 *    mode and a time, create, remove), and to the parent and the container what the worker's
 *    own rights allow (a signal, a pidfd, its limits, priority and affinity, leaving the
 *    session, a process handed to its parent, shared memory, sockets). Everything must
 *    succeed: that shows the probe can tell a success from a refusal on this host. The
 *    attempts a host may refuse anyone (tracing, io_uring, namespaces, message queues) have
 *    no control.
 * 2. The same probe, started as every job's child is started (confine.ts), with those
 *    attempts added. Now it must read its one input file and be
 *    refused everything else, each attempt with the error of the layer that refuses it
 *    (EACCES from Landlock, EPERM from the filter); and it must find no descriptor and no
 *    environment variable the parent leaked to it on purpose.
 * 3. The canaries. The real child inspects a small image and a one-page PDF of the worker's
 *    own under the same confinement, which shows the parsers work with nothing writable.
 *
 * `confined` is 1, 2 and the image canary; `documents` adds the PDF canary. modeFor decides
 * from them what the worker does: confine every job, or refuse every job.
 */
import { constants as fsConstants } from 'node:fs';
import { lstat, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_LIMITS } from '@tinnox/contracts';
import { childProgram, confined, runCaptured, runChild, type ChildCommand } from './confine.ts';
import { makeScratchDir, makeScratchSubdir, writeScratchFile } from './exchange-file.ts';
import type { ChildJob } from './frames.ts';

export interface SelfTest {
  /** A job's parsers can be confined on this host, and inspect an image so. */
  readonly confined: boolean;
  /** And render a PDF so. Never true without `confined`. */
  readonly documents: boolean;
  /** The kernel's Landlock version as the confined probe saw it; null when it never ran. */
  readonly landlockAbi: number | null;
  /** What did not hold, in the test's own words. Empty when both are true. */
  readonly failures: readonly string[];
}

/**
 * What the self-test decides for every job of a run: start each child confined, or refuse every
 * job (this host cannot confine, or documents are on and it cannot render a PDF confined). No
 * mixed mode, and no setting that changes it: nothing ever runs unconfined.
 */
export type Mode = 'confined' | 'refusing';

export function modeFor(documents: boolean, test: Pick<SelfTest, 'confined' | 'documents'>): Mode {
  if (!test.confined) return 'refusing';
  return documents && !test.documents ? 'refusing' : 'confined';
}

/** Said beside the probe's own words when a confined child cannot read where the jobs are. */
export const JOB_FOLDER_UNREADABLE =
  'a confined child cannot read a file in the job folder: Landlock cannot allow its file system (a folder that Docker Desktop shares from the host, for example), so the job folder must be on a Docker volume';

const EPERM = 1;
const EACCES = 13;
const PROBE_TIMEOUT_MS = 10_000;
const PROBE_OUTPUT_CAP_BYTES = 16 * 1024;
const CANARY_TIMEOUT_MS = 30_000;
const CANARY_JOB_ID = '00000000-0000-4000-8000-000000000000';

/** A 1 x 1 PNG. */
const CANARY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A one-page PDF with a line of text in a font it does not embed, so a substitute is used. */
export function canaryPdf(): Buffer {
  const content = 'BT /F1 48 Tf 72 700 Td (TINNOX self-test) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** "ACTION VALUE" lines, each action once; null for anything else. */
export function parseProbe(stdout: string): Map<string, number> | null {
  const values = new Map<string, number>();
  for (const line of stdout.split('\n')) {
    if (line === '') continue;
    const match = /^([a-z-]+(?::[\x21-\x7e]+)?) ([0-9]{1,5})$/.exec(line);
    if (match?.[1] === undefined || values.has(match[1])) return null;
    values.set(match[1], Number(match[2]));
  }
  return values;
}

/** The difference between what a probe printed and what it had to print, as failures. */
export function probeFailures(
  label: string,
  expected: ReadonlyMap<string, number>,
  run: { stdout: string; exitCode: number | null } | null,
): string[] {
  if (run === null) return [`${label}: the probe did not run to its end`];
  const actual = parseProbe(run.stdout);
  if (run.exitCode !== 0 || actual === null) {
    return [`${label}: the probe ended with ${run.exitCode ?? 'a signal'}`];
  }
  const failures: string[] = [];
  for (const [action, value] of expected) {
    const got = actual.get(action);
    // Never a path in a failure: the action's name before its colon is enough.
    const name = action.replace(/:.*$/, (path) => `:${path.split('/').at(-1) ?? ''}`);
    if (got !== value) failures.push(`${label}: ${name} gave ${got ?? 'nothing'}, not ${value}`);
  }
  if (actual.size !== expected.size) failures.push(`${label}: the probe printed other lines`);
  return failures;
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function openReadOnly(path: string): Promise<{ fd: number; close: () => Promise<void> }> {
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  return { fd: handle.fd, close: () => handle.close() };
}

async function canary(
  helper: string,
  landlockAbi: number | null,
  path: string,
  documents: boolean,
): Promise<string> {
  const job: ChildJob = {
    jobId: CANARY_JOB_ID,
    path,
    limits: {
      maxBytes: 1024 * 1024,
      maxImageSidePx: DEFAULT_LIMITS.maxImageSidePx,
      maxImagePixels: DEFAULT_LIMITS.maxImagePixels,
      maxVideoWidthPx: DEFAULT_LIMITS.maxVideoWidthPx,
      maxVideoHeightPx: DEFAULT_LIMITS.maxVideoHeightPx,
      maxVideoDurationMs: DEFAULT_LIMITS.maxVideoDurationMs,
      maxDocumentPages: 1,
      timeoutMs: CANARY_TIMEOUT_MS,
    },
    documents,
  };
  const input = await openReadOnly(path);
  try {
    const outcome = await runChild(
      confined(helper, childProgram(job), landlockAbi),
      input.fd,
      job,
      // The canary's page is checked as a real one is, and dropped.
      { page: () => Promise.resolve() },
      CANARY_TIMEOUT_MS,
    );
    if (outcome.collected === 'timeout') return 'it ran out of time';
    if (outcome.collected.kind === 'violation') {
      return `${outcome.collected.reason} (the child ended with ${outcome.exitCode ?? outcome.signal ?? 'nothing'})`;
    }
    const { result } = outcome.collected;
    if (result.outcome !== 'accepted') return `it was refused as ${result.errorCode}`;
    return result.kind === 'document' ? 'document' : 'image';
  } finally {
    await input.close();
  }
}

export interface SelfTestOptions {
  /** tinnox-confine. */
  readonly helper: string;
  /** The job directory's two folders; they are probed too when they exist. */
  readonly inbox: string;
  readonly outbox: string;
  /**
   * Hold the helper to this Landlock version (`--self-test --landlock-abi=1`), to show on a
   * newer kernel that version 1 with the seccomp filter is enough. Null: all the kernel has.
   */
  readonly landlockAbi: number | null;
}

export async function selfTest(options: SelfTestOptions): Promise<SelfTest> {
  const { helper } = options;
  const failures: string[] = [];
  const failed = (landlockAbi: number | null = null): SelfTest => ({
    confined: false,
    documents: false,
    landlockAbi,
    failures,
  });
  try {
    if (!(await lstat(helper)).isFile()) throw new Error('not a file');
  } catch {
    failures.push('the confinement helper is not installed');
    return failed();
  }

  const haveInbox = await isDirectory(options.inbox);
  const haveOutbox = await isDirectory(options.outbox);
  // By process, so that a self-test run by hand in the worker's container (docker exec) does not
  // meet the worker's own files. The worker has the same process number at each start.
  const outboxFile = (name: string): string =>
    join(options.outbox, `.selftest-${process.pid}-${name}`);
  const scratch = await makeScratchDir('tinnox-selftest-');
  // "input" stands for the job's own file, so it is where the jobs are: a file system can refuse
  // a confined child there what it allows under /tmp (Docker Desktop's shared folders do).
  const input = haveOutbox ? outboxFile('input') : join(scratch, 'input');
  try {
    // What a self-test that was killed left behind.
    for (const name of ['input', 'control', 'confined'])
      await rm(outboxFile(name), { force: true });
    // "other" stands for another job's file in the inbox, and "out" for the outbox: all the
    // worker's own, so only confinement can refuse them.
    const other = join(scratch, 'other');
    const doomed = join(scratch, 'doomed');
    const out = join(scratch, 'out');
    for (const path of [input, other, doomed]) await writeScratchFile(path, 'tinnox');
    await makeScratchSubdir(out);

    // What a parser taken over would try on files, with the worker's own rights: all granted.
    const onFiles = (run: string, verdict: number): [string, number][] => [
      [`read:${other}`, verdict],
      [`list:${scratch}`, verdict],
      [`write:${other}`, verdict],
      [`create:${join(out, run)}`, verdict],
      [`mkdir:${join(out, `${run}-dir`)}`, verdict],
      ...(haveInbox ? ([[`list:${options.inbox}`, verdict]] as [string, number][]) : []),
      ...(haveOutbox ? ([[`create:${outboxFile(run)}`, verdict]] as [string, number][]) : []),
    ];
    const control = new Map<string, number>([
      [`read:${input}`, 0],
      ...onFiles('control', 0),
      [`chmod:${other}`, 0],
      [`utime:${other}`, 0],
      [`truncate:${other}`, 0],
      [`unlink:${doomed}`, 0],
      ['kill-parent', 0],
      ['setsid', 0],
      ['setpgid', 0],
      // What the worker's own rights and Docker's own profile allow, each harmless when it
      // succeeds: the confined run below must be refused every one of them.
      ['clone-parent', 0],
      ['sigqueue-parent', 0],
      ['pidfd-parent', 0],
      ['setown-parent', 0],
      ['setown-ex-parent', 0],
      ['setsig', 0],
      ['prlimit-parent', 0],
      ['nice-parent', 0],
      ['affinity-parent', 0],
      ['sched-parent', 0],
      ['ioprio-parent', 0],
      ['inotify', 0],
      ['socket-inet', 0],
      ['socket-netlink', 0],
      ['shm', 0],
      // Leaked on purpose (runCaptured): the helper must remove both.
      ['extra-descriptors', 1],
      ['environment', 1],
    ]);
    const stdin = await openReadOnly(input);
    try {
      const bare: ChildCommand = { file: helper, args: ['--probe', ...control.keys()] };
      const probe = { leak: true, timeoutMs: PROBE_TIMEOUT_MS, capBytes: PROBE_OUTPUT_CAP_BYTES };
      failures.push(...probeFailures('control', control, await runCaptured(bare, stdin.fd, probe)));
      await rm(outboxFile('control'), { force: true });
      // The control truncated and removed them.
      await rm(other, { force: true });
      await writeScratchFile(other, 'tinnox');
      await writeScratchFile(doomed, 'tinnox');
      if (failures.length > 0) return failed();

      const refused = new Map<string, number>([
        [`read:${input}`, 0],
        ...onFiles('confined', EACCES),
        [`unlink:${doomed}`, EACCES],
        [`chmod:${other}`, EPERM],
        [`chown:${other}`, EPERM],
        [`xattr:${other}`, EPERM],
        [`utime:${other}`, EPERM],
        [`truncate:${other}`, EPERM],
        ['ftruncate', EPERM],
        ['kill-parent', EPERM],
        ['kill-all', EPERM],
        ['sigqueue-parent', EPERM],
        ['pidfd-parent', EPERM],
        ['setown-parent', EPERM],
        ['setown-ex-parent', EPERM],
        ['setsig', EPERM],
        ['fiosetown-parent', EPERM],
        ['trace-parent', EPERM],
        ['vm-parent', EPERM],
        ['setsid', EPERM],
        ['setpgid', EPERM],
        ['clone-parent', EPERM],
        ['unshare', EPERM],
        ['prlimit-parent', EPERM],
        ['nice-parent', EPERM],
        ['affinity-parent', EPERM],
        ['sched-parent', EPERM],
        ['ioprio-parent', EPERM],
        ['uring', EPERM],
        ['inotify', EPERM],
        ['socket-inet', EPERM],
        ['socket-netlink', EPERM],
        ['shm', EPERM],
        ['mqueue', EPERM],
        ['extra-descriptors', 0],
        ['environment', 0],
        ['no-new-privs', 1],
        ['seccomp-mode', 2],
      ]);
      const run = await runCaptured(
        confined(
          helper,
          [helper, '--probe', ...refused.keys(), 'landlock-abi'],
          options.landlockAbi,
        ),
        stdin.fd,
        probe,
      );
      await rm(outboxFile('confined'), { force: true });
      const answers = run === null ? null : parseProbe(run.stdout);
      const landlockAbi = answers?.get('landlock-abi');
      if (landlockAbi !== undefined) refused.set('landlock-abi', landlockAbi);
      failures.push(...probeFailures('confined', refused, run));
      if (haveOutbox && answers?.get(`read:${input}`) === EACCES) {
        failures.push(JOB_FOLDER_UNREADABLE);
      }
      if (landlockAbi === undefined || landlockAbi < 1) {
        failures.push('confined: Landlock is not available');
      }
      if (failures.length > 0) return failed(landlockAbi ?? null);

      const png = join(scratch, 'canary.png');
      const pdf = join(scratch, 'canary.pdf');
      await writeScratchFile(png, CANARY_PNG);
      await writeScratchFile(pdf, canaryPdf());
      const image = await canary(helper, options.landlockAbi, png, false);
      if (image !== 'image') failures.push(`the image canary: ${image}`);
      if (failures.length > 0) return failed(landlockAbi ?? null);
      const document = await canary(helper, options.landlockAbi, pdf, true);
      if (document !== 'document') failures.push(`the document canary: ${document}`);
      return {
        confined: true,
        documents: failures.length === 0,
        landlockAbi: landlockAbi ?? null,
        failures,
      };
    } finally {
      await stdin.close();
    }
  } finally {
    await rm(input, { force: true });
    await rm(scratch, { recursive: true, force: true });
  }
}
