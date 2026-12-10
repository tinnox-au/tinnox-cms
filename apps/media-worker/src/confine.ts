/**
 * How the worker's parent starts a job's child and ends it (CMS-17,
 * docs/portal-v2/stage-c-documents.md section 5.2). The child is started through
 * tinnox-confine (../confine/confine.c), which confines it before any parser runs; this file
 * holds the one list of what a confined child may read. The parent gives the child its job's
 * file as standard input, takes frames from its standard output (collect.ts), and kills the
 * child's whole process group when the job ends or its time is up. A child that cannot be
 * confined does not run: the helper has no mode that goes on without.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { collectFrames, type CollectJob, type Collected, type PageSink } from './collect.ts';
import type { ChildJob } from './frames.ts';

/** Where the image has the helper (apps/media-worker/Dockerfile). */
export const CONFINE_HELPER = '/usr/local/bin/tinnox-confine';

const SOURCE_DIR = import.meta.dirname;
/** The image's /app: the worker's source, the contract schemas and node_modules. */
const APP_ROOT = join(SOURCE_DIR, '..', '..', '..');
const CHILD_SCRIPT = join(SOURCE_DIR, 'child.ts');

/**
 * Everything a confined child may open besides its job's file, which the helper adds from
 * standard input. Read and execute: the programs and their libraries. Read only: the worker's
 * own source, the fonts' configuration and cache, and the configuration file Node's OpenSSL
 * insists on reading. Nothing is writable; /tmp, /proc, /dev and the job directory are absent.
 */
export const CONFINED_READS: readonly (readonly ['--rx' | '--ro', string])[] = [
  ['--rx', '/usr'],
  ['--rx', '/lib'],
  ['--ro', APP_ROOT],
  ['--ro', '/etc/fonts'],
  ['--ro', '/var/cache/fontconfig'],
  ['--ro', '/etc/ssl/openssl.cnf'],
];

export interface ChildCommand {
  readonly file: string;
  readonly args: readonly string[];
}

/**
 * `program` and its arguments, started confined through the helper at `helper`.
 * `landlockAbi` is the self-test's only: it holds the helper to that Landlock version, to
 * show on a newer kernel that version 1 with the seccomp filter is enough.
 */
export function confined(
  helper: string,
  program: readonly string[],
  landlockAbi: number | null = null,
): ChildCommand {
  const abi = landlockAbi === null ? [] : ['--landlock-abi', String(landlockAbi)];
  return {
    file: helper,
    args: ['--input-fd', '0', ...abi, ...CONFINED_READS.flat(), '--', ...program],
  };
}

/** The job's child as a program: Node on child.ts, with the job as its one argument. */
export function childProgram(job: ChildJob): string[] {
  return [
    process.execPath,
    '--disable-warning=ExperimentalWarning',
    '--max-old-space-size=256',
    CHILD_SCRIPT,
    JSON.stringify(job),
  ];
}

/** Kills the process group a detached child leads. False when there was nothing left to kill. */
export function killGroup(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(-pid, 'SIGKILL');
    return true;
  } catch {
    return false;
  }
}

export interface ChildOutcome {
  /** What the child sent, or that the job's time ran out first. */
  readonly collected: Collected | 'timeout';
  /** For the log only: the child's word about itself decides nothing. */
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stderrBytes: number;
}

interface Running {
  readonly pid: number | undefined;
  readonly stdout: AsyncIterable<Buffer>;
  /** Stops reading and kills the group; resolves once the child itself is gone. */
  end(): Promise<{ exitCode: number | null; signal: string | null; stderrBytes: number }>;
}

/**
 * Starts `command` in a process group of its own, with `inputFd` as its standard input, an
 * empty environment, and pipes for its output. What it writes to standard error is counted
 * and dropped: a parser's messages can quote the file.
 */
function start(
  command: ChildCommand,
  inputFd: number,
  options: { env?: Record<string, string>; extraPipe?: boolean } = {},
): Running {
  const child = spawn(command.file, [...command.args], {
    detached: true,
    stdio: [inputFd, 'pipe', 'pipe', ...(options.extraPipe === true ? (['pipe'] as const) : [])],
    env: options.env ?? {},
    cwd: '/',
  });
  let stderrBytes = 0;
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrBytes += chunk.length;
  });
  const gone = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
    child.once('error', () => resolve({ exitCode: null, signal: null }));
    child.once('exit', (exitCode, signal) => resolve({ exitCode, signal }));
  });
  if (child.stdout === null) throw new Error('the child has no standard output');
  return {
    pid: child.pid,
    stdout: child.stdout,
    end: async () => {
      killGroup(child.pid);
      child.stdout?.destroy();
      child.stderr?.destroy();
      return { ...(await gone), stderrBytes };
    },
  };
}

/**
 * Runs one job's child to its end and returns what it sent. The group is killed whatever
 * happened: when the child finished (a parser can leave a process behind), when it sent
 * something wrong, and when `timeoutMs` passed.
 *
 * RES-124 (docs/security/controls.json): until then the child shares the container's memory,
 * its one CPU and its process limit with this parent and with the jobs that wait, so a parser
 * taken over can slow or starve them for the length of its own timeout. Availability across
 * organisations, never integrity: it can write nowhere and signal nothing outside its group.
 */
export async function runChild(
  command: ChildCommand,
  inputFd: number,
  job: CollectJob,
  sink: PageSink,
  timeoutMs: number,
): Promise<ChildOutcome> {
  const running = start(command, inputFd);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    // Ends the stream collectFrames is reading.
    killGroup(running.pid);
  }, timeoutMs);
  try {
    const collected = await collectFrames(running.stdout, job, sink);
    return { collected: timedOut ? 'timeout' : collected, ...(await running.end()) };
  } catch (error) {
    await running.end();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs a short program of the worker's own (the self-test's probe) and returns what it
 * printed, or null when it printed too much, ran too long or could not start. `leak` hands it
 * an environment variable and an extra open descriptor, which a clean start must remove.
 */
export async function runCaptured(
  command: ChildCommand,
  inputFd: number,
  options: { leak: boolean; timeoutMs: number; capBytes: number },
): Promise<{ stdout: string; exitCode: number | null } | null> {
  const running = start(command, inputFd, {
    ...(options.leak ? { env: { TINNOX_SELFTEST_LEAK: '1' }, extraPipe: true } : {}),
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup(running.pid);
  }, options.timeoutMs);
  const chunks: Buffer[] = [];
  let bytes = 0;
  let tooMuch = false;
  try {
    for await (const chunk of running.stdout) {
      bytes += chunk.length;
      if (bytes > options.capBytes) {
        tooMuch = true;
        break;
      }
      chunks.push(chunk);
    }
  } catch {
    tooMuch = true;
  } finally {
    clearTimeout(timer);
  }
  const { exitCode } = await running.end();
  if (tooMuch || timedOut) return null;
  return { stdout: Buffer.concat(chunks).toString('latin1'), exitCode };
}
