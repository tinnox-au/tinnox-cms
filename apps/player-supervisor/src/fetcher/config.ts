// The fetcher's configuration (docs/linux-player-update-design.md, section 15), read once from its
// environment by main.ts. The environment is the image's: the fetcher's systemd unit is on the
// read-only root, and nothing the supervisor can write reaches it. Every value is checked here; a
// wrong one stops the fetcher with a message that names the variable and what it must be, never
// its value.
//
// The settings, all three required:
//   TINNOX_FETCHER_SOCKET       the Unix socket it listens on, /run/tinnox-fetcher/fetcher.sock
//   TINNOX_FETCHER_API_ORIGIN   the device's API origin: the launcher's TINNOX_LAUNCHER_ENVIRONMENT
//   TINNOX_FETCHER_FILE_BASE    the release file host's base URL, the one the factory release
//                               was built with
// These two addresses are every place the fetcher will ever send a request to. They are https; a
// plain http address is taken on loopback only, for the tests.
import { isAbsolute, normalize } from 'node:path';

export interface FetcherConfig {
  readonly socketPath: string;
  /** An origin in the form `new URL().origin` gives: scheme, host, a port that is not the default. */
  readonly apiOrigin: string;
  /** An origin and an optional path of plain segments, with no trailing slash. */
  readonly fileBase: string;
}

export class FetcherConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetcherConfigError';
  }
}

/** A path segment the fetcher sends: letters, digits, `.`, `_` and `-`, never `.` or `..`. */
export const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;

/** A Unix socket's path fits the kernel's 108 bytes, on every system the tests run on too. */
const SOCKET_PATH_MAX = 100;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The URL of `value` when it is https, or http on loopback, with no user; else null. */
function addressOf(value: string): URL | null {
  if (!/^[\x21-\x7e]{1,1024}$/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const scheme =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
  if (!scheme || url.username !== '' || url.password !== '') return null;
  return url.search === '' && url.hash === '' ? url : null;
}

/** True when `value` is exactly an origin: no path, no trailing slash. */
export function isOrigin(value: string): boolean {
  const url = addressOf(value);
  return url !== null && url.origin === value;
}

/** True when `value` is exactly a base: an origin, then plain segments, no trailing slash. */
export function isBase(value: string): boolean {
  const url = addressOf(value);
  if (url === null) return false;
  if (url.origin === value) return true;
  if (!value.startsWith(`${url.origin}/`)) return false;
  return value
    .slice(url.origin.length + 1)
    .split('/')
    .every((segment) => SEGMENT.test(segment));
}

type Env = Readonly<Record<string, string | undefined>>;

/** Reads the fetcher's settings. Throws FetcherConfigError, which names a setting, never a value. */
export function loadFetcherConfig(env: Env): FetcherConfig {
  const take = (name: string, test: (value: string) => boolean, must: string): string => {
    const value = env[name];
    if (value === undefined || !test(value)) throw new FetcherConfigError(`${name} ${must}`);
    return value;
  };
  return {
    socketPath: take(
      'TINNOX_FETCHER_SOCKET',
      (value) =>
        isAbsolute(value) &&
        normalize(value) === value &&
        !value.includes('\0') &&
        Buffer.byteLength(value) <= SOCKET_PATH_MAX,
      `must be an absolute path of at most ${SOCKET_PATH_MAX} bytes`,
    ),
    apiOrigin: take(
      'TINNOX_FETCHER_API_ORIGIN',
      isOrigin,
      'must be an https origin with no path and no trailing slash',
    ),
    fileBase: take(
      'TINNOX_FETCHER_FILE_BASE',
      isBase,
      'must be an https address with no query and no trailing slash',
    ),
  };
}
