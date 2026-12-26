// Seam S7 of docs/wayfinding-kiosk-design.md 11.4, the scan of section 8.4: no source of the
// player or of its renderer makes an element, sets an attribute or makes a call that opens a way
// out of the page. It reads the sources as TypeScript, so a comment or a type is not a hit.
//
// What it does not see: a name made at run time (`createElement(tag)`), and an element a
// dependency makes. The renderer's component tests look at the page that was built.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOTS = {
  'apps/player-web': new URL('./', import.meta.url),
  'packages/app-render': new URL('../../../packages/app-render/src/', import.meta.url),
};

const ELEMENTS = new Set(
  'a input textarea select option form object embed details dialog iframe portal webview'.split(
    ' ',
  ),
);
const ATTRIBUTES = new Set(
  'href xlink:href target download tabindex draggable contenteditable popover'.split(' '),
);
const PROPERTIES = new Set(
  'href target download tabIndex draggable contentEditable designMode'.split(' '),
);
/** Calls refused under any object, and those refused bare or on a window only. */
const CALLS = new Set(
  'pushState replaceState requestFullscreen webkitRequestFullscreen showPicker showOpenFilePicker showSaveFilePicker showDirectoryPicker requestPermission requestPointerLock showModal execCommand getUserMedia getDisplayMedia registerProtocolHandler'.split(
    ' ',
  ),
);
const WINDOW_CALLS = new Set('open print alert confirm prompt'.split(' '));
const WINDOWS = new Set('window globalThis self top parent opener'.split(' '));
const LOCATION_CALLS = new Set('assign replace reload'.split(' '));

/** Every forbidden thing written in `text`, as `line: what`. */
function found(text: string): string[] {
  const source = ts.createSourceFile('x.ts', text, ts.ScriptTarget.ES2022, true);
  const hits: string[] = [];
  const hit = (node: ts.Node, what: string): void => {
    hits.push(`${String(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)}: ${what}`);
  };
  /** The last name of `a.b.c` or `a['c']`, or the name itself. */
  const nameOf = (node: ts.Expression): string => {
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
      return node.argumentExpression.text;
    if (ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node))
      return nameOf(node.expression);
    return '';
  };
  const ownerOf = (node: ts.Expression): string | null =>
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
      ? nameOf(node.expression)
      : null;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const [name, owner] = [nameOf(node.expression), ownerOf(node.expression)];
      for (const argument of node.arguments) {
        if (!ts.isStringLiteralLike(argument)) continue;
        const word = argument.text.toLowerCase();
        if (ELEMENTS.has(word)) hit(argument, `<${word}>`);
        // Out of the tab order takes a way in away.
        const [, value] = node.arguments;
        const out = word === 'tabindex' && value !== undefined && value.getText() === "'-1'";
        if (ATTRIBUTES.has(word) && !out) hit(argument, `[${word}]`);
      }
      if (CALLS.has(name)) hit(node, `${name}()`);
      if (WINDOW_CALLS.has(name) && (owner === null || WINDOWS.has(owner))) hit(node, `${name}()`);
      if (owner === 'location' && LOCATION_CALLS.has(name)) hit(node, `location.${name}()`);
      if (owner === 'history') hit(node, `history.${name}()`);
    }
    if (ts.isIdentifier(node) && node.text === 'clipboard') hit(node, 'clipboard');
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      const [name, owner] = [nameOf(node.left), ownerOf(node.left)];
      if (name === 'location' || owner === 'location') hit(node, 'location =');
      else if (owner !== null && PROPERTIES.has(name)) {
        const off = name === 'draggable' && node.right.kind === ts.SyntaxKind.FalseKeyword;
        if (!off) hit(node, `.${name} =`);
      }
    }
    // el('div', { href: ... }) and its like: an object handed to a call.
    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      ts.isCallExpression(node.parent.parent)
    ) {
      const name = ts.isComputedPropertyName(node.name) ? '' : node.name.text;
      if (PROPERTIES.has(name) || ATTRIBUTES.has(name.toLowerCase())) hit(node, `{ ${name} }`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

/**
 * The common names of what fetches an address by being made or set, on the page or off it, which a
 * lint rule on globals does not see. Not all of them (`image-set()`, a table's `background`): the
 * two-run test (kiosk-two-runs.browser.test.ts) sees any load that happens while it runs.
 */
const LOADS =
  /(?<!role: )(['"`])(img|image|feimage|picture|source|video|audio|track|script|link|src|srcset|poster)\1|\.(src|srcset|poster)\b|url\(|\bnew Image\b/gi;
/** The modules of a visitor's session that can make an element (KIOSK_SESSION_FILES of eslint.config.js). */
const SESSION =
  /^(apps\/player-web\/src\/core\/kiosk|packages\/app-render\/src\/wayfinding[a-z-]*)\.ts$/;

describe('what the page is made of (docs/wayfinding-kiosk-design.md 8.4)', () => {
  it('[B29.3] no source makes a link, a field, a dialog or a way out, but the framed web page and the reload', () => {
    const hits: string[] = [];
    let read = 0;
    for (const [name, root] of Object.entries(ROOTS)) {
      const files = readdirSync(fileURLToPath(root), { recursive: true, encoding: 'utf8' }).filter(
        (file) => file.endsWith('.ts') && !/\.test(-support)?\.ts$/.test(file),
      );
      read += files.length;
      for (const file of files) {
        for (const line of found(readFileSync(new URL(file, root), 'utf8')))
          hits.push(`${name}/src/${file} ${line.replace(/^\d+: /, '')}`);
      }
    }
    expect(read).toBeGreaterThan(60);
    // Section 8.4 names these two, and no other.
    expect(hits.sort()).toEqual([
      'apps/player-web/src/app.ts location.reload()',
      'apps/player-web/src/ui/web-frame.ts <iframe>',
    ]);
  });

  it('[B29.1] no module of a visitor’s session names an element or a property that loads an address', () => {
    const read: string[] = [];
    const hits: string[] = [];
    for (const [name, root] of Object.entries(ROOTS)) {
      for (const file of readdirSync(fileURLToPath(root), { recursive: true, encoding: 'utf8' })) {
        const path = `${name}/src/${file}`;
        if (!SESSION.test(path)) continue;
        read.push(path);
        for (const [what] of readFileSync(new URL(file, root), 'utf8').matchAll(LOADS))
          hits.push(`${path} ${what}`);
      }
    }
    expect(read.sort()).toEqual([
      'apps/player-web/src/core/kiosk.ts',
      'packages/app-render/src/wayfinding-directory.ts',
      'packages/app-render/src/wayfinding-kiosk-controls.ts',
      'packages/app-render/src/wayfinding-kiosk-find.ts',
      'packages/app-render/src/wayfinding-kiosk-layout.ts',
      'packages/app-render/src/wayfinding-kiosk-map.ts',
      'packages/app-render/src/wayfinding-kiosk-route.ts',
      'packages/app-render/src/wayfinding-kiosk-touch.ts',
      'packages/app-render/src/wayfinding-kiosk.ts',
      'packages/app-render/src/wayfinding-labels.ts',
      'packages/app-render/src/wayfinding-layout.ts',
      'packages/app-render/src/wayfinding-look.ts',
      'packages/app-render/src/wayfinding-map.ts',
      'packages/app-render/src/wayfinding-shapes.ts',
      'packages/app-render/src/wayfinding.ts',
    ]);
    expect(hits).toEqual([]);
  });

  it.each([
    ["document.createElement('a')", '<a>'],
    ["el('INPUT', {})", '<input>'],
    ["document.createElementNS(SVG, 'a')", '<a>'],
    ['document.createElement(`dialog`)', '<dialog>'],
    ["node.setAttribute('href', x)", '[href]'],
    ["node.setAttributeNS(XLINK, 'xlink:href', x)", '[xlink:href]'],
    ["node.setAttribute('tabindex', '0')", '[tabindex]'],
    ['node.draggable = true', '.draggable ='],
    ["node.contentEditable = 'true'", '.contentEditable ='],
    ["el('div', { tabIndex: 0 })", '{ tabIndex }'],
    ['window.open(url)', 'open()'],
    ['open(url)', 'open()'],
    ["globalThis['open'](url)", 'open()'],
    ['print()', 'print()'],
    ["alert('x')", 'alert()'],
    ["if (confirm('x')) y()", 'confirm()'],
    ['history.back()', 'history.back()'],
    ['history.pushState(null, x)', 'pushState()'],
    ['document.documentElement.requestFullscreen()', 'requestFullscreen()'],
    ['input.showPicker()', 'showPicker()'],
    ['Notification.requestPermission()', 'requestPermission()'],
    ['navigator.clipboard.readText()', 'clipboard'],
    ['location.href = url', 'location ='],
    ['window.location = url', 'location ='],
    ['location.assign(url)', 'location.assign()'],
  ])('sees %s', (code, what) => {
    expect(found(code).map((line) => line.replace(/^\d+: /, ''))).toContain(what);
  });

  it('leaves alone what only looks like one', () => {
    expect(
      found(
        "// document.createElement('a')\nif (typeof x === 'object') caches.open(name);\ntype T = 'form';\nconst { href } = new URL(url);\nimg.draggable = false;\nframe.setAttribute('tabindex', '-1');",
      ),
    ).toEqual([]);
  });
});
