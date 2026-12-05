// The baseline of a trial (docs/linux-player-update-design.md, sections 6 step S1 and 7.1): what
// the old supervisor recorded before it asked for a switch, for the new supervisor's rule 1 and
// its table of healthy states. The old supervisor writes it into the request (schedule.ts, step
// S1), the launcher carries it through the selection without looking at it (selection.ts keeps
// any JSON object), and the supervisor on trial reads it here.
//
// The launcher checks nothing in it, so this file is the only place its fields are held to their
// form: the writer builds it through `trialBaseline`, which refuses what the reader would not
// take back, and the reader is strict. A baseline that does not read is no baseline: the judge
// then settles `inconclusive` for a trial on all three rules (trial.ts), a deferral, never a
// failure of the release.
import { hasExactly, isPlainObject } from './release.ts';

/** A type alias, not an interface: it is handed to the launcher's open record as it is. */
export type TrialBaseline = {
  /** The registration the old supervisor held: whether one was stored, and its identifier. */
  readonly registration: { readonly stored: boolean; readonly id: string | null };
  readonly publication: { readonly stored: boolean };
  /** The page's last alive state, or `silent`. */
  readonly alive: string;
  /** The names of the stored records the old supervisor could not read. */
  readonly unreadable: readonly string[];
};

const REGISTRATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const ALIVE = /^[a-z_]{1,32}$/;
const RECORD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** More names than the store has records: a list longer than this is not one of ours. */
export const UNREADABLE_MAX = 32;

/**
 * A baseline as this build reads it, or null. The four fields are held to their form; a field
 * this build does not know is not carried on.
 */
export function readTrialBaseline(value: unknown): TrialBaseline | null {
  if (!isPlainObject(value)) return null;
  const { registration, publication, alive, unreadable } = value;
  if (!hasExactly(registration, ['stored', 'id'])) return null;
  const { stored, id } = registration;
  if (typeof stored !== 'boolean') return null;
  if (!(id === null || (typeof id === 'string' && REGISTRATION_ID.test(id)))) return null;
  // The identifier is there exactly when a registration was stored.
  if (stored !== (id !== null)) return null;
  if (!hasExactly(publication, ['stored']) || typeof publication['stored'] !== 'boolean') {
    return null;
  }
  if (typeof alive !== 'string' || !ALIVE.test(alive)) return null;
  if (!Array.isArray(unreadable) || unreadable.length > UNREADABLE_MAX) return null;
  const names: string[] = [];
  for (const name of unreadable) {
    if (typeof name !== 'string' || !RECORD_NAME.test(name)) return null;
    names.push(name);
  }
  return {
    registration: { stored, id },
    publication: { stored: publication['stored'] },
    alive,
    unreadable: names,
  };
}

/** A baseline that the reader would not take back: the request is not written. */
export class BaselineRefused extends Error {
  constructor() {
    super('the baseline is not in the form a supervisor on trial reads');
    this.name = 'BaselineRefused';
  }
}

/**
 * The baseline a supervisor writes. Throws BaselineRefused when the reader would refuse it (an
 * identifier or a record name out of form): better no switch tonight than a trial judged with no
 * baseline.
 */
export function trialBaseline(fields: {
  readonly registrationId: string | null;
  readonly publication: boolean;
  readonly alive: string;
  readonly unreadable: readonly string[];
}): TrialBaseline {
  const read = readTrialBaseline({
    registration: { stored: fields.registrationId !== null, id: fields.registrationId },
    publication: { stored: fields.publication },
    alive: fields.alive,
    unreadable: [...new Set(fields.unreadable)],
  });
  if (read === null) throw new BaselineRefused();
  return read;
}
