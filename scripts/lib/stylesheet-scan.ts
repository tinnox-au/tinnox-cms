// Rules over the stylesheets (FCU-03, FCU-04; adoption plan step 42), as pure functions over
// CSS text. scripts/lib/stylesheet-scan.test.ts reads every tracked stylesheet through them and
// holds their fixtures. Two rules, each with a message that says what to write instead:
//  1. `text-overflow: ellipsis` is declared only by the rule <Truncate> owns (`.tx-truncate`,
//     apps/portal/src/styles/base.css), which is how a cut name always comes with its full text
//     as a `title`. A few rules that cannot go through <Truncate> are in ELLIPSIS_ALLOWED, each
//     with the reason.
//  2. A scrollbar is not hidden (`scrollbar-width: none`, `::-webkit-scrollbar { display: none }`
//     and the like): a region that scrolls with no bar gives no sign that there is more. The
//     scan cannot tell whether the content can scroll, so it flags every hidden scrollbar and
//     HIDDEN_SCROLLBAR_ALLOWED holds the ones that stay, each with the reason (none today).
// Both rules also read source files, line by line: inlineTextOverflowUses and
// inlineScrollbarHides see the property set in a style object (`textOverflow: 'ellipsis'`, also
// the quoted CSS name, also with `as const`), assigned (`el.style.textOverflow = ...`,
// `el.style['text-overflow'] = ...`), through `setProperty('text-overflow', ..., 'important')` and
// inside a `cssText` string; the test applies them to the non-test TS and TSX of apps/*/src and
// packages/*/src. Not seen: a property name and its value on different lines, a name built at run
// time, a style set through `setAttribute('style', ...)` or a `style` string in markup, and a
// stylesheet that is not tracked (a style a person pastes in). A multi-line clamp (`line-clamp`)
// is a different mechanism and is not read here: <Truncate> cuts one line, and the four clamps
// of today, the fourth an editor's page title on a phone, are left to the plan (step 42's build
// report). Residuals in docs/security/controls.json: what is not seen (RES-75), and the four
// clamps with the ELLIPSIS_ALLOWED entries (RES-95).

/** One `property: value` of a stylesheet, with the selector it sits under. */
export interface Declaration {
  /** The rule's selector, nested rules joined to their parent and at-rules left out. */
  readonly selector: string;
  readonly property: string;
  readonly value: string;
  /** 1-based line of the property name. */
  readonly line: number;
}

interface Frame {
  /** The text before the `{`, trimmed: a selector list or an at-rule. */
  readonly head: string;
  /** The effective selector: `head`, with `&` replaced by the parent's, under the parent's. */
  readonly selector: string;
}

/**
 * Every declaration of `css`, in order. A small reader, not a parser: it skips comments and
 * strings, follows `{` and `}` (so `@media` blocks and nested rules are seen) and splits at `;`.
 * It reads the stylesheets of this repository (plain CSS and native nesting), nothing more.
 */
export function declarationsOf(css: string): Declaration[] {
  const found: Declaration[] = [];
  const stack: Frame[] = [];
  let buffer = '';
  let bufferLine = 1;
  let line = 1;

  const add = (character: string): void => {
    if (buffer === '' && /\s/.test(character)) return;
    if (buffer === '') bufferLine = line;
    buffer += character;
  };

  const flushDeclaration = (): void => {
    const text = buffer.trim();
    buffer = '';
    const colon = text.indexOf(':');
    const top = stack[stack.length - 1];
    if (top === undefined || colon <= 0) return;
    found.push({
      selector: top.selector,
      property: text.slice(0, colon).trim().toLowerCase(),
      value: text
        .slice(colon + 1)
        .replace(/\s+/g, ' ')
        .replace(/\s*!\s*important$/i, '')
        .trim()
        .toLowerCase(),
      line: bufferLine,
    });
  };

  let index = 0;
  while (index < css.length) {
    const character = css.charAt(index);
    const next = css.charAt(index + 1);
    if (character === '/' && next === '*') {
      const end = css.indexOf('*/', index + 2);
      const stop = end === -1 ? css.length : end + 2;
      for (const skipped of css.slice(index, stop)) if (skipped === '\n') line += 1;
      index = stop;
      continue;
    }
    if (character === '"' || character === "'") {
      add(character);
      index += 1;
      while (index < css.length && css.charAt(index) !== character) {
        if (css.charAt(index) === '\\') {
          buffer += css.charAt(index);
          index += 1;
        }
        if (css.charAt(index) === '\n') line += 1;
        buffer += css.charAt(index);
        index += 1;
      }
      buffer += character;
      index += 1;
      continue;
    }
    if (character === '\n') line += 1;
    if (character === '{') {
      const head = buffer.trim().replace(/\s+/g, ' ');
      buffer = '';
      const parent = stack.filter((frame) => !frame.head.startsWith('@')).at(-1)?.selector;
      const own = head.startsWith('@')
        ? (parent ?? '')
        : parent === undefined
          ? head
          : head.includes('&')
            ? head.replaceAll('&', parent)
            : `${parent} ${head}`;
      stack.push({ head, selector: own });
    } else if (character === '}') {
      flushDeclaration();
      stack.pop();
    } else if (character === ';') {
      flushDeclaration();
    } else {
      add(character);
    }
    index += 1;
  }
  return found;
}

/** What a rule found in one stylesheet. */
export interface StylesheetFinding {
  readonly file: string;
  readonly line: number;
  readonly selector: string;
  readonly rule: 'ellipsis' | 'hidden-scrollbar';
  /** Says what is wrong and what to write instead. */
  readonly message: string;
}

/** A rule the scan lets through, with why. */
export interface StylesheetAllowance {
  readonly file: string;
  /** The rule's selector as `declarationsOf` gives it. */
  readonly selector: string;
  readonly reason: string;
}

/** The one rule that may declare an ellipsis: what <Truncate> renders (apps/portal/src/ui/Truncate.tsx). */
export const ELLIPSIS_OWNER = {
  file: 'apps/portal/src/styles/base.css',
  selector: '.tx-truncate',
} as const;

/**
 * Rules that declare an ellipsis and cannot be <Truncate>. An entry is for a text that is not a
 * name to read in full, or for an element <Truncate> cannot render; it names the reason, and the
 * test fails an entry no rule matches any more.
 */
export const ELLIPSIS_ALLOWED: readonly StylesheetAllowance[] = [
  {
    file: 'apps/portal/src/styles/base.css',
    selector: '.tx-code',
    reason:
      'An API error code or literal in a sentence, in 40 places, always shown whole in a short line; it is cut only when wider than the line itself. Moving it onto <Truncate> would put a native tooltip on every code and change the capsule markup of all 40; left to the plan, step 42 build report.',
  },
  {
    file: 'apps/portal/src/styles/forms.css',
    selector: '.tx-select__control',
    reason:
      'A native <select> draws its own selected option; the element cannot hold a <Truncate> child. The full list of options opens from the control itself.',
  },
  {
    file: 'apps/portal/src/styles/shell.css',
    selector: '.tx-page-header--editor .tx-page-header__status',
    reason:
      'The editor header status is a node the seven editors pass in (an icon and a role="status" label such as "Saved" or "Unsaved changes"), not a name; the rule only applies on a narrow editor header. A <Truncate> needs the whole text as a string, which EditorPage does not have.',
  },
];

/** Rules that hide a scrollbar on purpose, with why. Empty: step 42 fixed the two it found. */
export const HIDDEN_SCROLLBAR_ALLOWED: readonly StylesheetAllowance[] = [];

/** Whether a `text-overflow` value draws an ellipsis or other text where it cuts. */
function drawsEllipsis(value: string): boolean {
  return !/^(clip|initial|unset|inherit|revert|revert-layer)$/.test(value);
}

/** Whether `selector` names the scrollbar pseudo-element itself (not its thumb or track). */
function isWebkitScrollbar(selector: string): boolean {
  return /::-webkit-scrollbar(?![-\w])/.test(selector);
}

/** The declarations of `css` that hide a scrollbar, with the way they do it. */
function hiddenScrollbars(css: string): { declaration: Declaration; how: string }[] {
  const hidden: { declaration: Declaration; how: string }[] = [];
  for (const declaration of declarationsOf(css)) {
    const { property, value, selector } = declaration;
    if (property === 'scrollbar-width' && value === 'none') {
      hidden.push({ declaration, how: 'scrollbar-width: none' });
    } else if (property === '-ms-overflow-style' && value === 'none') {
      hidden.push({ declaration, how: '-ms-overflow-style: none' });
    } else if (property === 'scrollbar-color' && /^transparent(?![-\w])/.test(value)) {
      // A thumb with no colour is a bar nobody can see, whatever the track is.
      hidden.push({ declaration, how: `scrollbar-color: ${value}` });
    } else if (isWebkitScrollbar(selector)) {
      const empty =
        (property === 'display' && value === 'none') ||
        (property === 'visibility' && value === 'hidden') ||
        ((property === 'width' || property === 'height') && /^0(\.0+)?([a-z%]+)?$/.test(value));
      if (empty) hidden.push({ declaration, how: `::-webkit-scrollbar { ${property}: ${value} }` });
    }
  }
  return hidden;
}

/** The ellipsis declarations of `css`: every `text-overflow` that is not `clip`. */
function ellipses(css: string): Declaration[] {
  return declarationsOf(css).filter(
    (declaration) => declaration.property === 'text-overflow' && drawsEllipsis(declaration.value),
  );
}

const sameRule = (entry: { file: string; selector: string }, file: string, selector: string) =>
  entry.file === file && entry.selector === selector;

/**
 * The findings of `css`, the text of the stylesheet `file` (a path from the repository root).
 * `allowed` lists are the ones the test passes: the real lists, or others for a fixture.
 */
export function stylesheetFindings(
  file: string,
  css: string,
  lists: {
    readonly ellipsisAllowed: readonly StylesheetAllowance[];
    readonly scrollbarAllowed: readonly StylesheetAllowance[];
  } = { ellipsisAllowed: ELLIPSIS_ALLOWED, scrollbarAllowed: HIDDEN_SCROLLBAR_ALLOWED },
): StylesheetFinding[] {
  const findings: StylesheetFinding[] = [];
  for (const declaration of ellipses(css)) {
    const { selector, line, value } = declaration;
    if (sameRule(ELLIPSIS_OWNER, file, selector)) continue;
    if (lists.ellipsisAllowed.some((entry) => sameRule(entry, file, selector))) continue;
    findings.push({
      file,
      line,
      selector,
      rule: 'ellipsis',
      message: `${file}:${String(line)}: ${selector} declares text-overflow: ${value}. Render the text with <Truncate> from apps/portal/src/ui/index.ts (it owns the one ellipsis rule, ${ELLIPSIS_OWNER.selector} in ${ELLIPSIS_OWNER.file}, and sets the whole text as the title), and leave this rule only the width. If the element cannot be a <Truncate>, add it to ELLIPSIS_ALLOWED in scripts/lib/stylesheet-scan.ts with the reason.`,
    });
  }
  for (const { declaration, how } of hiddenScrollbars(css)) {
    const { selector, line } = declaration;
    if (lists.scrollbarAllowed.some((entry) => sameRule(entry, file, selector))) continue;
    findings.push({
      file,
      line,
      selector,
      rule: 'hidden-scrollbar',
      message: `${file}:${String(line)}: ${selector} hides its scrollbar (${how}), so a region that scrolls gives no sign that there is more. Delete the declaration to keep the bar, or make the content wrap or fit (flex-wrap: wrap) so it does not scroll, as .tx-tabs and .tx-selection-bar do. If it must scroll with no bar, add the rule to HIDDEN_SCROLLBAR_ALLOWED in scripts/lib/stylesheet-scan.ts with the reason.`,
    });
  }
  return findings;
}

/** The selectors of `css` that match an allowance of `file`: an allowance no rule matches is stale. */
export function allowanceMatches(
  file: string,
  css: string,
  rule: StylesheetFinding['rule'],
): string[] {
  const selectors =
    rule === 'ellipsis'
      ? ellipses(css).map((declaration) => declaration.selector)
      : hiddenScrollbars(css).map(({ declaration }) => declaration.selector);
  return [...new Set(selectors)].map((selector) => `${file}|${selector}`);
}

/** The declarations the owner rule must keep: <Truncate> relies on all three. */
export const OWNER_DECLARATIONS: readonly [string, string][] = [
  ['overflow', 'hidden'],
  ['text-overflow', 'ellipsis'],
  ['white-space', 'nowrap'],
];

/** The (property, value) pairs `css` declares under `selector`. */
export function declaredUnder(css: string, selector: string): [string, string][] {
  return declarationsOf(css)
    .filter((declaration) => declaration.selector === selector)
    .map((declaration) => [declaration.property, declaration.value]);
}

/** The file that renders <Truncate>, the only one that names the class. */
export const TRUNCATE_COMPONENT_FILE = 'apps/portal/src/ui/Truncate.tsx';

/**
 * The places a source file writes the class `tx-truncate` itself. A name cut by the class alone
 * has no `title`, so the class is written only by <Truncate>.
 */
export function truncateClassUses(file: string, text: string): StylesheetFinding[] {
  if (file === TRUNCATE_COMPONENT_FILE) return [];
  const found: StylesheetFinding[] = [];
  text.split('\n').forEach((content, index) => {
    if (!/(?<![\w-])tx-truncate(?![\w-])/.test(content)) return;
    found.push({
      file,
      line: index + 1,
      selector: 'tx-truncate',
      rule: 'ellipsis',
      message: `${file}:${String(index + 1)}: writes the class tx-truncate by hand, which cuts the text with no title. Use <Truncate> from apps/portal/src/ui/index.ts (it sets the whole text as the title); give a part-made text its \`full\`.`,
    });
  });
  return found;
}

/** A value as written in source (`'ellipsis'`, `"none" as const`), without quotes, spaces or a semicolon. */
const bare = (value: string | undefined): string =>
  value
    ?.replace(/\s+(?:as|satisfies)\s.*$/, '')
    .replace(/!\s*important/i, '')
    .replace(/['"`;\s]/g, '')
    .toLowerCase() ?? '';

/**
 * The value an inline style gives the CSS property named `camel` (as `style` writes it) or
 * `kebab`, from one line of source, or undefined when the line does not set it. Four ways to set
 * it: a key of a style object, an assignment to `.style`, `setProperty` (the priority argument
 * is left off) and a `cssText` string.
 */
function inlineValue(content: string, camel: string, kebab: string): string | undefined {
  const forms = [
    new RegExp(`(?:\\b${camel}\\b|['"]${kebab}['"])\\s*:\\s*([^,}\\n]*)`),
    new RegExp(
      `\\.style(?:\\.${camel}\\b|\\[\\s*['"](?:${kebab}|${camel})['"]\\s*\\])\\s*=(?!=)\\s*([^;\\n]*)`,
    ),
    new RegExp(`\\bsetProperty\\(\\s*['"]${kebab}['"]\\s*,\\s*([^,)\\n]*)`),
    new RegExp(`\\bcssText\\s*\\+?=.*?(?<![\\w-])${kebab}\\s*:\\s*([^;'"\`\\n]*)`),
  ];
  for (const form of forms) {
    const value = form.exec(content)?.[1];
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * The places a source file sets `text-overflow` as an inline style (`style={{ textOverflow: ... }}`,
 * `el.style.textOverflow = ...`, `setProperty('text-overflow', ...)`, a `cssText` string), which cuts
 * a name with no title and goes past the stylesheet scan. Only an ellipsis counts; `clip` is not
 * one. Read line by line: a call whose property name and value sit on different lines is not seen
 * (TST-9 of the group E review).
 */
export function inlineTextOverflowUses(file: string, text: string): StylesheetFinding[] {
  const found: StylesheetFinding[] = [];
  text.split('\n').forEach((content, index) => {
    const use = inlineValue(content, 'textOverflow', 'text-overflow');
    if (use === undefined || !drawsEllipsis(bare(use))) return;
    found.push({
      file,
      line: index + 1,
      selector: 'style',
      rule: 'ellipsis',
      message: `${file}:${String(index + 1)}: sets textOverflow in an inline style, which cuts the text with no title. Render the text with <Truncate> from apps/portal/src/ui/index.ts (it sets the whole text as the title); an inline style is not a place for a stylesheet rule.`,
    });
  });
  return found;
}

/**
 * The places a source file hides a scrollbar from script or from an inline style: `scrollbarWidth:
 * 'none'` and `msOverflowStyle: 'none'` in a style object (also as the quoted CSS names, also with
 * `as const`), an assignment (`el.style.scrollbarWidth = 'none'`), `setProperty('scrollbar-width',
 * 'none')` with or without a priority, and a `cssText` string. The stylesheet rule for this
 * (`hiddenScrollbars`, in `stylesheetFindings`) cannot see them; the reason a bar stays is the
 * same (TST-9 of the group E review). A value chosen by a condition is flagged when `'none'` is one
 * of its branches. `::-webkit-scrollbar` has no inline form. Read line by line.
 */
export function inlineScrollbarHides(file: string, text: string): StylesheetFinding[] {
  const found: StylesheetFinding[] = [];
  text.split('\n').forEach((content, index) => {
    const use =
      inlineValue(content, 'scrollbarWidth', 'scrollbar-width') ??
      inlineValue(content, 'msOverflowStyle', '-ms-overflow-style');
    // A quoted `none` anywhere in the value counts, so a condition (`hide ? 'none' : 'auto'`) is seen.
    if (use === undefined || (bare(use) !== 'none' && !/['"`]none['"`]/.test(use))) return;
    found.push({
      file,
      line: index + 1,
      selector: 'style',
      rule: 'hidden-scrollbar',
      message: `${file}:${String(index + 1)}: hides a scrollbar from script or an inline style, so a region that scrolls gives no sign that there is more. Delete it to keep the bar, or make the content wrap or fit (flex-wrap: wrap) so it does not scroll, as .tx-tabs and .tx-selection-bar do; a hidden bar that must stay is a rule in a stylesheet, listed in HIDDEN_SCROLLBAR_ALLOWED in scripts/lib/stylesheet-scan.ts with the reason.`,
    });
  });
  return found;
}
