// GET /local/update/status: what the updater does, for the page and for a person on the device
// (docs/linux-player-update-design.md, sections 4 and 7.4; @tinnox/player-state/update-route).
//
// Read-only, with no body, and behind every refusal of guard.ts like every /local/ route, the
// local header included: a page of another origin can neither ask nor read the answer. The answer
// holds codes and numbers only. The download's directory, the file host, the API origin and the
// token are never in it, and a reason that is not a short code is answered as `other`.
//
// The page builds the heartbeat's version string from `release.sequence` and `last` (device
// build, apps/player-web/src/platform/device-platform.ts). `last` is read from the selection at
// every request, because the launcher writes it while this supervisor runs (a verdict). A
// selection that cannot be read answers 503, not a status without `last`: the page keeps the
// string it has, where an answer with no result would drop the result's letter.
import {
  STATUS_CODE,
  STATUS_ZONE,
  UPDATE_STATUS_PATH,
  UpdateStatusResponseSchema,
  type DOWNLOAD_PHASES,
  type DOWNLOAD_RESULTS,
  type LastResultCode,
  type SCHEDULE_STATES,
  type UpdaterMode,
  type UpdateStatusResponse,
} from '@tinnox/player-state/update-route';
import type { LocalResponse, LocalRoute } from './routes.ts';
import type {
  DownloadPhase,
  DownloadStatus,
  UpdateResultCode,
  WaitingRelease,
} from './update/download.ts';
import type { ScheduleStatus } from './update/schedule.ts';
import type { LastResult, ResultCode } from './update/selection.ts';

// Each of the supervisor's codes is one the shared schema takes: a new code fails to compile here.
// The other direction is held by update-status.test.ts.
const lastResultOf = (result: ResultCode): LastResultCode => result;
const downloadPhaseOf = (phase: DownloadPhase): (typeof DOWNLOAD_PHASES)[number] => phase;
const downloadResultOf = (result: UpdateResultCode): (typeof DOWNLOAD_RESULTS)[number] => result;
const scheduleStateOf = (state: ScheduleStatus['state']): (typeof SCHEDULE_STATES)[number] => state;

/** What the downloader and the schedule of this run say; each null while it does not run. */
export interface UpdateProgress {
  readonly download: DownloadStatus | null;
  readonly waiting: WaitingRelease | null;
  readonly schedule: ScheduleStatus | null;
}

export interface UpdateStatusSource {
  readonly updater: UpdaterMode;
  /** The running release as the launcher named it, and the version of its manifest. */
  readonly release: { readonly sequence: number | null; readonly version: string | null };
  /** The launcher's last result; null when there is none. Rejects when it cannot be read. */
  readLast(): Promise<LastResult | null>;
  progress(): UpdateProgress | null;
}

/** The answer while the selection cannot be read. */
const SELECTION_UNREADABLE: LocalResponse = {
  status: 503,
  json: { error: 'selection_unreadable' },
};

/** A code as it was, or `other` when it is not a short code. */
const codeOf = (value: string): string => (STATUS_CODE.test(value) ? value : 'other');

/** The answer, from what the updater holds now. */
export function buildUpdateStatus(
  source: Pick<UpdateStatusSource, 'updater' | 'release'>,
  last: LastResult | null,
  progress: UpdateProgress | null,
): UpdateStatusResponse {
  const download = progress?.download ?? null;
  const waiting = progress?.waiting ?? null;
  const schedule = progress?.schedule ?? null;
  return {
    updater: source.updater,
    release: { sequence: source.release.sequence, version: source.release.version },
    last: last === null ? null : { result: lastResultOf(last.result), sequence: last.sequence },
    download:
      download === null
        ? null
        : {
            phase: downloadPhaseOf(download.phase),
            sequence: download.target?.sequence ?? null,
            last:
              download.last === null
                ? null
                : {
                    result: downloadResultOf(download.last.result),
                    sequence: download.last.sequence,
                    reason: codeOf(download.last.reason),
                  },
          },
    waiting: waiting === null ? null : { sequence: waiting.key.sequence, repair: waiting.repair },
    schedule:
      schedule === null
        ? null
        : {
            state: scheduleStateOf(schedule.state),
            zone: schedule.zone !== null && STATUS_ZONE.test(schedule.zone) ? schedule.zone : null,
            window: schedule.window,
          },
  };
}

/**
 * The route. The answer is checked against the shared schema before it is sent: one that does
 * not fit is a fault of this code, answered 500 by the server and logged as `route_failed`.
 */
export function updateStatusRoute(source: UpdateStatusSource): LocalRoute {
  return {
    method: 'GET',
    path: UPDATE_STATUS_PATH,
    name: 'update_status',
    body: { kind: 'none' },
    handle: async () => {
      let last: LastResult | null;
      try {
        last = await source.readLast();
      } catch {
        return SELECTION_UNREADABLE;
      }
      const json = UpdateStatusResponseSchema.parse(
        buildUpdateStatus(source, last, source.progress()),
      );
      return { status: 200, json };
    },
  };
}
