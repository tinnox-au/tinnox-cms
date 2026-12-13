// The supervisor's configuration, read once from the environment by main.ts and passed down
// (the same rule as apps/api/src/config.ts: no other module reads process.env).
import { isAbsolute, join, normalize } from 'node:path';
import { assertWebAddressRules, type WebAddressRules } from '@tinnox/contracts';
import { DEVICE_LOOPBACK_HOST, DEVICE_LOOPBACK_PORT } from '@tinnox/player-state';
import { z } from 'zod';

export interface SupervisorConfig {
  /** Always DEVICE_LOOPBACK_HOST: the configuration cannot name another address. */
  readonly host: typeof DEVICE_LOOPBACK_HOST;
  readonly port: number;
  /** Where the state file and the media files live (steps 7 and 8). */
  readonly dataDir: string;
  /** The built player bundle the supervisor serves. */
  readonly bundleDir: string;
  /** The free space the media files must leave on the data partition, in bytes. */
  readonly mediaReserveBytes: number;
  /** The directory of the persistent log (event-log.ts); `log` in the data directory by default. */
  readonly logDir: string;
  /**
   * The commands the watchdog runs (restart-command.ts), each an absolute program and its
   * arguments; null when not configured, and the watchdog then only logs what it would have done.
   */
  readonly restartBrowserCommand: RestartCommand | null;
  readonly restartDeviceCommand: RestartCommand | null;
  /**
   * The Unix socket of the image's fetcher (src/fetcher/), through which every request of the
   * updater then goes; null on an image without one, where the supervisor asks the network
   * itself (docs/linux-player-update-design.md, section 15).
   */
  readonly fetcherSocket: string | null;
  /** Web pages on screens (CMS-18; src/web/root-files.ts says what the image supplies). */
  readonly web: WebConfig;
}

/** What window mode needs of the image; all three or none. */
export interface WebWindowConfig {
  /** The supervisor's own runtime directory for the request and the lease (mode 0700, in RAM). */
  readonly requestDir: string;
  /** Run after every request is written: on the device it touches the file root's path unit watches. */
  readonly requestCommand: RestartCommand;
  /** Root's state file: read, never written. */
  readonly stateFile: string;
}

export interface WebConfig {
  /** Null on a device whose image gives the supervisor no window mode. */
  readonly window: WebWindowConfig | null;
  /**
   * The rules `prepare`'s address is judged under, besides those every reader applies: TINNOX's
   * own registrable domains, when the image names them, and the reserved `.test` suffix a test
   * build lifts. A field image sets no suffix.
   */
  readonly rules: WebAddressRules;
}

/** An absolute program and its arguments, run with no shell. */
export type RestartCommand = readonly [string, ...string[]];

/** The persistent log's directory inside the data directory unless the configuration names one. */
export const DEFAULT_LOG_DIR_NAME = 'log';

/**
 * The free space the media files leave on the data partition unless the configuration names
 * another amount: room for the state file, the persistent log and, on a device whose browser
 * profile could not go to RAM (infra/player-image/README.md 17.5), that profile.
 */
export const DEFAULT_MEDIA_RESERVE_BYTES = 1024 * 1024 * 1024;

const absoluteDir = z
  .string()
  .min(1)
  .refine((value) => isAbsolute(value) && !value.includes('\0'), 'must be an absolute path')
  .transform((value) => normalize(value));

// A JSON array of strings: an absolute program, then at most 15 arguments, none empty and none
// with a NUL. A JSON array, not words split on spaces, so that no quoting rule of a shell applies.
const restartCommand = z
  .string()
  .transform((value, context): unknown => {
    try {
      return JSON.parse(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'must be a JSON array of strings' });
      return z.NEVER;
    }
  })
  .pipe(
    z
      .array(
        z
          .string()
          .min(1)
          .max(512)
          .refine((part) => !part.includes('\0'), 'must not hold a NUL'),
        { error: 'must be a JSON array of strings' },
      )
      .min(1)
      .max(16)
      .refine((argv) => isAbsolute(argv[0] ?? ''), 'must start with an absolute program path'),
  )
  .transform((argv) => argv as unknown as RestartCommand);

// A JSON array of at most 8 lower-case domain names.
const ownDomains = z
  .string()
  .transform((value, context): unknown => {
    try {
      return JSON.parse(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'must be a JSON array of domain names' });
      return z.NEVER;
    }
  })
  .pipe(
    z.array(z.string().min(1).max(253), { error: 'must be a JSON array of domain names' }).max(8),
  );

const EnvSchema = z
  .object({
    // Optional, and only ever the loopback address: a supervisor reachable from the network would
    // hand the device token and the media to anyone on it (plan section 2.3).
    TINNOX_SUPERVISOR_HOST: z
      .literal(DEVICE_LOOPBACK_HOST, { error: `must be ${DEVICE_LOOPBACK_HOST} or unset` })
      .optional(),
    TINNOX_SUPERVISOR_PORT: z
      .string()
      .regex(/^[0-9]{1,5}$/, 'must be a port number')
      .transform(Number)
      .refine((port) => port >= 1 && port <= 65_535, 'must be between 1 and 65535')
      .optional(),
    TINNOX_SUPERVISOR_DATA_DIR: absoluteDir,
    TINNOX_SUPERVISOR_BUNDLE_DIR: absoluteDir,
    TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES: z
      .string()
      .regex(/^[0-9]{1,15}$/, 'must be a whole number of bytes')
      .transform(Number)
      .optional(),
    TINNOX_SUPERVISOR_LOG_DIR: absoluteDir.optional(),
    TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: restartCommand.optional(),
    TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND: restartCommand.optional(),
    TINNOX_SUPERVISOR_FETCHER_SOCKET: absoluteDir.optional(),
    TINNOX_SUPERVISOR_WEB_REQUEST_DIR: absoluteDir.optional(),
    TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND: restartCommand.optional(),
    TINNOX_SUPERVISOR_WEB_STATE_FILE: absoluteDir.optional(),
    TINNOX_SUPERVISOR_WEB_OWN_DOMAINS: ownDomains.optional(),
    TINNOX_SUPERVISOR_WEB_TEST_SUFFIX: z.string().min(1).max(253).optional(),
  })
  // Window mode needs all three: a request nobody is told of, or a state nobody can read, would
  // answer the page that the device has a window it can never show.
  .refine(
    (env) => {
      const set = [
        env.TINNOX_SUPERVISOR_WEB_REQUEST_DIR,
        env.TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND,
        env.TINNOX_SUPERVISOR_WEB_STATE_FILE,
      ].filter((value) => value !== undefined).length;
      return set === 0 || set === 3;
    },
    {
      path: ['TINNOX_SUPERVISOR_WEB_REQUEST_DIR'],
      message:
        'needs TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND and TINNOX_SUPERVISOR_WEB_STATE_FILE as well, or none of the three',
    },
  )
  .refine(
    (env) => {
      try {
        assertWebAddressRules({
          ownDomains: env.TINNOX_SUPERVISOR_WEB_OWN_DOMAINS ?? [],
          extraAllowedSuffix: env.TINNOX_SUPERVISOR_WEB_TEST_SUFFIX ?? null,
        });
        return true;
      } catch {
        return false;
      }
    },
    {
      path: ['TINNOX_SUPERVISOR_WEB_OWN_DOMAINS'],
      message:
        'must be lower-case domain names with a dot, and TINNOX_SUPERVISOR_WEB_TEST_SUFFIX a name under .test',
    },
  )
  // The ladder restarts the browser first: with only the device command, three browser restarts
  // that never ran would be counted and the device restarted at the fourth silence.
  .refine(
    (env) =>
      env.TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND === undefined ||
      env.TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND !== undefined,
    {
      path: ['TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND'],
      message: 'needs TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND as well',
    },
  );

/**
 * Validates the supervisor's environment. Throws an error that names each wrong variable and
 * what it must be, never its value.
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): SupervisorConfig {
  const parsed = EnvSchema.safeParse({
    TINNOX_SUPERVISOR_HOST: env['TINNOX_SUPERVISOR_HOST'],
    TINNOX_SUPERVISOR_PORT: env['TINNOX_SUPERVISOR_PORT'],
    TINNOX_SUPERVISOR_DATA_DIR: env['TINNOX_SUPERVISOR_DATA_DIR'],
    TINNOX_SUPERVISOR_BUNDLE_DIR: env['TINNOX_SUPERVISOR_BUNDLE_DIR'],
    TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES: env['TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES'],
    TINNOX_SUPERVISOR_LOG_DIR: env['TINNOX_SUPERVISOR_LOG_DIR'],
    TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: env['TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND'],
    TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND: env['TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND'],
    TINNOX_SUPERVISOR_FETCHER_SOCKET: env['TINNOX_SUPERVISOR_FETCHER_SOCKET'],
    TINNOX_SUPERVISOR_WEB_REQUEST_DIR: env['TINNOX_SUPERVISOR_WEB_REQUEST_DIR'],
    TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND: env['TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND'],
    TINNOX_SUPERVISOR_WEB_STATE_FILE: env['TINNOX_SUPERVISOR_WEB_STATE_FILE'],
    TINNOX_SUPERVISOR_WEB_OWN_DOMAINS: env['TINNOX_SUPERVISOR_WEB_OWN_DOMAINS'],
    TINNOX_SUPERVISOR_WEB_TEST_SUFFIX: env['TINNOX_SUPERVISOR_WEB_TEST_SUFFIX'],
  });
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'environment'} ${issue.message}`,
    );
    throw new Error(`The supervisor's configuration is not valid: ${problems.join('; ')}`);
  }
  const data = parsed.data;
  return {
    host: DEVICE_LOOPBACK_HOST,
    port: data.TINNOX_SUPERVISOR_PORT ?? DEVICE_LOOPBACK_PORT,
    dataDir: data.TINNOX_SUPERVISOR_DATA_DIR,
    bundleDir: data.TINNOX_SUPERVISOR_BUNDLE_DIR,
    mediaReserveBytes: data.TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES ?? DEFAULT_MEDIA_RESERVE_BYTES,
    logDir:
      data.TINNOX_SUPERVISOR_LOG_DIR ?? join(data.TINNOX_SUPERVISOR_DATA_DIR, DEFAULT_LOG_DIR_NAME),
    restartBrowserCommand: data.TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND ?? null,
    restartDeviceCommand: data.TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND ?? null,
    fetcherSocket: data.TINNOX_SUPERVISOR_FETCHER_SOCKET ?? null,
    web: {
      window:
        data.TINNOX_SUPERVISOR_WEB_REQUEST_DIR !== undefined &&
        data.TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND !== undefined &&
        data.TINNOX_SUPERVISOR_WEB_STATE_FILE !== undefined
          ? {
              requestDir: data.TINNOX_SUPERVISOR_WEB_REQUEST_DIR,
              requestCommand: data.TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND,
              stateFile: data.TINNOX_SUPERVISOR_WEB_STATE_FILE,
            }
          : null,
      rules: {
        ownDomains: data.TINNOX_SUPERVISOR_WEB_OWN_DOMAINS ?? [],
        extraAllowedSuffix: data.TINNOX_SUPERVISOR_WEB_TEST_SUFFIX ?? null,
      },
    },
  };
}
