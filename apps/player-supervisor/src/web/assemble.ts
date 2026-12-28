// Builds the supervisor's web window from its configuration and the image's feature list
// (main.ts calls it once, before it listens).
//
// Window mode is on only when all of these hold; otherwise `GET /local/web/status` answers
// `web-window-1: false` and `prepare` answers `window_unavailable`, so the page shows the
// fallback image or a frame and never asks for a window nobody can open:
//   - the image lists `web-window-1` (WEB_IMAGE_FEATURES; read as every feature is, design 17.4);
//   - the supervisor was given its request directory, its command and the state file (config.ts);
//   - it runs under the launcher, whose trust directory names who "root" is for the state file.
// Frame mode is the image's `web-frame-1` alone: the frame is the kiosk browser's, and the
// supervisor only answers that the image has what section 3.5 lists for it. So is touch the image's
// `touch-1` alone (CMS-118): the touches are the kiosk browser's, and the page asks before it takes
// one. And so is sound its `sound-1` alone (CMS-242).
import { chmod, mkdir, realpath, stat } from 'node:fs/promises';
import { sep } from 'node:path';
import {
  SOUND_IMAGE_FEATURE,
  TOUCH_IMAGE_FEATURE,
  WEB_IMAGE_FEATURES,
} from '@tinnox/player-state/web-routes';
import type { AliveTracker } from '../alive.ts';
import type { WebConfig } from '../config.ts';
import type { Log } from '../log.ts';
import {
  readWebState,
  WebRequestFiles,
  type WebStateReading,
  type WebTrigger,
} from './root-files.ts';
import { WebWindow } from './web-window.ts';

const [WINDOW_FEATURE, FRAME_FEATURE] = WEB_IMAGE_FEATURES;

/** The request command only touches a file: it has seconds, not the restart commands' half minute. */
export const WEB_REQUEST_COMMAND_TIMEOUT_MS = 5_000;

/**
 * Makes the action that runs the request command. main.ts gives `commandAction` of
 * restart-command.ts, the one file of the supervisor that starts a process: a fixed argv, no
 * shell, an empty environment, killed after the timeout.
 */
export type WebTriggerOf = (
  command: readonly [string, ...string[]],
  timeoutMs: number,
) => WebTrigger;

const within = (inner: string, outer: string) =>
  inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);

/**
 * Makes the request directory (mode 0700) and refuses one inside the bundle directory, whose
 * files are served to any request, or inside the data directory, which outlasts a restart: the
 * request holds a web page's address.
 */
async function prepareRequestDir(dir: string, keepOut: readonly string[]): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const real = await realpath(dir);
  for (const other of await Promise.all(keepOut.map((path) => realpath(path)))) {
    if (within(real, other) || within(other, real)) {
      throw new Error(
        'TINNOX_SUPERVISOR_WEB_REQUEST_DIR must not be the bundle or the data directory, inside one or around one',
      );
    }
  }
}

export interface WebAssembly {
  readonly config: WebConfig;
  /** The names of the image's feature list (update/image-features.ts). */
  readonly imageFeatures: readonly string[];
  /** The launcher's trust directory; null for a supervisor started without the launcher. */
  readonly trustDir: string | null;
  readonly bundleDir: string;
  readonly dataDir: string;
  readonly alive: AliveTracker;
  readonly elapsed: () => number;
  readonly log: Log;
  readonly triggerOf: WebTriggerOf;
}

export async function assembleWebWindow(parts: WebAssembly): Promise<WebWindow> {
  const { config, log } = parts;
  const listed = (name: string): boolean => parts.imageFeatures.includes(name);
  const window = listed(WINDOW_FEATURE) && parts.trustDir !== null ? config.window : null;
  let requests: WebRequestFiles | null = null;
  let readState: () => Promise<WebStateReading> = () =>
    Promise.resolve({ ok: false, fault: 'missing' });
  if (window !== null && parts.trustDir !== null) {
    await prepareRequestDir(window.requestDir, [parts.bundleDir, parts.dataDir]);
    // Root, and whoever owns the trust directory: root on every image (root-files.ts).
    const owners = [0, (await stat(parts.trustDir)).uid];
    requests = new WebRequestFiles({
      dir: window.requestDir,
      trigger: parts.triggerOf(window.requestCommand, WEB_REQUEST_COMMAND_TIMEOUT_MS),
      onTriggerFailed: (reason, code) => log('web_request_failed', { reason, code }),
    });
    readState = () => readWebState(window.stateFile, owners);
  }
  // A touch image shows no web page (K5 of docs/wayfinding-kiosk-design.md), and its build guard
  // refuses the name beside a web feature. A list that has both all the same takes no touch.
  const touchBesideWeb =
    listed(TOUCH_IMAGE_FEATURE) && (listed(FRAME_FEATURE) || listed(WINDOW_FEATURE));
  const features = {
    window: requests !== null,
    frame: listed(FRAME_FEATURE),
    touch: listed(TOUCH_IMAGE_FEATURE) && !touchBesideWeb,
    sound: listed(SOUND_IMAGE_FEATURE),
  };
  log('web_features', {
    window: features.window,
    frame: features.frame,
    touch: features.touch,
    touchBesideWeb,
    sound: features.sound,
    // The image lists the window and the supervisor was not given what it needs for it.
    windowNotConfigured: listed(WINDOW_FEATURE) && requests === null,
    testSuffix: config.rules.extraAllowedSuffix !== null,
  });
  return new WebWindow({
    features,
    rules: config.rules,
    requests,
    readState,
    elapsed: parts.elapsed,
    aliveAgeMs: () => parts.alive.last()?.ageMs ?? null,
    log,
  });
}
