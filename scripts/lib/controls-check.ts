// Rules that keep docs/security/controls.json true (scripts/controls.ts; adoption plan section
// 5.2, step 45, D26). Each rule returns findings as messages that say what to do instead.
//   - the register reads: every control and residual has the fields its kind needs;
//   - an id names one residual of a review round (a register id RES-NN where review ids
//     repeat; a residual's round is its "round", or the round folder its source is in);
//   - its controls are the rows of docs/security/control-matrix.md, by id, and a control split
//     into parts (B2.1, B2.2) counts for its row;
//   - every threat of docs/security/threat-model.md has a control that something proves (not
//     "none"), and every threat or control an entry names exists. A residual never counts as
//     cover for a threat (D26);
//   - a "ci-step" control's `step` is a `run:` line of .github/workflows/ci.yml (or of the
//     workflow its `workflow` names) in a step that runs on every pull request, and a step
//     whose name carries a control id runs that control's `step` (CI_STEP_EXCEPTIONS lists the
//     dated exceptions);
//   - a manual control was verified at most 90 days before its review date, which has not
//     passed;
//   - a residual names its finding ids, a reason, an owner, who accepted it and when, and a
//     source path and line that exist and carry each of its ids as whole words, other than the
//     registers themselves; it has a guard (a test, or a describe that holds one, in a file a
//     Vitest project runs, whose title carries one of its ids) or a review date at most 90 days
//     ahead that has not passed;
//   - every register id (RES-NN) a file cites is a residual's, so a residual leaves the register
//     only with the lines that cite it, and one that lives in code has its source there; the
//     residuals of the backfilled rounds, which have no RES id and whose READMEs the outcome rule
//     does not read, are frozen by id in BACKFILLED_RESIDUALS, so one leaves only with its entry;
//   - the review dates due within WARN_DAYS are printed as a warning, not a failure, and the
//     register's "about" text names the first of them;
//   - a review round after the backfilled ones (BACKFILLED_ROUNDS) is a folder (no review file
//     sits directly in docs/reviews/) with a README whose outcome table has an ID column and a
//     row for every finding id the README names, in a table or in prose, each outcome starts with
//     Fixed, Accepted, Refuted or No change (a Fixed or Refuted cell keeps no part of its
//     finding), and each Accepted or No change id is the finding of a residual of that round
//     or, when it touches a client decision, cited with its round ("(round 9, GFX-04)") in
//     a row of the decisions register.
//   - (step 46) a test proves a control by carrying its id in brackets at the start of its
//     title, "[B2.2] title"; every id a title carries is a control of the register; a "test"
//     control is carried by a test that a Vitest project runs in full CI, and one carried
//     only by the browser suite is "e2e-only"; an "e2e-only" control is carried by a spec of the
//     browser suite and by no Vitest test, and its last passing run is at most 90 days before
//     its review date, which has not passed. The mutation that must fail each of those tests is
//     held by scripts/lib/mutations-check.ts.
import ts from 'typescript';
import { workflowRunSteps } from './playwright-configs.ts';
import { TEST_FILE } from './test-inventory.ts';
import { projectOf } from './vitest-projects.ts';
import { parseWorkflowYaml } from './workflow-yaml.ts';

export const CONTROLS_PATH = 'docs/security/controls.json';
export const MATRIX_PATH = 'docs/security/control-matrix.md';
export const THREAT_MODEL_PATH = 'docs/security/threat-model.md';
export const REVIEWS_DIR = 'docs/reviews/';
export const DECISIONS_PATH = 'docs/decisions-2026-11.md';
export const CI_WORKFLOW = '.github/workflows/ci.yml';
/** The registers: a residual's source is the record that accepts it, never a register line. */
const REGISTER_FILES: readonly string[] = [
  CONTROLS_PATH,
  'docs/security/mutations.json',
  'docs/shortcuts.json',
];

/**
 * Review rounds recorded before the outcome rule existed (D26). Their accepted residuals were
 * read by hand into the register at step 45; their outcome tables keep the words of their day.
 * A new round's folder is not added here: its README follows the rule.
 */
export const BACKFILLED_ROUNDS: readonly string[] = [
  '2026-11-16-backend-round-1',
  '2026-11-17-fix-verification-r1-r2',
  '2026-11-17-frontend-round-2',
  '2026-11-17-security-round-3',
  '2026-11-18-layouts-round-4',
  '2026-11-19-manual-user-test',
  '2026-11-19-pr29-review',
  '2026-11-19-user-test-fixes-round-5',
  '2026-11-20-stage-c-review',
  '2026-11-20-stage-c-roles-round-6',
  '2026-11-21-email-alerts-round-8',
];

/**
 * The residuals the backfilled rounds left, by round and finding id. Their READMEs are frozen
 * and the outcome rule does not read them, and their ids are not register ids that a line of
 * code cites, so nothing else would notice one deleted from the register (CX-01 and SCR-32 are
 * cited by AGENTS.md). A residual of these rounds leaves the register only with its entry here,
 * which a reviewer sees in the same change: when it is fixed, remove both and say which change
 * fixed it.
 */
export const BACKFILLED_RESIDUALS: readonly { round: string; ids: readonly string[] }[] = [
  { round: '2026-11-16-backend-round-1', ids: ['CX-01'] },
  { round: '2026-11-17-security-round-3', ids: ['SCU-02'] },
  { round: '2026-11-19-pr29-review', ids: ['UTX-04', 'UTX-06'] },
  {
    round: '2026-11-20-stage-c-review',
    ids: [
      'SCR-24',
      'SCR-25',
      'SCR-26',
      'SCR-27',
      'SCR-29',
      'SCR-30',
      'SCR-31',
      'SCR-32',
      'SCR-33',
      'SCR-35',
    ],
  },
  { round: '2026-11-20-stage-c-roles-round-6', ids: ['RCU-03'] },
  { round: '2026-11-21-email-alerts-round-8', ids: ['EAX-04', 'EAX-05', 'EAX-10', 'EAX-13'] },
];

/** How far ahead a review date may be set, and how old a manual verification may get. */
export const MAX_REVIEW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * The check counts days in UTC, as CI does, but an author writes the local day: in Australia
 * that is a day ahead of UTC until the late morning. So a day accepted or verified may be one
 * day after today's UTC date; review dates keep the strict UTC day.
 */
const LOCAL_DAY_SLACK_MS = DAY_MS;

/**
 * How a control is proven.
 *   test      a unit, component or integration test whose title carries the id, as [B2.2] does
 *             (step 46 reads the titles)
 *   ci-step   a command CI runs: `step` is a `run:` line of .github/workflows/ci.yml, or of the
 *             workflow `workflow` names, in a step no `if:` or `continue-on-error` can skip
 *   manual    an act of verification: `owner`, `lastVerified` and `reviewBy`
 *   e2e-only  proven by the browser suite alone, which blocks no merge yet (D14): `owner`, the
 *             day of the `lastRun` that passed it and a `reviewBy` date
 *   none      nothing proves it yet: not done, or TINNOX's to do; `owner` and `reason`
 */
export const PROOFS = ['test', 'ci-step', 'manual', 'e2e-only', 'none'] as const;
export type Proof = (typeof PROOFS)[number];

export interface Control {
  readonly id: string;
  readonly title: string;
  readonly threats: readonly string[];
  readonly proof: Proof;
  readonly step?: string;
  /** The workflow that runs `step`, when it is not .github/workflows/ci.yml. */
  readonly workflow?: string;
  readonly owner?: string;
  readonly reason?: string;
  readonly lastVerified?: string;
  readonly lastRun?: string;
  readonly reviewBy?: string;
}

/** A test that fails when the residual grows: a file and one of its test or describe titles. */
export interface Guard {
  readonly file: string;
  readonly title: string;
}

/** How "acceptedBy" begins for a residual recorded but not yet accepted; it then has no "acceptedOn". */
export const PENDING_ACCEPTANCE = "Pending the owner's acceptance";

export interface Residual {
  /** Ids the source line carries: finding ids, or a decision, card or rule name. */
  readonly findings: readonly string[];
  readonly reason: string;
  readonly owner: string;
  readonly acceptedBy: string;
  /** The day it was accepted; '' while acceptedBy begins with PENDING_ACCEPTANCE. */
  readonly acceptedOn: string;
  /** path:line of the record that accepts it, or of a comment carrying its id where it lives */
  readonly source: string;
  /** The review round (its folder under docs/reviews/) the finding came from, when the source
   * is not in that folder. */
  readonly round?: string;
  readonly controls?: readonly string[];
  readonly threats?: readonly string[];
  readonly guard?: Guard;
  readonly reviewBy?: string;
}

export interface Register {
  readonly controls: readonly Control[];
  readonly residuals: readonly Residual[];
}

export interface Doc {
  readonly path: string;
  readonly text: string;
}

/** What the rules may read of the repository. */
export interface Repo {
  /** tracked files and new files that are not ignored */
  readonly files: ReadonlySet<string>;
  read(path: string): string | undefined;
}

const ID = /^\S+$/;
const CONTROL_ID = /^[A-Z]\d+(?:\.\d+)*$/;
const THREAT_ID = /^T\d+$/;

function field(entry: unknown, name: string): unknown {
  return typeof entry === 'object' && entry !== null ? Reflect.get(entry, name) : undefined;
}

function text(entry: unknown, name: string): string | undefined {
  const value = field(entry, name);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function list(entry: unknown, name: string): string[] | undefined {
  const value = field(entry, name);
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined;
}

/** A calendar day as YYYY-MM-DD, in UTC milliseconds; undefined when it is not one. */
export function parseDay(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value
    ? undefined
    : time;
}

function days(from: number, to: number): number {
  return Math.round((to - from) / DAY_MS);
}

/**
 * Whether text names an id as a whole word. A substring match would let CX-01 pass on a line
 * that names only FCX-01, or D2 on a title that carries D24, so a residual could outlive its id.
 */
export function carriesId(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_])`).test(text);
}

/**
 * The register as the rules read it, and what is wrong with its shape. An entry with a field
 * missing is still returned when the rest can be read, so one run names every problem.
 */
export function readRegister(json: unknown): { register: Register; findings: string[] } {
  const findings: string[] = [];
  const at = (label: string, message: string) =>
    findings.push(`${CONTROLS_PATH}: ${label} ${message}`);
  const controlsField = field(json, 'controls');
  const residualsField = field(json, 'residuals');
  if (!Array.isArray(controlsField) || !Array.isArray(residualsField)) {
    findings.push(
      `${CONTROLS_PATH} must be an object with a "controls" array and a "residuals" array, kept apart so that a residual never counts as cover for a threat (D26)`,
    );
    return { register: { controls: [], residuals: [] }, findings };
  }

  const controls: Control[] = [];
  controlsField.forEach((entry: unknown, index) => {
    const id = text(entry, 'id');
    const label = `control ${id ?? `#${index + 1}`}`;
    const proof = PROOFS.find((p) => p === text(entry, 'proof'));
    const threats = list(entry, 'threats');
    if (id === undefined || !CONTROL_ID.test(id)) {
      at(
        label,
        'needs an "id": the row id of docs/security/control-matrix.md, such as B4, or a part of a row, such as B2.1',
      );
      return;
    }
    if (text(entry, 'title') === undefined)
      at(label, 'needs a "title": what the control does, in a few words');
    if (threats === undefined) {
      at(
        label,
        'needs "threats": the threat ids of docs/security/threat-model.md it covers, or [] for none',
      );
    }
    if (proof === undefined) {
      at(label, `needs a "proof", one of ${PROOFS.map((p) => `"${p}"`).join(', ')}`);
      return;
    }
    const need = (names: readonly string[], why: string) => {
      const missing = names.filter((name) => text(entry, name) === undefined);
      if (missing.length > 0)
        at(
          label,
          `is proven "${proof}", so it needs ${missing.map((m) => `"${m}"`).join(' and ')}: ${why}`,
        );
    };
    if (proof === 'ci-step') need(['step'], 'the command CI runs that proves it');
    if (proof === 'manual')
      need(
        ['owner', 'lastVerified', 'reviewBy'],
        'who verifies it, when they last did, and when they do it again',
      );
    if (proof === 'e2e-only')
      need(
        ['owner', 'lastRun', 'reviewBy'],
        'who owns it, the day the browser suite last passed it, and when it is looked at again',
      );
    if (proof === 'none')
      need(['owner', 'reason'], 'who owns the gap, and why nothing proves it yet');
    controls.push({
      id,
      title: text(entry, 'title') ?? '',
      threats: threats ?? [],
      proof,
      ...optional(entry, [
        'step',
        'workflow',
        'owner',
        'reason',
        'lastVerified',
        'lastRun',
        'reviewBy',
      ]),
    });
  });

  const residuals: Residual[] = [];
  residualsField.forEach((entry: unknown, index) => {
    const ids = list(entry, 'findings');
    const label = `residual ${ids?.join(', ') || `#${index + 1}`}`;
    if (ids === undefined || ids.length === 0 || !ids.every((id) => ID.test(id))) {
      at(
        label,
        'needs "findings": the ids its source line carries (a finding id such as CX-01, or a decision, card or rule name), one word each',
      );
      return;
    }
    // A residual recorded for the owner's decision says so in acceptedBy and has no acceptedOn
    // yet: a day there would read as an acceptance that did not happen.
    const pending = text(entry, 'acceptedBy')?.startsWith(PENDING_ACCEPTANCE) === true;
    if (pending && field(entry, 'acceptedOn') !== undefined) {
      at(
        label,
        `has "acceptedOn" while "acceptedBy" says "${PENDING_ACCEPTANCE}": leave "acceptedOn" out until the owner accepts it, then give that day and who accepted it`,
      );
    }
    const missing = [
      'reason',
      'owner',
      'acceptedBy',
      ...(pending ? [] : ['acceptedOn']),
      'source',
    ].filter((name) => text(entry, name) === undefined);
    if (missing.length > 0) {
      at(
        label,
        `needs ${missing.map((m) => `"${m}"`).join(', ')}: why it is kept, who owns it, who accepted it and on which day, and the path:line of the record that accepts it or of a comment carrying its id where it lives`,
      );
    }
    const guardField = field(entry, 'guard');
    const guard =
      guardField === undefined
        ? undefined
        : { file: text(guardField, 'file') ?? '', title: text(guardField, 'title') ?? '' };
    if (guard !== undefined && (guard.file === '' || guard.title === '')) {
      at(
        label,
        'has a "guard" without a "file" and a "title": name the test file and the exact title of the test or describe block that fails when the residual grows',
      );
    }
    for (const name of ['controls', 'threats'] as const) {
      if (field(entry, name) !== undefined && list(entry, name) === undefined) {
        at(label, `has "${name}" that is not a list of ids`);
      }
    }
    residuals.push({
      findings: ids,
      reason: text(entry, 'reason') ?? '',
      owner: text(entry, 'owner') ?? '',
      acceptedBy: text(entry, 'acceptedBy') ?? '',
      acceptedOn: text(entry, 'acceptedOn') ?? '',
      source: text(entry, 'source') ?? '',
      ...(list(entry, 'controls') === undefined ? {} : { controls: list(entry, 'controls') }),
      ...(list(entry, 'threats') === undefined ? {} : { threats: list(entry, 'threats') }),
      ...(guard === undefined ? {} : { guard }),
      ...optional(entry, ['round', 'reviewBy']),
    });
  });

  const seen = new Set<string>();
  for (const control of controls) {
    if (seen.has(control.id)) at(`control ${control.id}`, 'is listed twice: keep one entry per id');
    seen.add(control.id);
  }
  // An id names one residual of a round, so a search for it with its round finds that entry
  // alone, and the outcome rule matches an accepted id to the residual of its own round. The
  // reviews of groups B to E reuse their ids (SEC-1, FE-5) for different findings and have no
  // round folder, so those residuals carry a register id of their own (RES-01 and on).
  const owners = new Map<string, { id: string; round: string | undefined; count: number }>();
  for (const residual of residuals) {
    const round = residualRound(residual);
    for (const id of new Set(residual.findings)) {
      const key = `${round ?? ''} ${id}`;
      const owner = owners.get(key) ?? { id, round, count: 0 };
      owners.set(key, { ...owner, count: owner.count + 1 });
    }
  }
  for (const { id, round, count } of owners.values()) {
    if (count > 1) {
      at(
        `residual id ${id}`,
        `is listed in ${String(count)} residuals${round === undefined ? '' : ` of round ${round}`}: give each its own id (the next free RES-NN when the finding ids repeat), and keep a shared finding id in the reason; a finding of another review round names that round in "round" or cites its README as the source`,
      );
    }
  }
  return { register: { controls, residuals }, findings };
}

/**
 * The review round a residual's finding came from: its "round", or else the folder under
 * docs/reviews/ of its source; undefined for a residual of no round folder.
 */
export function residualRound(residual: Residual): string | undefined {
  return residual.round ?? /^docs\/reviews\/([^/]+)\//.exec(residual.source)?.[1];
}

function optional(entry: unknown, names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = text(entry, name);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/** The cells of a markdown table row, or null for a line that is not one. */
function cells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  return trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/** The first cell of every table row whose first cell matches, with its line. */
function rowIds(markdown: string, pattern: RegExp): { id: string; line: number }[] {
  return markdown.split('\n').flatMap((line, index) => {
    const first = cells(line)?.[0];
    return first !== undefined && pattern.test(first) ? [{ id: first, line: index + 1 }] : [];
  });
}

/** The row ids of the control matrix (B1, F1, S1, E1, P1 and so on). */
export function matrixIds(matrix: string): { id: string; line: number }[] {
  return rowIds(matrix, /^[A-Z]\d+$/);
}

/** The threat ids of the threat model's tables (T1 to T17). */
export function threatIds(threatModel: string): Set<string> {
  return new Set(rowIds(threatModel, THREAT_ID).map((row) => row.id));
}

/**
 * The register's controls are the matrix's rows: each row is registered, by its own id or in
 * parts (B2.1), and each control is a row or a part of one.
 */
export function checkMatrixRows(register: Register, matrix: string): string[] {
  const rows = matrixIds(matrix);
  const rowSet = new Set(rows.map((row) => row.id));
  const findings: string[] = [];
  for (const row of rows) {
    const covered = register.controls.some((c) => c.id === row.id || c.id.startsWith(`${row.id}.`));
    if (!covered) {
      findings.push(
        `${MATRIX_PATH}:${row.line}: row ${row.id} is not in ${CONTROLS_PATH}: add a control with id "${row.id}", its threats and its proof`,
      );
    }
  }
  for (const control of register.controls) {
    const row = control.id.split('.')[0] ?? control.id;
    if (!rowSet.has(row)) {
      findings.push(
        `${CONTROLS_PATH}: control ${control.id} is not a row of ${MATRIX_PATH}: give the matrix a row with id ${row}, or remove the control`,
      );
    }
  }
  return findings;
}

/**
 * Every threat has a control that something proves, and every id an entry names exists. A
 * residual never covers a threat: it is what a control leaves (D26). Nor does a control marked
 * "none": nothing proves it yet, so it answers a threat no better than a residual does.
 */
export function checkThreats(register: Register, threatModel: string): string[] {
  const threats = threatIds(threatModel);
  const findings: string[] = [];
  const named = (owner: string, ids: readonly string[]) => {
    for (const id of ids) {
      if (!threats.has(id)) {
        findings.push(
          `${CONTROLS_PATH}: ${owner} names threat ${id}, which is not a row of ${THREAT_MODEL_PATH}: use a threat id of its table`,
        );
      }
    }
  };
  for (const control of register.controls) named(`control ${control.id}`, control.threats);
  for (const residual of register.residuals) {
    named(`residual ${residual.findings.join(', ')}`, residual.threats ?? []);
  }
  const proven = register.controls.filter((c) => c.proof !== 'none');
  const covered = new Set(proven.flatMap((c) => c.threats));
  for (const threat of [...threats].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))) {
    if (covered.has(threat)) continue;
    const unproven = register.controls
      .filter((c) => c.proof === 'none' && c.threats.includes(threat))
      .map((c) => c.id);
    findings.push(
      unproven.length > 0
        ? `threat ${threat} is answered only by ${unproven.join(', ')}, marked "none": nothing proves ${unproven.length > 1 ? 'them' : 'it'} yet, so the threat has no control: prove one (a test, a CI step, a manual verification) or add the control that answers it to ${MATRIX_PATH} and ${CONTROLS_PATH}`
        : `threat ${threat} has no control: add the control that answers it to ${MATRIX_PATH} and ${CONTROLS_PATH} with "${threat}" in its threats (a residual does not count)`,
    );
  }
  return findings;
}

/** A control whose `step` the CI rule leaves alone for now, with the day and the reason. */
export interface CiStepException {
  readonly id: string;
  readonly since: string;
  readonly reason: string;
}

/**
 * The ci-step controls whose `step` is not yet a command a workflow runs, each with the day and
 * the reason; an entry the rule no longer needs fails, so the list cannot outlive its reason.
 * Empty since batch B of the group F review fixes made S14, whose `step` named the workflow
 * file, a manual control. Its owner checks the CI and push secret scan triggers in Actions.
 */
export const CI_STEP_EXCEPTIONS: readonly CiStepException[] = [];

const STEP_TAG = /\[([A-Z]\d+(?:\.\d+)*)\]/g;

/**
 * A "ci-step" control is proven by a command a workflow runs on every pull request: its `step`
 * is one line of the `run:` of a step in .github/workflows/ci.yml (or the workflow its
 * `workflow` names) that no `if:`, `continue-on-error` or skippable job can skip, as
 * scripts/lib/playwright-configs.ts reads them. The tie is the command, not the step's name:
 * renaming a step changes nothing it proves, while changing the command does, and most steps
 * have no name. A step whose name carries a control id ("[B1.1]") runs that control's `step`,
 * so the id in the name is read too.
 * @param workflows the text of each workflow the controls name, by path; a missing one is absent
 */
export function checkCiSteps(
  register: Register,
  workflows: ReadonlyMap<string, string>,
  exceptions: readonly CiStepException[] = CI_STEP_EXCEPTIONS,
): string[] {
  const findings: string[] = [];
  const steps = new Map<string, ReturnType<typeof workflowRunSteps>>();
  for (const [path, text] of workflows) {
    try {
      steps.set(path, workflowRunSteps(path, parseWorkflowYaml(text)));
    } catch (error) {
      findings.push(
        `${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const lines = (command: string) => command.split('\n').map((line) => line.trim());
  const excepted = new Map(exceptions.map((e) => [e.id, e]));
  const ciControls = register.controls.filter((c) => c.proof === 'ci-step');
  for (const control of ciControls) {
    const workflow = control.workflow ?? CI_WORKFLOW;
    const label = `${CONTROLS_PATH}: control ${control.id} is proven by "ci-step"`;
    let problem: string | undefined;
    if (!workflow.startsWith('.github/workflows/')) {
      problem = `${label}, but its "workflow" ${workflow} is not under .github/workflows/: name the workflow that runs "${control.step ?? ''}"`;
    } else if (!workflows.has(workflow)) {
      problem = `${label}, but ${workflow} is not a file of the repository: name the workflow that runs "${control.step ?? ''}"`;
    } else if (control.step !== undefined && steps.has(workflow)) {
      const running = (steps.get(workflow) ?? []).filter((step) =>
        lines(step.command).includes(control.step ?? ''),
      );
      const ungated = running.filter((step) => step.gate === null);
      if (running.length === 0) {
        problem = `${label}, but no step of ${workflow} runs "${control.step}": give "step" the exact \`run:\` line of the step that proves it, add that step to ${workflow} with no \`if:\` and no \`continue-on-error\`, or change its proof`;
      } else if (ungated.length === 0) {
        problem = `${label}, but every step of ${workflow} that runs "${control.step}" can be skipped on a pull request (${running.map((step) => `${step.where}: ${step.gate ?? ''}`).join('; ')}): run it in a step and job with no \`if:\` and no \`continue-on-error\`, on a workflow that runs on every pull request`;
      }
    }
    // An unreadable workflow is a finding of its own; its steps cannot be judged.
    if (problem === undefined && !steps.has(workflow)) continue;
    const exception = excepted.get(control.id);
    if (exception !== undefined) {
      if (problem === undefined) {
        findings.push(
          `scripts/lib/controls-check.ts: CI_STEP_EXCEPTIONS still lists ${control.id} (since ${exception.since}), but its step now passes the rule: remove the entry`,
        );
      }
      continue;
    }
    if (problem !== undefined) findings.push(problem);
  }
  for (const exception of exceptions) {
    if (!ciControls.some((c) => c.id === exception.id)) {
      findings.push(
        `scripts/lib/controls-check.ts: CI_STEP_EXCEPTIONS lists ${exception.id} (since ${exception.since}), which is no "ci-step" control of ${CONTROLS_PATH}: remove the entry`,
      );
    }
  }
  const controls = new Map(register.controls.map((c) => [c.id, c]));
  for (const [path, list] of steps) {
    for (const step of list) {
      for (const [, id = ''] of (step.name ?? '').matchAll(STEP_TAG)) {
        const control = controls.get(id);
        const runs =
          control?.proof === 'ci-step' &&
          (control.workflow ?? CI_WORKFLOW) === path &&
          lines(step.command).includes(control.step ?? '');
        if (!runs) {
          findings.push(
            `${step.where} is named "${step.name ?? ''}", which carries [${id}], but ${control === undefined ? `${id} is no control of ${CONTROLS_PATH}` : control.proof === 'ci-step' ? `control ${id}'s "step" is not a line of this step's \`run:\`` : `control ${id} is proven by "${control.proof}", not by this step`}: carry the id of the ci-step control whose "step" this step runs, or take it out of the name`,
          );
        }
      }
    }
  }
  return findings;
}

/**
 * A manual control is verified again before its review date, which is at most 90 days after
 * its last verification.
 * @param today YYYY-MM-DD in UTC
 */
export function checkManualControls(register: Register, today: string): string[] {
  const now = parseDay(today);
  if (now === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const findings: string[] = [];
  for (const control of register.controls.filter((c) => c.proof === 'manual')) {
    const label = `${CONTROLS_PATH}: manual control ${control.id}`;
    const verified = parseDay(control.lastVerified);
    const review = parseDay(control.reviewBy);
    if (control.lastVerified !== undefined && verified === undefined) {
      findings.push(
        `${label}: lastVerified must be a date as YYYY-MM-DD, got "${control.lastVerified}"`,
      );
    } else if (verified !== undefined && verified > now + LOCAL_DAY_SLACK_MS) {
      findings.push(
        `${label}: lastVerified ${control.lastVerified} is in the future: give the day it was verified`,
      );
    }
    if (control.reviewBy !== undefined && review === undefined) {
      findings.push(`${label}: reviewBy must be a date as YYYY-MM-DD, got "${control.reviewBy}"`);
    } else if (review !== undefined && review < now) {
      findings.push(
        `${label} passed its review date ${control.reviewBy}: verify again and update lastVerified and reviewBy`,
      );
    } else if (
      review !== undefined &&
      verified !== undefined &&
      days(verified, review) > MAX_REVIEW_DAYS
    ) {
      findings.push(
        `${label}: reviewBy ${control.reviewBy} is more than ${MAX_REVIEW_DAYS} days after lastVerified ${control.lastVerified}: set it at most ${MAX_REVIEW_DAYS} days after the verification`,
      );
    }
  }
  return findings;
}

/** A test or describe title, with its line, as a test runner would see it written. */
export interface TestTitle {
  readonly title: string;
  readonly line: number;
}

const TEST_CALLS = new Set(['it', 'test', 'describe', 'suite']);

/**
 * The name a test call starts from: `it` in `it(...)`, `it.only(...)`, `test.describe.serial(...)`
 * and `it.each(table)(...)`, whose format string is the title with its placeholders.
 */
function testCallRoot(callee: ts.Expression): string | undefined {
  let node = callee;
  while (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) node = node.expression;
  return ts.isIdentifier(node) && TEST_CALLS.has(node.text) ? node.text : undefined;
}

/** The literal strings a title argument can be: itself, or each literal branch of a condition. */
function literalTitles(node: ts.Expression): ts.StringLiteralLike[] {
  if (ts.isParenthesizedExpression(node)) return literalTitles(node.expression);
  if (ts.isConditionalExpression(node))
    return [...literalTitles(node.whenTrue), ...literalTitles(node.whenFalse)];
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? [node] : [];
}

/**
 * The literal titles of a test file's tests and describe blocks, `it.each`'s format string
 * among them, and each literal branch of a title chosen by a condition. A title built at run
 * time (a template with a placeholder, a variable) is not read: a guard or a control id is
 * written in a title as one string.
 */
export function testTitles(path: string, source: string): TestTitle[] {
  const file = sourceFile(path, source);
  const titles: TestTitle[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && testCallRoot(node.expression) !== undefined) {
      const first = node.arguments[0];
      for (const literal of first === undefined ? [] : literalTitles(first)) {
        const { line } = file.getLineAndCharacterOfPosition(literal.getStart(file));
        titles.push({ title: literal.text, line: line + 1 });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return titles;
}

/** The test calls (it, test, describe and their modifiers) of a file whose literal title is `title`. */
function callsTitled(file: ts.SourceFile, title: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && testCallRoot(node.expression) !== undefined) {
      const first = node.arguments[0];
      if (first !== undefined && literalTitles(first).some((l) => l.text === title)) {
        calls.push(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return calls;
}

function sourceFile(path: string, source: string): ts.SourceFile {
  const kind = path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
}

/** Whether a test call is a describe block (`describe`, `suite`, `test.describe.serial`). */
function isDescribe(call: ts.CallExpression): boolean {
  let node: ts.Expression = call.expression;
  for (;;) {
    if (ts.isIdentifier(node)) return node.text === 'describe' || node.text === 'suite';
    if (ts.isPropertyAccessExpression(node)) {
      if (node.name.text === 'describe') return true;
      node = node.expression;
    } else if (ts.isCallExpression(node)) {
      node = node.expression;
    } else {
      return false;
    }
  }
}

/**
 * Whether the title names a test, or a describe that holds one: a guard that is an empty
 * describe fails nothing, however the residual grows.
 */
export function titleHoldsTest(path: string, source: string, title: string): boolean {
  const holds = (node: ts.Node): boolean =>
    (ts.isCallExpression(node) &&
      testCallRoot(node.expression) !== undefined &&
      !isDescribe(node)) ||
    ts.forEachChild(node, holds) === true;
  return callsTitled(sourceFile(path, source), title).some(
    (call) => !isDescribe(call) || call.arguments.slice(1).some(holds),
  );
}

/**
 * The text of each test or describe call titled `title`, as its tokens, comments and layout left
 * out: what a mutation's run saw of the test, so that editing the test's body (an assertion
 * taken out) makes the record ask for a new run, and reformatting it does not. Commas and
 * semicolons count as layout, since Prettier adds and drops trailing ones as it wraps a line.
 * Undefined when no call has that title.
 */
export function testSource(path: string, source: string, title: string): string | undefined {
  const file = sourceFile(path, source);
  const calls = callsTitled(file, title);
  if (calls.length === 0) return undefined;
  const tokens: string[] = [];
  const leaves = (node: ts.Node): void => {
    const children = node.getChildren(file);
    if (children.length > 0) {
      for (const child of children) leaves(child);
      return;
    }
    const text = ts.isJsxText(node) ? node.getText(file).trim() : node.getText(file);
    if (text !== '' && text !== ',' && text !== ';') tokens.push(text);
  };
  for (const call of calls) leaves(call);
  return tokens.join('\n');
}

/**
 * The browser suite (tests/playwright.config.ts). It runs on every pull request and nightly but
 * blocks no merge yet (D14), so a control only it proves is "e2e-only". The stackless layout
 * checks that the quality job runs from it (tests/playwright.layout.config.ts) are counted with
 * it: a control id on one of them asks for "e2e-only", the stricter reading.
 */
export const BROWSER_SUITE_DIR = 'tests/e2e/';

/** A title of a test file that carries control ids at its start. */
export interface TaggedTitle {
  readonly path: string;
  readonly line: number;
  readonly title: string;
  readonly ids: readonly string[];
}

const LEADING_TAGS = /^(?:\[[A-Z]\d+(?:\.\d+)*\])+/;
const BRACKETED_ID = /\[([A-Z]\d+(?:\.\d+)*)\]/g;

/**
 * The control ids a title carries at its start ("[B1.1][B2.1] title"), and those it carries in
 * brackets anywhere else, which prove nothing: the rules read the start only.
 */
export function titleTags(title: string): { ids: string[]; misplaced: string[] } {
  const lead = LEADING_TAGS.exec(title)?.[0] ?? '';
  const ids = [...lead.matchAll(BRACKETED_ID)].map((m) => m[1] ?? '');
  const misplaced = [...title.slice(lead.length).matchAll(BRACKETED_ID)].map((m) => m[1] ?? '');
  return { ids, misplaced };
}

/**
 * The titles of the repository's test files that carry control ids, and a finding for each id
 * written in brackets away from the start of its title.
 */
export function taggedTitles(repo: Repo): { tagged: TaggedTitle[]; findings: string[] } {
  const tagged: TaggedTitle[] = [];
  const findings: string[] = [];
  for (const path of [...repo.files].filter((f) => TEST_FILE.test(f)).sort()) {
    const source = repo.read(path);
    if (source === undefined) continue;
    for (const { title, line } of testTitles(path, source)) {
      const { ids, misplaced } = titleTags(title);
      if (ids.length > 0) tagged.push({ path, line, title, ids });
      if (misplaced.length > 0) {
        findings.push(
          `${path}:${String(line)} writes ${misplaced.map((id) => `[${id}]`).join('')} inside its title: a control id proves the test only at the start of the title, as "[B2.2] title"; move it there, or drop the brackets`,
        );
      }
    }
  }
  return { tagged, findings };
}

function where(titles: readonly TaggedTitle[]): string {
  const shown = titles.slice(0, 3).map((t) => `${t.path}:${String(t.line)}`);
  return `${shown.join(', ')}${titles.length > 3 ? ` and ${String(titles.length - 3)} more` : ''}`;
}

/**
 * The tag and e2e-only rules (section 5.2): every id a title carries is a control, in a file a
 * Vitest project or the browser suite runs; a "test" control is carried by a Vitest test, which
 * runs in full CI; a control carried only by the browser suite is "e2e-only", carried by a
 * spec and by no Vitest test, with a last run at most
 * 90 days before a review date that has not passed; a "none" control, which nothing proves, is
 * carried by no test.
 * @param today YYYY-MM-DD in UTC
 */
export function checkTags(
  register: Register,
  tagged: readonly TaggedTitle[],
  today: string,
): string[] {
  const now = parseDay(today);
  if (now === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const findings: string[] = [];
  const controls = new Map(register.controls.map((c) => [c.id, c]));
  for (const title of tagged) {
    for (const id of title.ids.filter((i) => !controls.has(i))) {
      const parts = register.controls.filter((c) => c.id.startsWith(`${id}.`)).map((c) => c.id);
      findings.push(
        parts.length > 0
          ? `${title.path}:${String(title.line)} carries [${id}], a row ${CONTROLS_PATH} registers in parts: carry the part it proves (${parts.join(', ')})`
          : `${title.path}:${String(title.line)} carries [${id}], which is not in ${CONTROLS_PATH}: carry the id of a control it proves, or register the control`,
      );
    }
  }
  const inBrowser = (t: TaggedTitle) => t.path.startsWith(BROWSER_SUITE_DIR);
  const inVitest = (t: TaggedTitle) => projectOf(t.path) !== undefined;
  for (const title of tagged.filter((t) => !inBrowser(t) && !inVitest(t))) {
    findings.push(
      `${title.path}:${String(title.line)} carries ${title.ids.map((id) => `[${id}]`).join('')}, but no Vitest project runs ${title.path} and it is not a spec of ${BROWSER_SUITE_DIR}, so it proves nothing: move the test where a project of vitest.config.ts includes it (the lists are in scripts/lib/vitest-projects.ts)`,
    );
  }
  const carrying = (id: string) => tagged.filter((t) => t.ids.includes(id));
  for (const control of register.controls) {
    const titles = carrying(control.id);
    const vitest = titles.filter(inVitest);
    const browser = titles.filter(inBrowser);
    if (control.proof === 'test' && vitest.length === 0) {
      findings.push(
        browser.length > 0
          ? `control ${control.id} is proven only by ${where(browser)}; the browser suite does not block a merge yet (D14): add a unit or integration test that carries [${control.id}], or mark it "e2e-only" with owner, lastRun and reviewBy in ${CONTROLS_PATH}`
          : `control ${control.id} is marked "test" but no test title carries [${control.id}]: tag the test that proves it, or change its proof in ${CONTROLS_PATH}`,
      );
    }
    if (control.proof === 'none' && titles.length > 0) {
      findings.push(
        `control ${control.id} is marked "none", nothing proves it, but ${where(titles)} carries [${control.id}]: change its proof in ${CONTROLS_PATH} to what the test proves, or take the id off the title`,
      );
    }
    if (control.proof !== 'e2e-only') continue;
    const label = `${CONTROLS_PATH}: e2e-only control ${control.id}`;
    if (vitest.length > 0) {
      findings.push(
        `${label} is carried by ${where(vitest)}, which a Vitest project runs in full CI: make its proof "test" and drop lastRun and reviewBy`,
      );
    } else if (browser.length === 0) {
      findings.push(
        `${label} is carried by no spec of ${BROWSER_SUITE_DIR}: put [${control.id}] at the start of the title of the browser test that proves it, or change its proof`,
      );
    }
    const run = parseDay(control.lastRun);
    const review = parseDay(control.reviewBy);
    if (control.lastRun !== undefined && run === undefined) {
      findings.push(`${label}: lastRun must be a date as YYYY-MM-DD, got "${control.lastRun}"`);
    } else if (run !== undefined && run > now + LOCAL_DAY_SLACK_MS) {
      findings.push(
        `${label}: lastRun ${control.lastRun} is in the future: give the day of the browser run that passed it`,
      );
    }
    if (control.reviewBy !== undefined && review === undefined) {
      findings.push(`${label}: reviewBy must be a date as YYYY-MM-DD, got "${control.reviewBy}"`);
    } else if (review !== undefined && review < now) {
      findings.push(
        `${label} passed its review date ${control.reviewBy}: find a browser run on main that passed it, then update lastRun and reviewBy, or prove it with a unit or integration test`,
      );
    } else if (review !== undefined && run !== undefined && days(run, review) > MAX_REVIEW_DAYS) {
      findings.push(
        `${label}: reviewBy ${control.reviewBy} is more than ${String(MAX_REVIEW_DAYS)} days after lastRun ${control.lastRun}: set it at most ${String(MAX_REVIEW_DAYS)} days after that run`,
      );
    }
  }
  return findings;
}

/**
 * Each residual is accepted on the record, by someone, on a day; its source line carries its
 * ids; and it has a guard test whose title carries one of them, or a review date that has not
 * passed and is at most 90 days ahead (D26).
 * @param today YYYY-MM-DD in UTC
 */
export function checkResiduals(register: Register, repo: Repo, today: string): string[] {
  const now = parseDay(today);
  if (now === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const controlIds = new Set(register.controls.map((c) => c.id));
  const findings: string[] = [];
  for (const residual of register.residuals) {
    const name = residual.findings.join(', ');
    const label = `${CONTROLS_PATH}: residual ${name}`;

    const accepted = parseDay(residual.acceptedOn);
    if (residual.acceptedOn !== '' && accepted === undefined) {
      findings.push(
        `${label}: acceptedOn must be a date as YYYY-MM-DD, got "${residual.acceptedOn}"`,
      );
    } else if (accepted !== undefined && accepted > now + LOCAL_DAY_SLACK_MS) {
      findings.push(
        `${label}: acceptedOn ${residual.acceptedOn} is in the future: give the day it was accepted`,
      );
    }

    for (const id of residual.controls ?? []) {
      if (!controlIds.has(id)) {
        findings.push(
          `${label} names control ${id}, which is not in ${CONTROLS_PATH}: use the id of the control it leaves a gap in`,
        );
      }
    }

    findings.push(...checkSource(label, residual, repo));

    if (residual.round !== undefined) {
      const folder = `${REVIEWS_DIR}${residual.round}/`;
      const sourceRound = /^docs\/reviews\/([^/]+)\//.exec(residual.source)?.[1];
      if (![...repo.files].some((path) => path.startsWith(folder))) {
        findings.push(
          `${label}: round ${residual.round} is not a folder of ${REVIEWS_DIR}: name the folder of the review round its finding came from`,
        );
      } else if (sourceRound !== undefined && sourceRound !== residual.round) {
        findings.push(
          `${label}: round ${residual.round} differs from the round of its source, ${sourceRound}: cite that round's README or a code comment as the source, or drop "round"`,
        );
      }
    }

    const guarded = residual.guard !== undefined;
    if (residual.guard !== undefined)
      findings.push(...checkGuard(label, residual, residual.guard, repo));
    if (residual.reviewBy !== undefined) {
      const review = parseDay(residual.reviewBy);
      if (review === undefined) {
        findings.push(
          `${label}: reviewBy must be a date as YYYY-MM-DD, got "${residual.reviewBy}"`,
        );
      } else if (review < now) {
        findings.push(
          `${label} passed its review date ${residual.reviewBy}: ${residual.owner === '' ? 'its owner' : residual.owner} reviews the entry and decides again whether it stays, then sets a new reviewBy at most ${MAX_REVIEW_DAYS} days ahead, or adds a guard test whose title carries ${residual.findings[0] ?? 'its id'}`,
        );
      } else if (days(now, review) > MAX_REVIEW_DAYS) {
        findings.push(
          `${label}: reviewBy ${residual.reviewBy} is more than ${MAX_REVIEW_DAYS} days ahead: set it at most ${MAX_REVIEW_DAYS} days ahead, or add a guard test whose title carries ${residual.findings[0] ?? 'its id'}`,
        );
      }
    } else if (!guarded) {
      findings.push(
        `${label} has no guard test whose title carries ${residual.findings.join(' or ')} and no review date within ${MAX_REVIEW_DAYS} days: add "guard" (a test file and the title of a test that fails when the residual grows) or "reviewBy"`,
      );
    }
  }
  return findings;
}

function checkSource(label: string, residual: Residual, repo: Repo): string[] {
  if (residual.source === '') return [];
  const match = /^(.+):(\d+)$/.exec(residual.source);
  const path = match?.[1];
  const lineNumber = Number(match?.[2]);
  if (path === undefined || !Number.isInteger(lineNumber) || lineNumber < 1) {
    return [
      `${label}: source "${residual.source}" must be path:line, the line of the record that accepts it or of a comment carrying its id where it lives`,
    ];
  }
  if (REGISTER_FILES.includes(path)) {
    return [
      `${label}: source ${residual.source} is a line of a register, which carries its id whatever happens to the residual: cite the review record, decision or code comment that accepts it`,
    ];
  }
  const content = repo.files.has(path) ? repo.read(path) : undefined;
  if (content === undefined) {
    return [
      `${label}: source ${path} is not a repository file: cite the review record, decision or code comment that accepts it`,
    ];
  }
  const lines = content.split('\n');
  const line = lines[lineNumber - 1];
  const absent = residual.findings.filter((id) => line === undefined || !carriesId(line, id));
  if (absent.length === 0) return [];
  const elsewhere = lines.flatMap((text, index) =>
    absent.every((id) => carriesId(text, id)) ? [index + 1] : [],
  );
  const hint =
    elsewhere.length > 0
      ? `; it is on ${elsewhere
          .slice(0, 3)
          .map((n) => `${path}:${n}`)
          .join(', ')}`
      : `; ${path} does not carry it on any line`;
  return [
    `${label}: source line ${residual.source} does not carry ${absent.join(' and ')}: point "source" at the line that accepts it${hint}`,
  ];
}

function checkGuard(label: string, residual: Residual, guard: Guard, repo: Repo): string[] {
  if (guard.file === '' || guard.title === '') return [];
  const content = repo.files.has(guard.file) ? repo.read(guard.file) : undefined;
  if (content === undefined) {
    return [
      `${label}: guard file ${guard.file} is not a repository file: name the test file that holds the guard`,
    ];
  }
  const findings: string[] = [];
  if (projectOf(guard.file) === undefined) {
    findings.push(
      `${label}: guard file ${guard.file} is run by no Vitest project, so its test fails nothing in full CI: move the guard into a test file a project of vitest.config.ts runs (the lists are in scripts/lib/vitest-projects.ts)`,
    );
  } else if (!testTitles(guard.file, content).some((t) => t.title === guard.title)) {
    findings.push(
      `${label}: ${guard.file} has no test or describe titled "${guard.title}": copy the title exactly as written, or name the test that guards it`,
    );
  } else if (!titleHoldsTest(guard.file, content, guard.title)) {
    findings.push(
      `${label}: the guard "${guard.title}" in ${guard.file} is a describe that holds no test, so nothing fails when the residual grows: name a test, or a describe that holds the test that guards it`,
    );
  }
  if (!residual.findings.some((id) => carriesId(guard.title, id))) {
    findings.push(
      `${label}: the guard title "${guard.title}" does not carry ${residual.findings.join(' or ')}: put the id in the title, as "(round 3, SCU-02)" does, so a reader of the test knows what it holds`,
    );
  }
  return findings;
}

/** A register id of a residual (RES-NN), as a whole word. */
const REGISTER_ID = /(?<![A-Za-z0-9_-])RES-\d+(?![A-Za-z0-9_])/g;

/**
 * Files that cite register ids as fixtures of the checks' own unit tests, not as residuals: their
 * ids name nothing in the register.
 */
export const CITATION_FIXTURES: readonly string[] = [
  'scripts/lib/controls-check.test.ts',
  'scripts/lib/mutations-check.test.ts',
  'scripts/lib/shortcuts-check.test.ts',
];

/**
 * Files the citation rule does not read: binaries, the dated records under docs/reviews/, and the
 * board (STATUS.md), which changes on the default branch through the status CLI, apart from the
 * pull request that adds or removes a residual: a card may name a residual before its pull request
 * lands or after it leaves.
 */
const NOT_CITING =
  /(?:^docs\/reviews\/|^STATUS\.md$|\.(?:png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf|mp4|webm|mov|mp3|wav|pdf|zip|gz)$)/i;

/** A document: a citation there records the residual, it is not where the residual lives. */
function isDocument(path: string): boolean {
  return path.startsWith('docs/') || path === 'AGENTS.md' || path.startsWith('.cursor/');
}

/** Test code: a guard's title carries the id it guards, which is not where the residual lives. */
function isTestCode(path: string): boolean {
  return TEST_FILE.test(path) || /\.test-support\.[cm]?[jt]sx?$/.test(path);
}

/**
 * Every register id (RES-NN) a file cites is a residual's: the comment beside a residual in the
 * code, AGENTS.md, the security documents and the shortcut ledger name residuals by it, so a
 * residual deleted from the register while a line still cites it fails, and a residual leaves
 * only with the lines that cite it. A count of residuals would be no guard: they leave when
 * fixed. A residual cited in code (not a test, not a document) has its source in code, so it
 * cannot outlive the comment that marks it there.
 */
export function checkResidualCitations(register: Register, repo: Repo): string[] {
  const findings: string[] = [];
  const registered = new Set(register.residuals.flatMap((r) => r.findings));
  const inCode = new Map<string, string>();
  for (const path of [...repo.files].sort()) {
    if (path === CONTROLS_PATH || CITATION_FIXTURES.includes(path) || NOT_CITING.test(path)) {
      continue;
    }
    const text = repo.read(path);
    if (text === undefined || !text.includes('RES-')) continue;
    text.split('\n').forEach((line, index) => {
      for (const [id] of line.matchAll(REGISTER_ID)) {
        const at = `${path}:${String(index + 1)}`;
        if (!registered.has(id)) {
          findings.push(
            `${at} cites ${id}, which no residual of ${CONTROLS_PATH} lists: a residual leaves the register only with the lines that cite it, so remove or reword this citation in the same change, or restore the residual if it still holds`,
          );
        } else if (!isDocument(path) && !isTestCode(path) && !inCode.has(id)) {
          inCode.set(id, at);
        }
      }
    });
  }
  for (const residual of register.residuals) {
    const path = /^(.+):\d+$/.exec(residual.source)?.[1] ?? residual.source;
    const cited = residual.findings.map((id) => inCode.get(id)).find((at) => at !== undefined);
    if (cited !== undefined && (isDocument(path) || REGISTER_FILES.includes(path))) {
      findings.push(
        `${CONTROLS_PATH}: residual ${residual.findings.join(', ')} lives in code (${cited} cites it), but its source is ${residual.source}: point "source" at the comment in the code, so the residual cannot outlive it`,
      );
    }
  }
  return findings;
}

/**
 * The residuals of the backfilled rounds are exactly BACKFILLED_RESIDUALS: each entry there is a
 * residual of its round, and each residual of a backfilled round has its entry, so one leaves the
 * register only with its entry, in a change a reviewer sees.
 */
export function checkBackfilledResiduals(
  register: Register,
  frozen: readonly { round: string; ids: readonly string[] }[] = BACKFILLED_RESIDUALS,
): string[] {
  const listed = new Set(frozen.flatMap(({ round, ids }) => ids.map((id) => `${round} ${id}`)));
  const registered = new Set(
    register.residuals.flatMap((r) => r.findings.map((id) => `${residualRound(r) ?? ''} ${id}`)),
  );
  const findings: string[] = [];
  for (const key of listed) {
    if (registered.has(key)) continue;
    const [round = '', id = ''] = key.split(' ');
    findings.push(
      `${CONTROLS_PATH}: no residual of ${REVIEWS_DIR}${round}/ lists ${id}, which BACKFILLED_RESIDUALS (scripts/lib/controls-check.ts) freezes: restore the residual if it still holds, or, if it was fixed, remove ${id} from that list in the same change and say which change fixed it`,
    );
  }
  for (const key of registered) {
    const [round = '', id = ''] = key.split(' ');
    if (!BACKFILLED_ROUNDS.includes(round) || listed.has(key)) continue;
    findings.push(
      `${CONTROLS_PATH}: residual ${id} of the backfilled round ${round} is not in BACKFILLED_RESIDUALS (scripts/lib/controls-check.ts): add it there, so it cannot leave the register unseen`,
    );
  }
  return findings;
}

const OUTCOME_WORDS = /^(Fixed|Accepted|Refuted|No change)\b/;
/**
 * How a Fixed or Refuted cell keeps part of its finding, which would leave the kept part
 * unregistered. A word that keeps fails the cell wherever it stands ("Fixed b, accepted a", "a:
 * no action", "except a, which is accepted", "we accept a"), as does a part named and said to be
 * kept or left ("the rest unchanged", "a remains open", "a is left for TINNOX", "a stays as is").
 * Only three forms that describe the fix pass: a verb in the present tense, which the words do not
 * match ("the endpoint now accepts only signed tokens", "the worker defers the retry"); a
 * participle said of a plural noun with no word for a remainder before it, that names neither a
 * part nor a risk ("pairing codes are accepted once", but not "the remaining risks are accepted"
 * or "other concerns are deferred"); and "no change to the API". That exemption reads words, not
 * meaning, so it is a list: a noun it does not know ("the bugs are accepted") still passes, and
 * the review of the round is what catches that. A Refuted cell may say "no change", since nothing
 * was wrong. An author whose sentence trips the rule rewords it.
 */
const IN_PART = /\b(in part|partly|partially)\b/i;
const PART =
  '(?:the\\s+(?:rest|remainder|others?|other\\s+parts?|second\\s+(?:claim|part))|part\\s+\\(?[a-z]\\)?|\\(?[a-e]\\)?(?:\\s*(?:,|and|&)\\s*\\(?[a-e]\\)?)*)';
const CLAUSE = '(?:^\\s*|[;,.:(]\\s*|\\b(?:and|but)\\s+)';
/**
 * What a part named before it is said to be when it is kept: left, as is, staying or open. "Open"
 * counts only after is, are, was, were or left ("a is open", "a left open"), after remains or
 * stays (read as those words), or as a bare word that ends its clause ("(a) open; (b) fixed") or
 * comes before a qualifier: a bracket, a colon, a spaced dash, until, pending or for now ("(a) open
 * for now"). So a part letter before a noun that starts with it ("(a) open redirect closed",
 * "(a) open-ended retries capped") describes a fix.
 */
const KEPT_STATE =
  '(?:(?:is|are|was|were)\\s+)?(stay(?:s|ed)?|remain(?:s|ed)?|(?:left\\s+)?unchanged|(?:left\\s+)?as\\s+is|left\\s+(?:for|to|with|until|in))\\b|(?:(?:is|are|was|were)\\s+(?:left\\s+)?|left\\s+)(open)\\b|(open)(?=\\s*(?:[;,.():]|$)|\\s+(?:[-\u2013\u2014]\\s|until\\b|pending\\b|for\\s+now\\b))';
/**
 * Nouns that name a part of a finding or what it found, so "the other parts are accepted" and
 * "the risks are accepted" keep them.
 */
const PART_NOUNS =
  /^(?:parts|claims|others|findings|points|items|halves|issues|cases|letters|ones|risks|concerns|gaps|residuals|remainders|problems|weaknesses|defects|faults|bits|aspects|this|its|us|ours|yours|theirs)$/i;
/**
 * A word before the noun that says it is what is left of the finding: "the remaining checks".
 * "Open" is not one: before a noun it names a state of the thing fixed ("open sessions are kept
 * until expiry"). The nouns an open remainder takes are in PART_NOUNS (issues, risks, findings)
 * or in OPEN_REMAINDER (questions, threads, tasks, actions), which reads them only after "open",
 * since "worker threads are kept alive" and "tasks are deferred to the worker" can describe a
 * fix. The cost: "the open checks are deferred" passes, as "the bugs are accepted" does.
 */
const REMAINDER = /\b(?:remaining|other|rest|outstanding|leftover|left-over|unfixed)\b/i;
/** An open remainder named by a noun that also names ordinary things: "the open questions are". */
const OPEN_REMAINDER = /\bopen\s+(?:questions|threads|tasks|actions)\s+are\s+$/i;
/** A standalone part letter, "a" or "(c)", in the clause before a participle. */
const PART_LETTER = /(?<![A-Za-z0-9])\(?[a-e]\)?(?![A-Za-z0-9])/i;

interface KeptRule {
  /** A word that keeps part of the finding, wherever it stands in the cell. */
  readonly anywhere: RegExp;
  /** A part named and said to be kept, with words the anywhere list leaves out. */
  readonly named: RegExp;
}
const KEPT_AFTER_FIXED: KeptRule = {
  anywhere: /\b(accept(?:ed)?|defer(?:red)?|kept|keep|no action|not changed|no change)\b/gi,
  named: new RegExp(`${CLAUSE}${PART}\\s+(?:${KEPT_STATE})`, 'i'),
};
const KEPT_AFTER_REFUTED: KeptRule = {
  anywhere: /\b(accept(?:ed)?|defer(?:red)?|kept)\b/gi,
  named: /$^/,
};

/** Whether a word that keeps, at this place in the cell, describes the fix instead. */
function describesFix(cell: string, word: string, at: number): boolean {
  if (/^no change$/i.test(word)) return /^\s+to\b/i.test(cell.slice(at + word.length));
  if (!/^(?:accepted|deferred|kept)$/i.test(word)) return false;
  const before = cell.slice(0, at);
  const said = /\b([A-Za-z]+s)\s+are\s+$/.exec(before);
  if (said === null || PART_NOUNS.test(said[1] ?? '') || OPEN_REMAINDER.test(before)) return false;
  const clause = before.split(/[;,:(.]/).at(-1) ?? '';
  return !PART_LETTER.test(clause) && !REMAINDER.test(clause);
}

/** The words of a Fixed or Refuted cell that keep part of its finding, or undefined. */
function keptPart(cell: string, rule: KeptRule): string | undefined {
  const inPart = IN_PART.exec(cell)?.[1];
  if (inPart !== undefined) return inPart;
  for (const match of cell.matchAll(rule.anywhere)) {
    if (!describesFix(cell, match[0], match.index)) return match[0];
  }
  const named = rule.named.exec(cell);
  return named?.[1] ?? named?.[2] ?? named?.[3];
}
const ONE_ID = /^[A-Z][A-Z0-9]*-\d+[a-z]?$/;
/** Each finding id in a text, as a whole word. */
const ANY_ID = /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9]*-\d+[a-z]?(?![A-Za-z0-9_])/g;
/**
 * A range of finding ids as a round's header gives them: "EAX-01 to EAX-14", or with an en or
 * em dash, a spaced hyphen or ".." between the ends.
 */
const ID_RANGE =
  /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9]*)-(\d+)(?:\s+to\s+|\s*[–—]\s*|\s*\.\.\s*|\s+-\s+)\1-(\d+)(?![A-Za-z0-9_])/g;
/**
 * Ids that a review's tables may list but that are not its findings: decisions (DEC-35) and
 * status cards (CMS-36). Used when the README has no "Finding IDs" row to name its prefixes.
 */
const NOT_FINDING_PREFIXES: readonly string[] = ['DEC', 'CMS'];

function prefixOf(id: string): string {
  return id.slice(0, id.indexOf('-'));
}
/** Wider than any round has needed; a typo such as "to X-1000" is not expanded. */
const MAX_RANGE = 200;

/** Markdown down to its words: links to their text, no backticks or emphasis. */
function plain(cell: string): string {
  return cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .trim();
}

/** The ids a "Finding IDs" cell names, its ranges expanded. */
function headerIds(cell: string): string[] {
  const ids: string[] = [];
  for (const [, prefix = '', from = '', to = ''] of cell.matchAll(ID_RANGE)) {
    const first = Number(from);
    const last = Number(to);
    if (last < first || last - first > MAX_RANGE) continue;
    for (let n = first; n <= last; n += 1)
      ids.push(`${prefix}-${String(n).padStart(from.length, '0')}`);
  }
  return [...ids, ...[...cell.matchAll(ANY_ID)].map((m) => m[0])];
}

/** The round a review README belongs to: its folder under docs/reviews/. */
export function roundOf(path: string): string | undefined {
  const match = /^docs\/reviews\/([^/]+)\/README\.md$/.exec(path);
  return match?.[1];
}

/**
 * How a decision row cites a finding of a round: "(round 9, GFX-04)" when the folder ends in
 * its number, else "(<folder>, GFX-04)".
 */
function roundCitation(round: string, id: string): string {
  const number = /-round-(\d+)$/.exec(round)?.[1];
  return `(${number === undefined ? round : `round ${number}`}, ${id})`;
}

/**
 * Whether a row of the decisions register cites this round's id: the round, by its folder or
 * as "round N", then the id before the next ")", ";" or "|" of the same line. Rounds reuse ids,
 * so a row that names the id for another round, or names the round and the id apart, is not it.
 */
export function decisionCites(decisions: string, round: string, id: string): boolean {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const number = /-round-(\d+)$/.exec(round)?.[1];
  const labels = [escape(round), ...(number === undefined ? [] : [`round ${number}`])];
  const label = new RegExp(`(?<![A-Za-z0-9_-])(?:${labels.join('|')})(?![A-Za-z0-9_-])`, 'gi');
  return decisions.split('\n').some((line) =>
    [...line.matchAll(label)].some((match) => {
      const rest = line.slice((match.index ?? 0) + match[0].length);
      return carriesId(rest.split(/[);|]/, 1)[0] ?? '', id);
    }),
  );
}

/** A review round as prose names it: "round 7", "review round 7", or its folder. */
const ROUND_LABEL = String.raw`(?:[Rr]eview\s+)?[Rr]ound\s+\d+|\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*`;
const ID_TEXT = String.raw`(?<![A-Za-z0-9_-])[A-Z][A-Z0-9]*-\d+[a-z]?(?![A-Za-z0-9_])`;
/** Forms that cite an id with its round: "SEC-4 of round 7", "SEC-4 (round 7)", "round 7's SEC-4". */
const ROUND_AFTER = new RegExp(
  `(${ID_TEXT})\\s*(?:(?:of|in|from)\\s+|\\(\\s*)(${ROUND_LABEL})`,
  'g',
);
const ROUND_BEFORE = new RegExp(`(${ROUND_LABEL})['’]s\\s+(${ID_TEXT})`, 'g');
/** "(round 7, SEC-4 and SEC-5)", as the decisions register cites (decisionCites). */
const ROUND_GROUP = new RegExp(`\\(\\s*(${ROUND_LABEL})\\s*,([^);|]*)`, 'g');

/** Whether a round label names a round other than this one. */
function otherRound(label: string, round: string): boolean {
  const number = /round\s+(\d+)$/i.exec(label)?.[1];
  if (number === undefined) return label !== round;
  return number !== /-round-(\d+)$/.exec(round)?.[1];
}

/**
 * The places in a line of prose where an id is cited with a round other than this one: such an
 * id is that round's finding (review rounds reuse prefixes), so it needs no row here.
 */
function otherRoundIds(line: string, round: string): Set<number> {
  const at = new Set<number>();
  for (const match of line.matchAll(ROUND_AFTER)) {
    if (otherRound(match[2] ?? '', round)) at.add(match.index);
  }
  for (const match of line.matchAll(ROUND_BEFORE)) {
    const id = match[2] ?? '';
    if (otherRound(match[1] ?? '', round)) at.add(match.index + match[0].length - id.length);
  }
  for (const match of line.matchAll(ROUND_GROUP)) {
    if (!otherRound(match[1] ?? '', round)) continue;
    const list = match[2] ?? '';
    const start = match.index + match[0].length - list.length;
    for (const id of list.matchAll(ANY_ID)) at.add(start + id.index);
  }
  return at;
}

/**
 * A review round after BACKFILLED_ROUNDS is a folder with a README.md: the outcome rule reads
 * that README, so a folder of reviewer reports without one, or a round written as one file
 * directly in docs/reviews/, would let its kept findings go unregistered.
 * @param files the repository's files
 */
export function checkReviewFolders(files: Iterable<string>): string[] {
  const folders = new Set<string>();
  const withReadme = new Set<string>();
  const loose: string[] = [];
  for (const path of files) {
    if (/^docs\/reviews\/[^/]+$/.test(path)) loose.push(path);
    const folder = /^docs\/reviews\/([^/]+)\//.exec(path)?.[1];
    if (folder === undefined) continue;
    folders.add(folder);
    if (roundOf(path) === folder) withReadme.add(folder);
  }
  return [
    ...loose
      .sort()
      .map(
        (path) =>
          `${path} sits directly in ${REVIEWS_DIR}, where the outcome rule does not read it: put the round in a folder of its own (${REVIEWS_DIR}<date>-<name>/) with a README.md that records it, with an outcome table`,
      ),
    ...[...folders]
      .sort()
      .filter((folder) => !BACKFILLED_ROUNDS.includes(folder) && !withReadme.has(folder))
      .map(
        (folder) =>
          `${REVIEWS_DIR}${folder}/ has no README.md: add one that records the round, with an outcome table (columns ID, Reviewers, Our severity and Outcome, one finding per row, each outcome starting with Fixed, Accepted, Refuted or No change)`,
      ),
  ];
}

/**
 * From the first review round after BACKFILLED_ROUNDS on, a round's README has an outcome
 * table (columns ID and Outcome, one id per row; a table with an Outcome column and no ID
 * column fails); every finding id the README names in its "Finding IDs" row, in another
 * table's ID column, or anywhere else in its text (prose and other tables, for the prefixes of
 * the round's findings) has a row there (of the prefixes that row names; without one, not DEC-
 * or CMS- ids, and in prose only the prefixes of its outcome rows); each outcome starts with Fixed, Accepted, Refuted
 * or No change, and one that starts with Fixed or Refuted keeps no part of the finding; and
 * every Accepted or No change id is a residual's
 * finding, or, when it touches a client decision, is cited with its round in a row of the
 * decisions register (D26), as decisionCites reads it.
 * @param reviews the README.md of each folder under docs/reviews/
 * @param decisions the text of docs/decisions-2026-11.md
 */
export function checkReviewOutcomes(
  reviews: readonly Doc[],
  register: Register,
  decisions: string,
): string[] {
  // An accepted id counts only through a residual of its own round: review rounds reuse ids, so
  // a residual an earlier round left with the same id is not this finding.
  const residualIds = new Set(
    register.residuals.flatMap((r) => r.findings.map((id) => `${residualRound(r) ?? ''} ${id}`)),
  );
  // The same holds for the decisions register: a row counts only when it cites this round's id.
  const registered = (id: string, round: string) =>
    residualIds.has(`${round} ${id}`) || decisionCites(decisions, round, id);
  const findings: string[] = [];
  for (const review of reviews) {
    const round = roundOf(review.path);
    if (round === undefined || BACKFILLED_ROUNDS.includes(round)) continue;
    const lines = review.text.split('\n');
    // Every id the round names, with the line that first names it, and those with an outcome.
    const named = new Map<string, number>();
    const name = (ids: readonly string[], line: number) => {
      for (const id of ids) if (!named.has(id)) named.set(id, line);
    };
    const withOutcome = new Set<string>();
    let tables = 0;
    const headerPrefixes = new Set<string>();
    lines.forEach((line, index) => {
      const row = cells(line);
      if (row !== null && plain(row[0] ?? '').toLowerCase() === 'finding ids') {
        const ids = headerIds(plain(row.slice(1).join(' ')));
        for (const id of ids) headerPrefixes.add(prefixOf(id));
        name(ids, index + 1);
      }
    });
    // Another table's ID column may list decisions or cards beside the findings: the "Finding
    // IDs" row says which prefixes are findings, and without one, DEC- and CMS- ids are not.
    const isFinding = (id: string) =>
      headerPrefixes.size > 0
        ? headerPrefixes.has(prefixOf(id))
        : !NOT_FINDING_PREFIXES.includes(prefixOf(id));
    for (let index = 0; index + 1 < lines.length; index += 1) {
      const header = cells(lines[index] ?? '')?.map((cell) => plain(cell).toLowerCase());
      const separator = cells(lines[index + 1] ?? '');
      if (header === undefined || separator === null || !separator.every((c) => /^:?-+:?$/.test(c)))
        continue;
      const idColumn = header.indexOf('id');
      const outcomeColumn = header.indexOf('outcome');
      if (idColumn < 0 && outcomeColumn >= 0) {
        findings.push(
          `${review.path}:${index + 1}: a table with an Outcome column and no ID column: head its finding column "ID", one finding id per row, so the outcome rule reads it`,
        );
      }
      if (idColumn < 0) continue;
      if (outcomeColumn >= 0) tables += 1;
      for (let row = index + 2; row < lines.length; row += 1) {
        const rowCells = cells(lines[row] ?? '');
        if (rowCells === null) break;
        const id = plain(rowCells[idColumn] ?? '');
        if (outcomeColumn < 0) {
          name([...id.matchAll(ANY_ID)].map((m) => m[0]).filter(isFinding), row + 1);
          continue;
        }
        const at = `${review.path}:${row + 1}`;
        const outcome = plain(rowCells[outcomeColumn] ?? '');
        if (!ONE_ID.test(id)) {
          findings.push(
            `${at}: the ID cell "${id}" must hold one finding id: give each finding its own row`,
          );
          continue;
        }
        withOutcome.add(id);
        const word = OUTCOME_WORDS.exec(outcome)?.[1];
        if (word === undefined) {
          findings.push(
            `${at}: the outcome "${outcome}" of ${id} must start with Fixed, Accepted, Refuted or No change`,
          );
          continue;
        }
        const keptRule =
          word === 'Fixed' ? KEPT_AFTER_FIXED : word === 'Refuted' ? KEPT_AFTER_REFUTED : undefined;
        const kept =
          keptRule === undefined ? undefined : keptPart(outcome.slice(word.length), keptRule);
        if (kept !== undefined) {
          findings.push(
            `${at}: the outcome of ${id} starts with ${word} but keeps part of it ("${kept}"): give the kept part its own id and row (${id}a), or start the cell with Accepted and register ${id} in ${CONTROLS_PATH}`,
          );
        } else if ((word === 'Accepted' || word === 'No change') && !registered(id, round)) {
          findings.push(
            `${at}: ${word === 'Accepted' ? 'accepts' : 'keeps with no change'} ${id}, which no residual of this round in ${CONTROLS_PATH} lists: register it there with this line as its source (or with "round": "${round}" when its source is a code comment), or, if it touches a client decision, cite it as "${roundCitation(round, id)}" in that decision's row of ${DECISIONS_PATH} (D26)`,
          );
        }
      }
    }
    // A finding named in prose, or in a table without an ID column, needs its row too: of the
    // prefixes the "Finding IDs" row names, or else of the round's own outcome rows.
    const prosePrefixes =
      headerPrefixes.size > 0 ? headerPrefixes : new Set([...withOutcome].map(prefixOf));
    const inProse = new Set<string>();
    lines.forEach((line, index) => {
      // Another round's finding, cited with its round, is not this round's.
      const words = line.replace(/[`*_]/g, '');
      const other = otherRoundIds(words, round);
      const ids = [...words.matchAll(ANY_ID)]
        .filter((m) => !other.has(m.index) && prosePrefixes.has(prefixOf(m[0])))
        .map((m) => m[0]);
      for (const id of ids) if (!named.has(id)) inProse.add(id);
      name(ids, index + 1);
    });
    if (tables === 0) {
      findings.push(
        `${review.path}: no outcome table: add one with the columns ID, Reviewers, Our severity and Outcome, one finding per row, each outcome starting with Fixed, Accepted, Refuted or No change`,
      );
      continue;
    }
    for (const [id, line] of named) {
      if (!withOutcome.has(id)) {
        findings.push(
          `${review.path}:${line}: ${id} has no row in the outcome table: add one starting with Fixed, Accepted, Refuted or No change${inProse.has(id) ? `, or, if it is another round's finding, cite it with its round ("${id} of round 7", "round 7's ${id}" or "(round 7, ${id})")` : ''}`,
        );
      }
    }
  }
  return findings;
}

/** How many days ahead of a review date check:controls starts to warn about it. */
export const WARN_DAYS = 30;

/** The entries whose review date falls on one day. */
export interface DueDay {
  readonly date: string;
  /** "residual UTX-06 (Michael)", "manual control B15 (Michael)". */
  readonly entries: readonly string[];
}

/** Every review date of the register: manual and e2e-only controls, and residuals. */
function reviewDates(register: Register): { date: string; entry: string }[] {
  const owned = (owner: string | undefined) =>
    owner === undefined || owner === '' ? '' : ` (${owner})`;
  return [
    ...register.controls.flatMap((c) =>
      c.reviewBy !== undefined && (c.proof === 'manual' || c.proof === 'e2e-only')
        ? [{ date: c.reviewBy, entry: `${c.proof} control ${c.id}${owned(c.owner)}` }]
        : [],
    ),
    ...register.residuals.flatMap((r) =>
      r.reviewBy === undefined
        ? []
        : [{ date: r.reviewBy, entry: `residual ${r.findings.join(', ')}${owned(r.owner)}` }],
    ),
  ].filter(({ date }) => parseDay(date) !== undefined);
}

/**
 * The review dates that fall due within WARN_DAYS of today (today included, as a date passes
 * only the day after it), grouped by date, earliest first. check:controls prints them without
 * failing, so owners see upcoming reviews a month before an overdue entry fails full CI.
 * @param today YYYY-MM-DD in UTC, as the rules count days
 */
export function dueSoon(register: Register, today: string, within = WARN_DAYS): DueDay[] {
  const now = parseDay(today);
  if (now === undefined) throw new Error(`today must be YYYY-MM-DD, got "${today}"`);
  const byDate = new Map<string, string[]>();
  for (const { date, entry } of reviewDates(register)) {
    const day = parseDay(date) ?? 0;
    if (day < now || days(now, day) > within) continue;
    byDate.set(date, [...(byDate.get(date) ?? []), entry]);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entries]) => ({ date, entries }));
}

/** The warning lines for the dates dueSoon found: one per date, then what to do. */
export function dueWarnings(due: readonly DueDay[], today: string): string[] {
  if (due.length === 0) return [];
  const count = due.reduce((sum, day) => sum + day.entries.length, 0);
  const now = parseDay(today) ?? 0;
  return [
    ...due.map((day) => {
      const left = days(now, parseDay(day.date) ?? now);
      const shown = day.entries.slice(0, 5).join(', ');
      const more = day.entries.length > 5 ? ` and ${String(day.entries.length - 5)} more` : '';
      return `${day.date} (in ${String(left)} day${left === 1 ? '' : 's'}): ${String(day.entries.length)} review date${day.entries.length === 1 ? '' : 's'} of ${CONTROLS_PATH} fall${day.entries.length === 1 ? 's' : ''} due: ${shown}${more}`;
    }),
    `${String(count)} review date${count === 1 ? '' : 's'} fall due within ${String(WARN_DAYS)} days; check:controls fails the day after each: before then, the owner reviews each entry (a residual is decided again, a manual control verified again, an e2e-only control matched to a passing browser run) and sets a new date at most ${String(MAX_REVIEW_DAYS)} days ahead, or gives the residual a guard test`,
  ];
}

/** The earliest review date of the register, or undefined when it has none. */
export function firstReviewDate(register: Register): string | undefined {
  return reviewDates(register)
    .map(({ date }) => date)
    .sort()
    .at(0);
}

const ABOUT_DATE = /first review date (\d{4}-\d{2}-\d{2})/;

/**
 * The register's "about" text names its first review date ("first review date 2027-02-21"), so
 * a reader of the register sees when the first decisions fall due; the rule keeps it true.
 */
export function checkAboutDate(json: unknown, register: Register): string[] {
  const first = firstReviewDate(register);
  if (first === undefined) return [];
  const about = field(json, 'about');
  const named = typeof about === 'string' ? ABOUT_DATE.exec(about)?.[1] : undefined;
  if (named === first) return [];
  return [
    `${CONTROLS_PATH}: its "about" text ${named === undefined ? 'does not name the first review date' : `names the first review date ${named}`}, but the earliest reviewBy in the register is ${first}: write "first review date ${first}" in it`,
  ];
}
