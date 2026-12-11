// The updater's status for the device player (docs/linux-player-update-design.md, sections 4 and
// 7.4): GET /local/update/status, read-only, behind every refusal of the supervisor's guard. The
// page reads it for the heartbeat's version string; a person can read it on the device. It holds
// codes and numbers only: never a path, a URL, a host or a token.
//
// Also the release's sequence in the bundle's own page: the release builder
// (scripts/player-release/build.ts) writes it into index.html as a meta element, and the page
// reads it from the document it was loaded as, with no request, and sends it in every alive report
// (alive-route.ts). A request for it could be answered by another release's supervisor after a
// switch, and a passing failure of one could leave a healthy page with no sequence.
//
// Imported as '@tinnox/player-state/update-route', not from the package's root: its schemas are
// built when the module loads, and the browser player, which calls no supervisor, must not carry
// them.
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';

/** GET: the updater's status. The answer is UpdateStatusResponseSchema. */
export const UPDATE_STATUS_PATH = `${LOCAL_PATH_PREFIX}update/status`;

/**
 * The name of the meta element that names the release a bundle's page belongs to:
 * `<meta name="tinnox-release" content="<sequence>">`. Absent from a page that is not a release's
 * (a development build, or today's unit). scripts/player-release/build.ts writes the same name; its
 * test holds the two equal.
 */
export const RELEASE_META_NAME = 'tinnox-release';

/**
 * The highest release sequence: MAX_SEQUENCE of the release format, which this package may not
 * import (apps/player-supervisor/src/update/release.test.ts holds the two equal).
 */
export const RELEASE_SEQUENCE_MAX = 999_999_999_999_999;

const SequenceSchema = z.number().int().min(1).max(RELEASE_SEQUENCE_MAX);

/** The meta element's content: a sequence in decimal, no sign, no leading zero, no space. */
const RELEASE_META_CONTENT = /^[1-9][0-9]{0,14}$/;

/** The sequence a page's meta element names; null when there is none or it is not a sequence. */
export function readReleaseMeta(content: string | null | undefined): number | null {
  if (typeof content !== 'string' || !RELEASE_META_CONTENT.test(content)) return null;
  const parsed = SequenceSchema.safeParse(Number(content));
  return parsed.success ? parsed.data : null;
}

/** A short code, as the updater logs them: never a path or a URL. */
export const STATUS_CODE = /^[a-z0-9_]{1,64}$/;
/** A release's version as its manifest has it (the release format's VERSION). */
export const STATUS_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
/** A time zone's name, as Intl gives it (`Australia/Sydney`). */
export const STATUS_ZONE = /^[A-Za-z0-9_+-]{1,32}(\/[A-Za-z0-9_+-]{1,32}){0,2}$/;
const CLOCK_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/**
 * Whether the updater runs, and why not:
 * - `no_launcher`: the supervisor was started without the launcher (today's unit, `npm start`);
 * - `setting_refused`: a launcher setting is not as the launcher gives it;
 * - `no_file_host`: the release has no file host (no release-config.json): no downloads, but
 *   the trial's judge runs;
 * - `on`: downloads and the schedule run (once this supervisor's own verdict is written, when it
 *   is judged);
 * - `repair`: repair mode, the holding page.
 */
export const UPDATER_MODES = [
  'no_launcher',
  'setting_refused',
  'no_file_host',
  'on',
  'repair',
] as const;
export type UpdaterMode = (typeof UPDATER_MODES)[number];

/** The launcher's results (the selection's `last`; ResultCode of the supervisor's selection.ts). */
export const LAST_RESULTS = [
  'confirmed',
  'failed',
  'cut_off',
  'stopped',
  'inconclusive',
  'environment',
  'demoted',
  'rejected',
] as const;
export type LastResultCode = (typeof LAST_RESULTS)[number];

/** The download's phases (DownloadPhase of the supervisor's download.ts). */
export const DOWNLOAD_PHASES = ['idle', 'working', 'waiting', 'retrying', 'refused'] as const;
/** The download's results (UpdateResultCode of download.ts). */
export const DOWNLOAD_RESULTS = ['staged', 'rejected', 'refused', 'failed'] as const;

/**
 * The reasons of a refused download that are a skip for the image's features (design 17.5): the
 * release needs a feature the device's image lacks (`image_feature`), or its list of needs is
 * malformed (`image_features_invalid`). The page sends a skip in the heartbeat's version string
 * while it stands (17.7); the feature's name is in the device's update.log only, never here. The
 * supervisor's own list is SKIP_REASONS of download.ts (its test holds the two equal).
 */
export const IMAGE_FEATURE_SKIP_REASONS = ['image_feature', 'image_features_invalid'] as const;
export type ImageFeatureSkipReason = (typeof IMAGE_FEATURE_SKIP_REASONS)[number];

/** The schedule's states (HoldReason, `switching` and `not_checked` of schedule.ts). */
export const SCHEDULE_STATES = [
  'zone_not_set',
  'zone_unknown',
  'window_invalid',
  'nothing_waiting',
  'resting',
  'no_trusted_time',
  'pointer_stale',
  'outside_window',
  'nightly_restart',
  'spacing',
  'attempt_reset',
  'switching',
  'not_checked',
] as const;

export const UpdateStatusResponseSchema = z
  .object({
    updater: z.enum(UPDATER_MODES),
    /** The running release; both null when the launcher did not name it. */
    release: z
      .object({
        sequence: SequenceSchema.nullable(),
        version: z.string().regex(STATUS_VERSION).nullable(),
      })
      .strict(),
    /**
     * The launcher's last result, from the selection it wrote: kept until the next result, so
     * the heartbeat's version string carries it with no acknowledgement (design 7.4). Null when
     * there has been none, or the selection cannot be read.
     */
    last: z
      .object({ result: z.enum(LAST_RESULTS), sequence: SequenceSchema })
      .strict()
      .nullable(),
    /** The download of this run; null while it does not run. */
    download: z
      .object({
        phase: z.enum(DOWNLOAD_PHASES),
        /** The release the API names, if any. */
        sequence: SequenceSchema.nullable(),
        last: z
          .object({
            result: z.enum(DOWNLOAD_RESULTS),
            sequence: SequenceSchema.nullable(),
            reason: z.string().regex(STATUS_CODE),
          })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
    /** A staged release that waits for the window; `repair` when it is the current one again. */
    waiting: z.object({ sequence: SequenceSchema, repair: z.boolean() }).strict().nullable(),
    /** Why the device does not switch now; null while the schedule does not run. */
    schedule: z
      .object({
        state: z.enum(SCHEDULE_STATES),
        zone: z.string().regex(STATUS_ZONE).nullable(),
        window: z
          .object({ start: z.string().regex(CLOCK_TIME), end: z.string().regex(CLOCK_TIME) })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type UpdateStatusResponse = z.infer<typeof UpdateStatusResponseSchema>;
