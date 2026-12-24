/// <reference types="node" />
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  assertBuildText,
  assertNoInlineScript,
  assertNoMapFile,
  assertPolicyMeta,
  DEFAULT_DEV_MAP_DIR,
  DEVELOPER_TEXT_MARKERS,
  FOREIGN_TABLE_MARKERS,
  FORMAT_1_MARKERS,
  HEADER_POLICY,
  MAX_SERVED_BYTES,
  devApiProxy,
  mapFileFor,
  resolveDevApiOrigin,
  POLICY,
  resolveDevMapDir,
  resolveDevSiteDir,
  SECURITY_HEADERS,
  wayfindingPlugin,
} from '../build/wayfinding-plugin.mjs';
import { REDACTED_QUERY_PARAMS } from '@tinnox/contracts';
import { layerPaint, LINE_WIDTHS } from './core/map-style.ts';

const INDEX = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
/** A file of the repository, by its path from the root. */
const repoFile = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const CADDYFILE = repoFile('infra/dev/Caddyfile.wayfinding');
const DEPLOYED_CADDYFILE = repoFile('infra/deploy/Caddyfile');

/** The lines of a top-level block of a Caddyfile, `opening {` to the next `}` alone on a line. */
function caddyBlock(text: string, opening: string): string[] {
  const lines = text.split('\n').filter((line) => !line.trimStart().startsWith('#'));
  // '' is the global options block, which opens with a brace alone.
  const start = lines.indexOf(opening === '' ? '{' : `${opening} {`);
  if (start < 0) throw new Error(`the Caddyfile has no block ${opening}`);
  return lines.slice(start + 1, lines.indexOf('}', start));
}

/** The page's policy, word for word (README.md, "Content-Security-Policy"). */
const WORD_FOR_WORD =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'";

const META = `<meta http-equiv="Content-Security-Policy" content="${WORD_FOR_WORD}" />`;
/** A page with `head` as the content of its head and `body` as the content of its body. */
const page = (head: string, body = ''): string =>
  `<!doctype html>\n<html lang="en-AU">\n  <head>\n${head}\n  </head>\n  <body>${body}</body>\n</html>\n`;

describe('wayfinding build checks', () => {
  it('keeps the exact policy in index.html, with no unsafe source and no blob: worker', () => {
    expect(POLICY).toBe(WORD_FOR_WORD);
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(INDEX)?.[1];
    expect(policy).toBe(POLICY);
    expect(policy).not.toMatch(/unsafe-/);
    expect(/worker-src ([^;]*)/.exec(POLICY)?.[1]).toBe("'self'");
    expect(() => assertPolicyMeta(INDEX)).not.toThrow();
    expect(() => assertNoInlineScript(INDEX)).not.toThrow();
  });

  // A worker takes its policy from its own response, not from the page's meta element.
  it('sends the same policy as a header, with frame-ancestors, from Vite and from Caddy', () => {
    expect(HEADER_POLICY).toBe(`${WORD_FOR_WORD}; frame-ancestors 'none'`);
    expect(SECURITY_HEADERS['Content-Security-Policy']).toBe(HEADER_POLICY);
    // The Caddyfile's lines that are not comments: one policy, in the header block of the site,
    // which holds exactly the headers the Vite servers send.
    const lines = CADDYFILE.split('\n').filter((line) => !line.trimStart().startsWith('#'));
    expect(lines.filter((line) => line.includes('Content-Security-Policy'))).toEqual([
      `\t\tContent-Security-Policy "${HEADER_POLICY}"`,
    ]);
    const block = /^\theader \{\n([^}]*)^\t\}$/m.exec(lines.join('\n'))?.[1] ?? '';
    expect(block.trimEnd().split('\n')).toEqual(
      Object.entries(SECURITY_HEADERS).map(([name, value]) => `\t\t${name} "${value}"`),
    );
  });

  it('accepts the policy element after comments and other meta elements only', () => {
    expect(() => assertPolicyMeta(page(META))).not.toThrow();
    expect(() =>
      assertPolicyMeta(
        page(
          `<meta charset="utf-8" />\n<!-- why -->\n${META.replace(' />', '>')}\n<title>x</title>`,
        ),
      ),
    ).not.toThrow();
  });

  it.each([
    ['none at all', page('<meta charset="utf-8" />')],
    // The four ways the policy could be absent or weaker while the old checks passed.
    ['the exact element inside a comment, and no real one', page(`<!--\n${META}\n-->`)],
    ['a comment that only looks open', page(`<!--> <script src="/x.js"></script> ${META}`)],
    [
      'a weaker policy',
      page('<meta http-equiv="Content-Security-Policy" content="default-src *" />'),
    ],
    ['the element in <body>', page('<meta charset="utf-8" />', META)],
    ['the element after a script', page(`<script type="module" src="/a.js"></script>\n${META}`)],
    ['the element after a stylesheet link', page(`<link rel="stylesheet" href="/a.css" />${META}`)],
    ['the element after a style element', page(`<style></style>${META}`)],
    ['the element as the text of another', page(`<title>${META}</title>`)],
    ['text before the element, which ends <head>', page(`x${META}`)],
    ['a second, different policy element', page(`${META}${META.replace("'none'", '*')}`)],
    [
      'a first http-equiv that hides the second',
      page(META.replace('<meta', '<meta http-equiv="x"')),
    ],
    [
      'the attributes the other way round',
      page(`<meta content="${WORD_FOR_WORD}" http-equiv="Content-Security-Policy" />`),
    ],
    ['a page with no head written out', `<!doctype html>\n${META}`],
    // A no-break space is white space to JavaScript and text to HTML: before the element it
    // ends <head>, and inside the tag it makes another tag name.
    ['a no-break space before the element, which ends <head>', page(`\u00a0${META}`)],
    ['a no-break space inside the tag', page(META.replace('<meta ', '<meta\u00a0'))],
  ])('refuses %s', (_what, html) => {
    expect(() => assertPolicyMeta(html)).toThrow(/Content-Security-Policy/);
  });

  it('refuses an inline script in the built page, and accepts external ones', () => {
    expect(() => assertNoInlineScript('<html><script>alert(1)</script></html>')).toThrow(
      /inline script/,
    );
    expect(() => assertNoInlineScript('<script type="module">import "./x.js"</script>')).toThrow(
      /inline script/,
    );
    expect(() =>
      assertNoInlineScript(
        '<script type="module" crossorigin src="/assets/index-abc.js"></script>',
      ),
    ).not.toThrow();
  });

  it.each([
    // An attribute that only looks like src: the old check took it for one.
    '<script x-src=1>alert(1)</script>',
    '<script x-src="/a.js">alert(1)</script>',
    '<script data-src="/a.js"></script>',
    '<script src>alert(1)</script>',
    '<script src="">alert(1)</script>',
    '<script src="/a.js">alert(1)</script>',
    '<script src="/a.js" src="/b.js"></script>',
    "<script src='/a.js'></script>",
    '<script src=/a.js></script>',
    '<SCRIPT>alert(1)</SCRIPT>',
    '<script\n>alert(1)</script>',
    '<script/src="/a.js">alert(1)</script>',
    '<svg><script href="/a.js"></script></svg>',
    '<p title="<!--"><script>alert(1)</script><p title="-->">',
  ])('refuses %s as an inline script', (html) => {
    expect(() => assertNoInlineScript(html)).toThrow(/inline script/);
  });

  it('keeps the route summary out of the live region, and the map between the card and the sheet', () => {
    const live = /<div aria-live="polite" aria-atomic="true">([\s\S]*?)<\/div>/.exec(INDEX)?.[1];
    expect(live).toContain('id="status"');
    expect(live).not.toContain('route-summary');
    expect(INDEX).toMatch(/<p id="route-summary"[^>]*>/);
    // One order at every width (index.html): the start and the destination, the map, then the
    // sheet with what the page says, the pickers and the steps.
    const order = ['trip', 'map-panel', 'sheet', 'status-panel', 'choose-panel', 'steps-panel'].map(
      (id) => INDEX.indexOf(`id="${id}"`),
    );
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('draws the position dot wider than the route with its casing, and not in its colour', () => {
    const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
    const dot = /\.position-dot \{[^}]*width: ([\d.]+)rem;/.exec(css)?.[1];
    expect(Number(dot) * 16).toBeGreaterThan(Math.max(...LINE_WIDTHS.routeCasing));
    const dotColour = /--dot: (#[0-9a-f]{6});/.exec(css)?.[1];
    for (const palette of ['light', 'dark'] as const) {
      expect(layerPaint(palette)['route-line']?.['line-color']).not.toBe(dotColour);
    }
  });

  it('refuses a map file in the build output', () => {
    expect(() => assertNoMapFile(['index.html', 'assets/index-abc.js'])).not.toThrow();
    expect(() => assertNoMapFile(['index.html', 'map/roads.geojson'])).toThrow(/map files/);
    expect(() => assertNoMapFile(['places.json'])).toThrow(/map files/);
  });

  it('sends anti-framing, no-sniff, no-referrer and a geolocation-only permissions policy', () => {
    expect(SECURITY_HEADERS).toEqual({
      'Content-Security-Policy': `${WORD_FOR_WORD}; frame-ancestors 'none'`,
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
    });
  });
});

// The map host of a deployed environment (docs/wayfinding-plan.md section 6.6). Read as text,
// as the development edge is above: CI has no Caddy. Tried against a running Caddy when built
// (the plan's record of step 2.6).
describe('the deployed edge of the map host (infra/deploy/Caddyfile)', () => {
  const site = caddyBlock(DEPLOYED_CADDYFILE, '{$MAP_HOST}');

  it('sends the page headers, word for word, on the page, its files and a 404', () => {
    expect(caddyBlock(DEPLOYED_CADDYFILE, '(map_page_headers)')).toEqual([
      '\theader {',
      ...Object.entries(SECURITY_HEADERS).map(([name, value]) => `\t\t${name} "${value}"`),
      '\t}',
    ]);
    // In the one handle that is not the API's, before anything there writes an answer; the
    // header lines are not a deferred block, so Caddy's own 404 carries them too.
    const handle = site.slice(site.indexOf('\thandle {'));
    expect(handle[1]).toBe('\t\timport map_page_headers');
    expect(site).toContain('\timport every_answer');
    expect(caddyBlock(DEPLOYED_CADDYFILE, '(every_answer)')).toEqual([
      '\theader Strict-Transport-Security "max-age=31536000"',
      '\theader -Server',
    ]);
  });

  it('[B27.8] forwards exactly /map/v1/* to the API, compressed, and no other host forwards it', () => {
    expect(site.filter((line) => line.includes('reverse_proxy'))).toEqual([
      '\t\treverse_proxy api:4000',
    ]);
    const forward = site.indexOf('\thandle /map/v1/* {');
    expect(site.slice(forward, forward + 3)).toEqual([
      '\thandle /map/v1/* {',
      '\t\treverse_proxy api:4000',
      '\t}',
    ]);
    expect(site).toContain('\tencode zstd gzip');
    for (const host of ['{$PORTAL_HOST}', '{$PLAYER_HOST}']) {
      expect(caddyBlock(DEPLOYED_CADDYFILE, host).join('\n')).not.toContain('/map');
    }
  });

  it('answers a plain 404 for a path with no file: never the page, never a redirect', () => {
    const text = site.join('\n');
    expect(text).not.toMatch(/\b(?:try_files|rewrite|redir|respond|error|static_app)\b/);
    expect(text).toContain('\t\tfile_server {\n\t\t\tdisable_canonical_uris\n\t\t}');
    expect(DEPLOYED_CADDYFILE).not.toMatch(/^\s*handle_errors\b/m);
  });

  // docs/wayfinding-privacy-draft.md says the service keeps no address beyond what it lists.
  it('writes no access log for any host: the one log is the global one', () => {
    const lines = DEPLOYED_CADDYFILE.split('\n').filter((l) => !l.trimStart().startsWith('#'));
    expect(lines.filter((line) => /^\s*log\b/.test(line))).toEqual(['\tlog default {']);
    // In the global options, the first block of the file; a site's log would be an access log.
    const global = caddyBlock(DEPLOYED_CADDYFILE, '');
    expect(global).toContain('\tlog default {');
  });

  // Every line Caddy writes goes to CloudWatch; a 502's error line would otherwise hold the
  // visitor's address, their own network's X-Forwarded-For, a signed media URL's sig, and the
  // code and state of a sign-in's callback. Those two are named here, not in
  // REDACTED_QUERY_PARAMS, which the API's log filter reads too.
  // Tried against Caddy 2.11.9 (the plan's record of step 2.6; code and state on 2026-12-24).
  it('[B27.8] takes the visitor’s address, the headers and a signature out of every line', () => {
    const global = caddyBlock(DEPLOYED_CADDYFILE, '');
    const start = global.indexOf('\tlog default {');
    const filter = [
      '\tlog default {',
      '\t\tformat filter {',
      '\t\t\twrap json',
      '\t\t\tfields {',
      '\t\t\t\trequest>remote_ip delete',
      '\t\t\t\trequest>remote_port delete',
      '\t\t\t\trequest>client_ip delete',
      '\t\t\t\trequest>headers delete',
      '\t\t\t\trequest>uri query {',
      ...[...REDACTED_QUERY_PARAMS, 'code', 'state'].map(
        (name) => `\t\t\t\t\treplace ${name} REDACTED`,
      ),
      '\t\t\t\t}',
      '\t\t\t}',
      '\t\t}',
      '\t}',
    ];
    expect(global.slice(start, start + filter.length)).toEqual(filter);
  });

  it('serves the public build from the image, with its source maps deleted', () => {
    const dockerfile = repoFile('infra/deploy/Dockerfile.web');
    expect(site).toContain('\t\troot * /srv/map');
    expect(dockerfile).toContain('COPY --from=build /app/apps/wayfinding-web/dist /srv/map');
    expect(dockerfile).toContain('COPY apps/wayfinding-web ./apps/wayfinding-web');
    expect(dockerfile).toMatch(
      /npm run build --workspace @tinnox\/wayfinding-web \\\n && find [^\n]*apps\/wayfinding-web\/dist -name '\*\.map' -delete/,
    );
    expect(dockerfile).not.toContain('build:files');
  });

  it('is handed the map host by every file between the stack and the edge', () => {
    expect(repoFile('infra/deploy/compose.yml')).toContain('      MAP_HOST: ${MAP_HOST:?}');
    const release = repoFile('infra/deploy/release.sh');
    expect(release).toMatch(/^: "\$\{MAP_HOST:\?/m);
    expect(release).toMatch(/^export [^\n]*\bMAP_HOST\b/m);
    expect(repoFile('infra/aws/environment.yml')).toContain("export MAP_HOST='${MapHostName}'");
    expect(repoFile('infra/aws/bootstrap.sh')).toContain(
      'put_plain "$PARAMETERS/api/MAP_ORIGIN" "$map_origin"',
    );
  });
});

describe('the public build and the files build', () => {
  it('builds the public page by default, and the files build only by name', () => {
    const { scripts } = JSON.parse(repoFile('apps/wayfinding-web/package.json')) as {
      scripts: Record<string, string>;
    };
    expect(scripts['build']).toBe('vite build');
    expect(scripts['build:files']).toBe('vite build --mode files');
  });

  // So a sentence reworded in the source cannot slip past the build's check.
  it('finds every developer text it checks for in the page’s source', () => {
    const source = readdirSync(new URL('.', import.meta.url), { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.ts') && !/\.test(?:-support)?\.ts$/.test(file))
      .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
      .join('\n');
    for (const marker of DEVELOPER_TEXT_MARKERS) expect(source).toContain(marker);
  });

  it('refuses developer text in the public build, and the portal’s tables in either', () => {
    const files = ['index.html', 'assets/a.js', 'assets/w.mjs', 'assets/a.css', 'assets/a.js.map'];
    const holding = (where: string, text: string) => (file: string) =>
      file === where ? `x${text}x` : '';
    for (const marker of DEVELOPER_TEXT_MARKERS) {
      for (const where of ['index.html', 'assets/a.js', 'assets/w.mjs']) {
        expect(() => assertBuildText(files, holding(where, marker), false)).toThrow(/public build/);
        expect(() => assertBuildText(files, holding(where, marker), true)).not.toThrow();
      }
      // A stylesheet and a source map are not the page's text (the image deletes the maps).
      expect(() => assertBuildText(files, holding('assets/a.css', marker), false)).not.toThrow();
    }
    for (const marker of FOREIGN_TABLE_MARKERS) {
      expect(() => assertBuildText(files, holding('assets/a.js', marker), true)).toThrow(
        /files build/,
      );
    }
    expect(() => assertBuildText(files, () => 'nothing', false)).not.toThrow();
  });

  // Format 1 reaches the page through the files mode alone, which the public build lacks.
  it('refuses the format 1 checker in the public build, and names a text only that checker has', () => {
    const files = ['index.html', 'assets/a.js'];
    const format1 = repoFile('packages/domain/src/wayfinding-import.ts');
    const format2 = repoFile('packages/domain/src/wayfinding-check-v2.ts');
    expect(FORMAT_1_MARKERS.length).toBeGreaterThan(0);
    for (const marker of FORMAT_1_MARKERS) {
      expect(format1).toContain(marker);
      expect(format2).not.toContain(marker);
      const holding = (file: string) => (file === 'assets/a.js' ? `x${marker}x` : '');
      expect(() => assertBuildText(files, holding, false)).toThrow(/public build/);
      expect(() => assertBuildText(files, holding, true)).not.toThrow();
    }
  });
});

describe('the development Caddy edge serves site.json as the Vite servers do', () => {
  it('takes the same variable, a fixed name, no-store and a content type, and 404 when unset', () => {
    const start = CADDYFILE.indexOf('handle @sitefile {');
    expect(start).toBeGreaterThan(0);
    const handle = CADDYFILE.slice(start, CADDYFILE.indexOf('file_server', start));
    expect(handle).toContain('root * "{$WAYFINDING_DEV_SITE_DIR}"');
    expect(handle).toContain('uri strip_prefix /map');
    expect(handle).toContain('header Cache-Control "no-store"');
    expect(handle).toContain('header Content-Type "application/json"');
    // The name is not taken from the request; the headers are the one block for every response.
    expect(CADDYFILE).toContain(
      '@mapfile path /map/roads.geojson /map/places.geojson /map/areas.geojson',
    );
  });
});

describe('the dev and preview map files', () => {
  it('serves exactly the three file names, and the one format 2 name, under /map/', () => {
    expect(mapFileFor('/map/site.json?x=1')).toEqual({ status: 200, name: 'site.json' });
    expect(mapFileFor('/map/roads.geojson')).toEqual({ status: 200, name: 'roads.geojson' });
    expect(mapFileFor('/map/places.geojson?x=1')).toEqual({ status: 200, name: 'places.geojson' });
    expect(mapFileFor('/map/areas.geojson')).toEqual({ status: 200, name: 'areas.geojson' });
  });

  it.each([
    '/map/',
    '/map',
    '/map/../package.json',
    '/map/..%2fpackage.json',
    '/map/%2e%2e/vite.config.ts',
    '/map/roads.geojson/',
    '/map//roads.geojson',
    '/map/sub/roads.geojson',
    '/map/ROADS.geojson',
    '/map/roads.json',
    '/map/Site.json',
    '/map/site.JSON',
    '/map/site.json/',
    '/map/site%2ejson',
    '/map/sub/site.json',
    '/map/shopping-centre.json',
    '/map/site.geojson',
    '/map/roads%2egeojson',
    '/map/roads.geojson%00',
  ])('refuses %s', (path) => {
    expect(mapFileFor(path)).toEqual({ status: 404 });
  });

  it('leaves the API’s /map/v1/ to the server, which forwards it only when a local API is named', () => {
    expect(mapFileFor('/map/v1/open')).toBeNull();
    expect(mapFileFor('/map/v1/open?x=1')).toBeNull();
    // Not the prefix: still a /map/ path that is no map file.
    expect(mapFileFor('/map/v1')).toEqual({ status: 404 });
    expect(mapFileFor('/map/v10/open')).toEqual({ status: 404 });
  });

  it('forwards only /map/v1, and only to a local address given as WAYFINDING_DEV_API', () => {
    expect(resolveDevApiOrigin(undefined)).toBeNull();
    expect(resolveDevApiOrigin('')).toBeNull();
    expect(resolveDevApiOrigin('http://127.0.0.1:4000')).toBe('http://127.0.0.1:4000');
    expect(resolveDevApiOrigin('http://localhost:4000')).toBe('http://localhost:4000');
    expect(devApiProxy(null)).toBeUndefined();
    expect(devApiProxy('http://127.0.0.1:4000')).toEqual({
      '/map/v1': { target: 'http://127.0.0.1:4000', changeOrigin: false, secure: false },
    });
    for (const bad of [
      'https://127.0.0.1:4000',
      'http://127.0.0.1',
      'http://example.com:4000',
      'http://127.0.0.1.example.com:4000',
      'http://user:pass@127.0.0.1:4000',
      'http://127.0.0.1:4000/path',
      'http://127.0.0.1:4000/',
      'http://127.0.0.1:4000?x=1',
      '127.0.0.1:4000',
      'nonsense',
    ]) {
      expect(() => resolveDevApiOrigin(bad), bad).toThrow(/WAYFINDING_DEV_API/);
    }
  });

  it('leaves every other path to the server', () => {
    expect(mapFileFor('/')).toBeNull();
    expect(mapFileFor('/src/index.ts')).toBeNull();
    expect(mapFileFor('/mapping')).toBeNull();
    expect(mapFileFor(undefined)).toBeNull();
  });

  it('takes WAYFINDING_DEV_MAP_DIR only as an absolute directory, else the synthetic map', () => {
    expect(resolveDevMapDir(undefined)).toBe(DEFAULT_DEV_MAP_DIR);
    expect(resolveDevMapDir('')).toBe(DEFAULT_DEV_MAP_DIR);
    expect(DEFAULT_DEV_MAP_DIR.endsWith(join('wayfinding-web', 'dev-map'))).toBe(true);
    expect(() => resolveDevMapDir('dev-map')).toThrow(/absolute/);
    expect(() => resolveDevMapDir(join(DEFAULT_DEV_MAP_DIR, 'roads.geojson'))).toThrow(
      /not a directory/,
    );
    expect(resolveDevMapDir(DEFAULT_DEV_MAP_DIR)).toBe(DEFAULT_DEV_MAP_DIR);
  });
});

describe('the format 2 map file of the dev and preview servers and of Caddy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wayfinding-site-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('takes WAYFINDING_DEV_SITE_DIR only as an absolute directory with a site.json in it, else none', () => {
    writeFileSync(join(dir, 'site.json'), '{}');
    expect(resolveDevSiteDir(undefined)).toBeNull();
    expect(resolveDevSiteDir('')).toBeNull();
    expect(resolveDevSiteDir(dir)).toBe(dir);
    expect(() => resolveDevSiteDir('some/dir')).toThrow(/absolute/);
    expect(() => resolveDevSiteDir(join(dir, 'site.json'))).toThrow(/not a directory/);
    expect(() => resolveDevSiteDir(join(dir, 'missing'))).toThrow(/not a directory/);
    const empty = mkdtempSync(join(tmpdir(), 'wayfinding-site-empty-'));
    afterAll(() => rmSync(empty, { recursive: true, force: true }));
    expect(() => resolveDevSiteDir(empty)).toThrow(/has no site\.json/);
  });

  it('refuses a site.json that is a symbolic link, at start-up, with a clear error', () => {
    const linked = mkdtempSync(join(tmpdir(), 'wayfinding-site-link-'));
    afterAll(() => rmSync(linked, { recursive: true, force: true }));
    writeFileSync(join(linked, 'elsewhere.json'), '{}');
    symlinkSync(join(linked, 'elsewhere.json'), join(linked, 'site.json'));
    expect(() => resolveDevSiteDir(linked)).toThrow(/symbolic link, which is refused/);
    // A directory called site.json is not a file either.
    const odd = mkdtempSync(join(tmpdir(), 'wayfinding-site-odd-'));
    afterAll(() => rmSync(odd, { recursive: true, force: true }));
    mkdirSync(join(odd, 'site.json'));
    expect(() => resolveDevSiteDir(odd)).toThrow(/not a regular file/);
  });

  it('never repeats what a variable holds in an error: the map directory either', () => {
    for (const call of [
      () => resolveDevSiteDir(join(dir, 'private-yard')),
      () => resolveDevSiteDir('private-yard'),
      () => resolveDevMapDir(join(dir, 'private-yard')),
      () => resolveDevMapDir('private-yard'),
      () => resolveDevMapDir(join(dir, 'site.json')),
    ]) {
      let message = '';
      try {
        call();
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/WAYFINDING_DEV_(SITE|MAP)_DIR/);
      expect(message).not.toContain('private-yard');
      expect(message).not.toContain(dir);
    }
  });
});

describe('the map file middleware', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wayfinding-map-'));
  writeFileSync(join(dir, 'roads.geojson'), '{"roads":true}');
  writeFileSync(join(dir, 'secret.txt'), 'not for the page');
  // The format 2 map is the file site.json of one directory, served only under its pinned name;
  // a link is refused like the others.
  const siteDir = mkdtempSync(join(tmpdir(), 'wayfinding-site-dir-'));
  writeFileSync(join(siteDir, 'site.json'), '{"format":2}');
  writeFileSync(join(siteDir, 'other.json'), '{"other":true}');
  const linkedDir = mkdtempSync(join(tmpdir(), 'wayfinding-site-linked-'));
  symlinkSync(join(siteDir, 'other.json'), join(linkedDir, 'site.json'));
  afterAll(() => {
    rmSync(siteDir, { recursive: true, force: true });
    rmSync(linkedDir, { recursive: true, force: true });
  });
  // A link under a map file's name, to a file outside the three.
  symlinkSync(join(dir, 'secret.txt'), join(dir, 'areas.geojson'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  interface Reply {
    status: number;
    headers: Record<string, string>;
    body: string;
  }
  type Middleware = (
    req: { url?: string; method?: string },
    res: {
      statusCode: number;
      setHeader(name: string, value: string): void;
      end(body: string | Uint8Array): void;
    },
    next: () => void,
  ) => void;

  /** The one plugin hook this test calls, with the part of Vite's server it uses. */
  interface ServerHook {
    configureServer: (server: { middlewares: { use(m: Middleware): void } }) => void;
  }

  /** The middleware the plugin adds to `vite dev`. */
  function middleware(site: string | null = siteDir): Middleware {
    const added: Middleware[] = [];
    const plugin = wayfindingPlugin({ mapDir: dir, siteDir: site }) as unknown as ServerHook;
    plugin.configureServer({ middlewares: { use: (m) => added.push(m) } });
    const [first] = added;
    if (first === undefined) throw new Error('the plugin added no middleware');
    return first;
  }

  /** The answer of the middleware, or the headers it had set when it passed the request on. */
  function request(
    url: string,
    method = 'GET',
    site: string | null = siteDir,
  ): Promise<Reply | { next: Reply['headers'] }> {
    return new Promise((resolve) => {
      const reply: Reply = { status: 0, headers: {}, body: '' };
      middleware(site)(
        { url, method },
        {
          statusCode: 0,
          setHeader(name, value) {
            reply.headers[name.toLowerCase()] = value;
          },
          end(body) {
            reply.status = this.statusCode;
            reply.body = typeof body === 'string' ? body : Buffer.from(body).toString('utf8');
            resolve(reply);
          },
        },
        () => resolve({ next: reply.headers }),
      );
    });
  }

  it('serves a map file with no-store and the security headers', async () => {
    const reply = await request('/map/roads.geojson');
    expect(reply).toMatchObject({ status: 200, body: '{"roads":true}' });
    if ('next' in reply) throw new Error('expected an answer');
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['content-type']).toBe('application/geo+json');
    expect(reply.headers['content-security-policy']).toBe(HEADER_POLICY);
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.headers['permissions-policy']).toBe(
      'geolocation=(self), camera=(), microphone=()',
    );
  });

  it('serves the site.json of the site directory as /map/site.json, with the same headers', async () => {
    const reply = await request('/map/site.json');
    expect(reply).toMatchObject({ status: 200, body: '{"format":2}' });
    if ('next' in reply) throw new Error('expected an answer');
    expect(reply.headers['content-type']).toBe('application/json');
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['content-security-policy']).toBe(HEADER_POLICY);
    expect(await request('/map/site.json', 'HEAD')).toMatchObject({ status: 200, body: '' });
    // No other file beside it is served.
    expect(await request('/map/other.json')).toMatchObject({ status: 404 });
  });

  it('answers 404 for /map/site.json when no directory is named, or the file is a link or gone', async () => {
    expect(await request('/map/site.json', 'GET', null)).toMatchObject({ status: 404 });
    // The start-up check refuses a link; the read refuses it too, with no gap between the two.
    expect(await request('/map/site.json', 'GET', linkedDir)).toMatchObject({ status: 404 });
    expect(await request('/map/site.json', 'GET', join(siteDir, 'gone'))).toMatchObject({
      status: 404,
    });
  });

  it('answers 404 at once for a named pipe under a map name, and never waits on it', async () => {
    const pipes = mkdtempSync(join(tmpdir(), 'wayfinding-site-pipe-'));
    afterAll(() => rmSync(pipes, { recursive: true, force: true }));
    execFileSync('mkfifo', [join(pipes, 'site.json')]);
    expect(await request('/map/site.json', 'GET', pipes)).toMatchObject({ status: 404 });
  });

  it('answers 404 for a map file over the size the page reads', async () => {
    const big = mkdtempSync(join(tmpdir(), 'wayfinding-site-big-'));
    afterAll(() => rmSync(big, { recursive: true, force: true }));
    writeFileSync(join(big, 'site.json'), Buffer.alloc(MAX_SERVED_BYTES + 1, 0x20));
    expect(await request('/map/site.json', 'GET', big)).toMatchObject({ status: 404 });
  });

  it('sets the security headers on what the server answers itself: the page, the worker', async () => {
    const lowerCase = Object.fromEntries(
      Object.entries(SECURITY_HEADERS).map(([name, value]) => [name.toLowerCase(), value]),
    );
    for (const path of ['/', '/index.html', '/assets/maplibre-gl-worker-abc.mjs', '/missing']) {
      expect(await request(path), path).toEqual({ next: lowerCase });
    }
    expect(await request('/map/secret.txt')).toMatchObject({ status: 404, headers: lowerCase });
  });

  it('answers 404 for a map file that is a symbolic link', async () => {
    expect(readFileSync(join(dir, 'areas.geojson'), 'utf8')).toBe('not for the page');
    expect(await request('/map/areas.geojson')).toMatchObject({ status: 404, body: 'Not found\n' });
  });

  it('answers 404 for a missing map file and for any other name in the directory', async () => {
    expect(await request('/map/places.geojson')).toMatchObject({ status: 404 });
    expect(await request('/map/secret.txt')).toMatchObject({ status: 404 });
    expect(await request('/map/..%2fsecret.txt')).toMatchObject({ status: 404 });
  });

  it('refuses anything but GET and HEAD, and passes other paths on', async () => {
    expect(await request('/map/roads.geojson', 'POST')).toMatchObject({ status: 405 });
    expect(await request('/map/roads.geojson', 'HEAD')).toMatchObject({ status: 200, body: '' });
    expect(await request('/index.html')).toHaveProperty('next');
  });
});
