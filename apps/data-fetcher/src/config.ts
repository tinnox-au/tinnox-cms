/**
 * The data fetcher's settings (docs/portal-v2/stage-c-outside-data-apps.md sections 5.4 and 6).
 * They come from the process environment, which in a deployment is a settings file of its own
 * that infra/deploy/release.sh writes: never the API's file, and no name the API reads.
 *
 *   WEATHER_API_KEY              the provider's key. Sent to the provider's fixed host and
 *                                nowhere else; never logged, never in an error.
 *   DATA_FETCHER_MUST_NOT_REACH  the places the self-test must find unreachable, as
 *                                "host:port,host:port": the server's own addresses and the
 *                                database. release.sh fills it. Required outside fixture mode.
 *   DATA_FETCHER_EXCHANGE_DIR    where the weather table is written. Default /exchange.
 *   NODE_ENV                     "production" in a deployment: the deploy compose file fixes
 *                                it, so no settings file can change it.
 *
 * And the one test-only setting (threat O27):
 *
 *   DATA_FETCHER_TEST_FIXTURE    "name.test,address,port,certificate-file": fixture mode. The
 *                                weather host becomes that name at that address, which must not
 *                                be public, trusted through that certificate alone; every
 *                                connection goes there; and the must-not-reach probes are not
 *                                made, because a test stack has no server firewall. It is taken
 *                                only when NODE_ENV is exactly "test". Anywhere else, an unset
 *                                NODE_ENV included, the data fetcher refuses to start with it,
 *                                and release.sh refuses a deployment that sets it.
 *
 * There is no other test-only setting, and none that only skips the self-test. An error names a
 * setting and never shows a value.
 *
 * Node, OpenSSL and the resolver read settings of their own from the environment before this
 * code runs. The data fetcher refuses to start with any of them, so a stray line in the settings
 * file cannot switch off the certificate check, add a certificate authority, send requests
 * through a proxy, give the resolver a search list, load other code, or make Node print a
 * request's address, which carries the key (NODE_DEBUG). Refused: every name that begins with
 * NODE_ but NODE_ENV, NODE_VERSION (the base image's) and NODE_OPTIONS, which may only be the
 * image's own value; SSL_CERT_FILE, SSL_CERT_DIR and OPENSSL_CONF; the *_PROXY names;
 * LD_PRELOAD and LD_LIBRARY_PATH; RES_OPTIONS, LOCALDOMAIN and HOSTALIASES.
 */
import type { Fixture, ProbeTarget } from './transport.ts';

export interface Config {
  readonly key: string;
  readonly exchangeDir: string;
  readonly mustNotReach: readonly ProbeTarget[];
  readonly fixture: Fixture | null;
}

export class ConfigError extends Error {}

/** The image's own NODE_OPTIONS (apps/data-fetcher/Dockerfile); the compose file fixes it too. */
export const NODE_OPTIONS = '--max-old-space-size=64';
const REFUSED_NAMES =
  /^(NODE_(?!ENV$|VERSION$|OPTIONS$).*|SSL_CERT_FILE|SSL_CERT_DIR|OPENSSL_CONF|(HTTPS?|ALL|NO)_PROXY|LD_PRELOAD|LD_LIBRARY_PATH|RES_OPTIONS|LOCALDOMAIN|HOSTALIASES)$/i;

function targets(text: string): ProbeTarget[] {
  return text.split(',').map((entry) => {
    const at = entry.lastIndexOf(':');
    const host = entry.slice(0, at);
    const port = Number(entry.slice(at + 1));
    if (
      at < 1 ||
      !/^[a-z0-9.-]+$/.test(host) ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new ConfigError('DATA_FETCHER_MUST_NOT_REACH must be a list of host:port');
    }
    return { host, port };
  });
}

export function readSettings(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: (path: string) => string,
): Config {
  const refused = Object.keys(env).find((name) => REFUSED_NAMES.test(name));
  if (refused !== undefined) {
    throw new ConfigError(`${refused} is set: the data fetcher does not start with it`);
  }
  if (env['NODE_OPTIONS'] !== undefined && env['NODE_OPTIONS'] !== NODE_OPTIONS) {
    throw new ConfigError("NODE_OPTIONS is not the image's own value");
  }
  const key = env['WEATHER_API_KEY'] ?? '';
  if (!/^[A-Za-z0-9]{8,64}$/.test(key)) {
    throw new ConfigError('WEATHER_API_KEY is missing or is not a key of letters and digits');
  }
  const exchangeDir = env['DATA_FETCHER_EXCHANGE_DIR'] ?? '/exchange';
  if (!exchangeDir.startsWith('/')) {
    throw new ConfigError('DATA_FETCHER_EXCHANGE_DIR must be an absolute path');
  }

  let fixture: Fixture | null = null;
  const fixtureText = env['DATA_FETCHER_TEST_FIXTURE'];
  if (fixtureText !== undefined) {
    if (env['NODE_ENV'] !== 'test') {
      throw new ConfigError(
        'DATA_FETCHER_TEST_FIXTURE is set: it is for a test stack only (NODE_ENV=test), never for a deployment',
      );
    }
    const [host, address, port, caFile, ...rest] = fixtureText.split(',');
    if (!host || !address || !port || !caFile || rest.length > 0) {
      throw new ConfigError(
        'DATA_FETCHER_TEST_FIXTURE must be name.test,address,port,certificate-file',
      );
    }
    let ca: string;
    try {
      ca = readTextFile(caFile);
    } catch {
      throw new ConfigError(
        'DATA_FETCHER_TEST_FIXTURE names a certificate file that cannot be read',
      );
    }
    // createTransport refuses a name that does not end in .test and an address that is public.
    fixture = { host, reach: { address, port: Number(port) }, ca };
  }

  const reachText = env['DATA_FETCHER_MUST_NOT_REACH'] ?? '';
  const mustNotReach = reachText === '' ? [] : targets(reachText);
  if (fixture === null && mustNotReach.length === 0) {
    throw new ConfigError(
      'DATA_FETCHER_MUST_NOT_REACH is empty: the self-test needs the places it must not be able to reach',
    );
  }
  return { key, exchangeDir, mustNotReach, fixture };
}
