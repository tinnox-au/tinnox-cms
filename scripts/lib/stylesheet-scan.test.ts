// The stylesheet rules (FCU-03, FCU-04; adoption plan step 42): their fixtures, then the
// repository's own stylesheets read through them. A rule that finds nothing in today's files
// proves nothing, so each rule has a fixture that breaks it first.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import {
  ELLIPSIS_ALLOWED,
  ELLIPSIS_OWNER,
  HIDDEN_SCROLLBAR_ALLOWED,
  OWNER_DECLARATIONS,
  TRUNCATE_COMPONENT_FILE,
  allowanceMatches,
  declarationsOf,
  declaredUnder,
  inlineScrollbarHides,
  inlineTextOverflowUses,
  stylesheetFindings,
  truncateClassUses,
  type StylesheetAllowance,
} from './stylesheet-scan.ts';

const FEATURE = 'apps/portal/src/features/media/library/mediaLibrary.css';
const NONE = { ellipsisAllowed: [], scrollbarAllowed: [] } as const;

/** The findings of `css` as a feature stylesheet, with no allowance. */
const found = (css: string, file = FEATURE) => stylesheetFindings(file, css, NONE);

describe('declarationsOf', () => {
  it('reads nested rules, at-rules, comments and strings', () => {
    const css = `/* text-overflow: ellipsis; */
.a {
  color: red; /* a comment; with a semicolon */
  content: "x; text-overflow: ellipsis";
  &:hover { color: blue }
  @media (max-width: 40rem) {
    .b .c { Text-Overflow: ELLIPSIS }
  }
}
.d { margin: 0 }`;
    expect(declarationsOf(css)).toEqual([
      { selector: '.a', property: 'color', value: 'red', line: 3 },
      { selector: '.a', property: 'content', value: '"x; text-overflow: ellipsis"', line: 4 },
      { selector: '.a:hover', property: 'color', value: 'blue', line: 5 },
      { selector: '.a .b .c', property: 'text-overflow', value: 'ellipsis', line: 7 },
      { selector: '.d', property: 'margin', value: '0', line: 10 },
    ]);
  });

  it('gives a rule inside @media the selector it has outside it', () => {
    expect(
      declarationsOf('@media (max-width: 1px) {\n  .x { overflow: hidden }\n}').map(
        (declaration) => declaration.selector,
      ),
    ).toEqual(['.x']);
  });
});

describe('the ellipsis rule (FCU-03)', () => {
  it('flags a feature stylesheet that declares text-overflow: ellipsis, naming what to use', () => {
    const [finding, ...rest] = found(
      '.tx-x__name {\n  overflow: hidden;\n  text-overflow: ellipsis;\n}',
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ file: FEATURE, line: 3, selector: '.tx-x__name' });
    expect(finding?.message).toMatch(
      /^apps\/portal\/src\/features\/media\/library\/mediaLibrary\.css:3: /,
    );
    expect(finding?.message).toMatch(
      /Render the text with <Truncate> from apps\/portal\/src\/ui\/index\.ts/,
    );
    expect(finding?.message).toMatch(/ELLIPSIS_ALLOWED in scripts\/lib\/stylesheet-scan\.ts/);
  });

  it('flags the shared styles too, and an ellipsis inside a media query', () => {
    expect(
      found(
        '@media (max-width: 40rem) { .tx-nav__label { text-overflow: ellipsis } }',
        'apps/portal/src/styles/shell.css',
      ),
    ).toHaveLength(1);
  });

  it('flags any value that draws text where it cuts, not only the word ellipsis', () => {
    expect(found('.a { text-overflow: "…" }')).toHaveLength(1);
    expect(found('.a { text-overflow: ellipsis !important }')).toHaveLength(1);
    expect(found('.a { text-overflow: ellipsis ellipsis }')).toHaveLength(1);
  });

  it('lets the owner rule through, in its own file only', () => {
    const css = `${ELLIPSIS_OWNER.selector} { text-overflow: ellipsis }`;
    expect(found(css, ELLIPSIS_OWNER.file)).toEqual([]);
    expect(found(css, FEATURE)).toHaveLength(1);
    expect(found(`.other { text-overflow: ellipsis }`, ELLIPSIS_OWNER.file)).toHaveLength(1);
  });

  it('does not flag clip, a comment or a string', () => {
    expect(found('.a { text-overflow: clip }')).toEqual([]);
    expect(found('.a { text-overflow: clip !important }')).toEqual([]);
    expect(
      found('/* text-overflow: ellipsis */ .a { content: "text-overflow: ellipsis" }'),
    ).toEqual([]);
  });

  it('flags an inline textOverflow in a source file, naming <Truncate>, but not clip', () => {
    const file = 'apps/portal/src/features/x/X.tsx';
    const [finding, ...rest] = inlineTextOverflowUses(
      file,
      "const a = 1;\nreturn <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>;",
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ file, line: 2 });
    expect(finding?.message).toMatch(
      /Render the text with <Truncate> from apps\/portal\/src\/ui\/index\.ts/,
    );
    expect(
      inlineTextOverflowUses(file, "<span style={{ 'text-overflow': 'ellipsis' }} />"),
    ).toHaveLength(1);
    expect(inlineTextOverflowUses(file, "<span style={{ textOverflow: 'clip' }} />")).toEqual([]);
    expect(inlineTextOverflowUses(file, '<span>{textOverflowCount}</span>')).toEqual([]);
  });

  it('flags text-overflow set through setProperty, but not clip (TST-9)', () => {
    const file = 'apps/portal/src/features/x/X.tsx';
    const [finding, ...rest] = inlineTextOverflowUses(
      file,
      "const a = 1;\nel.style.setProperty('text-overflow', 'ellipsis');",
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ file, line: 2, rule: 'ellipsis' });
    expect(
      inlineTextOverflowUses(file, 'el.style.setProperty("text-overflow", `ellipsis`)'),
    ).toHaveLength(1);
    expect(inlineTextOverflowUses(file, "el.style.setProperty('text-overflow', 'clip')")).toEqual(
      [],
    );
  });

  it('flags text-overflow assigned, in cssText or with a priority, but not clip (TST-9)', () => {
    const file = 'apps/portal/src/features/x/X.tsx';
    for (const text of [
      "el.style.textOverflow = 'ellipsis';",
      "el.style['text-overflow'] = 'ellipsis';",
      "el.style.cssText = 'overflow: hidden; text-overflow: ellipsis';",
      "el.style.setProperty('text-overflow', 'ellipsis', 'important');",
      "const cut = { textOverflow: 'ellipsis' as const };",
    ]) {
      expect(inlineTextOverflowUses(file, text), text).toHaveLength(1);
    }
    expect(inlineTextOverflowUses(file, "el.style.textOverflow = 'clip';")).toEqual([]);
    expect(
      inlineTextOverflowUses(file, "el.style.setProperty('text-overflow', 'clip', 'important');"),
    ).toEqual([]);
  });

  it('flags a scrollbar hidden from script or an inline style, naming what to do (TST-9)', () => {
    const file = 'apps/portal/src/features/x/X.tsx';
    for (const text of [
      "<div style={{ overflowX: 'auto', scrollbarWidth: 'none' }} />",
      "<div style={{ msOverflowStyle: 'none' }} />",
      "<div style={{ 'scrollbar-width': 'none' }} />",
      "el.style.setProperty('scrollbar-width', 'none');",
      'el.style.setProperty("-ms-overflow-style", "none")',
      "el.style.setProperty('scrollbar-width', 'none', 'important');",
      "el.style.scrollbarWidth = 'none';",
      "el.style['scrollbar-width'] = 'none';",
      "el.style.msOverflowStyle = 'none';",
      "el.style.cssText = 'overflow: auto; scrollbar-width: none';",
      "const hide = { scrollbarWidth: 'none' as const };",
      "el.style.scrollbarWidth = hide ? 'none' : 'auto';",
      "const s = { scrollbarWidth: hide ? 'none' : 'auto' };",
      "el.style.setProperty('scrollbar-width', hide ? 'auto' : 'none');",
    ]) {
      const [finding, ...rest] = inlineScrollbarHides(file, `const a = 1;\n${text}`);
      expect(rest, text).toEqual([]);
      expect(finding, text).toMatchObject({ file, line: 2, rule: 'hidden-scrollbar' });
      expect(finding?.message, text).toMatch(
        /HIDDEN_SCROLLBAR_ALLOWED in scripts\/lib\/stylesheet-scan\.ts/,
      );
    }
    expect(inlineScrollbarHides(file, "<div style={{ scrollbarWidth: 'thin' }} />")).toEqual([]);
    expect(inlineScrollbarHides(file, '<p>{scrollbarWidthOf(el)}</p>')).toEqual([]);
    expect(inlineScrollbarHides(file, "if (el.style.scrollbarWidth === 'none') fix(el);")).toEqual(
      [],
    );
  });

  it('lets an allowance through for its file and selector, and nothing else', () => {
    const allowed: StylesheetAllowance = { file: FEATURE, selector: '.a', reason: 'fixture' };
    const lists = { ellipsisAllowed: [allowed], scrollbarAllowed: [] };
    expect(stylesheetFindings(FEATURE, '.a { text-overflow: ellipsis }', lists)).toEqual([]);
    expect(stylesheetFindings(FEATURE, '.b { text-overflow: ellipsis }', lists)).toHaveLength(1);
    expect(
      stylesheetFindings(
        'apps/portal/src/styles/forms.css',
        '.a { text-overflow: ellipsis }',
        lists,
      ),
    ).toHaveLength(1);
  });

  it('flags the class written by hand in a source file, but not in Truncate.tsx', () => {
    const text = 'return <span className="tx-small tx-truncate">{name}</span>;';
    const [finding] = truncateClassUses('apps/portal/src/features/x/X.tsx', text);
    expect(finding).toMatchObject({ file: 'apps/portal/src/features/x/X.tsx', line: 1 });
    expect(finding?.message).toMatch(/Use <Truncate> from apps\/portal\/src\/ui\/index\.ts/);
    expect(truncateClassUses(TRUNCATE_COMPONENT_FILE, text)).toEqual([]);
    expect(
      truncateClassUses('apps/portal/src/features/x/X.tsx', 'className="tx-truncate-all"'),
    ).toEqual([]);
  });
});

describe('the hidden-scrollbar rule (FCU-04)', () => {
  it.each([
    ['scrollbar-width: none', '.tx-tabs { overflow-x: auto; scrollbar-width: none }'],
    ['-ms-overflow-style: none', '.tx-tabs { -ms-overflow-style: none }'],
    ['::-webkit-scrollbar { display: none }', '.tx-tabs::-webkit-scrollbar { display: none }'],
    ['::-webkit-scrollbar { width: 0 }', '.tx-tabs::-webkit-scrollbar { width: 0 }'],
    ['::-webkit-scrollbar { height: 0px }', '.tx-tabs::-webkit-scrollbar { height: 0px }'],
    [
      '::-webkit-scrollbar { visibility: hidden }',
      '.tx-tabs::-webkit-scrollbar { visibility: hidden }',
    ],
    // Forms the first version let through (review of step 42): a trailing !important, another
    // zero length, a thumb with no colour.
    ['scrollbar-width: none', '.tx-tabs { scrollbar-width: none !important }'],
    ['::-webkit-scrollbar { width: 0 }', '.tx-tabs::-webkit-scrollbar { width: 0 !important }'],
    ['::-webkit-scrollbar { height: 0rem }', '.tx-tabs::-webkit-scrollbar { height: 0rem }'],
    ['::-webkit-scrollbar { width: 0.0em }', '.tx-tabs::-webkit-scrollbar { width: 0.0em }'],
    [
      'scrollbar-color: transparent transparent',
      '.tx-tabs { scrollbar-color: transparent transparent }',
    ],
    ['scrollbar-color: transparent red', '.tx-tabs { scrollbar-color: transparent red }'],
  ])('flags %s, naming what to do instead', (how, css) => {
    const [finding, ...rest] = found(css);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      rule: 'hidden-scrollbar',
      selector: expect.stringContaining('.tx-tabs') as string,
    });
    expect(finding?.message).toContain(`hides its scrollbar (${how})`);
    expect(finding?.message).toMatch(
      /Delete the declaration to keep the bar, or make the content wrap or fit/,
    );
    expect(finding?.message).toMatch(
      /HIDDEN_SCROLLBAR_ALLOWED in scripts\/lib\/stylesheet-scan\.ts/,
    );
  });

  it('flags the pair of declarations once each, as the tab list wrote them', () => {
    const css = '.tx-tabs { scrollbar-width: none }\n.tx-tabs::-webkit-scrollbar { display: none }';
    expect(found(css).map((finding) => finding.line)).toEqual([1, 2]);
  });

  it('keeps a visible or styled scrollbar and an ordinary display: none', () => {
    expect(
      found(
        '.a { scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; scrollbar-gutter: stable }',
      ),
    ).toEqual([]);
    expect(found('.a::-webkit-scrollbar { width: 8px }')).toEqual([]);
    expect(found('.a::-webkit-scrollbar { width: 0.5rem }')).toEqual([]);
    expect(found('.a { display: none }')).toEqual([]);
    expect(found('.a::-webkit-scrollbar-thumb { display: none }')).toEqual([]);
  });

  it('lets an allowance through for its file and selector', () => {
    const lists = {
      ellipsisAllowed: [],
      scrollbarAllowed: [{ file: FEATURE, selector: '.a', reason: 'fixture' }],
    };
    expect(stylesheetFindings(FEATURE, '.a { scrollbar-width: none }', lists)).toEqual([]);
    expect(stylesheetFindings(FEATURE, '.b { scrollbar-width: none }', lists)).toHaveLength(1);
  });
});

/** The files git knows or would add (not the ignored ones) that match `patterns`, from the repository root. */
function tracked(...patterns: string[]): string[] {
  const listed = spawnSync(
    'git',
    [
      '-C',
      repoRoot,
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...patterns,
    ],
    { encoding: 'utf8' },
  );
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  return listed.stdout.split('\0').filter((path) => path !== '');
}

const STYLESHEETS = tracked('*.css').map((file) => ({
  file,
  css: readFileSync(join(repoRoot, file), 'utf8'),
}));

describe('the repository stylesheets', () => {
  it('reads the stylesheets of the portal, the player and the sign-in theme', () => {
    expect(STYLESHEETS.length).toBeGreaterThan(30);
    expect(STYLESHEETS.map(({ file }) => file)).toEqual(
      expect.arrayContaining([ELLIPSIS_OWNER.file, 'apps/player-web/src/styles.css']),
    );
  });

  it('cut text only through <Truncate> and hide no scrollbar (FCU-03, FCU-04)', () => {
    const messages = STYLESHEETS.flatMap(({ file, css }) =>
      stylesheetFindings(file, css).map((finding) => finding.message),
    );
    expect(messages, messages.join('\n')).toEqual([]);
  });

  it('keeps the owner rule whole: <Truncate> relies on all three of its declarations', () => {
    const owner = STYLESHEETS.find(({ file }) => file === ELLIPSIS_OWNER.file);
    const declared = declaredUnder(owner?.css ?? '', ELLIPSIS_OWNER.selector);
    for (const pair of OWNER_DECLARATIONS) {
      expect(declared, `${ELLIPSIS_OWNER.selector} in ${ELLIPSIS_OWNER.file}`).toContainEqual(pair);
    }
  });

  it.each([
    ['ellipsis', ELLIPSIS_ALLOWED],
    ['hidden-scrollbar', HIDDEN_SCROLLBAR_ALLOWED],
  ] as const)('has no stale %s allowance and gives each a reason', (rule, allowed) => {
    const live = new Set(STYLESHEETS.flatMap(({ file, css }) => allowanceMatches(file, css, rule)));
    for (const entry of allowed) {
      // A length, not a judgement (TST-7 of the group E review): it refuses an empty or one-word
      // reason, not a placeholder of 20 letters. Whether the reason holds is for the reviewer.
      // Residual RES-80 in docs/security/controls.json.
      expect(
        entry.reason.trim().length,
        `${entry.file} ${entry.selector}: a reason`,
      ).toBeGreaterThan(20);
      expect(
        live.has(`${entry.file}|${entry.selector}`),
        `${entry.file} ${entry.selector} is in the ${rule} allowance list but no rule there declares it any more: remove the entry from scripts/lib/stylesheet-scan.ts`,
      ).toBe(true);
    }
  });

  // The pathspec misses files directly in apps/portal/src/: residual RES-101 in
  // docs/security/controls.json.
  it('writes the class tx-truncate in no source file but Truncate.tsx', () => {
    const sources = tracked('apps/portal/src/**/*.ts', 'apps/portal/src/**/*.tsx').filter(
      (file) => !/\.test(-support)?\.tsx?$/.test(file),
    );
    expect(sources).toContain(TRUNCATE_COMPONENT_FILE);
    const messages = sources.flatMap((file) =>
      truncateClassUses(file, readFileSync(join(repoRoot, file), 'utf8')).map(
        (finding) => finding.message,
      ),
    );
    expect(messages, messages.join('\n')).toEqual([]);
  });

  it('sets text-overflow or hides a scrollbar from script or an inline style in no source file (FCU-03, TST-9)', () => {
    // git's `*` crosses `/`, so these reach every depth, files directly in src/ included.
    const sources = tracked(
      'apps/*/src/*.ts',
      'apps/*/src/*.tsx',
      'packages/*/src/*.ts',
      'packages/*/src/*.tsx',
    ).filter((file) => !/\.test(-support)?\.tsx?$/.test(file));
    expect(sources).toContain('apps/portal/src/ui/Truncate.tsx');
    expect(sources).toContain('packages/app-render/src/render.ts');
    const messages = sources.flatMap((file) => {
      const text = readFileSync(join(repoRoot, file), 'utf8');
      return [...inlineTextOverflowUses(file, text), ...inlineScrollbarHides(file, text)].map(
        (finding) => finding.message,
      );
    });
    expect(messages, messages.join('\n')).toEqual([]);
  });

  it('names the class in Truncate.tsx, so the scan above is looking for the right word', () => {
    expect(readFileSync(join(repoRoot, TRUNCATE_COMPONENT_FILE), 'utf8')).toContain('tx-truncate');
  });
});
