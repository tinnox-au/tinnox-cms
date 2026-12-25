#!/usr/bin/env node
// node design-exploration/tools/check.mjs <lane> <sector> [--only a,b] [--full]
// Screenshots, axe (WCAG 2.0 to 2.2, A and AA), token contrast pairs, sideways scroll,
// remote requests and sidebar links of one prototype. Run it from anywhere in the worktree.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { AxeBuilder } = require('@axe-core/playwright');
const PAGES = ['sign-in', 'dashboard', 'media', 'apps', 'playlists', 'layouts', 'schedules', 'screens', 'reports'];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const args = process.argv.slice(2);
const [lane, sector] = args;
if (!lane || !sector) throw new Error('usage: check.mjs <lane> <sector> [--only a,b] [--full]');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const full = args.includes('--full');
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', lane, sector);
const out = join(dir, full ? 'screenshots-full' : 'screenshots');
mkdirSync(out, { recursive: true });

/** The build Playwright asks for, or the newest headless shell that is installed. */
function browserPath() {
  if (existsSync(chromium.executablePath())) return undefined;
  const root = join(homedir(), 'Library/Caches/ms-playwright');
  const found = readdirSync(root)
    .filter((n) => n.startsWith('chromium_headless_shell-'))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map((n) => join(root, n, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'))
    .find((p) => existsSync(p));
  if (!found) throw new Error('no Chromium found');
  return found;
}

const jobs = PAGES.filter((n) => !only || only.includes(n)).map((name) => ({ name, width: 1440, height: 900 }));
if (!only || only.includes('dashboard')) jobs.push({ name: 'dashboard', width: 390, height: 844 });
const browser = await chromium.launch({ executablePath: browserPath() });

async function run({ name, width, height }) {
  const label = width === 390 ? `${name}-390` : name;
  const file = join(dir, `${name}.html`);
  if (!existsSync(file)) return { page: label, missing: true };
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const remote = [];
  const failed = [];
  page.on('request', (r) => /^(https?|wss?):/.test(r.url()) && remote.push(r.url()));
  page.on('requestfailed', (r) => failed.push(r.url()));
  await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, `${label}.png`), fullPage: full || width === 390 });
  const facts = await page.evaluate(() => ({
    scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    links: [...document.querySelectorAll('a[href$=".html"]')].map((a) => a.getAttribute('href')),
  }));
  // Counted before axe runs: its own stylesheet preload cannot read file:// and would show as failed.
  const failedRequests = [...failed];
  const axe = await new AxeBuilder({ page }).withTags(TAGS).options({ preload: false }).analyze();
  await context.close();
  return {
    page: label,
    violations: axe.violations.map((v) => ({
      id: v.id, impact: v.impact, count: v.nodes.length,
      nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(' '), why: n.any[0]?.message ?? n.failureSummary })),
    })),
    // What axe could not decide (text over a picture or gradient, one-letter text): look at these yourself.
    incomplete: axe.incomplete.map((v) => ({ id: v.id, count: v.nodes.length, targets: v.nodes.slice(0, 8).map((n) => n.target.join(' ')) })),
    passes: axe.passes.length,
    scrollsSideways: facts.scrolls,
    remoteRequests: remote,
    failedRequests,
    brokenLinks: [...new Set(facts.links)].filter((h) => !existsSync(join(dir, h))),
  };
}

// Pages run side by side, four at a time, so five lanes do not overload the machine.
const results = [];
const queue = [...jobs];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) results.push(await run(job));
}));
await browser.close();
results.sort((a, b) => a.page.localeCompare(b.page));

// Contrast of the token pairs the portal's own test uses (apps/portal/src/styles/tokens.test.ts).
const S = ['--bg', '--surface', '--surface-2', '--surface-3'];
const T = ['--ok-bg', '--warn-bg', '--danger-bg'];
const text = [
  ...['--ink', '--ink-2'].flatMap((t) => [...S, ...T, '--neutral-bg', '--fill'].map((b) => [t, b])),
  ...['--bg', '--surface', '--surface-2'].flatMap((b) => [['--link', b], ['--link-hover', b]]),
  ['--on-accent', '--accent'], ['--on-accent', '--accent-hover'], ['--on-danger', '--danger'],
  ...['--ok', '--warn', '--danger'].flatMap((s) => ['--bg', '--surface', '--surface-2', `${s}-bg`].map((b) => [s, b])),
];
const edge = [
  ...[...S, ...T].map((b) => ['--focus', b]),
  ...['--surface', '--bg', '--surface-2'].map((b) => ['--line-control', b]),
  ['--accent', '--bg'], ['--accent', '--surface'], ['--accent', '--neutral-bg'], ['--nav-icon', '--bg'],
];
const css = existsSync(join(dir, 'tokens.css')) ? readFileSync(join(dir, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('@media')[0] : '';
const tokens = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
function rgba(value) {
  const ref = /^var\((--[\w-]+)\)$/.exec(value ?? '');
  if (ref) return rgba(tokens.get(ref[1]));
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value ?? '');
  if (m) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[/,]\s*([\d.]+)(%?))?\s*\)$/.exec(value ?? '');
  return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4] / (m[5] ? 100 : 1)] : null;
}
const over = (c, b) => c.slice(0, 3).map((v, i) => v * c[3] + b[i] * (1 - c[3]));
const lum = (c) => c.slice(0, 3).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = [...text.map((p) => [...p, 4.5]), ...edge.map((p) => [...p, 3])].map(([f, b, need]) => {
  const page = rgba(tokens.get('--bg'));
  const back = rgba(tokens.get(b));
  const fore = rgba(tokens.get(f));
  if (!page || !back || !fore) return { pair: `${f} on ${b}`, need, ratio: null, pass: null, note: 'token missing or not a plain colour' };
  const B = over(back, page);
  const [hi, lo] = [lum(over(fore, B)), lum(B)].sort((x, y) => y - x);
  const ratio = (hi + 0.05) / (lo + 0.05);
  return { pair: `${f} on ${b}`, need, ratio: Math.floor(ratio * 100) / 100, pass: ratio >= need };
});

const summary = {
  lane, sector,
  axeViolations: results.reduce((n, r) => n + (r.violations?.reduce((s, v) => s + v.count, 0) ?? 0), 0),
  axeUndecided: results.reduce((n, r) => n + (r.incomplete?.reduce((s, v) => s + v.count, 0) ?? 0), 0),
  missingPages: results.filter((r) => r.missing).map((r) => r.page),
  contrastPairs: contrast.length,
  contrastFailing: contrast.filter((c) => c.pass === false).map((c) => `${c.pair}: ${c.ratio} (needs ${c.need})`),
  contrastUnmeasured: contrast.filter((c) => c.pass === null).map((c) => c.pair),
  scrollsSideways: results.filter((r) => r.scrollsSideways).map((r) => r.page),
  remoteRequests: results.flatMap((r) => r.remoteRequests ?? []),
  failedRequests: results.flatMap((r) => r.failedRequests ?? []),
  brokenLinks: results.flatMap((r) => (r.brokenLinks ?? []).map((l) => `${r.page} -> ${l}`)),
};
if (!only && !full) writeFileSync(join(dir, 'a11y.json'), JSON.stringify({ summary, pages: results, contrast }, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
for (const r of results) for (const v of r.violations ?? []) console.log(`${r.page}: ${v.id} x${v.count}`, v.nodes[0]?.target, '-', v.nodes[0]?.why);
