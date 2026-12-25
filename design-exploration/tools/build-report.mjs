// Builds design-exploration/index.html (gallery) and report/TINNOX-sector-ui-report.pdf.
// Usage: node design-exploration/tools/build-report.mjs [--gallery-only]
// Facts come from each lane's own files (DESIGN.md, tokens.css, a11y.json, screenshots/).
// The orchestrator's judgement comes only from report/assessment.json and report/method.json.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const report = path.join(root, 'report');
const imgDir = path.join(report, '.img');
mkdirSync(imgDir, { recursive: true });

const LANES = [
  ['fable-5-2', 'Fable 5.2'],
  ['opus-5-6', 'Opus 5.6'],
  ['opus-5-5', 'Opus 5.5'],
  ['sonnet-5-6', 'Sonnet 5.6'],
  ['sonnet-5-5', 'Sonnet 5.5'],
];
const SECTORS = [['corporate', 'Corporate'], ['government', 'Government'], ['education', 'Education']];
const PAGES = [
  ['sign-in', 'Sign-in'], ['dashboard', 'Dashboard'], ['media', 'Media'], ['apps', 'Apps'],
  ['playlists', 'Playlists'], ['layouts', 'Layouts'], ['schedules', 'Schedules'],
  ['screens', 'Screens'], ['reports', 'Reports'],
];
const pageName = Object.fromEntries([...PAGES, ['dashboard-390', 'Dashboard at 390 px']]);
const KEY = ['sign-in', 'media', 'apps', 'layouts', 'schedules', 'screens'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = (s) => esc(s)
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/`([^`]+)`/g, '<code>$1</code>');
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const dir = (l, s) => path.join(root, l, s);
const has = (l, s, p) => existsSync(path.join(dir(l, s), 'screenshots', `${p}.png`));

/** A JPEG copy at a given width, so the PDF stays small. */
function jpg(l, s, p, width) {
  const out = path.join(imgDir, `${l}-${s}-${p}-${width}.jpg`);
  const src = path.join(dir(l, s), 'screenshots', `${p}.png`);
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', '--resampleWidth', String(width), src, '--out', out], { stdio: 'ignore' });
  return `.img/${path.basename(out)}`;
}
function figure(l, name, s, sName, p, width, cls = '') {
  const label = `${name} · ${sName} · ${pageName[p]}`;
  const pic = has(l, s, p) ? `<img src="${jpg(l, s, p, width)}" alt="${label}">` : '<div class="missing">Missing</div>';
  return `<figure class="${cls}">${pic}<figcaption>${label}</figcaption></figure>`;
}

function section(text, heading) {
  const lines = text.split('\n');
  const i = lines.findIndex((x) => x.startsWith('## ') && x.slice(3).trim().toLowerCase().startsWith(heading));
  if (i < 0) return '';
  const rest = lines.slice(i + 1);
  const end = rest.findIndex((x) => x.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}
/** Whole sentences or list items, up to a length. */
function excerpt(text, max) {
  const flat = text.split('\n').filter((x) => !x.startsWith('|')).join(' ').replace(/\s+- /g, ' ').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return `${cut.slice(0, at > max * 0.4 ? at + 1 : cut.lastIndexOf(' ')).replace(/;$/, '')} […]`;
}
function tableRows(text) {
  return text.split('\n').filter((x) => x.startsWith('|')).map((x) => x.replace(/^\||\|\s*$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()))
    .filter((c) => !/^:?-{2,}/.test(c[0]));
}
function tokens(l, s) {
  const css = readFileSync(path.join(dir(l, s), 'tokens.css'), 'utf8');
  const map = {};
  for (const m of css.matchAll(/^\s*(--[\w-]+)\s*:\s*([^;]+);/gm)) map[m[1]] ??= m[2].trim();
  const get = (n, d = 0) => {
    const v = map[n];
    const ref = v?.match(/^var\((--[\w-]+)/);
    return ref && d < 5 ? get(ref[1], d + 1) : v;
  };
  return get;
}
const SWATCHES = [['--bg', 'Page'], ['--surface', 'Surface'], ['--rail|--nav-bg|--side-bg|--chrome|--stage|--frame', 'Rail'], ['--ink', 'Ink'], ['--ink-2', 'Ink 2'],
  ['--accent', 'Accent'], ['--link', 'Link'], ['--ok', 'OK'], ['--warn', 'Warning'], ['--danger', 'Danger']];

function design(l, s) {
  const d = dir(l, s);
  if (!existsSync(path.join(d, 'DESIGN.md')) || !existsSync(path.join(d, 'tokens.css'))) return null;
  const text = readFileSync(path.join(d, 'DESIGN.md'), 'utf8');
  const get = tokens(l, s);
  const fam = (n) => (get(n) ?? '').split(',')[0].replace(/['"]/g, '').replace(/ Variable$/, '').trim();
  const fonts = readdirSync(path.join(d, 'fonts')).filter((f) => f.endsWith('.woff2') && !/italic|-ext-/.test(f));
  const faceFor = (name) => fonts.find((f) => f.toLowerCase().startsWith(name.toLowerCase().replace(/ /g, '-')) && (/-mono/.test(f) === /mono/i.test(name)));
  const type = [['Headings', fam('--font-head') || fam('--font-body')], ['Interface', fam('--font-body')], ['Codes and times', fam('--font-mono')]]
    .filter(([, n], i, a) => n && faceFor(n) && a.findIndex((x) => x[1] === n) === i)
    .map(([role, n], i, a) => ({ role: a.length === 1 || (i === 0 && fam('--font-head') === fam('--font-body')) ? 'Headings and interface' : role, name: n, file: faceFor(n) }));
  return {
    idea: section(text, 'idea').replace(/\s+/g, ' '),
    swatches: SWATCHES.map(([names, label]) => [label, names.split('|').map((n) => get(n)).find((v) => /^#/.test(v ?? ''))]).filter((x) => x[1]),
    type,
    tokensOnly: excerpt(section(text, 'tokens only'), 620),
    structural: tableRows(section(text, 'structural')).slice(1),
    a11y: existsSync(path.join(d, 'a11y.json')) ? readJson(path.join(d, 'a11y.json')) : null,
  };
}
const cost = (cells) => cells.map((c) => c.replace(/\*/g, '').match(/^(XS|S|M|L|XL)\b/)?.[0]).find(Boolean) ?? '';
const shortChange = (c) => {
  const t = c.replace(/\*\*/g, '').replace(/`/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').replace(/ ([,.;:])/g, '$1').trim();
  if (t.length <= 92) return t;
  const cut = t.slice(0, 92);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(', '), cut.lastIndexOf('; '), cut.lastIndexOf(': ') > 40 ? cut.lastIndexOf(': ') : 0) > 45 ? Math.max(cut.lastIndexOf(', '), cut.lastIndexOf('; '), cut.lastIndexOf(': ')) : cut.lastIndexOf(' '))} …`;
};

const D = Object.fromEntries(LANES.flatMap(([l]) => SECTORS.map(([s]) => [`${l}/${s}`, design(l, s)])));

/* ---------- gallery ---------- */
const gallery = `<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>TINNOX sector UI exploration: gallery</title>
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1b1d21;background:#f4f4f5}
main{max-width:1500px;margin:0 auto;padding:32px 24px 64px}h1{font-size:28px;line-height:1.2;margin:0 0 8px}p{margin:0 0 16px;max-width:75ch}
h2{font-size:20px;margin:36px 0 12px}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}
article{background:#fff;border:1px solid #d5d7db;border-radius:6px;overflow:hidden}article img{display:block;width:100%;height:auto;border-bottom:1px solid #d5d7db}
article div{padding:12px 14px 14px}h3{font-size:16px;margin:0 0 6px}nav a{display:inline-block;margin:0 10px 0 0;padding:3px 0}a{color:#1f4fa3}a:focus-visible{outline:3px solid #1f4fa3;outline-offset:2px}
.missing{aspect-ratio:1440/900;display:grid;place-items:center;background:#eee}@media(max-width:900px){.grid{grid-template-columns:1fr}}
</style></head><body><main>
<h1>TINNOX sector UI exploration</h1>
<p>Fifteen static prototypes: five models, three sectors, nine pages each. All organisations and people are invented. Buttons do nothing; the navigation links work. <a href="report/TINNOX-sector-ui-report.pdf">Read the PDF report</a>.</p>
${LANES.map(([l, name]) => `<section><h2>${name}</h2><div class="grid">${SECTORS.map(([s, sName]) => {
    const ok = existsSync(path.join(dir(l, s), 'dashboard.html'));
    if (!ok) return `<article><div class="missing">Missing</div><div><h3>${name} · ${sName}</h3></div></article>`;
    return `<article><a href="${l}/${s}/dashboard.html"><img src="${l}/${s}/screenshots/dashboard.png" width="1440" height="900" loading="lazy" alt="${name} · ${sName} · Dashboard"></a><div><h3>${name} · ${sName}</h3><nav aria-label="${name}, ${sName}">${PAGES.filter(([p]) => existsSync(path.join(dir(l, s), `${p}.html`))).map(([p, n]) => `<a href="${l}/${s}/${p}.html">${n}</a>`).join('')}<a href="${l}/${s}/DESIGN.md">Design notes</a></nav></div></article>`;
  }).join('')}</div></section>`).join('\n')}
</main></body></html>
`;
writeFileSync(path.join(root, 'index.html'), gallery);
if (process.argv.includes('--gallery-only')) process.exit(0);

/* ---------- report ---------- */
const A = readJson(path.join(report, 'assessment.json'));
const M = readJson(path.join(report, 'method.json'));
const faces = [];
let n = 0;
const page = (title, body, cls = '') => `<section class="page ${cls}"><header><h2>${title}</h2><span>TINNOX sector UI exploration</span></header>${body}<footer>${++n}</footer></section>`;
const out = [];

out.push(page('Summary: fifteen dashboards', `
<p class="lead">${md(M.summary)}</p>
<div class="matrix"><i></i>${SECTORS.map(([, x]) => `<b class="col">${x}</b>`).join('')}
${LANES.map(([l, name]) => `<b class="row">${name}</b>${SECTORS.map(([s, sn]) => figure(l, name, s, sn, 'dashboard', 620)).join('')}`).join('')}</div>`, 'summary'));

for (const [s, sName] of SECTORS) {
  out.push(page(`${sName}: the five designs side by side`, `<div class="five">${LANES.map(([l, name]) => figure(l, name, s, sName, 'dashboard', 1000)).join('')}
<div class="ideas"><h3>How they differ</h3>${LANES.map(([l, name]) => `<p><b>${name}.</b> ${md(M.oneLine[l][s])}</p>`).join('')}</div></div>`));
  for (const [l, name] of LANES) {
    const d = D[`${l}/${s}`];
    if (!d) { out.push(page(`${name} · ${sName}`, '<div class="missing big">This design is missing.</div>')); continue; }
    const type = d.type.map((t, i) => {
      const id = `f-${l}-${s}-${i}`;
      faces.push(`@font-face{font-family:"${id}";src:url("../${l}/${s}/fonts/${t.file}");font-weight:100 900}`);
      return `<div class="type"><span style="font-family:'${id}'">Aa 123</span><p><b>${esc(t.name)}</b><br>${t.role}</p></div>`;
    }).join('');
    const a = d.a11y?.summary;
    const lows = (d.a11y?.contrast ?? []).map((c) => c.ratio).filter((x) => typeof x === 'number');
    const mine = M.recheck?.[`${l}/${s}`];
    out.push(page(`${name} · ${sName}: idea, palette and type`, `<div class="one">
<div class="left">${figure(l, name, s, sName, 'dashboard', 1440)}<div class="idea"><h3>The idea (the lane's own words)</h3><p>${md(d.idea)}</p></div></div>
<div class="right">${figure(l, name, s, sName, 'dashboard-390', 390, 'phone')}
<h3>Palette</h3><div class="sw">${d.swatches.map(([k, v]) => `<div><i style="background:${v}"></i><b>${k}</b><code>${v}</code></div>`).join('')}</div>
<h3>Type</h3>${type}
<h3>Accessibility</h3>${a ? `<table class="kv"><tr><th>axe violations</th><td>${a.axeViolations}</td></tr><tr><th>Contrast pairs passing</th><td>${a.contrastPairs - a.contrastFailing.length} of ${a.contrastPairs}</td></tr>${lows.length ? `<tr><th>Lowest ratio, any pair</th><td>${Math.min(...lows).toFixed(2)}:1</td></tr>` : ''}<tr><th>Undecided by axe</th><td>${a.axeUndecided}</td></tr><tr><th>Pages that scroll sideways</th><td>${a.scrollsSideways.length}</td></tr>${mine ? `<tr><th>My re-run</th><td>${esc(mine)}</td></tr>` : ''}</table>` : '<p>No results: a11y.json is missing.</p>'}
</div></div>`));
    out.push(page(`${name} · ${sName}: key screens and cost`, `<div class="six">${KEY.map((p) => figure(l, name, s, sName, p, 960)).join('')}</div>
<div class="cost"><div><h3>Tokens only (the lane's notes, shortened)</h3><p>${md(d.tokensOnly)}</p></div>
<div><h3>Structural: ${d.structural.length} changes, with the lane's cost sizes</h3><ul>${d.structural.map((r) => `<li>${esc(shortChange(r[0]))}${cost(r.slice(1)) ? ` <b>${cost(r.slice(1))}</b>` : ''}</li>`).join('')}</ul></div></div>`));
  }
}

const total = (x) => A.criteria.reduce((t, c) => t + x[c.key], 0);
out.push(page('Assessment: how I scored', `<p class="lead">${md(A.intro)}</p>
<table class="rubric"><thead><tr><th>Criterion</th><th>5 means</th><th>1 means</th></tr></thead><tbody>${A.criteria.map((c) => `<tr><th>${c.name}</th><td>${md(c.high)}</td><td>${md(c.low)}</td></tr>`).join('')}</tbody></table>
<h3>All scores</h3><table class="rubric scores"><thead><tr><th>Model</th>${SECTORS.map(([, x]) => `<th>${x}</th>`).join('')}<th>Sum</th></tr></thead><tbody>${LANES.map(([l, name]) => `<tr><th>${name}</th>${SECTORS.map(([s]) => `<td>${total(A.scores[s][l])}</td>`).join('')}<td><b>${SECTORS.reduce((t, [s]) => t + total(A.scores[s][l]), 0)}</b></td></tr>`).join('')}</tbody></table>
<p class="note">${md(A.caveat)}</p>`));
for (const [s, sName] of SECTORS) {
  const p = A.picks[s];
  const nm = Object.fromEntries(LANES);
  out.push(page(`Assessment: ${sName}`, `<div class="picks"><div><h3>Top pick: ${nm[p.top]}</h3><p>${md(p.topWhy)}</p></div><div><h3>Runner-up: ${nm[p.second]}</h3><p>${md(p.secondWhy)}</p></div></div>
<table class="rubric scores"><thead><tr><th>Model</th>${A.criteria.map((c) => `<th>${c.name}</th>`).join('')}<th>Total of ${A.criteria.length * 5}</th><th class="why">Why</th></tr></thead><tbody>${LANES.map(([l, name]) => `<tr class="${l === p.top ? 'top' : ''}"><th>${name}</th>${A.criteria.map((c) => `<td>${A.scores[s][l][c.key]}</td>`).join('')}<td><b>${total(A.scores[s][l])}</b></td><td class="why">${md(A.scores[s][l].why)}</td></tr>`).join('')}</tbody></table>
<p class="note">${md(p.watch)}</p>`));
}
for (const x of M.pages) {
  out.push(page(x.title, x.blocks.map((b) => (b.table
    ? `${b.heading ? `<h3>${b.heading}</h3>` : ''}<table class="rubric method"><thead><tr>${b.table[0].map((c) => `<th>${md(c)}</th>`).join('')}</tr></thead><tbody>${b.table.slice(1).map((r) => `<tr>${r.map((c, i) => (i ? `<td>${md(c)}</td>` : `<th>${md(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table>`
    : `${b.heading ? `<h3>${b.heading}</h3>` : ''}${b.list ? `<ul class="plain">${b.list.map((i) => `<li>${md(i)}</li>`).join('')}</ul>` : `<p>${md(b.text)}</p>`}`)).join('')));
}

const css = `
@page{size:A4 landscape;margin:0}*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:12.5px/1.45 "Helvetica Neue",Arial,sans-serif;color:#1b1d21;background:#fff}
.page{position:relative;width:297mm;height:209.8mm;padding:11mm 12mm 10mm;break-after:page;overflow:hidden}.page:last-child{break-after:auto}
header{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #1b1d21;padding-bottom:5px;margin-bottom:10px}
h2{font-size:18px;line-height:1.2;margin:0}header span,footer{font-size:10px;color:#5b6068}footer{position:absolute;right:12mm;bottom:5mm}
h3{font-size:12.5px;margin:12px 0 5px}p{margin:0 0 7px}code{font:11px ui-monospace,Menlo,monospace}
figure{margin:0}figure img{display:block;width:100%;border:1px solid #c9ccd1}figcaption{font-size:9.5px;color:#4b5058;margin-top:2px}
.missing{aspect-ratio:1440/900;display:grid;place-items:center;background:#eee;border:1px dashed #888}.missing.big{height:400px;aspect-ratio:auto}
.lead{max-width:125ch}
.matrix{display:grid;grid-template-columns:74px repeat(3,186px);gap:5px 26px;justify-content:center;align-items:center}.matrix .col{text-align:center}
.summary .matrix img{height:104px;object-fit:cover;object-position:top}.summary .lead{margin-bottom:5px}.summary figcaption{font-size:8.5px;margin-top:1px}
.five{display:grid;grid-template-columns:repeat(3,1fr);gap:14px 16px}.ideas h3{margin-top:0}.ideas p{font-size:11.5px;line-height:1.38;margin-bottom:5px}
.one{display:grid;grid-template-columns:1fr 290px;gap:20px}.idea p{font-size:13.5px;line-height:1.5}
.right{position:relative}.right h3:first-of-type{margin-top:0}.phone{float:right;width:112px;margin:0 0 8px 12px}.phone img{height:240px;object-fit:cover;object-position:top}
.sw{display:grid;grid-template-columns:1fr;gap:3px}.sw div{display:grid;grid-template-columns:22px 1fr auto;gap:6px;align-items:center;font-size:10.5px}.sw i{height:16px;border:1px solid #b9bcc2}.sw b{font-weight:400}.sw code{font-size:9.5px}
.type{clear:both;display:flex;gap:12px;align-items:center;margin-bottom:5px}.type span{font-size:25px;line-height:1.1;min-width:104px}.type p{margin:0;font-size:11px;line-height:1.3}
table{border-collapse:collapse;width:100%}th{text-align:left}.kv th{font-weight:400}.kv th,.kv td{border-bottom:1px solid #dcdee2;padding:3px 0;font-size:11px}.kv td{text-align:right;font-weight:600}
.six{display:grid;grid-template-columns:repeat(3,1fr);gap:7px 14px}
.six img{height:199px;object-fit:cover;object-position:top}
.cost{display:grid;grid-template-columns:300px 1fr;gap:22px;margin-top:2px}.cost p{font-size:10.5px;line-height:1.38}.cost ul{columns:2;column-gap:18px;margin:0;padding-left:13px;font-size:9.6px;line-height:1.3}.cost li{break-inside:avoid;margin-bottom:1.5px}.cost h3{margin-top:8px}
.rubric th,.rubric td{border-bottom:1px solid #d5d7db;padding:6px 10px 6px 0;vertical-align:top}.rubric thead th{border-bottom:1.5px solid #1b1d21;vertical-align:bottom;font-size:11.5px}.scores td:not(.why),.scores thead th:not(:first-child):not(.why){text-align:center;font-variant-numeric:tabular-nums}.scores .why{width:46%}.scores .top{background:#eef2f8}.scores tbody th{padding-left:6px;white-space:nowrap}
.method th,.method td{font-size:11px;padding:5px 10px 5px 0}
.picks{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-bottom:10px}.picks h3{font-size:15px;margin-top:2px}.note{margin-top:12px;color:#3d424a;max-width:130ch}.plain{margin:0 0 8px;padding-left:16px}.plain li{margin-bottom:4px;max-width:135ch}
`;
const html = `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>TINNOX sector UI report</title><style>${faces.join('\n')}${css}</style></head><body>${out.join('\n')}</body></html>`;
const htmlFile = path.join(report, 'report.html');
writeFileSync(htmlFile, html);

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = createRequire(path.join(homedir(), 'Documents/github/tinnox-cms/package.json'))('playwright')); }
const launch = async () => {
  try { return await chromium.launch(); } catch {
    const cache = path.join(homedir(), 'Library/Caches/ms-playwright');
    const d = readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().at(-1);
    return chromium.launch({ executablePath: path.join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell') });
  }
};
const browser = await launch();
const tab = await browser.newPage();
await tab.goto(pathToFileURL(htmlFile).href);
await tab.evaluate(() => document.fonts.ready);
// A page clips what does not fit, so say which ones do.
const over = await tab.evaluate(() => [...document.querySelectorAll('.page')].flatMap((p, i) => {
  const limit = p.getBoundingClientRect().bottom - 28;
  const low = Math.max(...[...p.querySelectorAll(':scope > :not(footer), :scope > :not(footer) *')].map((e) => e.getBoundingClientRect().bottom));
  return low > limit ? [`page ${i + 1} (${p.querySelector('h2').textContent}): ${Math.round(low - limit)} px over`] : [];
}));
const broken = await tab.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
await tab.pdf({ path: path.join(report, 'TINNOX-sector-ui-report.pdf'), preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
await browser.close();
console.log(JSON.stringify({ pages: n, over, broken }, null, 1));
