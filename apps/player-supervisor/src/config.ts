// The supervisor's configuration, read once from the environment by main.ts and passed down
// (the same rule as apps/api/src/config.ts: no other module reads process.env).
import { isAbsolute, normalize } from 'node:path';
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
}

/**
 * The free space the media files leave on the data partition unless the configuration names
 * another amount: room for the state file, the persistent log and the browser profile.
 */
export const DEFAULT_MEDIA_RESERVE_BYTES = 1024 * 1024 * 1024;

const absoluteDir = z
  .string()
  .min(1)
  .refine((value) => isAbsolute(value) && !value.includes('\0'), 'must be an absolute path')
  .transform((value) => normalize(value));

const EnvSchema = z.object({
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
});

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
  };
}
