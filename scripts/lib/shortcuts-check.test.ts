import { describe, expect, it } from 'vitest';
import {
  type Entry,
  type Ledger,
  type Repo,
  type ResidualRef,
  checkLedger,
  isMarkerFile,
  markerHash,
  markersIn,
  readLedger,
  residualsOf,
  scanMarkers,
} from './shortcuts-check.ts';

// Fixture sources are built from arrays of lines, so that no line of this file starts with a
// comment marker the check itself would find.
const lines = (...rows: string[]): string => rows.join('\n');

const SOURCE_PATH = 'apps/api/src/routes/list.ts';
const SOURCE = lines(
  'export function list() {',
  '  // shortcut: no pagination, the list is capped; page it when it grows.',
  '  return [];',
  '}',
);

function entryFor(path: string, text: string, extra: Partial<Entry> = {}): Entry {
  return {
    id: 'SH-01',
    path,
    hash: markerHash(text),
    what: 'The list is not paged.',
    why: 'It is capped.',
    acceptedBy: 'unowned: listed in the spec; nobody is recorded',
    source: 'docs/spec.md',
    removedBy: 'Page it.',
    ...extra,
  };
}

function repoOf(files: Record<string, string>): Repo {
  return { files: new Set(Object.keys(files)), read: (path) => files[path] };
}

const NO_RESIDUALS: ReadonlyMap<string, ResidualRef> = new Map();
const LIST_TEXT = 'no pagination, the list is capped; page it when it grows.';

function check(
  ledger: Partial<Ledger>,
  files: Record<string, string> = {},
  residuals: ReadonlyMap<string, ResidualRef> = NO_RESIDUALS,
): string[] {
  const repo = repoOf({ [SOURCE_PATH]: SOURCE, 'docs/spec.md': 'A limit.\n', ...files });
  const markers = scanMarkers(repo.files, repo.read);
  return checkLedger({ shortcuts: [], exclusions: [], ...ledger }, markers, repo, residuals);
}

describe('markersIn (step 48, OTH-21)', () => {
  it('finds the marker of every comment style the tree uses', () => {
    expect(
      markersIn(
        'a.ts',
        lines('// shortcut: one', '  /* shortcut: two */', ' * shortcut: three'),
      ).map((m) => [m.line, m.text]),
    ).toEqual([
      [1, 'one'],
      [2, 'two'],
      [3, 'three'],
    ]);
    expect(markersIn('m.sql', '  -- shortcut: sql limit').map((m) => m.text)).toEqual([
      'sql limit',
    ]);
    expect(markersIn('w.yml', '  # shortcut: yaml limit').map((m) => m.text)).toEqual([
      'yaml limit',
    ]);
  });

  it('is not case sensitive and ignores prose that only mentions a marker', () => {
    expect(markersIn('a.ts', '// Shortcut: capital').map((m) => m.text)).toEqual(['capital']);
    expect(
      markersIn(
        'a.ts',
        lines(
          '// the shortcut: of this file is a word',
          'const note = "// shortcut: in a string";',
          '//   // shortcut: quoted in a comment',
          'const url = "see // shortcut: in a string";',
          "const t = 'a {/* shortcut: in a string */}';",
          'const u = `x // shortcut: in a template`;',
          'fetch("http:// shortcut: not a comment");',
          '/* a block that mentions // shortcut: it */',
          ' * a line of a block comment // shortcut: quoted',
        ),
      ),
    ).toEqual([]);
  });

  it('finds a marker after code on its line and a JSX or HTML comment (the line-start form is not the only one)', () => {
    const after = markersIn(
      'a.ts',
      lines(
        'const y = 1; // shortcut: trailing limit',
        '  // a comment that is not part of a trailing marker',
        'call(a, b); /* shortcut: block after code */',
      ),
    );
    expect(after.map((m) => [m.line, m.text])).toEqual([
      [1, 'trailing limit'],
      [3, 'block after code'],
    ]);
    expect(
      markersIn(
        'a.tsx',
        lines(
          '<div>',
          '  {/* shortcut: jsx limit */}',
          '  <p>x</p>{/* shortcut: jsx after markup */}',
          '</div>',
        ),
      ).map((m) => [m.line, m.text]),
    ).toEqual([
      [2, 'jsx limit'],
      [3, 'jsx after markup'],
    ]);
    expect(
      markersIn(
        'index.html',
        lines('<!-- shortcut: html limit', '  that wraps -->', '<p>x</p>'),
      ).map((m) => m.text),
    ).toEqual(['html limit that wraps']);
    expect(markersIn('Dockerfile', 'RUN make # shortcut: shell limit').map((m) => m.text)).toEqual([
      'shell limit',
    ]);
  });

  it('finds a # or -- marker after an unquoted URL or an apostrophe in shell, YAML and SQL text', () => {
    expect(
      markersIn(
        'Dockerfile',
        'RUN curl -fsSL https://example.com/x.sh | sh # shortcut: pipe to shell',
      ).map((m) => m.text),
    ).toEqual(['pipe to shell']);
    expect(
      markersIn('.github/workflows/x.yml', 'url: https://example.com # shortcut: yaml url').map(
        (m) => m.text,
      ),
    ).toEqual(['yaml url']);
    expect(
      markersIn('.github/workflows/x.yml', "name: Michael's step # shortcut: apostrophe").map(
        (m) => m.text,
      ),
    ).toEqual(['apostrophe']);
    expect(
      markersIn('db/x.sql', 'SELECT 1; -- shortcut: sql after code').map((m) => m.text),
    ).toEqual(['sql after code']);
    // In a TypeScript file a quoted `#` is text, so the check's own fixtures are not markers.
    expect(markersIn('a.ts', "const s = 'RUN x # shortcut: y';")).toEqual([]);
  });

  it('reads TypeScript as its parser does: a marker after a regex literal or JSX text that holds a quote (group F review, CHK-11)', () => {
    expect(
      markersIn(
        'a.ts',
        lines(
          "const QUOTE = /'/; // shortcut: quotes are not escaped",
          'const DOUBLE = /"/g; /* shortcut: nor double quotes */',
          'const s = `a ${x} b`; // shortcut: after a template',
        ),
      ).map((m) => [m.line, m.text]),
    ).toEqual([
      [1, 'quotes are not escaped'],
      [2, 'nor double quotes'],
      [3, 'after a template'],
    ]);
    expect(
      markersIn(
        'a.tsx',
        lines(
          'const view = (',
          "  <p>Michael's page {/* shortcut: after an apostrophe in JSX text */}</p>",
          ');',
        ),
      ).map((m) => m.text),
    ).toEqual(['after an apostrophe in JSX text']);
    // JSX text is not a comment, whatever it holds.
    expect(markersIn('a.tsx', lines('const v = (', '  <p>a // shortcut: text</p>', ');'))).toEqual(
      [],
    );
  });

  it('reads CSS as CSS: a marker after an unquoted url() is seen, and a // is no comment (group F review, known item b)', () => {
    expect(
      markersIn(
        'a.css',
        lines(
          '.a { background: url(https://example.com/x.png); } /* shortcut: after a url */',
          ".b { content: 'it\\'s'; } /* shortcut: after a quote */",
          '.c { color: red; } // shortcut: not a comment in CSS',
          '.d { content: "/* shortcut: in a string */"; }',
        ),
      ).map((m) => [m.line, m.text]),
    ).toEqual([
      [1, 'after a url'],
      [2, 'after a quote'],
    ]);
  });

  it('reads the TypeScript configs, which allow comments (group F review, CHK-11)', () => {
    expect(isMarkerFile('tsconfig.json')).toBe(true);
    expect(isMarkerFile('apps/api/tsconfig.build.json')).toBe(true);
    expect(isMarkerFile('package.json')).toBe(false);
    expect(
      markersIn(
        'tsconfig.json',
        lines(
          '{',
          '  // shortcut: strict is off for the old files',
          '  "compilerOptions": { "strict": false }, /* shortcut: after a value */',
          '  "include": ["// shortcut: in a string"]',
          '}',
        ),
      ).map((m) => [m.line, m.text]),
    ).toEqual([
      [2, 'strict is off for the old files'],
      [3, 'after a value'],
    ]);
  });

  it('joins the continuation lines of one marker and stops at the next marker or a blank line', () => {
    const found = markersIn(
      'a.ts',
      lines(
        '  // shortcut: a limit that needs',
        '  // two lines, and',
        '  //   a third.',
        '  // shortcut: another limit.',
        '  //',
        '  // not part of it',
        '  const x = 1;',
      ),
    );
    expect(found.map((m) => m.text)).toEqual([
      'a limit that needs two lines, and a third.',
      'another limit.',
    ]);
  });

  it('does not take a tool directive on the next line for the marker words', () => {
    const [marker] = markersIn(
      'a.ts',
      lines(
        '// shortcut: copies of another file.',
        '// eslint-disable-next-line no-control-regex -- the purpose of the pattern',
        'const X = /a/;',
      ),
    );
    expect(marker?.text).toBe('copies of another file.');
  });

  it('keeps a comment of another indentation or style out of the marker', () => {
    const found = markersIn(
      'a.sql',
      lines('  -- shortcut: sql limit', '-- a header further out', '  // a different style'),
    );
    expect(found.map((m) => m.text)).toEqual(['sql limit']);
  });

  it('hashes the words, not the layout: moving or re-wrapping a marker keeps its hash', () => {
    const [a] = markersIn('a.ts', lines('// shortcut: one limit that', '// wraps here.'));
    const [b] = markersIn('a.ts', lines('', '', '    // shortcut:   one limit that wraps here.'));
    expect(a?.hash).toBe(b?.hash);
    const [c] = markersIn('a.ts', '// shortcut: one limit that wraps there.');
    expect(c?.hash).not.toBe(a?.hash);
  });

  it('reads every tracked file whose comment syntax is known, root configs included, and no prose', () => {
    expect(isMarkerFile('apps/api/src/a.ts')).toBe(true);
    expect(isMarkerFile('db/migrations/0015_x.sql')).toBe(true);
    expect(isMarkerFile('infra/aws/provision.sh')).toBe(true);
    expect(isMarkerFile('.github/workflows/ci.yml')).toBe(true);
    expect(isMarkerFile('eslint.config.js')).toBe(true);
    expect(isMarkerFile('vitest.config.ts')).toBe(true);
    expect(isMarkerFile('apps/api/Dockerfile')).toBe(true);
    expect(isMarkerFile('infra/deploy/Dockerfile.web')).toBe(true);
    expect(isMarkerFile('infra/deploy/Caddyfile')).toBe(true);
    expect(isMarkerFile('apps/portal/index.html')).toBe(true);
    expect(isMarkerFile('.gitignore')).toBe(true);
    expect(isMarkerFile('docs/portal-v2/restyle-mockups/Main.dc.html')).toBe(false);
    expect(isMarkerFile('docs/portal-v2/stage-b.md')).toBe(false);
    expect(isMarkerFile('README.md')).toBe(false);
    expect(isMarkerFile('package.json')).toBe(false);
    expect(isMarkerFile('apps/player-web/README.md')).toBe(false);
    expect(isMarkerFile('node_modules/x/a.ts')).toBe(false);
    expect(isMarkerFile('apps/api/node_modules/x/a.ts')).toBe(false);
  });
});

describe('checkLedger (step 48, OTH-21)', () => {
  it('passes when every marker has an entry and every entry has its marker', () => {
    expect(check({ shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)] })).toEqual([]);
  });

  it('fails a marker without an entry, and says what to add', () => {
    const findings = check({});
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(`${SOURCE_PATH}:2 has a // shortcut: marker with no entry`);
    expect(findings[0]).toContain(`hash ${markerHash(LIST_TEXT)}`);
    expect(findings[0]).toMatch(/what the shortcut is, why it is acceptable, who accepted it/);
    expect(findings[0]).toMatch(/what would remove it/);
  });

  it('fails an entry whose marker is gone, and says what to do', () => {
    const findings = check(
      { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)] },
      {
        [SOURCE_PATH]: lines('export function list() {', '  return [];', '}'),
      },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('entry SH-01');
    expect(findings[0]).toContain('has no marker any more');
    expect(findings[0]).toMatch(/Delete the entry if the limit is gone/);
  });

  it('fails an entry whose file is gone', () => {
    const findings = check({ shortcuts: [entryFor('apps/api/src/gone.ts', 'x')] });
    expect(findings.some((f) => f.includes('is not a file of the repository'))).toBe(true);
  });

  it('treats a reworded marker as a marker without an entry plus an entry without a marker, and points at the entry', () => {
    const findings = check({ shortcuts: [entryFor(SOURCE_PATH, 'an older wording')] });
    expect(findings).toHaveLength(2);
    expect(findings[0]).toContain(`change the hash of entry SH-01 to ${markerHash(LIST_TEXT)}`);
    expect(findings[1]).toContain(`has markers with hashes ${markerHash(LIST_TEXT)}`);
  });

  it('fails a marker moved to another file, until its entry follows it', () => {
    const moved = 'apps/api/src/routes/list2.ts';
    const findings = check(
      { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)] },
      { [SOURCE_PATH]: 'export {};\n', [moved]: SOURCE },
    );
    expect(findings.some((f) => f.startsWith(`${moved}:2 has a // shortcut: marker`))).toBe(true);
    expect(findings.some((f) => f.includes('entry SH-01'))).toBe(true);
  });

  it('fails two entries for one marker, and one marker written twice in a file', () => {
    const twice = check({
      shortcuts: [
        entryFor(SOURCE_PATH, LIST_TEXT),
        entryFor(SOURCE_PATH, LIST_TEXT, { id: 'SH-02' }),
      ],
    });
    expect(twice.some((f) => f.includes('SH-02 and SH-01 are the same marker'))).toBe(true);
    const doubled = check(
      { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)] },
      { [SOURCE_PATH]: lines(SOURCE, '// shortcut: ' + LIST_TEXT, 'export {};') },
    );
    expect(doubled.some((f) => f.includes('repeats the // shortcut: marker at line 2'))).toBe(true);
  });

  it('fails an id used twice', () => {
    const findings = check(
      {
        shortcuts: [
          entryFor(SOURCE_PATH, LIST_TEXT),
          entryFor('apps/api/src/other.ts', 'x', { id: 'SH-01' }),
        ],
      },
      { 'apps/api/src/other.ts': lines('// shortcut: x') },
    );
    expect(findings.some((f) => f.includes('id SH-01 is used twice'))).toBe(true);
  });

  it('fails a source that is no file, or a line the file does not have', () => {
    const noFile = check({
      shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT, { source: 'docs/none.md:3' })],
    });
    expect(noFile[0]).toMatch(/source docs\/none\.md:3 is not a file/);
    const noLine = check({
      shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT, { source: 'docs/spec.md:99' })],
    });
    expect(noLine[0]).toMatch(/source docs\/spec\.md:99 is not a file/);
    expect(
      check({ shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT, { source: 'docs/spec.md:1' })] }),
    ).toEqual([]);
  });

  it('holds a migration to the same rule as source', () => {
    const path = 'db/migrations/0099_example.sql';
    const sql = lines('SELECT 1;', '-- shortcut: a limit in a migration.');
    expect(check({}, { [path]: sql })[1]).toContain(`${path}:2 has a // shortcut: marker`);
    const entry = entryFor(path, 'a limit in a migration.', { id: 'SH-02' });
    expect(
      check({ shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT), entry] }, { [path]: sql }),
    ).toEqual([]);
  });

  it('lets an entry name its residual, which must exist, and states no acceptance of its own', () => {
    const { acceptedBy: _drop, ...rest } = entryFor(SOURCE_PATH, LIST_TEXT);
    const entry: Entry = { ...rest, residual: 'SCR-33' };
    const scr33 = (reason: string) =>
      new Map([['SCR-33', { source: 'docs/reviews/r/README.md:3', reason }]]);
    expect(
      check(
        { shortcuts: [entry] },
        {},
        scr33(`The list is capped (a // shortcut: in ${SOURCE_PATH}).`),
      ),
    ).toEqual([]);
    const missing = check({ shortcuts: [entry] });
    expect(missing[0]).toMatch(/residual SCR-33 is not in docs\/security\/controls\.json/);
  });

  it('fails an entry whose residual records a limit of another file (group F review, RSD-4)', () => {
    const { acceptedBy: _drop, ...rest } = entryFor(SOURCE_PATH, LIST_TEXT);
    const entry: Entry = { ...rest, residual: 'SCR-33' };
    const other = new Map([
      [
        'SCR-33',
        { source: 'docs/reviews/r/README.md:3', reason: 'A push in apps/api/src/routes/push.ts.' },
      ],
    ]);
    expect(check({ shortcuts: [entry] }, {}, other)).toEqual([
      `docs/shortcuts.json entry SH-01: residual SCR-33 does not name ${SOURCE_PATH}, the file of this shortcut, in its reason or source, so it may record another limit: name the residual that records this one, or name the file in that residual's reason in docs/security/controls.json`,
    ]);
  });

  it('fails an exclusion whose residual is gone or whose name is no longer declared', () => {
    const exclusion = {
      id: 'EX-01',
      file: 'tests/x.spec.ts',
      symbol: 'TINY_ZONE',
      residual: 'RES-64',
    };
    const ledger = { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)], exclusions: [exclusion] };
    const res64 = new Map([
      ['RES-64', { source: 'tests/x.spec.ts:1', reason: 'TINY_ZONE, a dated exclusion.' }],
    ]);
    const held = check(ledger, { 'tests/x.spec.ts': 'const TINY_ZONE = { a: 1 };\n' }, res64);
    expect(held).toEqual([]);
    const gone = check(ledger, { 'tests/x.spec.ts': 'const OTHER = 1;\n' }, res64);
    expect(gone[0]).toMatch(/no longer declares TINY_ZONE: delete the entry/);
    const unregistered = check(ledger, { 'tests/x.spec.ts': 'export const TINY_ZONE = 1;\n' });
    expect(unregistered[0]).toMatch(/residual RES-64 is not in docs\/security\/controls\.json/);
  });

  it('holds an exclusion that names a source instead of a residual to that source', () => {
    const exclusion = {
      id: 'EX-04',
      file: 'a.config.js',
      symbol: 'ALLOWED',
      source: 'a.config.js:2',
    };
    const ledger = { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)], exclusions: [exclusion] };
    const files = { 'a.config.js': 'export const ALLOWED = {};\n// ALLOWED names, with reasons\n' };
    expect(check(ledger, files)).toEqual([]);
    const lost = check(
      { ...ledger, exclusions: [{ ...exclusion, source: 'a.config.js:99' }] },
      files,
    );
    expect(lost[0]).toMatch(/exclusion EX-04: source a\.config\.js:99 is not a line of a file/);
  });

  it('fails an exclusion source line that does not name it, as EX-04 cited the line above its reasons (group F review, RSD-4)', () => {
    const exclusion = {
      id: 'EX-04',
      file: 'a.config.js',
      symbol: 'ALLOWED',
      source: 'a.config.js:2',
    };
    const files = { 'a.config.js': 'export const ALLOWED = {};\n// the reasons\n' };
    expect(
      check({ shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)], exclusions: [exclusion] }, files),
    ).toEqual([
      'docs/shortcuts.json exclusion EX-04: source line a.config.js:2 does not name ALLOWED: point "source" at the line where its reasons name it',
    ]);
  });

  it('fails an exclusion whose residual lives in another file or names another limit (group F review, RSD-4)', () => {
    const exclusion = {
      id: 'EX-01',
      file: 'tests/x.spec.ts',
      symbol: 'TINY_ZONE',
      residual: 'CX-01',
    };
    const ledger = { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)], exclusions: [exclusion] };
    const files = { 'tests/x.spec.ts': 'const TINY_ZONE = 1;\n', 'docs/r.md': 'CX-01 kept\n' };
    expect(
      check(ledger, files, new Map([['CX-01', { source: 'docs/r.md:1', reason: 'A sign-out.' }]])),
    ).toEqual([
      'docs/shortcuts.json exclusion EX-01: residual CX-01 has its source in docs/r.md:1, not in tests/x.spec.ts, so it may accept another limit: name the residual whose source is the comment beside TINY_ZONE in tests/x.spec.ts',
    ]);
    expect(
      check(
        ledger,
        { ...files, 'tests/x.spec.ts': 'const MANY_LINE_FEEDS = 6;\nconst TINY_ZONE = 1;\n' },
        new Map([['CX-01', { source: 'tests/x.spec.ts:1', reason: 'MANY_LINE_FEEDS, a limit.' }]]),
      ),
    ).toEqual([
      'docs/shortcuts.json exclusion EX-01: residual CX-01 names TINY_ZONE neither in its reason nor on its source line, so it may accept another limit: name the residual whose source is the comment beside TINY_ZONE in tests/x.spec.ts',
    ]);
  });

  it('does not take a declaration that survives only in a comment as the exclusion (group F review, CHK-12)', () => {
    const exclusion = {
      id: 'EX-01',
      file: 'tests/x.spec.ts',
      symbol: 'TINY_ZONE',
      residual: 'RES-64',
    };
    const res64 = new Map([
      ['RES-64', { source: 'tests/x.spec.ts:1', reason: 'TINY_ZONE, a dated exclusion.' }],
    ]);
    const findings = check(
      { shortcuts: [entryFor(SOURCE_PATH, LIST_TEXT)], exclusions: [exclusion] },
      { 'tests/x.spec.ts': lines('// TINY_ZONE: removed; was', '// const TINY_ZONE = { a: 1 };') },
      res64,
    );
    expect(findings).toEqual([
      'docs/shortcuts.json exclusion EX-01: tests/x.spec.ts no longer declares TINY_ZONE: delete the entry (and close residual RES-64 if the exclusion is gone), or update file and symbol if it moved',
    ]);
  });
});

describe('readLedger and residualsOf (step 48, D26)', () => {
  const valid = {
    id: 'SH-01',
    path: SOURCE_PATH,
    hash: 'abc',
    what: 'w',
    why: 'y',
    acceptedBy: 'unowned: x',
    source: 'docs/spec.md',
    removedBy: 'r',
  };

  it('reads a well-formed ledger', () => {
    const { ledger, findings } = readLedger({ shortcuts: [valid], exclusions: [] });
    expect(findings).toEqual([]);
    expect(ledger.shortcuts).toHaveLength(1);
  });

  it('names the missing field of an entry', () => {
    const { what: _what, ...rest } = valid;
    const { findings } = readLedger({ shortcuts: [rest], exclusions: [] });
    expect(findings[0]).toContain('entry SH-01: what must each be a non-empty string');
  });

  it('refuses an entry that says nobody accepted the limit', () => {
    const { acceptedBy: _acceptedBy, ...rest } = valid;
    const { findings } = readLedger({ shortcuts: [rest], exclusions: [] });
    expect(findings[0]).toMatch(/add acceptedBy with the person, date and record/);
    expect(findings[0]).toMatch(/"unowned: <what the tree does say>"/);
  });

  it('refuses an acceptance that repeats what the residual register holds (D26)', () => {
    const { findings } = readLedger({
      shortcuts: [{ ...valid, residual: 'SCR-33' }],
      exclusions: [],
    });
    expect(findings[0]).toMatch(
      /names residual SCR-33 and also states acceptedBy: remove acceptedBy/,
    );
  });

  it('takes the owner and the date of an acceptance, and holds them to the rest of D26', () => {
    const accepted = {
      ...valid,
      acceptedBy: 'review round 8',
      owner: 'Michael',
      acceptedOn: '2026-11-21',
    };
    expect(readLedger({ shortcuts: [accepted], exclusions: [] }).findings).toEqual([]);
    expect(
      readLedger({ shortcuts: [{ ...accepted, acceptedOn: 'last week' }], exclusions: [] })
        .findings[0],
    ).toMatch(/acceptedOn a date written YYYY-MM-DD/);
    const { acceptedBy: _drop, ...noWho } = accepted;
    expect(
      readLedger({ shortcuts: [{ ...noWho, residual: 'SCR-33' }], exclusions: [] }).findings[0],
    ).toMatch(/names residual SCR-33 and also states owner or acceptedOn/);
    expect(
      readLedger({ shortcuts: [{ ...valid, owner: 'Michael' }], exclusions: [] }).findings[0],
    ).toMatch(/is "unowned" and also has an owner or acceptedOn/);
  });

  it('refuses a field it does not know and a ledger of the wrong shape', () => {
    expect(
      readLedger({ shortcuts: [{ ...valid, reviewer: 'me' }], exclusions: [] }).findings[0],
    ).toMatch(/reviewer is not a field of an entry/);
    expect(readLedger([]).findings[0]).toMatch(/"shortcuts" array and an "exclusions" array/);
  });

  it('refuses an exclusion with neither a residual nor a source, or with both', () => {
    for (const extra of [{}, { residual: 'RES-1', source: 'a.ts:1' }]) {
      const { findings } = readLedger({
        shortcuts: [],
        exclusions: [{ id: 'EX-01', file: 'a.ts', symbol: 'S', ...extra }],
      });
      expect(findings[0]).toMatch(/exclusion EX-01: needs id, file, symbol and exactly one of/);
    }
    expect(
      readLedger({
        shortcuts: [],
        exclusions: [{ id: 'EX-01', file: 'a.ts', symbol: 'S', source: 'a.ts:1' }],
      }).findings,
    ).toEqual([]);
  });

  it('lists the residuals of the controls register by finding id, with their source and reason', () => {
    const byId = residualsOf({
      controls: [],
      residuals: [
        { findings: ['SCR-33'], source: 'a.md:1', reason: 'r' },
        { findings: ['RES-64', 'RES-65'] },
        {},
      ],
    });
    expect([...byId.keys()].sort()).toEqual(['RES-64', 'RES-65', 'SCR-33']);
    expect(byId.get('SCR-33')).toEqual({ source: 'a.md:1', reason: 'r' });
    expect(byId.get('RES-64')).toEqual({ source: '', reason: '' });
    expect(residualsOf(null).size).toBe(0);
  });
});
