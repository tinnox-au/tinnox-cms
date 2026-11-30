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
//   - an exclusion (a named, dated exclusion in a test, or an allow-list entry with a reason) is
//     listed by the residual that holds its acceptance, or, for a reviewed allow-list that is no
//     accepted limit, by the source where its reasons are written; its name must still be declared.
// A merged migration is never edited (check:migrations), so a marker in one is registered like
// any other and its entry can only go stale if the file is deleted, which that check also fails.
import { createHash } from 'node:crypto';

export const LEDGER_PATH = 'docs/shortcuts.json';
export const CONTROLS_PATH = 'docs/security/controls.json';

/** Prose is not scanned: a document may quote a marker. Everything else tracked is. */
const NOT_SCANNED = /^(?:docs\/|(?:.*\/)?node_modules\/)/;
/** Files whose comment syntax is known: code, SQL, scripts, styles, workflows, pages, configs. */
const MARKER_EXTENSIONS =
  /\.(?:ts|tsx|mts|cts|js|mjs|cjs|sql|sh|css|ya?ml|html|properties|dockerignore)$/;
/** Files known by name: Dockerfiles, the Caddyfile and the dotfiles with `#` comments. */
const MARKER_NAMES =
  /(?:^|\/)(?:Dockerfile(?:\.[\w.-]+)?|Caddyfile|\.(?:gitignore|prettierignore|npmrc|editorconfig|gitattributes)|\.env\.example)$/;

/** Files whose strings are quoted the C way, so a lead inside one is not a comment. */
const C_STYLE_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|css)$/;

/**
 * A comment lead followed by `shortcut:`: `//`, a block comment, a JSX comment, `<!--`, `--` or
 * `#`. A line that starts with ` * ` (inside a block comment) is read by LINE_LEAD_STAR.
 */
const MARKER_LEAD = /(\{\s*\/\*+|\/\/|\/\*+|<!--|--|#)\s*shortcut:\s*/gi;
const LINE_LEAD_STAR = /^(\s*)\*(?!\/)\s*shortcut:\s*/i;

/**
 * Whether `prefix`, the text before a comment lead, is code that ends where a comment can
 * start: not inside another comment, and ending in a space or a token that may precede one. In a
 * C-style file (`cStyle`: TypeScript, JavaScript, CSS) or after a C-style lead (`//`, `/*`, a
 * JSX comment) it also scans for quotes and for an earlier comment, so an apostrophe in JSX text
 * hides a marker after it (the check fails open there; none exists). A `#`, `--` or `<!--` lead
 * in any other file is shell, YAML, Dockerfile, SQL or HTML text, where a `//` is usually a URL
 * and an apostrophe is usually prose, so it skips that scan: a `#` inside a quoted string is
 * then read as a marker, which fails closed.
 */
function commentMayStartAfter(prefix: string, lead: string, cStyle: boolean): boolean {
  if (!/[\s;,){}>]$/.test(prefix)) return false;
  if (/^\s*(?:\*(?!\/)|--\s|#\s|<!--)/.test(prefix)) return false;
  if (!cStyle && (lead === '#' || lead === '--' || lead === '<!--')) return true;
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

/** The marker lead of one line, if the line has one. */
function leadOf(line: string, cStyle: boolean): Lead | undefined {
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
    if (prefix.trim() === '') return { style, indent: prefix, rest, afterCode: false };
    if (commentMayStartAfter(prefix, lead, cStyle))
      return { style, indent: '', rest, afterCode: true };
  }
  return undefined;
}

// The end of a comment: a block comment's closer, a JSX comment's closer or `-->`, then space.
const COMMENT_END = /(?:\*\/\}?|-->)\s*$/;

/**
 * The text of the next line when it continues the marker: a comment of the same style (and, for
 * line comments, the same indentation) that does not start another marker.
 */
function continuation(
  line: string,
  indent: string,
  style: string,
  cStyle: boolean,
): string | undefined {
  if (style === '<!--') {
    // An HTML comment has no lead on its inner lines: they continue it up to the `-->`.
    const body = line.replace(COMMENT_END, '').trim();
    return body === '' || leadOf(line, cStyle) !== undefined ? undefined : body;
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
  const cStyle = C_STYLE_FILE.test(path);
  const markers: Marker[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lead = leadOf(lines[i] ?? '', cStyle);
    if (lead === undefined) continue;
    const parts = [lead.rest.replace(COMMENT_END, '').trim()];
    const closed = COMMENT_END.test(lines[i] ?? '');
    for (let j = i + 1; !lead.afterCode && !closed && j < lines.length; j += 1) {
      const more = continuation(lines[j] ?? '', lead.indent, lead.style, cStyle);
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

/** The finding ids of the residuals of the controls register. */
export function residualIds(json: unknown): Set<string> {
  const ids = new Set<string>();
  const residuals = isObject(json) ? json['residuals'] : undefined;
  if (!Array.isArray(residuals)) return ids;
  for (const residual of residuals) {
    const findings = isObject(residual) ? residual['findings'] : undefined;
    if (Array.isArray(findings)) {
      for (const id of findings) if (typeof id === 'string') ids.add(id);
    }
  }
  return ids;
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
  residuals: ReadonlySet<string>,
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
    if (entry.residual !== undefined && !residuals.has(entry.residual)) {
      findings.push(
        `${LEDGER_PATH} entry ${entry.id}: residual ${entry.residual} is not in ${CONTROLS_PATH}: register the residual there first (check:controls), or state acceptedBy here instead`,
      );
    }
  }

  for (const exclusion of ledger.exclusions) {
    if (exclusion.source !== undefined && !sourceExists(exclusion.source, repo)) {
      findings.push(
        `${LEDGER_PATH} exclusion ${exclusion.id}: source ${exclusion.source} is not a file (or a line of one) in the repository: name where the reason of the allow-list is written`,
      );
    }
    if (exclusion.residual !== undefined && !residuals.has(exclusion.residual)) {
      findings.push(
        `${LEDGER_PATH} exclusion ${exclusion.id}: residual ${exclusion.residual} is not in ${CONTROLS_PATH}: an exclusion is accepted there, so register it first (check:controls)`,
      );
    }
    const body = repo.read(exclusion.file);
    const declared = new RegExp(
      `(?:const|let|var|function|class)\\s+${exclusion.symbol.replace(/[$]/g, '\\$&')}\\b`,
    );
    if (body === undefined || !declared.test(body)) {
      findings.push(
        `${LEDGER_PATH} exclusion ${exclusion.id}: ${exclusion.file} no longer declares ${exclusion.symbol}: delete the entry${exclusion.residual === undefined ? '' : ` (and close residual ${exclusion.residual} if the exclusion is gone)`}, or update file and symbol if it moved`,
      );
    }
  }
  return findings;
}
