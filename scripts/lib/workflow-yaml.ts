// Reads the GitHub Actions workflows of .github/workflows into a tree, for the checks that need
// their structure and not only their text: which job and step a command runs in and under what
// `if:` (scripts/lib/playwright-configs.ts) and the shape of the e2e workflow that step 37 makes
// a required check (scripts/lib/e2e-workflow-check.ts, D14). The repository adds no YAML
// dependency for this, so it reads the subset the workflows use and refuses the rest by name:
// block mappings and sequences, plain and quoted one-line scalars, `|` and `>` blocks, and one-
// line flow sequences and mappings of scalars. Anchors, aliases, tags, multi-line plain or
// quoted scalars and nested flow collections are refused, so a workflow this cannot read fails
// the check instead of being read wrongly. Every scalar stays a string ('false', '3'), and an
// empty value, `~` or `null` is null: the checks compare text, as GitHub's expressions do not.

/** A node of a workflow: a scalar, null, a sequence or a mapping. */
export type Yaml = string | null | Yaml[] | YamlMap;
export interface YamlMap {
  [key: string]: Yaml;
}

export function isMap(value: Yaml | undefined): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value as a mapping, or an empty one. */
export function mapOf(value: Yaml | undefined): YamlMap {
  return isMap(value) ? value : {};
}

/** The value as a sequence, or an empty one. */
export function listOf(value: Yaml | undefined): Yaml[] {
  return Array.isArray(value) ? value : [];
}

/** A `continue-on-error` that is not false: the job or step runs, but its failure fails nothing. */
export function mayFailQuietly(value: Yaml | undefined): boolean {
  return value !== undefined && value !== null && value !== 'false';
}

const SUBSET =
  'scripts/lib/workflow-yaml.ts reads block mappings and sequences, one-line scalars, `|` and `>` blocks and one-line flow lists of scalars; write the value in one of those forms (a long command as a `|` block)';

const fail = (line: number, message: string): never => {
  throw new Error(`line ${line + 1}: ${message}; ${SUBSET}`);
};

interface Line {
  indent: number;
  /** The line after its indentation, comment included. */
  body: string;
}

/**
 * The workflow as a tree.
 * @throws an Error naming the line and the form it cannot read
 */
export function parseWorkflowYaml(text: string): Yaml {
  const lines: Line[] = text.split(/\r?\n/).map((raw, index) => {
    const indentation = /^[ \t]*/.exec(raw)?.[0] ?? '';
    if (indentation.includes('\t') && raw.trim() !== '') fail(index, 'a tab in the indentation');
    return { indent: indentation.length, body: raw.slice(indentation.length) };
  });
  let at = 0;

  const significant = (body: string): boolean => body !== '' && !body.startsWith('#');
  const skipBlank = (): void => {
    while (at < lines.length && !significant(lines[at]?.body ?? '')) at += 1;
  };
  const peek = (): Line | undefined => {
    skipBlank();
    return lines[at];
  };
  const isItem = (body: string): boolean => body === '-' || body.startsWith('- ');

  // Any node at `indent` or deeper: a sequence, a mapping or a scalar on its own line.
  const node = (indent: number): Yaml => {
    const line = peek();
    if (line === undefined || line.indent < indent) return null;
    if (isItem(line.body)) return sequence(line.indent);
    if (keyOf(line.body, at) !== null) return mapping(line.indent);
    return scalarLine(line.body, line.indent);
  };

  const sequence = (indent: number): Yaml[] => {
    const items: Yaml[] = [];
    for (let line = peek(); line?.indent === indent && isItem(line.body); line = peek()) {
      const rest = line.body.slice(1);
      if (rest.trim() === '' || rest.trimStart().startsWith('#')) {
        at += 1;
        items.push(node(indent + 1));
        continue;
      }
      // "- key: value" opens a mapping whose keys line up with "key": read the item as if the
      // dash were a space.
      const offset = 1 + (rest.length - rest.trimStart().length);
      lines[at] = { indent: indent + offset, body: rest.trimStart() };
      items.push(node(indent + 1));
    }
    return items;
  };

  const mapping = (indent: number): YamlMap => {
    const map: YamlMap = {};
    for (let line = peek(); line?.indent === indent && !isItem(line.body); line = peek()) {
      const row = at;
      const entry = keyOf(line.body, row);
      if (entry === null) return fail(row, `cannot read "${line.body}" as "key: value"`);
      if (Object.hasOwn(map, entry.key)) fail(row, `the key "${entry.key}" twice`);
      at += 1;
      let value: Yaml;
      const block = /^([|>])([+-]?)\d?([+-]?)\s*(?:#.*)?$/.exec(entry.rest);
      if (block !== null) {
        value = blockScalar(indent, block[1] === '|', `${block[2]}${block[3]}`);
      } else if (entry.rest !== '') {
        value = inlineScalar(entry.rest, row);
      } else {
        const next = peek();
        // A sequence may sit at the key's own indentation ("steps:" then "- run: ...").
        value =
          next !== undefined && next.indent === indent && isItem(next.body)
            ? sequence(indent)
            : node(indent + 1);
      }
      map[entry.key] = value;
    }
    const after = peek();
    if (after !== undefined && after.indent > indent) {
      fail(at, `"${after.body}" is indented under a value that cannot hold it`);
    }
    return map;
  };

  // A scalar alone on its line: a sequence item such as "- npm ci", or "- |" and its block.
  const scalarLine = (body: string, indent: number): Yaml => {
    const row = at;
    at += 1;
    const block = /^([|>])([+-]?)\d?([+-]?)\s*(?:#.*)?$/.exec(body);
    if (block !== null) return blockScalar(indent - 1, block[1] === '|', `${block[2]}${block[3]}`);
    const value = inlineScalar(body, row);
    const next = peek();
    if (next !== undefined && next.indent > indent) {
      fail(at, `"${next.body}" continues a scalar over more than one line`);
    }
    return value;
  };

  // The lines indented deeper than `parent`, as one string (YAML's literal or folded block).
  const blockScalar = (parent: number, literal: boolean, chomp: string): string => {
    const body: string[] = [];
    let content = -1;
    while (at < lines.length) {
      const line = lines[at];
      if (line === undefined) break;
      if (line.body !== '') {
        if (line.indent <= parent) break;
        if (content === -1) content = line.indent;
        if (line.indent < content) fail(at, 'a block line indented less than the first one');
      }
      body.push(line.body === '' ? '' : ' '.repeat(line.indent - content) + line.body);
      at += 1;
    }
    let trailing = 0;
    while (body.length > 0 && body[body.length - 1] === '') {
      body.pop();
      trailing += 1;
    }
    const text = literal
      ? body.join('\n')
      : body.reduce(
          (folded, line, index) =>
            index === 0
              ? line
              : line === '' || body[index - 1] === ''
                ? `${folded}\n${line}`
                : `${folded} ${line}`,
          '',
        );
    if (body.length === 0) return '';
    if (chomp.includes('-')) return text;
    return chomp.includes('+') ? text + '\n'.repeat(trailing + 1) : `${text}\n`;
  };

  skipBlank();
  if (lines[at]?.body === '---') at += 1;
  const root = node(0);
  const left = peek();
  if (left !== undefined) fail(at, `"${left.body}" is outside the document's structure`);
  return root;
}

// "key: rest" with the key plain or quoted, or null when the line is not a mapping entry.
function keyOf(body: string, row: number): { key: string; rest: string } | null {
  const quoted = /^(['"])(.*?)\1:(?:\s+|$)(.*)$/.exec(body);
  if (quoted !== null) return { key: quoted[2] ?? '', rest: stripComment(quoted[3] ?? '', row) };
  const plain = /^([^\s'"#[\]{}&*!|>%@`,-][^:#]*?|-[^\s:#][^:#]*?):(?:\s+|$)(.*)$/.exec(body);
  if (plain === null) return null;
  return { key: (plain[1] ?? '').trim(), rest: stripComment(plain[2] ?? '', row) };
}

// The value without its comment: a `#` after a space, outside quotes.
function stripComment(text: string, row: number): string {
  let quote = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? '';
    if (quote !== '') {
      if (char === quote && quote === "'" && text[index + 1] === "'") index += 1;
      else if (char === '\\' && quote === '"') index += 1;
      else if (char === quote) quote = '';
      continue;
    }
    const startsToken = index === 0 || /[\s[{,]/.test(text[index - 1] ?? '');
    if ((char === "'" || char === '"') && startsToken) quote = char;
    else if (char === '#' && (index === 0 || /\s/.test(text[index - 1] ?? ''))) {
      return text.slice(0, index).trim();
    }
  }
  if (quote !== '') fail(row, 'a quoted value that does not end on its line');
  return text.trim();
}

function inlineScalar(raw: string, row: number): Yaml {
  const text = stripComment(raw, row);
  if (text === '' || text === '~' || text === 'null') return null;
  const first = text[0] ?? '';
  if ('&*!%@`'.includes(first)) {
    return fail(row, `"${text}" uses an anchor, alias, tag or reserved character`);
  }
  if (first === '[' || first === '{') {
    const close = first === '[' ? ']' : '}';
    if (!text.endsWith(close)) return fail(row, `a flow collection that does not end on its line`);
    const items = splitFlow(text.slice(1, -1), row);
    if (first === '[') return items.map((item) => quotedOrPlain(item, row));
    const map: YamlMap = {};
    for (const item of items) {
      const entry = keyOf(item, row);
      if (entry === null) return fail(row, `cannot read "${item}" as "key: value"`);
      map[entry.key] = quotedOrPlain(entry.rest, row);
    }
    return map;
  }
  return quotedOrPlain(text, row);
}

// The comma-separated items of a one-line flow collection, which may not nest; a trailing comma
// is allowed, as in YAML.
function splitFlow(inner: string, row: number): string[] {
  if (inner.trim() === '') return [];
  const items: string[] = [];
  let quote = '';
  let start = 0;
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index] ?? '';
    if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if ('[]{}'.includes(char)) {
      fail(row, 'a flow collection inside another');
    } else if (char === ',') {
      items.push(inner.slice(start, index).trim());
      start = index + 1;
    }
  }
  const last = inner.slice(start).trim();
  if (last !== '') items.push(last);
  if (items.includes('')) fail(row, 'an empty item in a flow collection');
  return items;
}

function quotedOrPlain(text: string, row: number): Yaml {
  if (text === '' || text === '~' || text === 'null') return null;
  if (text.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(text)) return fail(row, `cannot read ${text} as one quoted value`);
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.startsWith('"')) {
    if (!/^"(?:[^"\\]|\\.)*"$/.test(text))
      return fail(row, `cannot read ${text} as one quoted value`);
    return text
      .slice(1, -1)
      .replace(/\\(.)/g, (_, char: string) =>
        char === 'n' ? '\n' : char === 't' ? '\t' : char === '0' ? '\0' : char,
      );
  }
  return text;
}
