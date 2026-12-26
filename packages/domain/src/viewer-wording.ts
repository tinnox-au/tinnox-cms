// The Viewer's wording rules (adoption plan section 4.5 item 6; SCR-18 to SCR-20): text shown to a
// role that cannot act states the fact and gives no instruction that role cannot follow, and no
// control the role may not use is open to it. The seeded Viewer holds `org.read` and
// `activity.read` only (permissions.ts), so it changes nothing. Pure text rules, shared by the
// Viewer walk (tests/e2e/11-accessibility.spec.ts, which reads each page's visible text and
// controls in the browser through tests/e2e/support/viewer-walk.ts) and the portal's component
// cases for the Viewer's empty and error states (apps/portal/src/viewerTexts.test.tsx). They sit
// here because the portal cannot import scripts/lib and the walk can import this package;
// scripts/lib/viewer-wording.ts re-exports them for the tools that already name that path.

/**
 * Verbs that, opening a sentence, ask the reader to change something: each needs a permission
 * the Viewer lacks. The plan names Add, Push, Delete and Edit; the rest come from the cases
 * that were real (SCR-18 "Choose colours…", SCR-19 "fix and upload", "Re-encode the video…",
 * SCR-20 "pair or add screens") and from the portal's form hints ("Leave it empty…", "Set
 * hours…", "Put a Ticker…"). Verbs a Viewer can follow are left out on purpose: Open, Go, Ask,
 * Refresh, Search, Copy, Sign in, Start again, Try again, and Reload (the player page on a
 * screen's device, which needs no role in the portal). A word matches only as the first word of
 * a sentence and with its capital, so "Added" (a column), "An editor adds tags." and the audit
 * action `playlist.delete` are facts, not instructions.
 */
export const INSTRUCTION_WORDS = [
  'Add',
  'Assign',
  'Change',
  'Choose',
  'Create',
  'Delete',
  'Drag',
  'Duplicate',
  'Edit',
  'Enter',
  'Fix',
  'Give',
  'Invite',
  'Leave',
  'Move',
  'Pair',
  'Pick',
  'Publish',
  'Push',
  'Put',
  'Re-encode',
  'Re-upload',
  'Remove',
  'Rename',
  'Replace',
  'Resend',
  'Revoke',
  'Save',
  'Select',
  'Set',
  'Turn',
  'Unpair',
  'Upload',
] as const;

const INSTRUCTIONS: ReadonlySet<string> = new Set(INSTRUCTION_WORDS);

/**
 * The words that, opening the name of a button or link, offer a change: the instruction words
 * and "New", the portal's create buttons ("New playlist", "New tag", "New folder"), and the
 * layout editor's Split, Undo, Redo, "Make main zone", Fill ("Fill width", "Fill height") and
 * "Swap with zone 2".
 * These are checked in control names only, since in a sentence they are mostly a fact ("New
 * screens get these hours.").
 */
export const CONTROL_WORDS = [
  ...INSTRUCTION_WORDS,
  'New',
  'Split',
  'Undo',
  'Redo',
  'Make',
  'Fill',
  'Swap',
] as const;

const CONTROL_OFFERS: ReadonlySet<string> = new Set(CONTROL_WORDS);

/** A sentence of visible text that opens with an instruction word. */
export interface WordingHit {
  readonly word: string;
  readonly sentence: string;
}

/**
 * A control on the page as the browser saw it, visible and enabled. `field` can be typed into,
 * chosen or toggled (a text field not read-only, a select, a checkbox or radio); `action` is a
 * button, link, menu item or tab.
 */
export interface PageControl {
  readonly kind: 'field' | 'action';
  readonly role: string;
  readonly name: string;
}

/**
 * An occurrence of an instruction word the walk accepts on one walk step: the exact sentence and
 * why it is not an instruction the Viewer cannot follow.
 */
export interface AllowedWording<Step extends string = string> {
  readonly at: Step;
  readonly text: string;
  readonly reason: string;
}

/**
 * A field the Viewer may change on the walk steps listed, matched by accessible name, because it
 * changes only what the page shows, never what is stored (a search, a filter, a preview shape).
 * Unlike a wording entry, one that matches nothing on a step does not fail it: a list's
 * pagination and toolbar come and go with the rows the run's data gives the page.
 */
export interface AllowedControl<Step extends string = string> {
  readonly at: readonly Step[];
  readonly name: RegExp;
  readonly reason: string;
}

/** The walk's closed lists, and the names a failure gives for them so the author finds them. */
export interface ViewerRules<Step extends string = string> {
  readonly wording: readonly AllowedWording<Step>[];
  readonly wordingList: string;
  readonly controls: readonly AllowedControl<Step>[];
  readonly controlsList: string;
}

/** The sentences of one block of visible text; a full stop, ? or ! followed by a space ends one. */
export function sentencesOf(block: string): string[] {
  return block
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+(?=\S)/)
    .filter((sentence) => sentence !== '');
}

/** The first word of a text, leading quotes and bullets skipped. */
function firstWord(text: string): string | undefined {
  return /^[^\p{L}]*(\p{L}[\p{L}\p{M}'’-]*)/u.exec(text)?.[1];
}

/** The instruction word a sentence opens with, or null. Leading quotes and bullets are skipped. */
export function instructionWord(sentence: string): string | null {
  const first = firstWord(sentence);
  return first !== undefined && INSTRUCTIONS.has(first) ? first : null;
}

/** The word of CONTROL_WORDS a button's or link's name opens with, or null. */
export function controlWord(name: string): string | null {
  const first = firstWord(name);
  return first !== undefined && CONTROL_OFFERS.has(first) ? first : null;
}

/** Every sentence of the blocks that opens with an instruction word, in page order. */
export function instructionsIn(blocks: readonly string[]): WordingHit[] {
  const hits: WordingHit[] = [];
  for (const block of blocks) {
    for (const sentence of sentencesOf(block)) {
      const word = instructionWord(sentence);
      if (word !== null) hits.push({ word, sentence });
    }
  }
  return hits;
}

/**
 * The verdict on one walk step: one line, saying what to do, for each instruction no entry of
 * `rules.wording` accepts, each entry for this step whose sentence the page no longer shows, each
 * enabled action whose name offers a change (CONTROL_WORDS), and each field the Viewer could
 * change that no entry of `rules.controls` for this step names. Empty when the step passes.
 */
export function judgeViewerStep<Step extends string>(
  at: Step,
  blocks: readonly string[],
  controls: readonly PageControl[],
  rules: ViewerRules<Step>,
): string[] {
  const mine = rules.wording.filter((entry) => entry.at === at);
  const accepted = new Set(mine.map((entry) => entry.text));
  const fieldsHere = rules.controls.filter((entry) => entry.at.includes(at));
  const report: string[] = [];

  const actionNames = new Set<string>();
  for (const control of controls) {
    const word = controlWord(control.name);
    if (control.kind === 'action' && word !== null) {
      actionNames.add(control.name.replace(/\s+/g, ' ').trim());
      report.push(
        `${at}: the ${control.role} "${control.name}" is enabled for the Viewer and offers a change ("${word}") their role cannot make: render it only when useCan(<key>) is true (apps/portal/src/session/AuthenticatedSession.tsx), as the media library does with "Add media"`,
      );
    }
    if (control.kind === 'field' && !fieldsHere.some(({ name }) => name.test(control.name))) {
      report.push(
        `${at}: the ${control.role} "${control.name}" can be changed by the Viewer, whose role changes nothing: make it read-only or disabled when useCan(<key>) is false, or, if it only changes what the page shows (a search, a filter), list its name for "${at}" in ${rules.controlsList} with the reason`,
      );
    }
  }

  const seen = new Set<string>();
  for (const hit of instructionsIn(blocks)) {
    seen.add(hit.sentence);
    if (accepted.has(hit.sentence) || actionNames.has(hit.sentence)) continue;
    report.push(
      `${at}: "${hit.sentence}" tells the Viewer to ${hit.word.toLowerCase()}, which their role cannot do (SCR-18): when the role cannot act, keep the fact and drop the instruction: put the text in a table of Guided in apps/portal/src/lib/guidance.ts, as MEDIA_ERROR_GUIDANCE (apps/portal/src/lib/mediaDetailFacts.ts) and contrastGuidance (apps/portal/src/lib/apps.ts) do, and show it with <Guidance permission=...> or guidanceText; if the word is not an instruction here, list the sentence for "${at}" in ${rules.wordingList} with the reason`,
    );
  }
  for (const entry of mine) {
    if (seen.has(entry.text)) continue;
    report.push(
      `${rules.wordingList} accepts "${entry.text}" on "${at}", which the page no longer shows: remove the entry`,
    );
  }
  return report;
}
