// The one axe rule set of every accessibility scan (adoption plan section 4.5) and the one
// verdict on its result. Three scans use it: the portal's pages in the full e2e suite
// (expectAccessible, tests/e2e/support/a11y.ts), the player's information screens in the
// stackless layout run (the same helper, player profile), and the portal's shell screens in the
// Vitest component project (the axeScan browser command, tests/support/component-axe.ts). Each
// names a profile below; the tags, the extra rules and the allow-list are the same for all.
// No axe-core import: the root unit does not declare axe-core, so the shapes read here are the
// few fields judgeScan needs.
import {
  type AllowEntry,
  type AxeViolation,
  describeViolation,
  ALLOWLIST_FILE,
  splitViolations,
} from './a11y-allowlist.ts';

/** WCAG 2.2 A and AA, the level the portal aims at (docs/portal-v2/design-system.md). */
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

/**
 * Best-practice rules outside the WCAG tags, so enabled by id (adoption plan section 4.5,
 * FCU-05): all visible content sits inside a landmark, a page has one `main`, and every
 * dialog has an accessible name. axe's `aria-dialog-name` matches only `role="dialog"` and
 * `role="alertdialog"` (axe-core 4.14), never a native `<dialog>`, which is what the portal's
 * dialogs are; expectAccessible checks those names itself.
 */
export const EXTRA_RULES = ['region', 'landmark-one-main', 'aria-dialog-name'] as const;

export interface AxeProfile {
  /**
   * Rules of the set above that do not apply to what this profile scans, each with the reason.
   * A profile turns a rule off for every screen it scans; a finding on one screen that cannot be
   * fixed yet is an entry of tests/a11y-allowlist.json instead, dated and reviewed.
   */
  readonly disabled: Readonly<Record<string, string>>;
}

/**
 * The profiles. The portal runs the whole set. The player (apps/player-web) shows full-window
 * information screens on a signage display: one card of text, at most one button, and nothing
 * else on the page to move between. Contrast, text alternatives, names of controls, document
 * language and title, and target size apply to it as to any page, and stay on; the focus rules
 * stay on too, since the revoked screen's button can be reached by keyboard.
 */
export const PROFILES = {
  portal: { disabled: {} },
  player: {
    disabled: {
      region:
        'The player has no landmarks by design: an information screen is one card filling the window, with no navigation, header or other region to move between, so wrapping it in a landmark would add a stop with nothing beside it. Applies to the portal, not to a signage display.',
      'landmark-one-main':
        'Same reason as region: the one card is the whole page, so a main landmark would name the page itself. Applies to the portal, not to a signage display. (axe-core 4.14 passes it on the player today only because it reads the fixed full-window #screen as an open modal; that guess is not the reason.)',
    },
  },
} as const satisfies Record<string, AxeProfile>;

export type ProfileName = keyof typeof PROFILES;

const disabledOf = (profile: ProfileName): Readonly<Record<string, string>> =>
  PROFILES[profile].disabled;

/** The extra rules a scan with this profile must have run (the set minus what it disables). */
export function requiredRules(profile: ProfileName): string[] {
  const disabled = disabledOf(profile);
  return EXTRA_RULES.filter((rule) => !(rule in disabled));
}

/** What axe.run takes for a scan with this profile; @axe-core/playwright's .options() too. */
export function axeRunOptions(profile: ProfileName): {
  runOnly: { type: 'tag'; values: string[] };
  rules: Record<string, { enabled: boolean }>;
} {
  return {
    runOnly: { type: 'tag', values: [...WCAG_TAGS] },
    rules: Object.fromEntries<{ enabled: boolean }>([
      ...requiredRules(profile).map((rule) => [rule, { enabled: true }] as const),
      ...Object.keys(disabledOf(profile)).map((rule) => [rule, { enabled: false }] as const),
    ]),
  };
}

/** The fields of an axe result read here. */
export interface AxeRun {
  passes: readonly { id: string }[];
  violations: readonly AxeViolation[];
  incomplete: readonly { id: string; nodes: readonly { target: readonly unknown[] }[] }[];
  inapplicable: readonly { id: string }[];
}

export interface ScanVerdict {
  /** The rules were not applied as the profile says (an extra rule did not run, a disabled one did). */
  ruleProblems: string[];
  /** One line per rule axe could not decide, with its first node; empty when none. */
  incomplete: string[];
  /** One line per violation an allow-list entry covers. */
  allowed: string[];
  /** Violations no entry covers, and entries for this scan it no longer breaks: each fails it. */
  report: string[];
}

/** The verdict on one scan named `where`, made with `profile`, against the allow-list. */
export function judgeScan(
  result: AxeRun,
  where: string,
  entries: readonly AllowEntry[],
  profile: ProfileName,
): ScanVerdict {
  // axe reports every rule it ran under one of these four; a rule in none of them did not run.
  // This proves the rules are switched on, not that they matched anything: a rule with nothing
  // to check is "inapplicable".
  const ran = new Set(
    [...result.passes, ...result.violations, ...result.incomplete, ...result.inapplicable].map(
      (rule) => rule.id,
    ),
  );
  const ruleProblems = [
    ...requiredRules(profile)
      .filter((rule) => !ran.has(rule))
      .map(
        (rule) =>
          `axe did not run ${rule}: check that the scan passes axeRunOptions('${profile}') from scripts/lib/a11y-rules.ts to axe`,
      ),
    ...Object.keys(disabledOf(profile))
      .filter((rule) => ran.has(rule))
      .map(
        (rule) =>
          `axe ran ${rule}, which the ${profile} profile disables: check that the scan passes axeRunOptions('${profile}') from scripts/lib/a11y-rules.ts to axe`,
      ),
  ];
  // The first node of each rule, so someone looking into a growing count knows where to start.
  const incomplete = result.incomplete.map(
    (rule) =>
      `${rule.id} ×${String(rule.nodes.length)} (${rule.nodes[0]?.target.map(String).join(' ') ?? ''})`,
  );
  const split = splitViolations(result.violations, where, entries);
  return {
    ruleProblems,
    incomplete,
    allowed: split.allowed.map(
      ({ violation, entry }) =>
        `${where}: ${violation.id}, listed on ${entry.added}: ${entry.reason}`,
    ),
    report: [
      ...split.blocking.map(describeViolation),
      ...split.unused.map(
        (entry) =>
          `${ALLOWLIST_FILE} lists "${where}" for ${entry.rule}, which this scan no longer breaks: remove "${where}" from that entry (and the entry, once it covers no scan)`,
      ),
    ],
  };
}

/** The failure message over a scan's report: what to do about each line. */
export function reportMessage(where: string): string {
  return `accessibility problems on ${where}: fix each one, or, when a fix needs the owner's decision, list its rule and this scan in ${ALLOWLIST_FILE} with a reason and today's date`;
}
