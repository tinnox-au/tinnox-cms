// Rules that keep docs/shortcuts.json true (scripts/shortcuts.ts; adoption plan section 5.3,
// step 48). A `// shortcut:` comment records a limit someone accepted, and the next author can
// copy one, so each is a visible decision: the ledger lists every marker in code with what the
// limit is, why it is acceptable, who accepted it or which finding did, and what would remove it.
// Each rule returns findings as messages that say what to do instead.
//   - a marker without an entry fails, and so does an entry without its marker;
//   - an entry is found by its file and the hash of the marker's text, not by a line number, so
//     a reworded marker is a visible change to the ledger and a moved one is not;
//   - a limit that is also a residual of docs/security/controls.json names its residual and does
//     not restate who accepted it (D26: the register holds that); every other entry names who
//     accepted it, or says "unowned: ..." where the tree does not say;
//   - an entry that names a residual is the limit that residual records: the residual's reason
//     or source names the entry's file;
//   - an exclusion (a named, dated exclusion in a test, or an allow-list entry with a reason) is
//     listed by the residual that holds its acceptance, whose source is in the exclusion's file
//     and whose reason or source line names it, or, for a reviewed allow-list that is no
//     accepted limit, by the source line where its reasons name it; its name must still be
//     declared, in code and not in a comment.
// Where a comment starts is read as the language reads it: TypeScript, JavaScript and the
// JSON-with-comments configs (tsconfig.json) by the TypeScript parser, so a marker after a regex
// literal or JSX text that holds a quote is seen and one inside a string is not; CSS by its own
// rules (only block comments, strings and unquoted url() skipped). The other files are read a
// line at a time (commentMayStartAfter).
// A merged migration is never edited (check:migrations), so a marker in one is registered like
// any other and its entry can only go stale if the file is deleted, which that check also fails.
import { createHash } from 'node:crypto';
import ts from 'typescript';

export const LEDGER_PATH = 'docs/shortcuts.json';
export const CONTROLS_PATH = 'docs/security/controls.json';

/** Prose is not scanned: a document may quote a marker. Everything else tracked is. */
const NOT_SCANNED = /^(?:docs\/|(?:.*\/)?node_modules\/)/;
/** Files whose comment syntax is known: code, SQL, scripts, styles, workflows, pages, configs. */
const MARKER_EXTENSIONS =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|sql|sh|css|ya?ml|html|properties|dockerignore)$/;
/**
 * Files known by name: Dockerfiles, the Caddyfile, the dotfiles with `#` comments, and the
 * TypeScript configs, which TypeScript reads as JSON with comments.
 */
const MARKER_NAMES =
  /(?:^|\/)(?:Dockerfile(?:\.[\w.-]+)?|Caddyfile|\.(?:gitignore|prettierignore|npmrc|editorconfig|gitattributes)|\.env\.example|(?:tsconfig|jsconfig)(?:\.[\w.-]+)?\.json)$/;

/** TypeScript and JavaScript, read by the TypeScript parser. */
const TS_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
/** The configs TypeScript reads as JSON with comments. */
const JSONC_FILE = /(?:^|\/)(?:tsconfig|jsconfig)(?:\.[\w.-]+)?\.json$/;
const CSS_FILE = /\.css$/;

function scriptKind(path: string): ts.ScriptKind {
  if (/\.[cm]?tsx$/.test(path)) return ts.ScriptKind.TSX;
  if (/\.[cm]?ts$/.test(path)) return ts.ScriptKind.TS;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

/** The parsed file: a source file, or for a JSON-with-comments config, its JSON tree. */
function parsed(path: string, source: string): ts.SourceFile {
  return JSONC_FILE.test(path)
    ? ts.parseJsonText(path, source)
    : ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind(path));
}

/**
 * Where each comment of a TypeScript, JavaScript or JSON-with-comments file starts, as its parser
 * reads it: the comments between its tokens. JSX text and JSDoc are not trivia, so a `//` in them
 * starts nothing.
 */
function scriptCommentStarts(path: string, source: string): Set<number> {
  const file = parsed(path, source);
  const leaves: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) {
      return;
    }
    const children = node.getChildren(file);
    if (children.length === 0) leaves.push(node);
    else children.forEach(visit);
  };
  visit(file);
  const starts = new Set<number>();
  const add = (ranges: readonly ts.CommentRange[] | undefined) => {
    for (const range of ranges ?? []) starts.add(range.pos);
  };
  leaves.forEach((leaf, n) => {
    if (!ts.isJsxText(leaf)) add(ts.getLeadingCommentRanges(source, leaf.pos));
    // The text after a token is trivia unless JSX text follows it.
    const next = leaves[n + 1];
    if (next === undefined || !ts.isJsxText(next))
      add(ts.getTrailingCommentRanges(source, leaf.end));
  });
  return starts;
}

/**
 * Where each comment of a stylesheet starts. CSS has block comments only; a `//` is no comment,
 * and the text of a string or an unquoted url() (which may hold `//` or a quote) is skipped.
 */
function cssCommentStarts(source: string): Set<number> {
  const starts = new Set<number>();
  let i = 0;
  while (i < source.length) {
    const c = source[i] ?? '';
    if (c === '/' && source[i + 1] === '*') {
      starts.add(i);
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (c === '"' || c === "'") {
      i += 1;
      while (i < source.length && source[i] !== c && source[i] !== '\n') {
        i += source[i] === '\\' ? 2 : 1;
      }
      i += 1;
    } else if (/^url\(/i.test(source.slice(i, i + 4)) && !/[\w-]/.test(source[i - 1] ?? '')) {
      let j = i + 4;
      while (/\s/.test(source[j] ?? '')) j += 1;
      if (source[j] === '"' || source[j] === "'") {
        i = j;
      } else {
        const close = source.indexOf(')', j);
        i = close < 0 ? source.length : close + 1;
      }
    } else {
      i += 1;
    }
  }
  return starts;
}

/** Where comments start, for a file whose language is parsed; undefined for one read by lines. */
function commentStarts(path: string, source: string): Set<number> | undefined {
  if (!/shortcut:/i.test(source)) return new Set();
  if (TS_FILE.test(path) || JSONC_FILE.test(path)) return scriptCommentStarts(path, source);
  if (CSS_FILE.test(path)) return cssCommentStarts(source);
  return undefined;
}

/**
 * A comment lead followed by `shortcut:`: `//`, a block comment, a JSX comment, `<!--`, `--` or
 * `#`. A line that starts with ` * ` (inside a block comment) is read by LINE_LEAD_STAR.
 */
const MARKER_LEAD = /(\{\s*\/\*+|\/\/|\/\*+|<!--|--|#)\s*shortcut:\s*/gi;
const LINE_LEAD_STAR = /^(\s*)\*(?!\/)\s*shortcut:\s*/i;

/**
 * For a file read a line at a time (not TypeScript, JavaScript or CSS): whether `prefix`, the
 * text before a comment lead, is code that ends where a comment can start: not inside another
 * comment, and ending in a space or a token that may precede one. A `#`, `--` or `<!--` lead is
 * shell, YAML, Dockerfile, SQL or HTML text, where a `//` is usually a URL and an apostrophe is
 * usually prose, so it skips the quote scan: a `#` inside a quoted string is then read as a
 * marker, which fails closed. After a `//` or `/*` lead it scans for quotes and an earlier comment.
 */
function commentMayStartAfter(prefix: string, lead: string): boolean {
  if (!/[\s;,){}>]$/.test(prefix)) return false;
  if (/^\s*(?:\*(?!\/)|--\s|#\s|<!--)/.test(prefix)) return false;
  if (lead === '#' || lead === '--' || lead === '<!--') return true;
  let quote = '';
  for (let i = 0; i < prefix.length; i += 1) {
    const c = prefix[i] ?? '';
    if (quote !== '') {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      continue;
    }
    const two = prefix.slice(i, i + 2);
    if (two === '//') return false;
    if (two === '/*') {
      const end = prefix.indexOf('*/', i + 2);
      if (end < 0) return false;
      i = end + 1;
    }
  }
  return quote === '';
}

interface Lead {
  /** The comment style that decides which following lines continue the marker. */
  readonly style: string;
  readonly indent: string;
  /** The text after `shortcut:` on the marker's own line. */
  readonly rest: string;
  /** A marker after code on its line: it has no continuation lines. */
  readonly afterCode: boolean;
}

/**
 * The marker lead of one line, if the line has one.
 * @param startsComment for a parsed file, whether a comment starts at a column of this line
 */
function leadOf(
  line: string,
  startsComment: ((column: number) => boolean) | undefined,
): Lead | undefined {
  const star = LINE_LEAD_STAR.exec(line);
  if (star !== null) {
    return {
      style: '*',
      indent: star[1] ?? '',
      rest: line.slice(star[0].length),
      afterCode: false,
    };
  }
  for (const m of line.matchAll(MARKER_LEAD)) {
    const prefix = line.slice(0, m.index);
    const lead = m[1] ?? '//';
    const style = lead.startsWith('{') ? '/*' : lead;
    const rest = line.slice(m.index + m[0].length);
    if (startsComment !== undefined) {
      // A JSX comment's comment starts at its `/*`, after the brace.
      const at = m.index + (lead.startsWith('{') ? lead.indexOf('/') : 0);
      if (!startsComment(at) || /^\s*\*(?!\/)/.test(prefix)) continue;
      return prefix.trim() === ''
        ? { style, indent: prefix, rest, afterCode: false }
        : { style, indent: '', rest, afterCode: true };
    }
    if (prefix.trim() === '') return { style, indent: prefix, rest, afterCode: false };
    if (commentMayStartAfter(prefix, lead)) return { style, indent: '', rest, afterCode: true };
  }
  return undefined;
}

// The end of a comment: a block comment's closer, a JSX comment's closer or `-->`, then space.
const COMMENT_END = /(?:\*\/\}?|-->)\s*$/;

/**
 * The text of the next line when it continues the marker: a comment of the same style (and, for
 * line comments, the same indentation) that does not start another marker.
 */
function continuation(line: string, indent: string, style: string): string | undefined {
  if (style === '<!--') {
    // An HTML comment has no lead on its inner lines: they continue it up to the `-->`.
    const body = line.replace(COMMENT_END, '').trim();
    return body === '' || leadOf(line, undefined) !== undefined ? undefined : body;
  }
  const block = style.startsWith('/*') || style === '*';
  const lead = block ? '\\*(?!/)' : style.replace(/[*/]/g, '\\$&');
  const m = new RegExp(`^(\\s*)${lead}\\s?(.*)$`).exec(line);
  if (m === null || (!block && m[1] !== indent)) return undefined;
  const body = (m[2] ?? '').replace(COMMENT_END, '').trim();
  // A tool directive on the next line (eslint-disable-next-line, @ts-expect-error) is not the
  // marker's words: editing it must not change the marker's hash.
  return body === '' || /^(?:shortcut:|eslint-|@ts-|prettier-|istanbul |c8 |v8 )/i.test(body)
    ? undefined
    : body;
}

export interface Marker {
  readonly path: string;
  /** 1-based line of the first line of the marker. */
  readonly line: number;
  /** The comment's text after `shortcut:`, continuation lines joined, whitespace collapsed. */
  readonly text: string;
  readonly hash: string;
}

/** The first 12 hex digits of the SHA-256 of a marker's text: enough to tell the markers of one file apart. */
export function markerHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** Whether `path` is a file the scan reads. */
export function isMarkerFile(path: string): boolean {
  return !NOT_SCANNED.test(path) && (MARKER_EXTENSIONS.test(path) || MARKER_NAMES.test(path));
}

/** Every marker in one file's text. */
export function markersIn(path: string, source: string): Marker[] {
  const lines = source.split('\n');
  const starts = commentStarts(path, source);
  const markers: Marker[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const lineStart = offset;
    offset += (lines[i] ?? '').length + 1;
    const lead = leadOf(
      lines[i] ?? '',
      starts === undefined ? undefined : (column) => starts.has(lineStart + column),
    );
    if (lead === undefined) continue;
    // A block or HTML comment that closes on its own line ends the marker there, whatever
    // markup follows it (`{/* shortcut: ... */}</p>`).
    const closer = lead.style.startsWith('/*') ? '*/' : lead.style === '<!--' ? '-->' : undefined;
    const end = closer === undefined ? -1 : lead.rest.indexOf(closer);
    const parts = [
      (end >= 0 ? lead.rest.slice(0, end) : lead.rest.replace(COMMENT_END, '')).trim(),
    ];
    const closed = end >= 0 || COMMENT_END.test(lines[i] ?? '');
    for (let j = i + 1; !lead.afterCode && !closed && j < lines.length; j += 1) {
      const more = continuation(lines[j] ?? '', lead.indent, lead.style);
      if (more === undefined) break;
      parts.push(more);
      // The comment ends on this line: a line after it is not part of the marker.
      if (/^(?:\*|\/\*|<!--)/.test(lead.style) && COMMENT_END.test(lines[j] ?? '')) break;
    }
    const text = parts.join(' ').replace(/\s+/g, ' ').trim();
    markers.push({ path, line: i + 1, text, hash: markerHash(text) });
  }
  return markers;
}

/** Every marker of the files the scan reads, in path and line order. */
export function scanMarkers(
  files: Iterable<string>,
  read: (path: string) => string | undefined,
): Marker[] {
  return [...files]
    .filter(isMarkerFile)
    .sort()
    .flatMap((path) => {
      const text = read(path);
      return text === undefined ? [] : markersIn(path, text);
    });
}

export interface Entry {
  readonly id: string;
  readonly path: string;
  readonly hash: string;
  readonly what: string;
  readonly why: string;
  /** Who accepted the limit, or "unowned: ..." where the tree does not say. Absent with `residual`. */
  readonly acceptedBy?: string;
  /** The person who answers for the limit (the plan's "owner"). Absent with `residual` and with "unowned". */
  readonly owner?: string;
  /** The date (YYYY-MM-DD) the owner accepted it. Absent with `residual` and with "unowned". */
  readonly acceptedOn?: string;
  /** The finding id of the residual in docs/security/controls.json that holds the acceptance. */
  readonly residual?: string;
  /** A path, or path:line, of the record of the limit (a spec, a review round, a finding). */
  readonly source: string;
  readonly removedBy: string;
}

export interface Exclusion {
  readonly id: string;
  readonly file: string;
  readonly symbol: string;
  /** The finding id of the residual in docs/security/controls.json that accepts the exclusion. */
  readonly residual?: string;
  /** Instead of a residual: a path, or path:line, where the reason of a reviewed allow-list is written. */
  readonly source?: string;
}

export interface Ledger {
  readonly shortcuts: readonly Entry[];
  readonly exclusions: readonly Exclusion[];
}

const ENTRY_TEXT = ['id', 'path', 'hash', 'what', 'why', 'source', 'removedBy'] as const;
const ENTRY_OPTIONAL = ['acceptedBy', 'residual', 'owner', 'acceptedOn'] as const;
const EXCLUSION_TEXT = ['id', 'file', 'symbol'] as const;
const EXCLUSION_OPTIONAL = ['residual', 'source'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** Reads the parsed JSON into a ledger; a malformed entry is a finding and is left out. */
export function readLedger(json: unknown): { ledger: Ledger; findings: string[] } {
  const findings: string[] = [];
  const shortcuts: Entry[] = [];
  const exclusions: Exclusion[] = [];
  if (!isObject(json) || !Array.isArray(json['shortcuts']) || !Array.isArray(json['exclusions'])) {
    return {
      ledger: { shortcuts, exclusions },
      findings: [
        `${LEDGER_PATH} must be an object with a "shortcuts" array and an "exclusions" array: restore that shape (plan section 5.3)`,
      ],
    };
  }
  for (const [n, raw] of json['shortcuts'].entries()) {
    const label = isObject(raw) && text(raw['id']) !== undefined ? String(raw['id']) : `#${n + 1}`;
    if (!isObject(raw)) {
      findings.push(`${LEDGER_PATH} shortcuts ${label} is not an object: write it as one`);
      continue;
    }
    const unknown = Object.keys(raw).filter(
      (k) =>
        !(ENTRY_TEXT as readonly string[]).includes(k) &&
        !(ENTRY_OPTIONAL as readonly string[]).includes(k),
    );
    const missing = ENTRY_TEXT.filter((k) => text(raw[k]) === undefined);
    if (unknown.length > 0 || missing.length > 0) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: ${missing.length > 0 ? `${missing.join(', ')} must each be a non-empty string` : ''}${missing.length > 0 && unknown.length > 0 ? '; ' : ''}${unknown.length > 0 ? `${unknown.join(', ')} is not a field of an entry` : ''}. An entry carries id, path, hash, what, why, source, removedBy and, unless it names a residual, acceptedBy (and, when a person accepted it, owner and acceptedOn)`,
      );
      continue;
    }
    const residual = text(raw['residual']);
    const acceptedBy = text(raw['acceptedBy']);
    if (raw['residual'] !== undefined && residual === undefined) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: residual must be a finding id of ${CONTROLS_PATH}`,
      );
      continue;
    }
    if (raw['acceptedBy'] !== undefined && acceptedBy === undefined) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: acceptedBy must say who accepted the limit, or "unowned: ..."`,
      );
      continue;
    }
    const owner = text(raw['owner']);
    const acceptedOn = text(raw['acceptedOn']);
    if (
      (raw['owner'] !== undefined && owner === undefined) ||
      (raw['acceptedOn'] !== undefined &&
        (acceptedOn === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(acceptedOn)))
    ) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: owner must be a person's name and acceptedOn a date written YYYY-MM-DD`,
      );
      continue;
    }
    if (residual !== undefined && (owner !== undefined || acceptedOn !== undefined)) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: names residual ${residual} and also states owner or acceptedOn: remove them, the register ${CONTROLS_PATH} holds the owner and the date (D26)`,
      );
      continue;
    }
    if (
      acceptedBy?.startsWith('unowned') === true &&
      (owner !== undefined || acceptedOn !== undefined)
    ) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: is "unowned" and also has an owner or acceptedOn: say who accepted it in acceptedBy and drop "unowned", or drop owner and acceptedOn`,
      );
      continue;
    }
    if (residual !== undefined && acceptedBy !== undefined) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: names residual ${residual} and also states acceptedBy: remove acceptedBy, the register ${CONTROLS_PATH} holds who accepted it (D26)`,
      );
      continue;
    }
    if (residual === undefined && acceptedBy === undefined) {
      findings.push(
        `${LEDGER_PATH} entry ${label}: says nobody accepted the limit: add acceptedBy with the person, date and record that accepted it, or "unowned: <what the tree does say>"; or, if it is a residual of ${CONTROLS_PATH}, name it in residual`,
      );
      continue;
    }
    shortcuts.push(raw as unknown as Entry);
  }
  for (const [n, raw] of json['exclusions'].entries()) {
    const label = isObject(raw) && text(raw['id']) !== undefined ? String(raw['id']) : `#${n + 1}`;
    const unknownKey = isObject(raw)
      ? Object.keys(raw).filter(
          (k) =>
            !(EXCLUSION_TEXT as readonly string[]).includes(k) &&
            !(EXCLUSION_OPTIONAL as readonly string[]).includes(k),
        )
      : [];
    const named = isObject(raw) ? EXCLUSION_OPTIONAL.filter((k) => text(raw[k]) !== undefined) : [];
    if (
      !isObject(raw) ||
      EXCLUSION_TEXT.some((k) => text(raw[k]) === undefined) ||
      named.length !== 1 ||
      unknownKey.length > 0
    ) {
      findings.push(
        `${LEDGER_PATH} exclusion ${label}: needs id, file, symbol and exactly one of residual (the finding id of the residual in ${CONTROLS_PATH} that accepts it) or source (where the reason of a reviewed allow-list is written), each a non-empty string${unknownKey.length > 0 ? `; ${unknownKey.join(', ')} is not a field of an exclusion` : ''}`,
      );
      continue;
    }
    exclusions.push(raw as unknown as Exclusion);
  }
  return { ledger: { shortcuts, exclusions }, findings };
}

/** What the ledger reads of a residual of the controls register. */
export interface ResidualRef {
  /** path:line of the record that accepts it, or of the comment where it lives. */
  readonly source: string;
  readonly reason: string;
}

/** The residuals of the controls register, by each of their finding ids. */
export function residualsOf(json: unknown): Map<string, ResidualRef> {
  const byId = new Map<string, ResidualRef>();
  const residuals = isObject(json) ? json['residuals'] : undefined;
  if (!Array.isArray(residuals)) return byId;
  for (const residual of residuals) {
    if (!isObject(residual)) continue;
    const findings = residual['findings'];
    const ref = {
      source: typeof residual['source'] === 'string' ? residual['source'] : '',
      reason: typeof residual['reason'] === 'string' ? residual['reason'] : '',
    };
    if (Array.isArray(findings)) {
      for (const id of findings) if (typeof id === 'string') byId.set(id, ref);
    }
  }
  return byId;
}

/** Whether a text names a word (a symbol or a path) whole, not inside a longer one. */
function names(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w$/.-])${escaped}(?![\\w$/-])`).test(text);
}

/** The text of a `path:line`, or undefined when it names no line of a repository file. */
function lineOf(source: string, repo: Repo): string | undefined {
  const m = /^(.*):(\d+)$/.exec(source);
  if (m === null) return undefined;
  const body = repo.files.has(m[1] ?? '') ? repo.read(m[1] ?? '') : undefined;
  return body?.split('\n')[Number(m[2]) - 1];
}

/**
 * Whether a file declares the name in code: a variable, function or class, found by the parser
 * for TypeScript and JavaScript, so a comment that only mentions the declaration does not keep
 * an exclusion alive. Another kind of file is matched by its text.
 */
function declares(path: string, source: string, symbol: string): boolean {
  if (!TS_FILE.test(path)) {
    const escaped = symbol.replace(/[$]/g, '\\$&');
    return new RegExp(`(?:const|let|var|function|class)\\s+${escaped}\\b`).test(source);
  }
  const file = parsed(path, source);
  const found = (node: ts.Node): boolean =>
    ((ts.isVariableDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === symbol) ||
    ts.forEachChild(node, found) === true;
  return found(file);
}

export interface Repo {
  readonly files: ReadonlySet<string>;
  readonly read: (path: string) => string | undefined;
}

/** Whether a `path` or `path:line` names a file of the repository and, with a line, a line it has. */
function sourceExists(source: string, repo: Repo): boolean {
  const m = /^(.*?)(?::(\d+))?$/.exec(source);
  const path = m?.[1] ?? source;
  if (!repo.files.has(path)) return false;
  if (m?.[2] === undefined) return true;
  const body = repo.read(path);
  return body !== undefined && Number(m[2]) <= body.split('\n').length;
}

/** The rules of the ledger against the markers found in the tree. */
export function checkLedger(
  ledger: Ledger,
  markers: readonly Marker[],
  repo: Repo,
  residuals: ReadonlyMap<string, ResidualRef>,
): string[] {
  const findings: string[] = [];
  const key = (path: string, hash: string): string => `${path}\0${hash}`;

  const seenIds = new Set<string>();
  const entryOf = new Map<string, Entry>();
  for (const entry of ledger.shortcuts) {
    if (seenIds.has(entry.id)) {
      findings.push(`${LEDGER_PATH}: id ${entry.id} is used twice: give each entry its own id`);
    }
    seenIds.add(entry.id);
    const k = key(entry.path, entry.hash);
    const twin = entryOf.get(k);
    if (twin !== undefined) {
      findings.push(
        `${LEDGER_PATH}: ${entry.id} and ${twin.id} are the same marker (${entry.path}, hash ${entry.hash}): keep one entry, and give a second marker of the same words its own wording`,
      );
    }
    entryOf.set(k, entry);
  }

  const markerKeys = new Set(markers.map((m) => key(m.path, m.hash)));
  const seenMarkers = new Map<string, Marker>();
  for (const marker of markers) {
    const k = key(marker.path, marker.hash);
    const earlier = seenMarkers.get(k);
    if (earlier !== undefined) {
      findings.push(
        `${marker.path}:${marker.line} repeats the // shortcut: marker at line ${earlier.line} word for word, so one ledger entry cannot stand for both: word the second so it says what differs`,
      );
    }
    seenMarkers.set(k, marker);
  }

  for (const marker of markers) {
    if (entryOf.has(key(marker.path, marker.hash))) continue;
    const orphans = ledger.shortcuts
      .filter((e) => e.path === marker.path && !markerKeys.has(key(e.path, e.hash)))
      .map((e) => e.id);
    findings.push(
      `${marker.path}:${marker.line} has a // shortcut: marker with no entry in ${LEDGER_PATH} (hash ${marker.hash}): add an entry with that path and hash that says what the shortcut is, why it is acceptable, who accepted it ("unowned: ..." if the tree does not say) and what would remove it, or remove the limit and the marker${orphans.length > 0 ? `. If you reworded an existing marker, change the hash of entry ${orphans.join(' or ')} to ${marker.hash} and check that the entry is still true of the new words` : ''}`,
    );
  }

  for (const entry of ledger.shortcuts) {
    if (!markerKeys.has(key(entry.path, entry.hash))) {
      const hashes = markers.filter((m) => m.path === entry.path).map((m) => m.hash);
      findings.push(
        `${LEDGER_PATH} entry ${entry.id} (${entry.path}, hash ${entry.hash}) has no // shortcut: marker: ${
          !repo.files.has(entry.path)
            ? `${entry.path} is not a file of the repository; update the path if the file moved`
            : hashes.length === 0
              ? `${entry.path} has no marker any more`
              : `${entry.path} has markers with hashes ${hashes.join(', ')}`
        }. Delete the entry if the limit is gone, or change its hash if the marker was reworded`,
      );
    }
    if (!sourceExists(entry.source, repo)) {
      findings.push(
        `${LEDGER_PATH} entry ${entry.id}: source ${entry.source} is not a file (or a line of one) in the repository: name the document, review record or finding that records the limit`,
      );
    }
    const residual = entry.residual === undefined ? undefined : residuals.get(entry.residual);
    if (entry.residual !== undefined && residual === undefined) {
      findings.push(
        `${LEDGER_PATH} entry ${entry.id}: residual ${entry.residual} is not in ${CONTROLS_PATH}: register the residual there first (check:controls), or state acceptedBy here instead`,
      );
    } else if (
      residual !== undefined &&
      !names(residual.reason, entry.path) &&
      !residual.source.startsWith(`${entry.path}:`)
    ) {
      findings.push(
        `${LEDGER_PATH} entry ${entry.id}: residual ${entry.residual ?? ''} does not name ${entry.path}, the file of this shortcut, in its reason or source, so it may record another limit: name the residual that records this one, or name the file in that residual's reason in ${CONTROLS_PATH}`,
      );
    }
  }

  for (const exclusion of ledger.exclusions) {
    if (exclusion.source !== undefined) {
      const line = lineOf(exclusion.source, repo);
      if (line === undefined) {
        findings.push(
          `${LEDGER_PATH} exclusion ${exclusion.id}: source ${exclusion.source} is not a line of a file in the repository: name the path:line where the reasons of ${exclusion.symbol} are written`,
        );
      } else if (!names(line, exclusion.symbol)) {
        findings.push(
          `${LEDGER_PATH} exclusion ${exclusion.id}: source line ${exclusion.source} does not name ${exclusion.symbol}: point "source" at the line where its reasons name it`,
        );
      }
    }
    const residual =
      exclusion.residual === undefined ? undefined : residuals.get(exclusion.residual);
    if (exclusion.residual !== undefined && residual === undefined) {
      findings.push(
        `${LEDGER_PATH} exclusion ${exclusion.id}: residual ${exclusion.residual} is not in ${CONTROLS_PATH}: an exclusion is accepted there, so register it first (check:controls)`,
      );
    } else if (residual !== undefined) {
      const inFile = residual.source.startsWith(`${exclusion.file}:`);
      const named =
        names(residual.reason, exclusion.symbol) ||
        names(lineOf(residual.source, repo) ?? '', exclusion.symbol);
      if (!inFile || !named) {
        findings.push(
          `${LEDGER_PATH} exclusion ${exclusion.id}: residual ${exclusion.residual ?? ''} ${!inFile ? `has its source in ${residual.source}, not in ${exclusion.file}` : `names ${exclusion.symbol} neither in its reason nor on its source line`}, so it may accept another limit: name the residual whose source is the comment beside ${exclusion.symbol} in ${exclusion.file}`,
        );
      }
    }
    const body = repo.read(exclusion.file);
    if (body === undefined || !declares(exclusion.file, body, exclusion.symbol)) {
      findings.push(
        `${LEDGER_PATH} exclusion ${exclusion.id}: ${exclusion.file} no longer declares ${exclusion.symbol}: delete the entry${exclusion.residual === undefined ? '' : ` (and close residual ${exclusion.residual} if the exclusion is gone)`}, or update file and symbol if it moved`,
      );
    }
  }
  return findings;
}
