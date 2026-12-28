import {
  localWallClock,
  withinWorkingHours,
  type DeliveryStatusView,
  type PlayerSoftware,
  type DeliverySummary,
  type Heartbeat,
  type PlayerError,
  type PlayerState,
  type ReportedSound,
  type StagingPhase,
  type WorkingHours,
} from '@tinnox/contracts';

export interface StagingState {
  readonly publicationId: string;
  readonly phase: StagingPhase;
  readonly assetsDone: number;
  readonly assetsTotal: number;
}

/** What the server remembers about a display's player reports (table display_delivery). */
export interface ReportedState {
  /** Registration that produced the stored report. */
  readonly registrationId: string | null;
  readonly lastSeq: number | null;
  readonly downloadedPublicationId: string | null;
  readonly activePublicationId: string | null;
  readonly activeItemIndex: number | null;
  readonly playerState: PlayerState | null;
  readonly staging: StagingState | null;
  readonly errors: readonly PlayerError[];
  /** What a report of version 4 or later says of the player's sound; null for an older version. */
  readonly sound: ReportedSound | null;
  /** Server receive time (ISO 8601 UTC) of the last accepted report. */
  readonly lastHeartbeatAt: string | null;
}

export const EMPTY_REPORTED_STATE: ReportedState = Object.freeze({
  registrationId: null,
  lastSeq: null,
  downloadedPublicationId: null,
  activePublicationId: null,
  activeItemIndex: null,
  playerState: null,
  staging: null,
  errors: Object.freeze<PlayerError[]>([]),
  sound: null,
  lastHeartbeatAt: null,
});

export interface HeartbeatEvent {
  /** Registration authenticated by the device credential, never taken from the body. */
  readonly registrationId: string;
  /** Any version. The fields the reducer stores are those of every version, but for `sound` (4). */
  readonly report: Heartbeat;
  /** Server clock at receipt. */
  readonly receivedAt: Date;
}

export type ReduceResult =
  | { readonly accepted: true; readonly ignoredReason: null; readonly state: ReportedState }
  | {
      readonly accepted: false;
      readonly ignoredReason: 'stale_seq';
      readonly state: ReportedState;
    };

/**
 * Applies a player report to the stored state.
 * - A report whose seq is not greater than the stored seq of the same registration is ignored,
 *   so a delayed or replayed report can never overwrite newer state.
 * - A report from a different registration (a newly paired player) starts a new sequence.
 * The function never mutates its input.
 */
export function reduceHeartbeat(current: ReportedState, event: HeartbeatEvent): ReduceResult {
  const sameRegistration = current.registrationId === event.registrationId;
  if (sameRegistration && current.lastSeq !== null && event.report.seq <= current.lastSeq) {
    return { accepted: false, ignoredReason: 'stale_seq', state: current };
  }
  const r = event.report;
  return {
    accepted: true,
    ignoredReason: null,
    state: {
      registrationId: event.registrationId,
      lastSeq: r.seq,
      downloadedPublicationId: r.downloadedPublicationId,
      activePublicationId: r.activePublicationId,
      activeItemIndex: r.activeItemIndex,
      playerState: r.playerState,
      staging: r.staging === null ? null : { ...r.staging },
      errors: r.errors.map((e) => ({ ...e })),
      sound: 'sound' in r ? r.sound : null,
      lastHeartbeatAt: event.receivedAt.toISOString(),
    },
  };
}

/**
 * Whether `id` is an RFC 9562 version 8 UUID (version nibble 8, variant 10): the form of a holding
 * id (docs/licence-email-phase-design.md section 6.5). A stored publication's id is version 4; the
 * nil id and every other version are not this form.
 */
export function isVersion8Uuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

/**
 * `state` with every mention of an id of `holdingIds` stored as none
 * (docs/licence-email-phase-design.md section 6.5): a holding id is the id of no publication, so
 * nothing stored may name it. The active item index goes with the active id, as the table pairs
 * them; a staging of one is no staging; an error about one is kept without the id.
 */
export function withoutHoldingIds(
  state: ReportedState,
  holdingIds: ReadonlySet<string>,
): ReportedState {
  const strip = (id: string | null) => (id !== null && holdingIds.has(id) ? null : id);
  const active = state.activePublicationId !== null && holdingIds.has(state.activePublicationId);
  return {
    ...state,
    downloadedPublicationId: strip(state.downloadedPublicationId),
    activePublicationId: strip(state.activePublicationId),
    activeItemIndex: active ? null : state.activeItemIndex,
    staging:
      state.staging !== null && holdingIds.has(state.staging.publicationId) ? null : state.staging,
    errors: state.errors.map((e) => ({ ...e, publicationId: strip(e.publicationId) })),
  };
}

export interface HeartbeatContext {
  /** Display bound to the device credential. */
  readonly displayId: string;
  /** Returns true when the publication exists and was published to this display. */
  readonly isPublicationOfDisplay: (publicationId: string) => boolean;
}

/**
 * Checks claims in a report that a player could forge. Returns a reason to
 * reject the whole report (HTTP 4xx), or null when it is consistent.
 */
export function heartbeatRejection(report: Heartbeat, context: HeartbeatContext): string | null {
  if (report.displayId !== context.displayId) {
    return 'report names a display other than the one this credential is registered to';
  }
  const named = new Set<string>();
  if (report.downloadedPublicationId !== null) named.add(report.downloadedPublicationId);
  if (report.activePublicationId !== null) named.add(report.activePublicationId);
  if (report.staging !== null) named.add(report.staging.publicationId);
  for (const error of report.errors) {
    if (error.publicationId !== null) named.add(error.publicationId);
  }
  for (const id of named) {
    if (!context.isPublicationOfDisplay(id)) {
      return 'report names a publication that was not published to this display';
    }
  }
  return null;
}

/**
 * The emergency message a report says the player is drawing (heartbeat version 2 or later), or
 * null: a version 1 report cannot name one. It is the player's claim. The caller stores it only after
 * checking that the message targets the reporting display (`acknowledgedEmergencyId`).
 */
export function claimedEmergencyId(report: Heartbeat): string | null {
  // Lower case, as PostgreSQL writes a uuid: the claim is compared with ids read from it.
  return report.schemaVersion === 1 ? null : (report.emergency?.id.toLowerCase() ?? null);
}

/**
 * Which emergency message is stored as acknowledged with a report
 * (docs/portal-v2/stage-c-emergency.md section 6). An id counts only if the message targets the
 * reporting display; any other id is stored as none, and the report is otherwise accepted and
 * answered as usual. It is never a reason to refuse the report: a refused heartbeat gets no
 * reply, and a player with no reply keeps its message.
 */
export function acknowledgedEmergencyId(
  claimed: string | null,
  targetsDisplay: (emergencyId: string) => boolean,
): string | null {
  return claimed !== null && targetsDisplay(claimed) ? claimed : null;
}

/**
 * True when there is no report or the last one is older than the threshold.
 * A timestamp in the future (clock adjustment) is treated as fresh.
 */
export function isStale(
  lastHeartbeatAt: string | null,
  now: Date,
  staleAfterSeconds: number,
): boolean {
  if (!Number.isFinite(staleAfterSeconds) || staleAfterSeconds <= 0) {
    throw new RangeError('staleAfterSeconds must be positive');
  }
  if (lastHeartbeatAt === null) return true;
  const last = Date.parse(lastHeartbeatAt);
  if (Number.isNaN(last)) return true;
  return now.getTime() - last > staleAfterSeconds * 1000;
}

const STEP_MS = 5 * 60_000;
const SCAN_MS = 14 * 24 * 60 * 60_000;

/** 'HH:mm' (00:00 to 24:00) as milliseconds since local midnight. */
const msOfDay = (hhmm: string): number =>
  (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000;

/**
 * True when a screen silent since `lastReportAt` has passed its offline delay of `minutes`,
 * counting only the time inside its working hours, read in `timeZone`, between the report and
 * `now` (DEC-37 A4). Counting runs across days: midnight and closed days pause it, they do not
 * restart it. A screen off every night therefore does not alert at night, nor at opening time
 * if it reports within the delay. Null hours (always on) and a zone this runtime does not know
 * count every minute (fail open, as the player does). Time is real elapsed time, so a
 * daylight-saving change does not add or remove an hour.
 */
// shortcut: an alert that comes due in the last minute before closing is sent just after closing, because the check runs about once a minute (Michael kept it in round 8, EAX-03); hold such an alert until the next open moment instead if a late e-mail ever matters.
// shortcut: only the last 14 days are scanned (at most 4032 steps, about 10 ms); a delay needing more working hours than that fires at the first open moment after 14 silent days instead; count whole weekly periods if delays ever grow past 48 hours.
export function offlineDue(
  lastReportAt: Date,
  now: Date,
  minutes: number,
  hours: WorkingHours | null,
  timeZone: string,
): boolean {
  const needMs = minutes * 60_000;
  const end = now.getTime();
  // Time inside working hours never exceeds the elapsed time, so most screens stop here.
  if (end - lastReportAt.getTime() < needMs) return false;
  const wallNow = localWallClock(end, timeZone);
  if (hours === null || wallNow === null) return true;
  let insideMs = 0;
  for (let t = Math.max(lastReportAt.getTime(), end - SCAN_MS); t < end;) {
    const next = Math.min(end, (Math.floor(t / STEP_MS) + 1) * STEP_MS);
    // A UTC 5-minute step never crosses local midnight or a daylight-saving change (offsets are
    // whole quarter hours), so the local clock moves linearly inside it: count its exact
    // overlap with that day's hours.
    const wall = localWallClock(t, timeZone);
    const today = wall === null ? null : hours[wall.day];
    if (wall !== null && today) {
      const from = msOfDay(wall.time) + (t % 60_000);
      const overlap =
        Math.min(from + (next - t), msOfDay(today.end)) - Math.max(from, msOfDay(today.start));
      insideMs += Math.max(0, overlap);
    }
    if (insideMs >= needMs) return true;
    t = next;
  }
  // A delay longer than the working hours in 14 days fires at the first open moment after
  // 14 silent days (the e-mail's "has not reported for <delay>" is still true).
  return lastReportAt.getTime() <= end - SCAN_MS && withinWorkingHours(hours, wallNow);
}

export interface StatusViewInput {
  readonly displayId: string;
  /** Currently active (not revoked) registration, or null when unpaired. */
  readonly activeRegistrationId: string | null;
  readonly desired: { readonly publicationId: string; readonly publishedAt: string } | null;
  readonly reported: ReportedState;
  readonly now: Date;
  readonly staleAfterSeconds: number;
  /**
   * Whether the screen is parked now, and when it will be if nothing changes (its organisation's
   * licences and screens in use decide both; docs/licence-parked-screens-design.md sections 3.1
   * and 3.10). Passed through as they are.
   */
  readonly parked: boolean;
  readonly parkedFrom: string | null;
  /**
   * Whether the screen shows the holding screen now, and its hold day (holdOf and holdDayOf;
   * docs/licence-email-phase-design.md sections 6.1 and 6.6), as the caller decided them.
   */
  readonly held: boolean;
  readonly holdFrom: string | null;
  /** The version string of the active registration's newest kept report, or null for none. */
  readonly reportedVersion: string | null;
}

// `player-web/<release>`, and `player-device/<release> r<running>` with an update's result after it
// (apps/player-web/src/platform/device-platform.ts). Sequences have 1 to 15 digits and no leading
// zero, so each is a safe integer.
// Literals, not `new RegExp`: the players bundle this package, and a literal nobody uses drops out.
const BROWSER_VERSION = /^player-web\/((?:0|[1-9][0-9]{0,3})(?:\.(?:0|[1-9][0-9]{0,3})){2})$/;
const DEVICE_VERSION =
  /^player-device\/((?:0|[1-9][0-9]{0,3})(?:\.(?:0|[1-9][0-9]{0,3})){2})(?: r([1-9][0-9]{0,14})(?: [fdxien][1-9][0-9]{0,14})?)?$/;

/** The parts of a reported version string; any string of another form is unknown. */
function playerSoftwareOf(version: string): PlayerSoftware {
  const browser = BROWSER_VERSION.exec(version)?.[1];
  if (browser !== undefined) return { kind: 'browser', version: browser };
  const device = DEVICE_VERSION.exec(version);
  if (device?.[1] === undefined) return { kind: 'unknown' };
  const release = device[2] === undefined ? null : Number(device[2]);
  return { kind: 'device', version: device[1], release };
}

/**
 * Builds the portal's delivery view from stored facts only. Reports that came
 * from a registration that is no longer the active one are not shown as current.
 * A held screen is `held` once it is paired and its player reports (section 6.6): what it
 * shows is ours, so its player's own state, an error included, is not its summary.
 */
export function buildDeliveryStatusView(input: StatusViewInput): DeliveryStatusView {
  const paired = input.activeRegistrationId !== null;
  const reportIsCurrent = paired && input.reported.registrationId === input.activeRegistrationId;
  const reported = reportIsCurrent ? input.reported : EMPTY_REPORTED_STATE;
  const stale = isStale(reported.lastHeartbeatAt, input.now, input.staleAfterSeconds);

  let summary: DeliverySummary;
  if (!paired) summary = 'unpaired';
  else if (reported.lastHeartbeatAt === null)
    summary = input.desired === null ? 'nothing_published' : 'awaiting_player';
  else if (stale) summary = 'stale';
  else if (input.held) summary = 'held';
  else if (input.desired === null) summary = 'nothing_published';
  else if (reported.playerState === 'error') summary = 'error';
  // shortcut: also true for a moment between activation and the first item; a heartbeat v2 state would make it exact.
  else if (
    reported.playerState === 'idle' &&
    reported.activePublicationId === null &&
    reported.downloadedPublicationId === input.desired.publicationId
  )
    summary = 'standing_by';
  else if (
    reported.playerState === 'playing' &&
    reported.activePublicationId === input.desired.publicationId
  )
    summary = 'in_sync';
  else summary = 'updating';

  return {
    displayId: input.displayId,
    paired,
    registrationId: input.activeRegistrationId,
    desired: input.desired === null ? null : { ...input.desired },
    downloaded:
      reported.downloadedPublicationId === null
        ? null
        : { publicationId: reported.downloadedPublicationId },
    active:
      reported.activePublicationId === null || reported.activeItemIndex === null
        ? null
        : { publicationId: reported.activePublicationId, itemIndex: reported.activeItemIndex },
    playerState: reported.playerState,
    staging: reported.staging === null ? null : { ...reported.staging },
    lastHeartbeatAt: reported.lastHeartbeatAt,
    stale,
    staleAfterSeconds: input.staleAfterSeconds,
    errors: reported.errors.map((e) => ({ ...e })),
    summary,
    parked: input.parked,
    parkedFrom: input.parkedFrom,
    holdFrom: input.holdFrom,
    playerSoftware:
      reportIsCurrent && input.reportedVersion !== null
        ? playerSoftwareOf(input.reportedVersion)
        : null,
    reportedSound: reported.sound,
    asOf: input.now.toISOString(),
  };
}
