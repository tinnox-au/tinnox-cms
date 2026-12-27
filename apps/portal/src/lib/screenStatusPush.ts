import { PUSH_STATES, type PushIssue, type PushPlanRow, type PushState } from '@tinnox/contracts';
import type { ScreenStatusTone } from './screenStatus.ts';

/**
 * Wording for the push state of a screen (docs/portal-v2/README.md, decision P2-05: assign,
 * then push). A push state compares what is assigned with what the screen was last given.
 * It says nothing about what the player reports, so "Up to date" is drawn in the neutral
 * tone: the healthy tone stays reserved for a player that reports it is in sync.
 */
export interface PushStatePresentation {
  readonly state: PushState;
  readonly tone: ScreenStatusTone;
  /** The pill text. */
  readonly label: string;
  /** One sentence that says what the state means for this screen. */
  readonly detail: string;
}

const CHANGES_FACT = 'What is assigned differs from what this screen was last given.';

const PRESENTATIONS: { readonly [K in PushState]: Omit<PushStatePresentation, 'state'> } = {
  nothing_assigned: {
    tone: 'neutral',
    label: 'Nothing assigned',
    detail:
      'No playlist, schedule or layout is assigned to this screen, so there is nothing to push.',
  },
  never_pushed: {
    tone: 'warn',
    label: 'Not pushed yet',
    detail: 'Content is assigned, but nothing has been pushed to this screen yet.',
  },
  changes: {
    tone: 'warn',
    label: 'Changes waiting',
    detail: `${CHANGES_FACT} A push sends it.`,
  },
  up_to_date: {
    tone: 'neutral',
    label: 'Up to date',
    detail:
      'This screen was last given exactly what is assigned now. The screen status says what the player reports.',
  },
  blocked: {
    tone: 'danger',
    label: 'Blocked',
    detail: 'The assigned content cannot be pushed to this screen until its problems are fixed.',
  },
};

export function presentPushState(state: PushState): PushStatePresentation {
  return { state, ...PRESENTATIONS[state] };
}

/** Every push state with its wording, in the order of the contract. */
export const PUSH_STATE_PRESENTATIONS: readonly PushStatePresentation[] =
  PUSH_STATES.map(presentPushState);

// ---------------------------------------------------------------------------
// A parked screen

/**
 * What a parked screen's badge says, and the line under it (docs/licence-parked-screens-design.md
 * section 3.9). Here rather than in `licence.ts`, which re-exports them, so that the push wording
 * needs no import of the licence module.
 */
export const PARKED_LABEL = 'Parked';

/**
 * When a parked screen shows the holding screen: the one banner table's sentence for its parked
 * row (docs/licence-email-phase-design.md section 15), for one screen or for several. It replaces
 * "keeps playing what it has", which stops being true once the holding screen starts (decision
 * 22, point 1). The one-screen form is this build's, final with item 45 (decision 23).
 */
export function parkedHoldSentence(one: boolean): string {
  return `${one ? 'It shows' : 'Each shows'} a holding screen 30 days after we e-mail that it is parked.`;
}

/** The hold sentence in place of "Keeps playing what it has." (decision 22, point 1). */
export const PARKED_TEXT = `${parkedHoldSentence(true)} Nothing new can be pushed to it while more screens are connected than licensed.`;

/**
 * PARKED_TEXT once the screen shows the holding screen (decision 23, 5c): without the hold
 * sentence, which after "Holding screen since ⟨date⟩." could read as 30 more days.
 */
export const PARKED_HELD_TEXT =
  'Nothing new can be pushed to it while more screens are connected than licensed.';

/**
 * A plan row the push plan blocks only because its screen is parked (`screen_parked` alone,
 * section 3.3): no fix of its content would let it be pushed, so it reads "Parked", never
 * "Blocked". That does not say its content is fine: the server reports `screen_parked` in the
 * place of whatever the content check found. A row with any other issue stays blocked.
 */
export function isParkedPlanRow(row: Pick<PushPlanRow, 'state' | 'issues'>): boolean {
  return (
    row.state === 'blocked' &&
    row.issues.length > 0 &&
    row.issues.every((issue) => issue.code === 'screen_parked')
  );
}

/**
 * The wording of a parked row: the warning tone of the Parked badge, not the danger of Blocked.
 * Its sentence is about the push, not the badge's `PARKED_TEXT`, which the screen page shows
 * beside it already.
 */
export const PARKED_PUSH_PRESENTATION: PushStatePresentation = {
  state: 'blocked',
  tone: 'warn',
  label: PARKED_LABEL,
  detail: 'Nothing new can be pushed to this screen while it is parked.',
};

/**
 * A plan row's wording: "Parked" for a parked row, else its state's. While the organisation is
 * read-only nobody can push, so changes waiting are said without the push that would send them.
 */
export function presentPushRow(
  row: Pick<PushPlanRow, 'state' | 'issues'>,
  readOnlyOrganisation = false,
): PushStatePresentation {
  if (isParkedPlanRow(row)) return PARKED_PUSH_PRESENTATION;
  const presentation = presentPushState(row.state);
  return readOnlyOrganisation && row.state === 'changes'
    ? { ...presentation, detail: CHANGES_FACT }
    : presentation;
}

// ---------------------------------------------------------------------------
// Why a screen cannot be pushed to

/**
 * The portal's own plain reason for a publish code whose server sentence may name what an
 * operator cannot see (CMS-18 section 4.2 and 4.3: the organisation's switch, the route's
 * capability, the one-zone rule; the same two for a map, CMS-117; the directory switch, CMS-142).
 * Every other code keeps the server's sentence.
 */
const PLAIN_REASONS: Partial<Record<PushIssue['code'], string>> = {
  web_pages_not_enabled:
    'Web pages cannot be shown on this screen yet: they are not switched on for this organisation, or this screen cannot show them.',
  web_in_more_than_one_zone:
    'Web pages can play in one zone of a layout only, and more than one zone of this layout holds web pages.',
  wayfinding_not_enabled:
    'Maps cannot be shown on this screen yet: wayfinding is not switched on for this organisation, or this screen cannot show maps.',
  directory_not_enabled:
    'Directories cannot be shown on screens yet: they will be switched on once the players are updated.',
};

/** An issue of a layout that an event shows: `events[4].layout`, `events[4].zones[1].items[2]`. */
const EVENT_LAYOUT_PATH = /^events\[(\d+)\]\.(?:layout$|zones\[(\d+)\])/;

/**
 * "Event 5, zone 2: " before an issue of a layout in a schedule (CMS-203), whose sentence was
 * written for a layout on its own and does not say which event shows it. Empty for every other
 * path: those sentences name what they are about.
 */
function issuePlace(path: string): string {
  const [, event, zone] = EVENT_LAYOUT_PATH.exec(path) ?? [];
  if (event === undefined) return '';
  const inZone = zone === undefined ? '' : `, zone ${String(Number(zone) + 1)}`;
  return `Event ${String(Number(event) + 1)}${inZone}: `;
}

/**
 * The sentence shown for an issue: where it is, when the sentence does not say so (`issuePlace`),
 * then the portal's plain reason where it has one, else the server's.
 */
export function pushIssueText({
  path = '',
  code,
  message,
}: Pick<PushIssue, 'code' | 'message'> & Partial<Pick<PushIssue, 'path'>>): string {
  return issuePlace(path) + (PLAIN_REASONS[code] ?? message);
}
