// The watchdog's two actions (watchdog.ts): restart the browser, restart the device. Each runs one
// fixed command from the configuration (TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND and
// TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND, config.ts), as an argv with no shell, an empty
// environment and its output buffered up to 64 KiB and never read (a command that writes more is
// killed, as `output`): nothing the page sent, nor anything else known only at
// run time, is ever part of it. On the device they are systemd calls, which step 11 wires.
//
// The only file of the supervisor that starts a process (eslint.config.js, the supervisor's
// import facet). A command that fails, hangs or is slow stops nothing: the watchdog does not wait
// for it, a command still running is killed after `timeoutMs`, and a second ask while one runs is
// refused as `busy` instead of starting another.
import { execFile } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import type { RestartAction } from './watchdog.ts';

/** How long a restart command may run before it is killed. */
export const RESTART_TIMEOUT_MS = 30_000;
/** The output a command may write before it is killed; it is read by nobody. */
const OUTPUT_MAX_BYTES = 64 * 1024;

export type RestartFailureReason = 'busy' | 'exit' | 'signal' | 'timeout' | 'output' | 'spawn';

/** Why a command failed: a short code, and the exit code, the signal or the system's code. */
export class RestartFailure extends Error {
  readonly reason: RestartFailureReason;
  readonly code: string | number | null;

  constructor(reason: RestartFailureReason, code: string | number | null) {
    super(`restart command ${reason}`);
    this.name = 'RestartFailure';
    this.reason = reason;
    this.code = code;
  }
}

interface ExecError {
  readonly code?: unknown;
  readonly killed?: unknown;
  readonly signal?: unknown;
}

function classify(error: ExecError, timedOut: boolean): RestartFailure {
  if (timedOut) return new RestartFailure('timeout', null);
  // Killed for writing more than OUTPUT_MAX_BYTES.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return new RestartFailure('output', null);
  if (typeof error.code === 'number') return new RestartFailure('exit', error.code);
  if (typeof error.signal === 'string') return new RestartFailure('signal', error.signal);
  return new RestartFailure('spawn', typeof error.code === 'string' ? error.code : null);
}

/** An action that runs `argv` (an absolute program and its arguments, checked by config.ts). */
export function commandAction(
  argv: readonly [string, ...string[]],
  timeoutMs: number = RESTART_TIMEOUT_MS,
): RestartAction {
  const [program, ...args] = argv;
  let running = false;
  return () =>
    new Promise<void>((resolve, reject) => {
      if (running) {
        reject(new RestartFailure('busy', null));
        return;
      }
      running = true;
      const started = performance.now();
      try {
        execFile(
          program,
          args,
          {
            shell: false,
            env: {},
            timeout: timeoutMs,
            killSignal: 'SIGKILL',
            maxBuffer: OUTPUT_MAX_BYTES,
            windowsHide: true,
          },
          (error) => {
            running = false;
            if (error === null) {
              resolve();
              return;
            }
            const timedOut =
              error.killed === true &&
              error.signal === 'SIGKILL' &&
              performance.now() - started >= timeoutMs;
            reject(classify(error, timedOut));
          },
        );
      } catch (error) {
        running = false;
        const code =
          error instanceof Error && 'code' in error && typeof error.code === 'string'
            ? error.code
            : null;
        reject(new RestartFailure('spawn', code));
      }
    });
}
