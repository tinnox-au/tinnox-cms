// Authoring helpers for the fable-5-2 lane.
//
// The nine pages of each sector are plain static HTML and CSS and open from file:// with no
// build step. These scripts only assemble them, so the shell (sidebar, header) and the invented
// data are the same on every page of a sector:
//
//   node design-exploration/fable-5-2/_build/corporate.mjs
//
// Each sector module holds that sector's data, shell and page bodies. Nothing here runs in the
// browser, and the pages carry no script.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** design-exploration/fable-5-2 */
export const LANE = join(HERE, '..');

function findUp(start, rel) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, rel))) return join(dir, rel);
    if (dirname(dir) === dir) throw new Error(`${rel} not found above ${start}`);
  }
}
const ICONS = findUp(HERE, 'node_modules/lucide-react/dist/esm/icons');
const iconCache = new Map();

/** The drawing of a Lucide icon (ISC licence), by its file name, for example "layout-dashboard". */
function iconNode(name) {
  if (!iconCache.has(name)) {
    const file = join(ICONS, `${name}.mjs`);
    if (!existsSync(file)) throw new Error(`no Lucide icon named ${name}`);
    const source = readFileSync(file, 'utf8');
    // Some names are aliases: the file only re-exports another icon's file.
    const alias = /export \{ default \} from '\.\/([\w-]+)\.mjs';/.exec(source);
    if (alias) return iconNode(alias[1]);
    const m = /const __iconData = (\{[\s\S]*?\n\});/.exec(source);
    if (!m) throw new Error(`cannot read Lucide icon ${name}`);
    const { node } = new Function(`return ${m[1]}`)();
    iconCache.set(
      name,
      node
        .map(([tag, attrs]) => {
          const a = Object.entries(attrs)
            .filter(([k]) => k !== 'key')
            .map(([k, v]) => `${k}="${v}"`)
            .join(' ');
          return `<${tag} ${a}/>`;
        })
        .join(''),
    );
  }
  return iconCache.get(name);
}

/**
 * An inline Lucide icon. Decorative by default (aria-hidden); pass `label` only when the icon
 * is the whole name of something, and prefer visible text beside it.
 */
export function icon(name, { size = 18, stroke = 1.75, cls = '', label = '' } = {}) {
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true" focusable="false"';
  return `<svg class="ic${cls ? ` ${cls}` : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${iconNode(name)}</svg>`;
}

export const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Thousands separator, as the portal writes counts: 1,204. */
export const num = (n) => Number(n).toLocaleString('en-AU');

/**
 * The information architecture, in the portal's order. A sector may draw it as it likes
 * (icons or none, grouping lines), but keeps these sections, in this order.
 * Media's sub-items all open the media page; only "All media" is a page of the prototype.
 */
export const NAV = [
  { id: 'dashboard', label: 'Dashboard', href: 'dashboard.html', icon: 'layout-dashboard' },
  {
    id: 'media',
    label: 'Media',
    href: 'media.html',
    icon: 'folder-open',
    children: [
      { id: 'media-all', label: 'All media', href: 'media.html', icon: 'images' },
      { id: 'media-images', label: 'Images', href: 'media.html', icon: 'image' },
      { id: 'media-videos', label: 'Videos', href: 'media.html', icon: 'film' },
      { id: 'media-audio', label: 'Audio', href: 'media.html', icon: 'audio-lines', planned: true },
      { id: 'media-documents', label: 'Documents', href: 'media.html', icon: 'file-text' },
      { id: 'media-web', label: 'Web pages', href: 'media.html', icon: 'globe' },
    ],
  },
  { id: 'apps', label: 'Apps', href: 'apps.html', icon: 'blocks' },
  { id: 'playlists', label: 'Playlists', href: 'playlists.html', icon: 'list-video' },
  { id: 'layouts', label: 'Layouts', href: 'layouts.html', icon: 'layout-template' },
  { id: 'schedules', label: 'Schedules', href: 'schedules.html', icon: 'calendar-days' },
  { id: 'screens', label: 'Screens', href: 'screens.html', icon: 'monitor' },
  { id: 'reports', label: 'Reports', href: 'reports.html', icon: 'chart-column' },
];
/** At the foot of the sidebar. It has no page in the prototype. */
export const SETTINGS = { id: 'settings', label: 'Settings', href: '#', icon: 'settings' };

/** The nine pages, in the check tool's order. */
export const PAGES = ['sign-in', 'dashboard', 'media', 'apps', 'playlists', 'layouts', 'schedules', 'screens', 'reports'];

/**
 * A whole document. `title` is the page name; the product name is added.
 * `styles` are hrefs relative to the sector folder, tokens first.
 */
export function doc({ title, body, bodyClass = '', styles = ['tokens.css', 'styles.css'], head = '' }) {
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(title)} · TINNOX CMS</title>
${styles.map((href) => `<link rel="stylesheet" href="${href}">`).join('\n')}${head ? `\n${head}` : ''}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${body.trim()}
</body>
</html>
`;
}

/** Writes design-exploration/fable-5-2/<sector>/<file>. */
export function write(sector, file, html) {
  const dir = join(LANE, sector);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), html);
}
