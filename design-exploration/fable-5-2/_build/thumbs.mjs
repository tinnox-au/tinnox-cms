#!/usr/bin/env node
// node design-exploration/fable-5-2/_build/thumbs.mjs [out.png] [--sheet <sector>]
//
// The brief's last test: the three dashboards side by side at thumbnail size with the wordmark
// hidden. Writes design-exploration/fable-5-2/thumbnails.png (or the path given).
// With --sheet <sector> it writes a contact sheet of that sector's nine pages instead, from the
// files in its screenshots/ folder, for a quick look at the rhythm across pages.
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LANE, PAGES } from './lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

function browserPath() {
  if (existsSync(chromium.executablePath())) return undefined;
  const root = join(homedir(), 'Library/Caches/ms-playwright');
  return readdirSync(root)
    .filter((n) => n.startsWith('chromium_headless_shell-'))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map((n) => join(root, n, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'))
    .find((p) => existsSync(p));
}

const args = process.argv.slice(2);
const sheet = args.includes('--sheet') ? args[args.indexOf('--sheet') + 1] : null;
const out = args.find((a, i) => a.endsWith('.png') && args[i - 1] !== '--sheet') ?? join(LANE, sheet ? `sheet-${sheet}.png` : 'thumbnails.png');
const SECTORS = ['corporate', 'government', 'education'];
const work = mkdtempSync(join(tmpdir(), 'fable-thumbs-'));
const browser = await chromium.launch({ executablePath: browserPath() });

async function compose(images, { columns, width, gap = 24, pad = 32, background = '#8c8f94' }) {
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:${pad}px;background:${background};display:grid;grid-template-columns:repeat(${columns},${width}px);gap:${gap}px;width:max-content}
    img{display:block;width:${width}px;height:auto}
  </style>${images.map((src) => `<img src="${pathToFileURL(src).href}" alt="">`).join('')}`;
  const file = join(work, 'compose.html');
  writeFileSync(file, html);
  const page = await browser.newPage({ viewport: { width: columns * width + (columns - 1) * gap + pad * 2, height: 100 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(file).href);
  await page.screenshot({ path: out, fullPage: true });
  await page.close();
}

if (sheet) {
  const shots = PAGES.map((name) => join(LANE, sheet, 'screenshots', `${name}.png`)).filter((p) => existsSync(p));
  await compose(shots, { columns: 3, width: 560, gap: 16, pad: 16, background: '#6f7277' });
} else {
  const shots = [];
  for (const sector of SECTORS) {
    const file = join(LANE, sector, 'dashboard.html');
    if (!existsSync(file)) continue;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => document.fonts.ready);
    // Hide the wordmark: every element whose own text is the brand name.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('body *')) {
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
        if (/^TINNOX( CMS)?$/.test(own)) el.style.visibility = 'hidden';
      }
    });
    const shot = join(work, `${sector}.png`);
    await page.screenshot({ path: shot });
    await page.close();
    shots.push(shot);
  }
  await compose(shots, { columns: shots.length, width: 360 });
}
await browser.close();
console.log(out);
