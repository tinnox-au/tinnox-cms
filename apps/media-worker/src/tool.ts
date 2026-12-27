/**
 * Runs one of the image's parsers (ffprobe, pdfinfo, pdftoppm) from the job's child, through an
 * argument array, never a shell string, with a cap on what it may print.
 *
 * The tool inherits the child's confinement. It is given the child's own standard input (the
 * job's file, read-only) as its own, because the child can open nothing else, /dev/null
 * included. There is no timeout and no kill here: the child may signal only its whole group
 * (the seccomp filter of apps/media-worker/confine/confine.c), and the parent ends that group
 * when the job's time is up, a tool that hangs or prints too much with it.
 */
import { spawn } from 'node:child_process';

export type ToolRun =
  | { readonly kind: 'ok'; readonly stdout: Buffer; readonly stderr: string }
  | { readonly kind: 'failed'; readonly code: number | null; readonly stderr: string }
  /** It printed more than its cap, or could not be started. */
  | { readonly kind: 'unusable' };

const STDERR_CAP_BYTES = 16 * 1024;

export function runTool(
  file: string,
  args: readonly string[],
  stdoutCap: number,
): Promise<ToolRun> {
  return new Promise((resolve) => {
    const tool = spawn(file, args, { stdio: ['inherit', 'pipe', 'pipe'], env: {}, cwd: '/' });
    const out: Buffer[] = [];
    let outBytes = 0;
    let err = '';
    let unusable = false;
    const giveUp = (): void => {
      unusable = true;
      // Stops reading: the tool's next write fails, and the parent's group kill ends it if not.
      tool.stdout.destroy();
      tool.stderr.destroy();
      resolve({ kind: 'unusable' });
    };
    tool.on('error', giveUp);
    tool.stdout.on('data', (chunk: Buffer) => {
      outBytes += chunk.length;
      if (outBytes > stdoutCap) giveUp();
      else out.push(chunk);
    });
    tool.stderr.on('data', (chunk: Buffer) => {
      // Kept only to tell an encrypted PDF from a broken one, and a video codec ffprobe may not
      // open from a damaged file; the rest is dropped.
      if (err.length < STDERR_CAP_BYTES) err += chunk.toString('latin1');
    });
    tool.on('close', (code) => {
      if (unusable) return;
      const stderr = err.slice(0, STDERR_CAP_BYTES);
      if (code === 0) resolve({ kind: 'ok', stdout: Buffer.concat(out), stderr });
      else resolve({ kind: 'failed', code, stderr });
    });
  });
}
