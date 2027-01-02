// The launcher's choice of release (docs/linux-player-update-design.md, sections 2, 6 and 7): a
// pure function from what the launcher knows to what it does next. It reads no file and starts
// nothing. The launcher (src/launcher/) reads the files, checks the releases with release.ts,
// calls `decide` and carries out what it returns; the files are selection-files.ts, the two notes
// from the supervisor notes.ts.
//
// The launcher calls `decide` once for each event: its own start, the child's end, a verdict, the
// end of the verdict limit, the child passing the demotion window, and its own SIGTERM. A call
// may answer "check this release first" instead of a decision: the launcher checks it (the whole
// tree, release.ts), adds the facts to the map and calls again with the same input. So a release
// is checked only when the decision needs it, and every check is fresh for the event (design
// section 2, step 3). A map holds the facts of one event only.
//
// What a decision holds: the next selection and marks and whether each must be written, what to
// start (or to keep running, or to exit), which release directories to rename to `.trash-*`, the
// events for the log, and what to do if a write fails. The marks are always written before the
// selection, and a selection is not written after a failed marks write.
//
// Nothing here is trusted from the supervisor but the release a note names: a request is checked
// against the release's own verified facts, the marks and the counts; a verdict counts only when
// it names the child the launcher is judging.
//
// Two rules hold over every path (design section 13): no state the device can reach leaves it
// without a release it will start, and no fault of the device marks a good release bad or deletes
// it. So a release is moved to the trash only for damage to its own files or signed manifest; a
// check that fails for the device's reasons (a read, the key set, the requirements) skips it and
// keeps it. The stored-state level never goes down. A demotion that would leave only repair mode
// is held. And an end that was not the release's own exit (a hang, a kill, a start that failed)
// counts toward a demotion but never toward a bad mark.
//
// This file is frozen into the device image with the launcher (design section 11): it imports
// nothing, and every rule in it is one a release cannot change. The rules other frozen files need
// (a release directory's name, the state levels of section 7.3, the directories a selection
// names) are here and nowhere else.

/** The release the image was built with (`/opt/tinnox/factory/`): the last fallback. */
export const FACTORY = 'factory';

/**
 * A release by the name of its directory, `<sequence>-<hash12>`, or FACTORY. A directory name is
 * a hint (design 3.2): a decision compares it with the verified facts of the release.
 */
export type ReleaseId = string;

/** One release, as the selection, the marks and the notes name it. */
export interface ReleaseKey {
  readonly sequence: number;
  /** SHA-256 of line 2 of `release.json`, 64 lower-case hex characters. */
  readonly manifestHash: string;
}

const RELEASE_ID = /^([1-9][0-9]{0,14})-([0-9a-f]{12})$/;

/** The directory name of a release, or FACTORY for null. */
export function releaseId(key: ReleaseKey | null): ReleaseId {
  return key === null ? FACTORY : `${key.sequence}-${key.manifestHash.slice(0, 12)}`;
}

/** The sequence a directory name claims, or null when the name is not a release's. */
export function sequenceOfId(id: string): number | null {
  const match = RELEASE_ID.exec(id);
  return match === null ? null : Number(match[1]);
}

/** True when `id` is FACTORY or has the form of a release directory's name. */
export const isReleaseId = (id: string): boolean => id === FACTORY || sequenceOfId(id) !== null;

export const sameKey = (a: ReleaseKey | null, b: ReleaseKey | null): boolean =>
  a === null || b === null
    ? a === b
    : a.sequence === b.sequence && a.manifestHash === b.manifestHash;

// ---------------------------------------------------------------------------------------------
// The limits a decision reads. The design's values; the process tests shorten the window. The
// launcher's own times (the trial's limits, the hang, the backoff) are not here: keyset.ts and
// src/launcher/config.ts.

export interface Limits {
  /** An end within this of its start counts towards demotion (section 2). */
  readonly demoteWindowMs: number;
  /** Ends in a row, each within the window, that demote the release that ran. */
  readonly endsBeforeDemotion: number;
  /** After this many deferrals a release rests until another target is asked for. */
  readonly deferralsBeforeRest: number;
  /** The demotions, each made of exits alone, that mark a release bad (section 2). */
  readonly demotionsBeforeBad: number;
}

export const LIMITS: Limits = {
  demoteWindowMs: 10 * 60_000,
  endsBeforeDemotion: 3,
  deferralsBeforeRest: 10,
  demotionsBeforeBad: 2,
};

// ---------------------------------------------------------------------------------------------
// The files' contents (their format is selection-files.ts).

/**
 * What the old supervisor recorded before a switch (step S1), for the new supervisor's rule 1
 * and its table of healthy states (section 7.1). The launcher decides nothing on it, so it checks
 * nothing in it: any JSON object is kept as it was given and handed to the trial in the selection.
 * Its fields are the supervisor's own, and the supervisor that reads them checks them; a later
 * supervisor can change them without a new launcher. Its size is held by the request that
 * carries it (notes.ts).
 */
export type Baseline = Readonly<Record<string, unknown>>;

/**
 * How a trial is judged: on every rule of section 7.1, or on rules 1 and 2 only (the trial of the
 * lost-marks case, which has no request and so no baseline from an old supervisor).
 */
export type TrialRules = 'all' | 'state_and_reports';

export interface Trial {
  readonly release: ReleaseKey;
  /** The release that ran when the trial was asked for: previous once the trial is confirmed. */
  readonly from: ReleaseKey | null;
  /** From the release's verified manifest: raises the floor once the trial is confirmed. */
  readonly minSequence: number;
  readonly rules: TrialRules;
  readonly baseline: Baseline | null;
}

/**
 * A trial that clearly failed and was rolled back. It is marked bad only once the restored
 * release has passed rules 1 and 2 in its own healthy window (100 s by design); otherwise it was
 * the device (`environment`), a deferral (section 7.2).
 */
export interface Pending {
  readonly release: ReleaseKey;
  /** `exited`, `killed`, `hung`, `no_verdict`, or the code of a `failed` verdict. */
  readonly reason: string;
}

export interface ReleaseCounts {
  readonly release: ReleaseKey;
  /** Trials that ended without a result about the release (a cut, the network, the device). */
  readonly deferrals: number;
  /** Trials in which the launcher got SIGTERM; each is a deferral too, never a mark. */
  readonly stops: number;
  /**
   * Times the release was demoted for ending again and again, every end its own exit. The
   * second marks it bad (demotionsBeforeBad). Never reset.
   */
  readonly demotions: number;
  /**
   * Times it was demoted when one of the ends counted was not its own exit: a hang, a kill by a
   * signal the launcher did not send, a start that failed. A fault of the device, so it never
   * leads to a bad mark. Never reset.
   */
  readonly deviceDemotions: number;
}

/** The last result, for the supervisor's status and the heartbeat's version string (7.4). */
export type ResultCode =
  | 'confirmed'
  | 'failed'
  | 'cut_off'
  | 'stopped'
  | 'inconclusive'
  | 'environment'
  | 'demoted'
  | 'rejected';

export interface LastResult {
  readonly result: ResultCode;
  readonly sequence: number;
  /**
   * A short code: why a trial failed or a request was refused; DEVICE_FAULT for a demotion that
   * does not count toward a bad mark.
   */
  readonly reason: string | null;
}

/** The reason of a demotion whose ends were not all the release's own exits. */
export const DEVICE_FAULT = 'device_fault';

export interface Selection {
  /** The target: the release to run. Null is the factory release. */
  readonly current: ReleaseKey | null;
  /**
   * The current release failed its check at a start and was moved to the trash. It stays the
   * target, so the supervisor that runs instead fetches it again (design section 2, "Repair").
   */
  readonly currentDamaged: boolean;
  /** The release the current one replaced. Null: the factory release is next. */
  readonly previous: ReleaseKey | null;
  /**
   * The release last demoted for ending again and again (section 2). Its directory is kept and
   * named here: a trial of it at the next window, and the target of a repair (repairTarget).
   */
  readonly demoted: ReleaseKey | null;
  /** A trial in progress. One found at the launcher's start was cut off. */
  readonly trial: Trial | null;
  readonly pending: Pending | null;
  /**
   * The stored-state level: the highest `state.writes` of any release started (section 7.3, as
   * amended). It never goes down, as a release may read records it does not rewrite. Null when
   * unknown.
   */
  readonly level: number | null;
  /**
   * Ends in a row within the demotion window, of the release named. `faults` is how many of
   * them were not the release's own exit (Ending): one is enough to make the demotion they lead
   * to a device-fault demotion.
   */
  readonly ends: {
    readonly release: ReleaseId;
    readonly count: number;
    readonly faults: number;
  } | null;
  readonly counts: readonly ReleaseCounts[];
  readonly last: LastResult | null;
}

export interface ConfirmedMark {
  readonly release: ReleaseKey;
  readonly minSequence: number;
}

/** Values that only grow (design section 2): read as the union over both generations. */
export interface Marks {
  /** No trial below it: the highest `minSequence` of a confirmed release. */
  readonly floor: number;
  readonly confirmed: readonly ConfirmedMark[];
  /** A release whose sequence or manifest hash is here never starts again on this device. */
  readonly bad: readonly ReleaseKey[];
  /**
   * The highest stored-state level ever recorded, as the selection's level: a selection lost
   * with both its generations does not lose it. Null when none was recorded.
   */
  readonly level: number | null;
}

/** The selection of a device that has run nothing but the factory release. */
export const EMPTY_SELECTION: Selection = {
  current: null,
  currentDamaged: false,
  previous: null,
  demoted: null,
  trial: null,
  pending: null,
  level: null,
  ends: null,
  counts: [],
  last: null,
};

export const EMPTY_MARKS: Marks = { floor: 0, confirmed: [], bad: [], level: null };

/** At most this many entries in each list of the marks, and counts in the selection. */
export const MARKS_LIST_MAX = 128;
export const COUNTS_MAX = 16;

// ---------------------------------------------------------------------------------------------
// The notes from the supervisor (their format is notes.ts).

/** Step S1: the supervisor asks for a trial of `release`. */
export interface TrialRequest {
  readonly release: ReleaseKey;
  readonly baseline: Baseline;
}

/** Step S4, and the restored release's own judgement after a rollback. */
export interface Verdict {
  /** The release that judged itself: its key, or FACTORY. */
  readonly release: ReleaseKey | typeof FACTORY;
  readonly result: 'confirmed' | 'failed' | 'inconclusive';
  /** A short code; required for `failed`, null otherwise. */
  readonly reason: string | null;
}

/** A note as the launcher found it. `unreadable` holds a short code, never the content. */
export type NoteRead<T> =
  | { readonly kind: 'none' }
  | { readonly kind: 'unreadable'; readonly reason: string }
  | { readonly kind: 'note'; readonly note: T };

// ---------------------------------------------------------------------------------------------
// The facts of a release, from release.ts.

/** The stored-state level a release writes and the levels it reads (section 7.3). */
export interface StateLevels {
  readonly reads: readonly number[];
  readonly writes: number;
}

/** The fields of a verified manifest that a decision uses. */
export interface ManifestFacts {
  readonly sequence: number;
  readonly manifestHash: string;
  readonly minSequence: number;
  readonly state: StateLevels;
}

/**
 * The result of the whole check (design section 2, step 3) of one release directory:
 *   - `ok`: it may start;
 *   - `damaged`: a signature verified and then its files or its signed manifest were wrong. A
 *     fact about the release itself, so it is moved to the trash;
 *   - `revoked`: the key that signed it is revoked. Refused, and kept until a confirmed release
 *     replaces it; its manifest, when line 2 can be read, judges the state levels of a request;
 *   - `unusable`: it could not be checked now, for a reason of the device (a read that failed,
 *     the key set held, the requirements of this image). Skipped, kept, the selection unchanged;
 *   - `absent`: no directory. Skipped, the selection unchanged.
 * The factory release is unsigned and checked for damage only: its manifest, when line 2 could be
 * read, is given with `damaged` too, and it runs whatever the result.
 */
export type ReleaseFacts =
  | { readonly check: 'ok'; readonly manifest: ManifestFacts }
  | { readonly check: 'damaged'; readonly manifest: ManifestFacts | null }
  | { readonly check: 'revoked'; readonly manifest: ManifestFacts | null }
  | { readonly check: 'unusable' | 'absent' };

// ---------------------------------------------------------------------------------------------
// The events.

/**
 * How the launcher judges the child: not at all; as a trial; or as the release restored after a
 * clear failure, whose own verdict settles the pending mark.
 */
export type Judge =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'trial';
      readonly rules: TrialRules;
      readonly baseline: Baseline | null;
    }
  | { readonly kind: 'restored' };

/** The child the launcher started, as the decision that started it said. */
export interface Child {
  readonly release: ReleaseId;
  readonly judge: Judge;
  /** Started in repair mode (StartPlan). */
  readonly repair: boolean;
}

/**
 * How a child ended on its own account. Only `exited` is the release's own doing. The other
 * three may be the device's (a card that stalls, memory that ran out), so they count toward a
 * demotion, which gives the screen another release, and never toward a bad mark.
 */
export type Ending =
  /** It ran and exited with a code. */
  | { readonly kind: 'exited'; readonly code: number }
  /** A signal the launcher did not send ended it: the kernel's out-of-memory kill, a person. */
  | { readonly kind: 'killed'; readonly signal: string }
  /** No process could be started for it at all. */
  | { readonly kind: 'not_started' }
  /** No answer from `GET /local/health` for the hang time; the launcher killed it. */
  | { readonly kind: 'hung' };

export type LauncherEvent =
  /** The launcher started. It has removed the notes and the `.trash-*` directories. */
  | { readonly kind: 'start' }
  /** The child ended on its own (or hung and was killed). `ranMs` is from its start. */
  | {
      readonly kind: 'ended';
      readonly child: Child;
      readonly ending: Ending;
      readonly ranMs: number;
      readonly request: NoteRead<TrialRequest>;
    }
  /** A verdict note appeared while the child runs. The launcher removes it. */
  | { readonly kind: 'verdict'; readonly child: Child; readonly verdict: NoteRead<Verdict> }
  /** The verdict limit passed for a judged child. */
  | { readonly kind: 'no_verdict'; readonly child: Child }
  /** The child has run for the demotion window. */
  | { readonly kind: 'settled'; readonly child: Child }
  /** The launcher got SIGTERM. */
  | { readonly kind: 'stop'; readonly child: Child | null };

export interface DecideInput {
  /** Null when neither generation could be read. Only `start` reads that case. */
  readonly selection: Selection | null;
  /** Null when neither generation could be read. */
  readonly marks: Marks | null;
  /** The names in `releases/`; any that is not `<sequence>-<hash12>` is ignored. */
  readonly installed: readonly string[];
  /** The facts checked for this event, by release (FACTORY included). */
  readonly facts: ReadonlyMap<ReleaseId, ReleaseFacts>;
  readonly event: LauncherEvent;
  readonly limits?: Limits;
  /**
   * The `minSequence` of the key set in use (release.ts), a floor the roots raise without a
   * release (design 3.3). No trial starts below it or the marks' floor. 0 when none.
   */
  readonly keysetFloor?: number;
}

// ---------------------------------------------------------------------------------------------
// The decision.

export interface StartPlan {
  readonly release: ReleaseId;
  /**
   * Repair mode (design section 2): only the factory release is left and it cannot read the
   * stored level. It must not open the state store.
   */
  readonly repair: boolean;
  readonly judge: Judge;
}

export type Action =
  /** Start `plan`; stop the child first (SIGTERM, then SIGKILL after 10 s) if one runs. */
  | { readonly kind: 'start'; readonly plan: StartPlan }
  /** The child keeps running. */
  | { readonly kind: 'continue' }
  /** Stop the child and exit. */
  | { readonly kind: 'exit' };

export type IfWriteFails =
  /** Carry on with `action`: the files on the disk say what the next start does. */
  | { readonly kind: 'proceed' }
  /** Keep the child running and write again every little while (after a healthy trial). */
  | { readonly kind: 'retry' }
  /** Do this instead, with the files as they were: no trial starts without its selection. */
  | { readonly kind: 'instead'; readonly action: Action };

export type EventCode =
  | 'started'
  | 'fallback'
  | 'repair_mode'
  | 'repaired'
  | 'release_damaged'
  | 'release_skipped'
  | 'release_level_skipped'
  | 'release_bad_skipped'
  | 'selection_lost'
  | 'marks_lost'
  | 'trial_cut_off'
  | 'trial_started'
  | 'request_refused'
  | 'request_unreadable'
  | 'request_ignored'
  | 'trial_confirmed'
  | 'trial_failed'
  | 'trial_inconclusive'
  | 'trial_stopped'
  | 'restored_healthy'
  | 'environment'
  | 'release_marked_bad'
  | 'release_deferred'
  | 'release_resting'
  | 'release_demoted'
  | 'demotion_held'
  | 'ends_counted'
  | 'ends_cleared'
  | 'verdict_ignored'
  | 'verdict_unreadable';

/** One log line: a code and numbers or codes, never a path or a token. */
export interface UpdateEvent {
  readonly code: EventCode;
  readonly sequence?: number;
  readonly reason?: string;
  readonly count?: number;
}

export interface Decision {
  readonly selection: Selection;
  readonly writeSelection: boolean;
  readonly marks: Marks;
  readonly writeMarks: boolean;
  readonly action: Action;
  /** Release directories to rename to `.trash-*` once the child has started. */
  readonly trash: readonly ReleaseId[];
  readonly events: readonly UpdateEvent[];
  readonly ifWriteFails: IfWriteFails;
}

export type DecideStep =
  | { readonly kind: 'check'; readonly release: ReleaseId }
  | { readonly kind: 'decided'; readonly decision: Decision };

// ---------------------------------------------------------------------------------------------
// Small pure helpers, also for the supervisor.

export const isBad = (marks: Marks, key: ReleaseKey): boolean =>
  marks.bad.some((b) => b.sequence === key.sequence || b.manifestHash === key.manifestHash);

export const countsOf = (selection: Selection, key: ReleaseKey): ReleaseCounts =>
  selection.counts.find((c) => sameKey(c.release, key)) ?? {
    release: key,
    deferrals: 0,
    stops: 0,
    demotions: 0,
    deviceDemotions: 0,
  };

/**
 * A release that has used its deferrals: the launcher refuses a trial of it until a request
 * names another release (section 7.2). The supervisor reads this so it does not ask.
 */
export const isResting = (
  selection: Selection,
  key: ReleaseKey,
  limits: Limits = LIMITS,
): boolean => countsOf(selection, key).deferrals >= limits.deferralsBeforeRest;

/**
 * The release a supervisor in repair mode fetches and asks for: the current release, or, when the
 * factory release is current, the one last demoted. Null when there is none.
 */
export const repairTarget = (selection: Selection): ReleaseKey | null =>
  selection.current ?? selection.demoted;

/** The higher of two levels; null is lower than any. */
export const higherLevel = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : Math.max(a, b);

/** True when a release that reads `reads` cannot open state of `level` (section 7.3). */
const cannotRead = (manifest: ManifestFacts | null, level: number | null): boolean =>
  level !== null && (manifest === null || !manifest.state.reads.includes(level));

/**
 * Section 7.3: `next` may replace `current` when each can read what the other writes, so a
 * rollback from `next` to `current` never leaves state that `current` cannot read.
 */
export const statesCompatible = (current: StateLevels, next: StateLevels): boolean =>
  current.reads.includes(next.writes) && next.reads.includes(current.writes);

/**
 * The release directories a selection names, which stay installed: the current release, the
 * previous one, the demoted one, a trial and a release waiting on a restored release's verdict.
 * Not a damaged current release: it stays the target, and its tree is fetched again.
 */
export function namedBy(selection: Selection): Set<ReleaseId> {
  const keys = [
    selection.currentDamaged ? null : selection.current,
    selection.previous,
    selection.demoted,
    selection.trial?.release ?? null,
    selection.pending?.release ?? null,
  ];
  return new Set(keys.filter((key) => key !== null).map((key) => releaseId(key)));
}

const byKey = (a: ReleaseKey, b: ReleaseKey): number =>
  a.sequence - b.sequence ||
  (a.manifestHash < b.manifestHash ? -1 : a.manifestHash > b.manifestHash ? 1 : 0);

/** Keeps the highest `max` entries by sequence. */
const keepHighest = <T>(list: readonly T[], keyOf: (item: T) => ReleaseKey, max: number): T[] =>
  [...list].sort((a, b) => byKey(keyOf(a), keyOf(b))).slice(-max);

/**
 * The union of two marks: the highest floor, the highest level and both lists (design section 2).
 * Each list keeps its highest MARKS_LIST_MAX entries; one dropped below the floor is refused by
 * the floor anyway.
 */
export function mergeMarks(a: Marks, b: Marks): Marks {
  const confirmed = new Map<string, ConfirmedMark>();
  for (const mark of [...a.confirmed, ...b.confirmed]) {
    const id = `${mark.release.sequence}:${mark.release.manifestHash}`;
    const seen = confirmed.get(id);
    confirmed.set(id, {
      release: mark.release,
      minSequence: Math.max(mark.minSequence, seen?.minSequence ?? 0),
    });
  }
  const bad = new Map<string, ReleaseKey>();
  for (const key of [...a.bad, ...b.bad]) bad.set(`${key.sequence}:${key.manifestHash}`, key);
  return {
    floor: Math.max(a.floor, b.floor),
    confirmed: keepHighest([...confirmed.values()], (m) => m.release, MARKS_LIST_MAX),
    bad: keepHighest([...bad.values()], (k) => k, MARKS_LIST_MAX),
    level: higherLevel(a.level, b.level),
  };
}

// ---------------------------------------------------------------------------------------------
// The decision itself.

/** Thrown inside `decide` when it needs the facts of a release that are not in the map yet. */
class NeedFacts extends Error {
  readonly release: ReleaseId;
  constructor(release: ReleaseId) {
    super('the facts of a release are needed');
    this.release = release;
  }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Equal as the files would hold them: a value written again unchanged is not a change. */
const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** One decision being made: the drafts of both files and what has been said so far. */
class Draft {
  readonly input: DecideInput;
  readonly limits: Limits;
  sel: Mutable<Selection>;
  marks: Marks;
  writeSelection = false;
  writeMarks = false;
  readonly trash = new Set<ReleaseId>();
  readonly events: UpdateEvent[] = [];

  constructor(input: DecideInput, selection: Selection, marks: Marks = input.marks ?? EMPTY_MARKS) {
    this.input = input;
    this.limits = input.limits ?? LIMITS;
    this.sel = { ...selection };
    this.marks = marks;
  }

  /** A copy to try a choice on (a demotion, the fallback of a trial) without changing this one. */
  fork(): Draft {
    return new Draft(this.input, this.sel, this.marks);
  }

  facts(id: ReleaseId): ReleaseFacts {
    const facts = this.input.facts.get(id);
    if (facts === undefined) throw new NeedFacts(id);
    return facts;
  }

  /**
   * The verified facts of a release when they match its key; otherwise why it may not run. A
   * directory whose verified manifest is another release counts as damaged.
   */
  verified(key: ReleaseKey): ManifestFacts | Exclude<ReleaseFacts['check'], 'ok'> {
    const facts = this.facts(releaseId(key));
    if (facts.check !== 'ok') return facts.check;
    const { manifest } = facts;
    if (manifest.sequence !== key.sequence || manifest.manifestHash !== key.manifestHash) {
      return 'damaged';
    }
    return manifest;
  }

  log(code: EventCode, fields: Omit<UpdateEvent, 'code'> = {}): void {
    this.events.push({ code, ...fields });
  }

  set<K extends keyof Selection>(field: K, value: Selection[K]): void {
    if (same(this.sel[field], value)) return;
    this.sel[field] = value;
    this.writeSelection = true;
  }

  setMarks(marks: Marks): void {
    if (same(this.marks, marks)) return;
    this.marks = marks;
    this.writeMarks = true;
  }

  /**
   * The level never goes down (section 7.3, as amended): a release may read records a later one
   * wrote and not rewrite them. The marks keep the highest level too, written before the
   * selection, so a lost selection does not lose it.
   */
  raiseLevel(level: number | null): void {
    const next = higherLevel(this.sel.level, level);
    this.set('level', next);
    if (next !== null && higherLevel(this.marks.level, next) !== this.marks.level) {
      this.setMarks({ ...this.marks, level: next });
    }
  }

  setCounts(key: ReleaseKey, change: (counts: ReleaseCounts) => ReleaseCounts): ReleaseCounts {
    const next = change(countsOf(this.sel, key));
    const others = this.sel.counts.filter((c) => !sameKey(c.release, key));
    const zero =
      next.deferrals === 0 &&
      next.stops === 0 &&
      next.demotions === 0 &&
      next.deviceDemotions === 0;
    this.set(
      'counts',
      keepHighest(zero ? others : [...others, next], (c) => c.release, COUNTS_MAX),
    );
    return next;
  }

  deferral(key: ReleaseKey): void {
    const counts = this.setCounts(key, (c) => ({ ...c, deferrals: c.deferrals + 1 }));
    this.log('release_deferred', { sequence: key.sequence, count: counts.deferrals });
    if (counts.deferrals === this.limits.deferralsBeforeRest) {
      this.log('release_resting', { sequence: key.sequence });
    }
  }

  markBad(key: ReleaseKey, reason: string): void {
    this.setMarks(mergeMarks(this.marks, { floor: 0, confirmed: [], bad: [key], level: null }));
    this.trash.add(releaseId(key));
    // Its counts no longer matter: the bad list refuses it for good.
    this.set(
      'counts',
      this.sel.counts.filter((c) => !sameKey(c.release, key)),
    );
    // No role is left to it, so the next selection does not name it and its directory goes.
    if (sameKey(this.sel.demoted, key)) this.set('demoted', null);
    if (sameKey(this.sel.previous, key)) this.set('previous', null);
    this.set('last', { result: 'failed', sequence: key.sequence, reason });
    this.log('release_marked_bad', { sequence: key.sequence, reason });
  }

  /** The floor in force: no trial, no restore and no fallback below it. */
  floor(): number {
    return Math.max(this.marks.floor, this.input.keysetFloor ?? 0);
  }

  /**
   * A release below the floor was withdrawn: it is not kept behind the current one, and its
   * directory goes (CMS-313). Asked wherever the previous release could start or take the place of
   * the current one, and where a confirmation raises the floor.
   */
  dropWithdrawn(floor: number = this.floor()): void {
    const { previous } = this.sel;
    if (previous === null || previous.sequence >= floor) return;
    this.set('previous', null);
    this.trash.add(releaseId(previous));
    this.log('release_skipped', { sequence: previous.sequence, reason: 'below_floor' });
  }

  /** The release behind the current one takes its place, unless it was withdrawn. */
  promotePrevious(floor: number = this.floor()): void {
    this.dropWithdrawn(floor);
    this.set('current', this.sel.previous);
    this.set('currentDamaged', false);
    this.set('previous', null);
  }

  decision(action: Action, ifWriteFails: IfWriteFails = { kind: 'proceed' }): Decision {
    const selection: Selection = { ...this.sel };
    // A directory the next selection still names is never trashed, nor the factory release.
    const named = namedBy(selection);
    const trash = [...this.trash].filter((id) => id !== FACTORY && !named.has(id));
    return {
      selection,
      writeSelection: this.writeSelection,
      marks: this.marks,
      writeMarks: this.writeMarks,
      action,
      trash,
      events: this.events,
      ifWriteFails,
    };
  }
}

const NO_JUDGE: Judge = { kind: 'none' };

/**
 * The start of the release the selection names, with the fallbacks of design section 2, step 4:
 * the current release, the previous one, then the factory release, which runs whatever its check
 * says. A release that is bad, fails its check or cannot read the recorded level is skipped. Only
 * a damaged one and a withdrawn one change the selection and go to the trash: a damaged current
 * release stays the target (`currentDamaged`), a damaged previous one is dropped, and so is a
 * previous one below the floor (CMS-313). The current release may be below the floor of the key set
 * alone: it runs until another is confirmed. A revoked, unusable or absent one is skipped and kept.
 * The level is raised to that of the release started.
 */
function chooseStart(draft: Draft, judge: Judge): StartPlan {
  draft.dropWithdrawn();
  const roles: Array<'current' | 'previous'> = ['current', 'previous'];
  for (const role of roles) {
    const key = draft.sel[role];
    if (key === null) continue;
    const id = releaseId(key);
    if (isBad(draft.marks, key)) {
      draft.log('release_bad_skipped', { sequence: key.sequence });
      continue;
    }
    const facts = draft.verified(key);
    if (facts === 'damaged') {
      draft.log('release_damaged', { sequence: key.sequence, reason: facts });
      draft.trash.add(id);
      if (role === 'current') draft.set('currentDamaged', true);
      else draft.set('previous', null);
      continue;
    }
    if (typeof facts === 'string') {
      // The device's trouble, or a key revoked: not the release's damage. Kept as it is.
      draft.log('release_skipped', { sequence: key.sequence, reason: facts });
      continue;
    }
    const level = draft.sel.level;
    if (cannotRead(facts, level)) {
      draft.log('release_level_skipped', { sequence: key.sequence, count: level ?? 0 });
      continue;
    }
    if (role === 'current' && draft.sel.currentDamaged) {
      draft.set('currentDamaged', false);
      draft.log('repaired', { sequence: key.sequence });
    }
    draft.raiseLevel(facts.state.writes);
    draft.log(role === 'current' ? 'started' : 'fallback', { sequence: key.sequence });
    return { release: id, repair: false, judge };
  }
  return startFactory(draft, judge);
}

const factoryManifest = (facts: ReleaseFacts): ManifestFacts | null =>
  facts.check === 'ok' || facts.check === 'damaged' ? facts.manifest : null;

/**
 * The factory release's start when nothing else may run: repair mode (no state store, no judge)
 * when it cannot read `level`. For the launcher's own fallback, when an event could not be
 * carried out and nothing is written (launcher.ts).
 */
export function factoryFallback(facts: ReleaseFacts, level: number | null): StartPlan {
  return cannotRead(factoryManifest(facts), level)
    ? { release: FACTORY, repair: true, judge: NO_JUDGE }
    : { release: FACTORY, repair: false, judge: NO_JUDGE };
}

function startFactory(draft: Draft, judge: Judge): StartPlan {
  const facts = draft.facts(FACTORY);
  const manifest = factoryManifest(facts);
  if (facts.check !== 'ok') draft.log('release_damaged', { reason: `factory_${facts.check}` });
  const level = draft.sel.level;
  if (cannotRead(manifest, level)) {
    // Nothing after it, and it cannot read what is stored: it must not open the state store.
    draft.log('repair_mode', { count: level ?? 0 });
    return { release: FACTORY, repair: true, judge: NO_JUDGE };
  }
  if (manifest !== null) draft.raiseLevel(manifest.state.writes);
  draft.log(draft.sel.current === null ? 'started' : 'fallback', { reason: FACTORY });
  return { release: FACTORY, repair: false, judge };
}

/** The judge for a release started while a failed trial waits for its own verdict. */
const restoredJudge = (draft: Draft): Judge =>
  draft.sel.pending === null ? NO_JUDGE : { kind: 'restored' };

const startAction = (plan: StartPlan): Action => ({ kind: 'start', plan });

/** With the restored judge, unless repair mode (which judges nothing) was chosen. */
function startCurrent(draft: Draft): Action {
  return startAction(chooseStart(draft, restoredJudge(draft)));
}

// --- the launcher's start (design section 2, steps 1 to 4; section 6's power-cut table) --------

function onStart(input: DecideInput): Decision {
  const { selection, marks } = input;
  const current = selection?.current ?? null;
  // The marks are written first, and every release that became the current one was at their floor or
  // above. So a selection with one below it is older than the marks: a cut came between the two
  // writes of a confirmation, or the newer generation is lost. It says no more than a lost one.
  if (selection === null || (current !== null && current.sequence < (marks?.floor ?? 0))) {
    return onLostSelection(input);
  }
  const draft = new Draft(input, selection);
  // The selection read may be an older generation than the marks: the level is the higher one.
  draft.raiseLevel(draft.marks.level);
  // The marks are written first: a cut before the selection leaves a release they call bad named
  // as the current one. The one before it takes its place, as the decision that was cut had it.
  // Where only repair mode would be left without it, that decision would have been held, so it was
  // not below the floor then and did run as the current one: a key set that raised the floor since
  // does not stop it, as with any other current release.
  if (draft.sel.current !== null && isBad(draft.marks, draft.sel.current)) {
    const next = draft.fork();
    next.promotePrevious();
    const held = chooseStart(next, NO_JUDGE).repair;
    draft.promotePrevious(held ? draft.marks.floor : draft.floor());
  }
  const trial = draft.sel.trial;
  if (trial !== null) {
    // A trial left in the selection: a power cut or a crash of the launcher (7.2). A stop signal
    // is recorded when it comes (onStop), so this is a deferral.
    draft.set('trial', null);
    draft.set('last', { result: 'cut_off', sequence: trial.release.sequence, reason: null });
    draft.log('trial_cut_off', { sequence: trial.release.sequence });
    draft.deferral(trial.release);
  }
  return draft.decision(startCurrent(draft));
}

/** Logs a release that may not run, and trashes it when it is damaged. */
function skipBroken(draft: Draft, id: ReleaseId, sequence: number, check: string): void {
  if (check === 'damaged') {
    draft.log('release_damaged', { sequence, reason: check });
    draft.trash.add(id);
  } else {
    draft.log('release_skipped', { sequence, reason: check });
  }
}

/** The names of the installed releases at the floor or above, the highest sequence first. */
const highestFirst = (installed: Iterable<ReleaseId>, floor: number): ReleaseId[] =>
  [...installed]
    .filter((name) => (sequenceOfId(name) ?? 0) >= floor)
    .sort((a, b) => (sequenceOfId(b) ?? 0) - (sequenceOfId(a) ?? 0));

const keyOf = ({ sequence, manifestHash }: ManifestFacts): ReleaseKey => ({
  sequence,
  manifestHash,
});

/** The manifest of an installed release that passes its check and is the one its name says. */
function checkedByName(draft: Draft, name: ReleaseId): ManifestFacts | null {
  const facts = draft.facts(name);
  if (facts.check === 'ok' && releaseId(facts.manifest) === name) return facts.manifest;
  const check = facts.check === 'ok' ? 'damaged' : facts.check;
  skipBroken(draft, name, sequenceOfId(name) ?? 0, check);
  return null;
}

/**
 * The manifest of the first of `names` that passes its check, is not bad and reads the level. It
 * and those before it are taken off the list.
 */
function nextThatRuns(draft: Draft, names: ReleaseId[]): ManifestFacts | null {
  for (let name = names.shift(); name !== undefined; name = names.shift()) {
    const manifest = checkedByName(draft, name);
    if (manifest === null) continue;
    const { sequence } = manifest;
    if (isBad(draft.marks, keyOf(manifest))) {
      draft.log('release_bad_skipped', { sequence });
      continue;
    }
    if (cannotRead(manifest, draft.sel.level)) {
      draft.log('release_level_skipped', { sequence, count: draft.sel.level ?? 0 });
      continue;
    }
    return manifest;
  }
  return null;
}

/**
 * The start for marks that hold a state level the factory release cannot read and name no
 * confirmed release that is not bad. The marks were lost once: the start below that followed was
 * cut between its two writes, or the selection was lost again, or the one release confirmed since
 * was marked bad. The factory release would run in repair mode with nothing to fetch, so the start
 * below is done again, by what the marks do hold: the highest installed release that passes, is
 * not bad, is not below the floor and reads the level runs as the current one, not as a trial,
 * which would have nothing to go back to. The next one that passes the same checks is named as the
 * previous one: a release nobody tried may never work, and its demotion is held when nothing but
 * repair mode comes after it.
 *
 * When none passes, the selection is not written: a start that finds one again looks here again,
 * where a selection that names nothing would end the search for good.
 */
function startInstalled(draft: Draft, installed: Iterable<ReleaseId>): StartPlan {
  const names = highestFirst(installed, draft.floor());
  const current = nextThatRuns(draft, names);
  if (current === null) {
    draft.writeSelection = false;
    return startFactory(draft, NO_JUDGE);
  }
  return startUntried(draft, current, names);
}

/** Starts an installed release that no trial confirmed as the current one, the next one behind it. */
function startUntried(draft: Draft, current: ManifestFacts, names: ReleaseId[]): StartPlan {
  draft.raiseLevel(current.state.writes);
  const behind = nextThatRuns(draft, names);
  draft.set('current', keyOf(current));
  draft.set('previous', behind === null ? null : keyOf(behind));
  draft.log('started', { sequence: current.sequence, reason: 'marks_lost' });
  return { release: releaseId(current), repair: false, judge: NO_JUDGE };
}

/**
 * Both generations of the selection lost (design section 2), or the one that reads is older than
 * the marks (onStart). With the marks: the highest confirmed release that is not below the floor,
 * passes its check and reads the marks' level, not as a trial; if none
 * does, the highest confirmed release is named current all the same, so the factory release that
 * runs has a target to fetch. Marks that name no confirmed release but bad ones, with a factory
 * release that could only run in repair mode: startInstalled. Without the marks too: the highest
 * sequence that passes, as a trial judged on rules 1 and 2, with the factory release behind it; or
 * as the current release, not a trial, when the factory release could not read what it writes.
 */
function onLostSelection(input: DecideInput): Decision {
  const draft = new Draft(input, { ...EMPTY_SELECTION, level: input.selection?.level ?? null });
  draft.writeSelection = true;
  draft.log('selection_lost');
  const installed = new Set(input.installed.filter((name) => sequenceOfId(name) !== null));

  if (input.marks !== null) {
    draft.raiseLevel(input.marks.level);
    // The highest one stands for the current release that was lost, which a key set's floor does not
    // stop. The others would run in its place, so the floor in force holds for them.
    const { floor } = input.marks;
    const confirmed = keepHighest(input.marks.confirmed, (m) => m.release, MARKS_LIST_MAX)
      .reverse()
      .map((m) => m.release)
      .filter((key) => key.sequence >= floor && !isBad(draft.marks, key))
      .filter((key, index) => index === 0 || key.sequence >= draft.floor());
    if (
      confirmed.length === 0 &&
      cannotRead(factoryManifest(draft.facts(FACTORY)), draft.sel.level)
    ) {
      return draft.decision(startAction(startInstalled(draft, installed)));
    }
    const candidates = confirmed.filter((key) => installed.has(releaseId(key)));
    for (const [index, key] of candidates.entries()) {
      const facts = draft.verified(key);
      if (typeof facts === 'string') {
        skipBroken(draft, releaseId(key), key.sequence, facts);
        continue;
      }
      if (cannotRead(facts, draft.sel.level)) {
        draft.log('release_level_skipped', { sequence: key.sequence, count: draft.sel.level ?? 0 });
        continue;
      }
      draft.set('current', key);
      draft.set('previous', candidates[index + 1] ?? null);
      draft.raiseLevel(facts.state.writes);
      draft.log('started', { sequence: key.sequence });
      return draft.decision(
        startAction({ release: releaseId(key), repair: false, judge: NO_JUDGE }),
      );
    }
    draft.set('current', confirmed[0] ?? null);
    return draft.decision(startAction(startFactory(draft, NO_JUDGE)));
  }

  draft.log('marks_lost');
  const names = highestFirst(installed, input.keysetFloor ?? 0);
  for (let name = names.shift(); name !== undefined; name = names.shift()) {
    const manifest = checkedByName(draft, name);
    if (manifest === null) continue;
    const release = keyOf(manifest);
    draft.raiseLevel(manifest.state.writes);
    if (cannotRead(factoryManifest(draft.facts(FACTORY)), manifest.state.writes)) {
      // A rollback would leave the factory release on state it cannot read, in repair mode with
      // nothing to fetch: the release runs as the current one instead.
      return draft.decision(startAction(startUntried(draft, manifest, names)));
    }
    // The factory release's plan, for a selection that cannot be written: no trial then.
    const fallback = startAction(startFactory(new Draft(input, EMPTY_SELECTION), NO_JUDGE));
    const judge: Judge = { kind: 'trial', rules: 'state_and_reports', baseline: null };
    draft.set('trial', {
      release,
      from: null,
      minSequence: manifest.minSequence,
      rules: 'state_and_reports',
      baseline: null,
    });
    draft.log('trial_started', { sequence: release.sequence, reason: 'marks_lost' });
    return draft.decision(startAction({ release: name, repair: false, judge }), {
      kind: 'instead',
      action: fallback,
    });
  }
  return draft.decision(startAction(startFactory(draft, NO_JUDGE)));
}

// --- a trial's end (section 7.2) ---------------------------------------------------------------

/**
 * Rolls a clear failure back (step S6): the restored release runs and judges itself; the trial
 * is marked bad only on its verdict.
 */
function rollBack(draft: Draft, trial: Trial, reason: string): Action {
  draft.set('trial', null);
  draft.set('pending', { release: trial.release, reason });
  draft.set('last', { result: 'failed', sequence: trial.release.sequence, reason });
  draft.log('trial_failed', { sequence: trial.release.sequence, reason });
  return startCurrent(draft);
}

/** The trial ended with no result about the release: rolled back, a deferral. */
function deferTrial(draft: Draft, trial: Trial, result: ResultCode, code: EventCode): Action {
  draft.set('trial', null);
  draft.set('last', { result, sequence: trial.release.sequence, reason: null });
  draft.log(code, { sequence: trial.release.sequence });
  draft.deferral(trial.release);
  return startCurrent(draft);
}

/** The restored release judged itself: healthy marks the failed trial bad; otherwise it was the device. */
function settlePending(draft: Draft, healthy: boolean): void {
  const pending = draft.sel.pending;
  if (pending === null) return;
  draft.set('pending', null);
  if (healthy) {
    draft.log('restored_healthy', { sequence: pending.release.sequence });
    draft.markBad(pending.release, pending.reason);
    return;
  }
  draft.set('last', {
    result: 'environment',
    sequence: pending.release.sequence,
    reason: pending.reason,
  });
  draft.log('environment', { sequence: pending.release.sequence });
  draft.deferral(pending.release);
}

function onConfirmed(draft: Draft, trial: Trial): Decision {
  // Marks first (step S5): a cut between the two writes leaves a confirmed release that the
  // old selection still shows as a trial, which is a deferral, never a lower floor. Where the floor
  // rose above the release before it, the next start runs the confirmed one (onStart).
  draft.setMarks(
    mergeMarks(draft.marks, {
      floor: trial.minSequence,
      confirmed: [{ release: trial.release, minSequence: trial.minSequence }],
      bad: [],
      level: null,
    }),
  );
  for (const old of [draft.sel.current, draft.sel.previous, draft.sel.demoted]) {
    if (old !== null) draft.trash.add(releaseId(old));
  }
  draft.set('current', trial.release);
  draft.set('currentDamaged', false);
  draft.set('previous', trial.from);
  draft.dropWithdrawn();
  draft.set('demoted', null);
  draft.set('trial', null);
  draft.set('ends', null);
  draft.set('last', { result: 'confirmed', sequence: trial.release.sequence, reason: null });
  draft.setCounts(trial.release, (c) => ({ ...c, deferrals: 0, stops: 0 }));
  draft.log('trial_confirmed', { sequence: trial.release.sequence });
  return draft.decision({ kind: 'continue' }, { kind: 'retry' });
}

function isTrialChild(draft: Draft, child: Child): Trial | null {
  const trial = draft.sel.trial;
  return child.judge.kind === 'trial' &&
    trial !== null &&
    releaseId(trial.release) === child.release
    ? trial
    : null;
}

function onVerdict(input: DecideInput, child: Child, read: NoteRead<Verdict>): Decision {
  const draft = new Draft(input, input.selection ?? EMPTY_SELECTION);
  if (read.kind !== 'note') {
    // An unreadable verdict is no verdict: the limit still runs.
    if (read.kind === 'unreadable') draft.log('verdict_unreadable', { reason: read.reason });
    return draft.decision({ kind: 'continue' });
  }
  const verdict = read.note;
  const trial = isTrialChild(draft, child);
  if (trial !== null && verdict.release !== FACTORY && sameKey(verdict.release, trial.release)) {
    if (verdict.result === 'confirmed') return onConfirmed(draft, trial);
    if (verdict.result === 'inconclusive') {
      return draft.decision(deferTrial(draft, trial, 'inconclusive', 'trial_inconclusive'));
    }
    return draft.decision(rollBack(draft, trial, verdict.reason ?? 'failed'));
  }
  const named = verdict.release === FACTORY ? FACTORY : releaseId(verdict.release);
  if (child.judge.kind === 'restored' && draft.sel.pending !== null && named === child.release) {
    // The release that runs in the place of a bad current one may be the one whose failed trial
    // waits here. Its own healthy verdict says it was the device, and nothing against itself.
    const own = releaseId(draft.sel.pending.release) === child.release;
    settlePending(draft, verdict.result === 'confirmed' && !own);
    return draft.decision({ kind: 'continue' });
  }
  draft.log('verdict_ignored', { reason: verdict.result });
  return draft.decision({ kind: 'continue' });
}

function onNoVerdict(input: DecideInput, child: Child): Decision {
  const draft = new Draft(input, input.selection ?? EMPTY_SELECTION);
  const trial = isTrialChild(draft, child);
  if (trial !== null) return draft.decision(rollBack(draft, trial, 'no_verdict'));
  if (child.judge.kind === 'restored') settlePending(draft, false);
  return draft.decision({ kind: 'continue' });
}

// --- the child's end ---------------------------------------------------------------------------

function onEnded(input: DecideInput, event: Extract<LauncherEvent, { kind: 'ended' }>): Decision {
  const draft = new Draft(input, input.selection ?? EMPTY_SELECTION);
  // As at a start: the marks alone hold the level after a trial that could not be written, when
  // there was no selection to go back to. The supervisor judges a request by the higher one too.
  draft.raiseLevel(draft.marks.level);
  const { child } = event;
  const trial = isTrialChild(draft, child);
  if (trial !== null) {
    // A request the trial's child left is not read.
    if (event.request.kind !== 'none') draft.log('request_ignored');
    if (event.ending.kind === 'not_started') {
      // Nothing of the release ran: the device could not start a process. A deferral.
      draft.set('trial', null);
      draft.set('last', {
        result: 'environment',
        sequence: trial.release.sequence,
        reason: event.ending.kind,
      });
      draft.log('environment', { sequence: trial.release.sequence, reason: event.ending.kind });
      draft.deferral(trial.release);
      return draft.decision(startCurrent(draft));
    }
    // The new supervisor exited, was killed or hung: a clear failure (7.2). Whether it was the
    // device is for the restored release's own verdict.
    return draft.decision(rollBack(draft, trial, event.ending.kind));
  }
  // A restored release that ends before its verdict did not show the device healthy (nor did
  // one started in repair mode, which judges nothing).
  settlePending(draft, false);

  const end: Ended = { child, ending: event.ending, ranMs: event.ranMs };
  if (event.request.kind === 'note') return onRequest(draft, end, event.request.note);
  if (event.request.kind === 'unreadable') {
    draft.log('request_unreadable', { reason: event.request.reason });
  }
  countEnd(draft, end);
  return draft.decision(startCurrent(draft));
}

/** One end of a child, as countEnd takes it. */
interface Ended {
  readonly child: Child;
  readonly ending: Ending;
  readonly ranMs: number;
}

/**
 * An end with no request accepted and no stop signal: three in a row, each within the window,
 * demote the release that ran (design section 2). A refused request is such an end too, so a
 * supervisor that asks at every start is demoted like one that crashes. The factory release has
 * nothing after it and is not counted, so a factory that keeps ending does not write the
 * selection each time.
 *
 * Every kind of end counts, so a screen whose release hangs or cannot be started still gets the
 * release before it. But an end that was not the release's own exit is counted as a fault too,
 * and one fault among the ends makes the demotion a device-fault demotion (demote).
 */
function countEnd(draft: Draft, { child, ending, ranMs }: Ended): void {
  if (child.release === FACTORY) return;
  if (ranMs >= draft.limits.demoteWindowMs) {
    if (draft.sel.ends !== null) draft.log('ends_cleared');
    draft.set('ends', null);
    return;
  }
  const limit = draft.limits.endsBeforeDemotion;
  const before =
    draft.sel.ends !== null && draft.sel.ends.release === child.release ? draft.sel.ends : null;
  const count = (before?.count ?? 0) + 1;
  const faults = (before?.faults ?? 0) + (ending.kind === 'exited' ? 0 : 1);
  draft.log('ends_counted', {
    count,
    sequence: sequenceOfId(child.release) ?? 0,
    reason: ending.kind,
  });
  if (count < limit) {
    draft.set('ends', { release: child.release, count, faults });
    return;
  }
  // Held at the limit, so a demotion that is held writes nothing more at each end.
  const held = demote(draft, child.release, faults > 0) === 'held';
  draft.set(
    'ends',
    held ? { release: child.release, count: limit, faults: Math.min(faults, limit) } : null,
  );
}

/**
 * The release that keeps ending gives way to the next one: the current to the previous, a
 * previous that ran as a fallback to the factory release. It is not marked bad, and its
 * directory stays, named as `demoted`, so it can come back as a trial at the next window and a
 * repair can fetch it. A demotion whose next start would be repair mode is held (design section
 * 13): the release goes on being started, with the launcher's backoff, as one that shows content
 * beats a holding page.
 *
 * The second demotion of the same release marks it bad, but only demotions made of the release's
 * own exits count. With `deviceFault` (one of the ends was a hang, a kill or a start that
 * failed) the demotion is recorded apart (`deviceDemotions`, and `device_fault` as the last
 * result's reason) and never leads to a bad mark: no fault of the device marks a good release
 * bad.
 */
function demote(draft: Draft, id: ReleaseId, deviceFault: boolean): 'demoted' | 'held' | 'none' {
  const next = draft.fork();
  let key: ReleaseKey;
  const apply = (on: Draft): void => {
    if (on.sel.current !== null && releaseId(on.sel.current) === id) {
      on.promotePrevious();
    } else {
      on.set('previous', null);
    }
  };
  if (draft.sel.current !== null && releaseId(draft.sel.current) === id) {
    key = draft.sel.current;
  } else if (draft.sel.previous !== null && releaseId(draft.sel.previous) === id) {
    key = draft.sel.previous;
  } else {
    return 'none';
  }
  apply(next);
  if (chooseStart(next, NO_JUDGE).repair) {
    draft.log('demotion_held', { sequence: key.sequence });
    return 'held';
  }
  apply(draft);
  draft.set('demoted', key);
  if (deviceFault) {
    const counts = draft.setCounts(key, (c) => ({ ...c, deviceDemotions: c.deviceDemotions + 1 }));
    draft.log('release_demoted', {
      sequence: key.sequence,
      count: counts.deviceDemotions,
      reason: DEVICE_FAULT,
    });
    draft.set('last', { result: 'demoted', sequence: key.sequence, reason: DEVICE_FAULT });
    return 'demoted';
  }
  const counts = draft.setCounts(key, (c) => ({ ...c, demotions: c.demotions + 1 }));
  draft.log('release_demoted', { sequence: key.sequence, count: counts.demotions });
  if (counts.demotions >= draft.limits.demotionsBeforeBad) {
    draft.markBad(key, 'demoted');
  } else {
    draft.set('last', { result: 'demoted', sequence: key.sequence, reason: null });
  }
  return 'demoted';
}

/** Step S2: the checks, then the trial, or a refusal and the current release again. */
function onRequest(draft: Draft, end: Ended, request: TrialRequest): Decision {
  const { child } = end;
  const key = request.release;
  const id = releaseId(key);
  const refuse = (reason: string, trash = false): Decision => {
    if (trash) draft.trash.add(id);
    draft.set('last', { result: 'rejected', sequence: key.sequence, reason });
    draft.log('request_refused', { sequence: key.sequence, reason });
    countEnd(draft, end);
    return draft.decision(startCurrent(draft));
  };
  const floor = draft.floor();

  /**
   * A release that was confirmed before, asked for again: the current release by a fallback
   * that runs in its place (a damaged one fetched again, or one the device could not check), or,
   * in repair mode, the demoted release or another confirmed one. It starts as the current
   * release, not as a trial, judged against the recorded level only: the release that asks may
   * be the factory release, which cannot read the stored state.
   */
  const restore = (isCurrent: boolean): Decision => {
    if (isBad(draft.marks, key)) return refuse('bad', true);
    if (!isCurrent && key.sequence < floor) return refuse('below_floor');
    const facts = draft.verified(key);
    if (typeof facts === 'string') return refuse(facts, facts === 'damaged');
    if (cannotRead(facts, draft.sel.level)) return refuse('state_incompatible');
    if (!isCurrent) {
      const old = draft.sel.currentDamaged ? null : draft.sel.current;
      draft.set('current', key);
      draft.set('currentDamaged', false);
      if (sameKey(draft.sel.previous, key)) draft.set('previous', null);
      if (sameKey(draft.sel.demoted, key)) draft.set('demoted', null);
      if (old !== null && draft.sel.previous === null) draft.set('previous', old);
    }
    // chooseStart says so for a damaged current release it starts again.
    if (!(isCurrent && draft.sel.currentDamaged)) draft.log('repaired', { sequence: key.sequence });
    return draft.decision(startCurrent(draft));
  };

  // The release that runs is nothing to do, whether it runs as the current release or in its
  // place as a fallback: a trial of it would name itself as the release to go back to.
  if (child.release === id) return refuse('already_current');
  if (sameKey(key, draft.sel.current)) return restore(true);
  const confirmedBefore =
    sameKey(key, draft.sel.demoted) || draft.marks.confirmed.some((m) => sameKey(m.release, key));
  if (child.repair && confirmedBefore) return restore(false);

  if (isBad(draft.marks, key)) return refuse('bad', true);
  if (key.sequence < floor) return refuse('below_floor');
  if (isResting(draft.sel, key, draft.limits)) return refuse('resting');
  const facts = draft.verified(key);
  if (typeof facts === 'string') return refuse(facts, facts === 'damaged');
  if (facts.minSequence > facts.sequence) return refuse('bad_manifest', true);

  // The state levels both ways (7.3), against the release that ran and asked, and the recorded
  // level. A release whose key was revoked while it ran still has its manifest: the request that
  // replaces it is judged on it (the rotation of design 3.3 must not strand the replacement).
  const running = draft.facts(child.release);
  const runningManifest = 'manifest' in running ? running.manifest : null;
  if (
    runningManifest === null ||
    !statesCompatible(runningManifest.state, facts.state) ||
    cannotRead(facts, draft.sel.level)
  ) {
    return refuse('state_incompatible');
  }

  // What runs if the trial's selection cannot be written: no trial starts without it.
  const fallback = startCurrent(draft.fork());

  // A request for this release ends the rest of every other one (7.2): the pointer moved.
  for (const counts of draft.sel.counts) {
    if (!sameKey(counts.release, key) && counts.deferrals > 0) {
      draft.setCounts(counts.release, (c) => ({ ...c, deferrals: 0 }));
    }
  }
  const from =
    child.release === FACTORY || running.check !== 'ok'
      ? null
      : { sequence: running.manifest.sequence, manifestHash: running.manifest.manifestHash };
  draft.set('trial', {
    release: key,
    from,
    minSequence: facts.minSequence,
    rules: 'all',
    baseline: request.baseline,
  });
  draft.set('ends', null);
  draft.raiseLevel(facts.state.writes);
  draft.log('trial_started', { sequence: key.sequence });
  const judge: Judge = { kind: 'trial', rules: 'all', baseline: request.baseline };
  return draft.decision(startAction({ release: id, repair: false, judge }), {
    kind: 'instead',
    action: fallback,
  });
}

// --- the launcher's SIGTERM and the demotion window ------------------------------------------

function onStop(input: DecideInput, child: Child | null): Decision {
  const draft = new Draft(input, input.selection ?? EMPTY_SELECTION);
  const trial = child === null ? null : isTrialChild(draft, child);
  if (trial !== null) {
    // An orderly stop in a trial: the release on trial may have ordered it, or the site's power
    // schedule or a UPS did. A deferral only (design section 13): the ten deferrals before
    // a rest bound a release that restarts itself.
    draft.set('trial', null);
    draft.log('trial_stopped', { sequence: trial.release.sequence });
    draft.setCounts(trial.release, (c) => ({ ...c, stops: c.stops + 1 }));
    draft.set('last', { result: 'stopped', sequence: trial.release.sequence, reason: null });
    draft.deferral(trial.release);
  }
  return draft.decision({ kind: 'exit' });
}

function onSettled(input: DecideInput, child: Child): Decision {
  const draft = new Draft(input, input.selection ?? EMPTY_SELECTION);
  if (draft.sel.ends !== null && draft.sel.ends.release === child.release) {
    draft.set('ends', null);
    draft.log('ends_cleared');
  }
  return draft.decision({ kind: 'continue' });
}

/**
 * The next step for one event: a release to check first, or the decision. Call it again with the
 * facts added until it decides; at most every installed release and the factory are asked for.
 */
export function decide(input: DecideInput): DecideStep {
  try {
    return { kind: 'decided', decision: decideEvent(input) };
  } catch (error) {
    if (error instanceof NeedFacts) return { kind: 'check', release: error.release };
    throw error;
  }
}

function decideEvent(input: DecideInput): Decision {
  const { event } = input;
  switch (event.kind) {
    case 'start':
      return onStart(input);
    case 'ended':
      return onEnded(input, event);
    case 'verdict':
      return onVerdict(input, event.child, event.verdict);
    case 'no_verdict':
      return onNoVerdict(input, event.child);
    case 'settled':
      return onSettled(input, event.child);
    case 'stop':
      return onStop(input, event.child);
  }
}
