// Government sector: Tarrowmere Regional Council ("The public register").
// Assembles design-exploration/fable-5-2/government/*.html. The pages are static and carry no
// script; this file only keeps the shell and the invented data the same on all nine.
//
//   node design-exploration/fable-5-2/_build/government.mjs
import { NAV, SETTINGS, doc, esc, icon, num, write } from './lib.mjs';

const SECTOR = 'government';
const ORG = 'Tarrowmere Regional Council';
const ME = { name: 'Helen Marsh', role: 'Admin' };
const STAMP = 'As at 13 Jan 2027, 10:15 am AEDT';

// ---------- Small parts ----------

// Two of Lucide's names are aliases in this version of the package; the drawing is the same.
const ALIAS = { 'triangle-alert': 'triangle-exclamation-point', 'octagon-alert': 'octagon-exclamation-point' };
const ic = (name, size = 18) => icon(ALIAS[name] ?? name, { size, stroke: 2 });

/** The eight status words of the fact sheet: a shape, the words, then the colour. */
const STATUS = {
  in_sync: ['In sync', 'ok', 'circle-check'],
  standing_by: ['Standing by', 'neutral', 'circle-pause'],
  updating: ['Updating', 'info', 'refresh-cw'],
  not_reporting: ['Not reporting', 'warn', 'triangle-alert'],
  error: ['Error', 'danger', 'octagon-alert'],
  waiting: ['Waiting for player', 'warn', 'circle-dashed'],
  nothing_pushed: ['Nothing pushed', 'neutral', 'circle-minus'],
  not_paired: ['Not paired', 'neutral', 'circle'],
};
const PUSH = {
  up: ['Up to date', 'plain', 'check'],
  waiting: ['Changes waiting', 'warn', 'circle-dot'],
  not_pushed: ['Not pushed yet', 'neutral', 'circle-minus'],
  none: ['Nothing assigned', 'neutral', 'minus'],
  blocked: ['Blocked', 'danger', 'ban'],
};
const MEDIA = {
  ready: ['Ready', 'ok', 'circle-check'],
  processing: ['Processing', 'warn', 'refresh-cw'],
  failed: ['Failed', 'danger', 'octagon-alert'],
};
const RESULT = {
  ok: ['Succeeded', 'ok', 'check'],
  failed: ['Failed', 'danger', 'x'],
  refused: ['Refused', 'danger', 'ban'],
};
function mark(set, key, sub = '', { inline = false } = {}) {
  const [label, tone, shape] = set[key];
  return `<span class="st st--${tone}${inline ? ' st--inline' : ''}">${ic(shape, inline ? 16 : 18)}<span>${label}${sub ? `<span class="sub">${sub}</span>` : ''}</span></span>`;
}
const st = (key, sub) => mark(STATUS, key, sub);
const tag = (name, colour) => `<span class="tag tag--${colour}">${esc(name)}</span>`;
/** The first tag and "+N", as the portal's tag cells do. */
const tags = (list) => (list.length ? `${tag(...list[0])}${list.length > 1 ? `<span class="more" title="${list.slice(1).map((t) => t[0]).join(', ')}">+${list.length - 1}</span>` : ''}` : '');
const person = (name, role) => `${esc(name)}<span class="sub">${role}</span>`;
const t = (text) => `<span class="nowrap">${text}</span>`;
/** A date or time in a column: a single-digit day or hour is led by a figure space, so the
 * figures of one row stand under those of the next. */
const when = (text) => t(text.replace(/(^|, )(\d)(?=[ :])/g, '$1<span class="fs">\u2007</span>$2'));
/** A date with a time, in a list: two parts, each set to the right, so in a column the days
 * stand under the days and the colons under the colons. No comma, no padding. */
const dated = (text) => {
  const [date, time] = text.split(', ');
  return `<span class="dt"><span>${date}</span> <span>${time}</span></span>`;
};
/** A screen's name breaks after its place ("Central Library,") and nowhere else. */
const placed = (name) => {
  const at = name.indexOf(', ');
  return at < 0 ? name : `${name.slice(0, at + 1)} <span class="nowrap">${name.slice(at + 2)}</span>`;
};

/** A picture from art/, drawn as a small still. `shape` is land, portrait or led. */
function thumb(art, shape = 'land', fallback = 'globe') {
  if (!art) return `<span class="thumb">${ic(fallback, 20)}</span>`;
  const [w, h] = shape === 'portrait' ? [270, 480] : shape === 'led' ? [768, 192] : [480, 270];
  return `<span class="thumb${shape === 'land' ? '' : ` thumb--${shape}`}"><img src="art/${art}.svg" alt="" width="${w}" height="${h}"></span>`;
}

/**
 * A register table. With `recs`, narrow screens get the same rows as stacked records instead
 * (a title line, then label and value), so nothing is squeezed. A row is { cells, cls } or
 * { datehead }. `title` is the column that heads a record. A column with `drop` leaves on a
 * narrower window ('lg' under 1360 px, 'md' under 1200 px) before anything is squeezed.
 */
function table({ caption, cols, rows, recs = false, tight = false, title = cols.findIndex((c) => c.name) }) {
  const th = (c) => {
    const klass = [c.num ? 'num' : '', c.w ? 'w' : '', c.drop ? `drop-${c.drop}` : ''].filter(Boolean).join(' ');
    const sort = c.sort ? ` aria-sort="${c.sort === 'asc' ? 'ascending' : 'descending'}"` : '';
    const text = c.check ? '<span class="vh">Select</span>' : c.sort ? `<button type="button" class="sortbtn">${c.h}${ic(c.sort === 'asc' ? 'arrow-up' : 'arrow-down', 14)}</button>` : c.h;
    return `<th scope="col"${klass ? ` class="${klass}"` : ''}${c.w ? ` style="--w:${c.w}"` : ''}${sort}>${text}</th>`;
  };
  const cell = (c, html) => {
    if (c.name) return `<th scope="row" class="name">${html}</th>`;
    const klass = [c.num ? 'num' : '', c.check ? 'check-cell' : '', c.drop ? `drop-${c.drop}` : ''].filter(Boolean).join(' ');
    return `<td${klass ? ` class="${klass}"` : ''}>${html}</td>`;
  };
  // A dated group is a tbody of its own under a line that gives the date. Each row of such a
  // table also carries its date as hidden text, so no row depends on the line above it.
  const groups = [];
  for (const r of rows) {
    if (r.datehead || !groups.length) groups.push([]);
    groups.at(-1).push(
      r.datehead
        ? `<tr class="datehead"><td colspan="${cols.length}">${r.datehead}</td></tr>`
        : `<tr${r.cls ? ` class="${r.cls}"` : ''}>${r.cells.map((html, i) => cell(cols[i], html)).join('')}</tr>`,
    );
  }
  const body = groups.map((g) => `<tbody>\n${g.join('\n')}\n</tbody>`).join('\n');
  const out = `<table class="reg${recs ? ' has-recs' : ''}${tight ? ' reg--tight' : ''}"><caption class="vh">${caption}</caption><thead><tr>${cols.map(th).join('')}</tr></thead>\n${body}</table>`;
  // Without records, a narrow screen scrolls the table inside its own box, never the page.
  if (!recs) return `<div class="scroll">${out}</div>`;
  const head = title < 0 ? 0 : title;
  const list = rows
    .map((r) =>
      r.datehead
        ? `<li class="recs__date">${r.datehead}</li>`
        : `<li><p class="recs__title">${r.cells[head]}</p><dl>${r.cells.map((html, i) => (i === head || cols[i].check ? '' : `<div><dt>${cols[i].h}</dt><dd>${html}</dd></div>`)).join('')}</dl></li>`,
    )
    .join('\n');
  return `${out}\n<ul class="recs">\n${list}\n</ul>`;
}
const select = (id, label, value) =>
  `<div class="field"><label for="${id}">${label}</label><span class="selectwrap"><select class="select" id="${id}" name="${id}"><option>${value}</option></select>${ic('chevron-down')}</span></div>`;
const search = (id, label) => `<div class="field field--search"><label for="${id}">${label}</label><input class="input" id="${id}" name="${id}" type="search" autocomplete="off"></div>`;
const viewToggle = () =>
  `<div class="field"><span class="field__label" id="view-label">View</span><span class="seg" role="group" aria-labelledby="view-label"><button type="button" aria-pressed="true">List</button><button type="button" aria-pressed="false">Grid</button></span></div>`;
const checkbox = (name) => `<input class="check" type="checkbox" aria-label="Select ${esc(name)}">`;
function pager(from, to, of, what) {
  return `<div class="pager"><p>Showing ${from} to ${to} of ${of} ${what}</p><div class="pager__nav"><label>Rows per page<span class="selectwrap"><select class="select" name="per-page"><option>10</option></select>${ic('chevron-down')}</span></label><a role="link" aria-disabled="true">Previous</a><a href="#">Next</a></div></div>`;
}

// ---------- Shell ----------

/** How many of each thing the organisation holds: the navigation reads as the register's index. */
const HOLDS = { media: 64, apps: 9, playlists: 15, layouts: 5, schedules: 4, screens: 38, 'media-all': 64, 'media-images': 41, 'media-videos': 9, 'media-documents': 8, 'media-web': 6 };
function navList(current, { menu = false } = {}) {
  const n = (id, what) => (id in HOLDS ? ` <span class="side__n">${HOLDS[id]}<span class="vh"> ${what}</span></span>` : '');
  const item = (it) => {
    const open = it.id === 'media' && current === 'media' && !menu;
    const kids = open
      ? `\n<ul>${it.children.map((c) => `<li><a href="${c.href}"${c.id === 'media-all' ? ' aria-current="page"' : ''}>${c.label}${c.planned ? ' <span class="planned">Planned</span>' : n(c.id, 'files')}</a></li>`).join('')}</ul>`
      : '';
    const state = open ? ' class="is-open"' : it.id === current ? ' aria-current="page"' : '';
    return `<li><a href="${it.href}"${state}>${it.label}${open ? '' : n(it.id, it.id === 'media' ? 'files' : '')}</a>${kids}</li>`;
  };
  return `<ul>${NAV.map(item).join('\n')}</ul>`;
}

function masthead(current) {
  if (current === 'sign-in') {
    return `<header class="mast"><div class="mast__in"><span class="mast__wm">TINNOX<span class="vh"> CMS</span></span></div></header>`;
  }
  return `<header class="mast"><div class="mast__in">
<a class="mast__wm" href="dashboard.html" aria-label="TINNOX CMS">TINNOX</a>
<p class="mast__org">${ORG}</p>
<div class="mast__acct"><span class="mast__who"><span class="vh">Signed in: </span><b>${ME.name}</b> <span class="mast__role">· ${ME.role}</span></span><a href="#">Users</a><a href="#">Audit log</a><a href="sign-in.html">Sign out</a></div>
<details class="mast__menu"><summary>Menu</summary><nav class="mast__menunav" aria-label="Sections, menu">${navList(current, { menu: true })}<p class="mast__menuwho">${ME.name} · ${ME.role} · <a href="sign-in.html">Sign out</a></p></nav></details>
<p class="mast__orgline">${ORG}</p>
</div></header>`;
}

/** The emergency line, on every page: where a live message's banner would be. */
const eband = () => `<aside class="eband" aria-label="Emergency messages"><div class="eband__in">
<p class="eband__state">${ic('circle')}No emergency message is showing.</p>
<p class="eband__detail">The last one ended on Sat 9 Jan 2027 at 8:00 pm AEDT.</p>
<button type="button" class="btn btn--danger btn--sm eband__act">Send emergency message</button>
</div></aside>`;

const pushButton = () => `<button type="button" class="btn btn--primary">Push to screens <span class="btn__count" aria-hidden="true">3</span><span class="vh">, 3 screens have changes waiting</span></button>`;

function shell({ id, title, lead, acts = pushButton(), body }) {
  return doc({
    title,
    body: `
<a class="skip" href="#main">Skip to main content</a>
${masthead(id)}
${eband()}
<div class="frame">
<nav class="side" aria-label="Sections">
${navList(id)}
<ul class="side__foot"><li><a href="${SETTINGS.href}">${SETTINGS.label}</a></li></ul>
</nav>
<main id="main">
<div class="ph">
<div>
<h1>${title}</h1>
<p class="lead">${lead}</p>
</div>
<div class="ph__acts">${acts}</div>
</div>
${body}
<footer class="foot"><p>TINNOX CMS · ${ORG}</p><p>Signed in as ${ME.name}, ${ME.role}. Changes made in this portal are recorded in the audit log.</p></footer>
</main>
</div>`,
  });
}

// ---------- Data ----------

const SITES = ['Civic Centre', 'Customer Service Centre', 'Central Library', 'Northside Library', 'Aquatic and Leisure Centre', 'Works Depot', 'Visitor Information Centre', 'Eastbank Community Hall'];
const T = { pub: ['Public area', 'teal'], staff: ['Staff area', 'slate'], lib: ['Library', 'violet'], lei: ['Leisure', 'sky'], dep: ['Depot', 'amber'], led: ['LED', 'pink'] };
const L = '1920 × 1080', P = '1080 × 1920';
// name, site index, status, last report, content kind, content name, push state, canvas, tags
const SCREENS = [
  ['Aquatic Centre, café', 4, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Aquatic Centre, timetable', 'up', L, ['pub', 'lei']],
  ['Aquatic Centre, crèche', 4, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Aquatic Centre, timetable', 'up', L, ['pub', 'lei']],
  ['Aquatic Centre, gym', 4, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Aquatic Centre, timetable', 'up', L, ['pub', 'lei']],
  ['Aquatic Centre, pool deck', 4, 'in_sync', 'Last report 1 minute ago', 'Layout', 'Pool timetable, portrait', 'up', P, ['pub', 'lei']],
  ['Aquatic Centre, program pool', 4, 'error', 'Last report 12 minutes ago', 'Schedule', 'Aquatic Centre, daily program', 'up', L, ['pub', 'lei']],
  ['Aquatic Centre, reception', 4, 'in_sync', 'Last report 1 minute ago', 'Schedule', 'Aquatic Centre, daily program', 'up', L, ['pub', 'lei']],
  ['Central Library, children’s area', 2, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Library, children’s area', 'up', L, ['pub', 'lib']],
  ['Central Library, entry', 2, 'in_sync', 'Last report 1 minute ago', 'Schedule', 'Libraries, opening and closing', 'up', L, ['pub', 'lib']],
  ['Central Library, local history', 2, 'not_paired', 'No report received', null, null, 'none', L, ['lib']],
  ['Central Library, meeting rooms', 2, 'in_sync', 'Last report 3 minutes ago', 'Layout', 'Library notices with clock band', 'up', L, ['pub', 'lib']],
  ['Central Library, returns', 2, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Library notices, all branches', 'up', P, ['pub', 'lib']],
  ['Central Library, study level 1', 2, 'in_sync', 'Last report 2 minutes ago', 'Layout', 'Library notices with clock band', 'up', L, ['pub', 'lib']],
  ['Civic Centre, forecourt LED', 0, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Forecourt LED notices', 'up', '1536 × 384', ['led', 'pub']],
  ['Civic Centre, foyer', 0, 'in_sync', 'Last report 1 minute ago', 'Schedule', 'Civic Centre foyer hours', 'up', L, ['pub']],
  ['Civic Centre, lift lobby level 1', 0, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Civic Centre directory', 'up', P, ['pub']],
  ['Civic Centre, lift lobby level 2', 0, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Civic Centre directory', 'up', P, ['pub']],
  ['Civic Centre, service queue', 0, 'in_sync', 'Last report 1 minute ago', 'Layout', 'Notices with service ticker', 'waiting', L, ['pub']],
  ['Civic Centre, staff entry', 0, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Staff notices', 'up', L, ['staff']],
  ['Civic Centre, staff kitchen', 0, 'in_sync', 'Last report 4 minutes ago', 'Playlist', 'Staff notices', 'up', L, ['staff']],
  ['Council Chamber, foyer', 0, 'in_sync', 'Last report 1 minute ago', 'Schedule', 'Chamber, meeting nights', 'waiting', L, ['pub']],
  ['Council Chamber, public gallery', 0, 'standing_by', 'Last report 1 minute ago', 'Schedule', 'Chamber, meeting nights', 'up', L, ['pub']],
  ['Customer Service, counters', 1, 'in_sync', 'Last report 1 minute ago', 'Layout', 'Notices with service ticker', 'waiting', L, ['pub']],
  ['Customer Service, entry', 1, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Rates and payments', 'up', P, ['pub']],
  ['Customer Service, payments wall', 1, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Rates and payments', 'up', L, ['pub']],
  ['Customer Service, waiting area', 1, 'updating', 'Last report 1 minute ago', 'Layout', 'Notices with service ticker', 'up', L, ['pub']],
  ['Eastbank Hall, foyer', 7, 'in_sync', 'Last report 3 minutes ago', 'Playlist', 'Community hall bookings', 'up', L, ['pub']],
  ['Eastbank Hall, kitchen', 7, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Community hall bookings', 'up', P, ['pub']],
  ['Eastbank Hall, main hall', 7, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Community hall bookings', 'up', L, ['pub']],
  ['Northside Library, entry', 3, 'in_sync', 'Last report 1 minute ago', 'Schedule', 'Libraries, opening and closing', 'up', L, ['pub', 'lib']],
  ['Northside Library, noticeboard', 3, 'nothing_pushed', 'Last report 3 minutes ago', 'Playlist', 'Library notices, all branches', 'not_pushed', P, ['pub', 'lib']],
  ['Northside Library, reading room', 3, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Library notices, all branches', 'up', L, ['pub', 'lib']],
  ['Visitor Centre, counter', 6, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Visitor information, what’s on', 'up', L, ['pub']],
  ['Visitor Centre, what’s on wall', 6, 'in_sync', 'Last report 2 minutes ago', 'Playlist', 'Visitor information, what’s on', 'up', L, ['pub']],
  ['Visitor Centre, window', 6, 'in_sync', 'Last report 1 minute ago', 'Playlist', 'Visitor information, what’s on', 'up', P, ['pub']],
  ['Works Depot, gatehouse', 5, 'standing_by', 'Last report 2 minutes ago', 'Playlist', 'Works Depot, safety and rosters', 'up', L, ['staff', 'dep']],
  ['Works Depot, lunchroom', 5, 'not_reporting', 'Last report 5 days ago', 'Playlist', 'Works Depot, safety and rosters', 'up', L, ['staff', 'dep']],
  ['Works Depot, muster room', 5, 'in_sync', 'Last report 1 minute ago', 'Layout', 'Depot roster with safety band', 'up', L, ['staff', 'dep']],
  ['Works Depot, store', 5, 'in_sync', 'Last report 3 minutes ago', 'Playlist', 'Works Depot, safety and rosters', 'up', L, ['staff', 'dep']],
].map(([name, site, status, report, kind, content, push, canvas, tagKeys]) => ({ name, site: SITES[site], status, report, kind, content, push, canvas, tags: tagKeys.map((k) => T[k]) }));

const count = (...keys) => SCREENS.filter((s) => keys.includes(s.status)).length;
const TOTAL = SCREENS.length;
const COUNTS = {
  in_sync: count('in_sync', 'standing_by'),
  pending: count('updating', 'waiting', 'nothing_pushed'),
  attention: count('error', 'not_reporting'),
  not_paired: count('not_paired'),
};
const WAITING = SCREENS.filter((s) => s.push === 'waiting').length;
if (TOTAL !== 38 || COUNTS.in_sync !== 33 || COUNTS.pending !== 2 || COUNTS.attention !== 2 || COUNTS.not_paired !== 1 || WAITING !== 3) {
  throw new Error(`the screen data no longer adds up: ${TOTAL} ${JSON.stringify(COUNTS)} ${WAITING}`);
}

// ---------- Sign-in ----------

function signIn() {
  return doc({
    title: 'Sign in',
    bodyClass: 'signin-page',
    body: `
<a class="skip" href="#main">Skip to main content</a>
${masthead('sign-in')}
<main id="main" class="signin">
<div>
<h1>Sign in to TINNOX CMS</h1>
<p class="lead">Sign-in happens at your organisation’s identity provider. You need your password and a one-time code from your authenticator app.</p>
<div class="signin__acts"><a class="btn btn--primary" href="dashboard.html">Sign in</a><a href="#">Trouble signing in?</a></div>
</div>
<aside aria-labelledby="need">
<h2 id="need">What you need</h2>
<dl class="rec" style="--label:140px">
<div><dt>Password</dt><dd>The one you use with your organisation’s identity provider. This page never asks for it.</dd></div>
<div><dt>One-time code</dt><dd>From the authenticator app on your phone.</dd></div>
<div><dt>A role</dt><dd>Owner, Admin, Editor or Viewer, set by an Owner or an Admin of your organisation.</dd></div>
</dl>
</aside>
</main>
<footer class="signin-foot"><div class="signin-foot__in"><p>TINNOX CMS</p><p>Every attempt to sign in, whatever its result, is recorded in the audit log.</p></div></footer>`,
  });
}

// ---------- Dashboard ----------

function dashboard() {
  const fig = (label, shape, tone, n, hint) => `<div class="fig"><dt><span class="st st--${tone}">${ic(shape, 20)}<span>${label}</span></span></dt><dd><span class="fig__n">${n}</span><span class="fig__hint">${hint}</span></dd></div>`;
  const change = (screen, what, who, role, at) => ({ cells: [`<a href="screens.html">${screen}</a><span class="sub">${what}</span>`, person(who, role), when(at)] });
  const changes = table({
    caption: 'Screens with changes waiting to be pushed',
    recs: true,
    cols: [{ h: 'Screen and what changed', name: true }, { h: 'Changed by', w: '148px' }, { h: 'When', w: '84px' }],
    rows: [
      change('Civic Centre, service queue', 'Playlist “Service notices” updated', 'Daniel Okoye', 'Admin', '10:02 am'),
      change('Customer Service, counters', 'Playlist “Service notices” updated', 'Daniel Okoye', 'Admin', '10:02 am'),
      change('Council Chamber, foyer', 'Schedule “Chamber, meeting nights” updated', 'Anh Pham', 'Admin', '9:41 am'),
    ],
  });
  const attention = table({
    caption: 'Screens that need attention',
    recs: true,
    cols: [{ h: 'Screen', name: true }, { h: 'Status', w: '200px' }, { h: 'Last report', w: '300px' }, { h: 'Site', w: '252px' }],
    rows: [
      { cells: ['<a href="screens.html">Aquatic Centre, program pool</a>', st('error'), `12 minutes ago<span class="sub">13 Jan 2027, 10:03 am AEDT</span>`, 'Aquatic and Leisure Centre'] },
      { cells: ['<a href="screens.html">Works Depot, lunchroom</a>', st('not_reporting'), `5 days ago<span class="sub">8 Jan 2027, 3:42 pm AEDT</span>`, 'Works Depot'] },
    ],
  });
  const ev = (date, at, action, result, who, role, object) => ({ cells: [`<span class="vh">${date}, </span>${when(at)}`, action, mark(RESULT, result), person(who, role), object] });
  const [D13, D12] = ['13 Jan 2027', '12 Jan 2027'];
  const activity = table({
    caption: 'Recent activity, from the audit log',
    recs: true,
    title: 1,
    cols: [{ h: 'Time', w: '124px' }, { h: 'Action', w: '268px' }, { h: 'Result', w: '136px' }, { h: 'Person', w: '176px' }, { h: 'Object' }],
    rows: [
      { datehead: 'Today, Wed 13 Jan 2027' },
      ev(D13, '10:02:41 am', 'Playlist updated', 'ok', 'Daniel Okoye', 'Admin', '<a href="playlists.html">Service notices</a>'),
      ev(D13, '9:58:12 am', 'Media added', 'ok', 'Priya Deshmukh', 'Editor', '<a href="media.html">Bin day changes, Australia Day week.png</a>'),
      ev(D13, '9:41:30 am', 'Schedule updated', 'ok', 'Anh Pham', 'Admin', '<a href="schedules.html">Chamber, meeting nights</a>'),
      ev(D13, '9:31:55 am', 'Person signed in', 'ok', 'Helen Marsh', 'Admin', 'Helen Marsh'),
      ev(D13, '9:20:16 am', 'Media upload', 'failed', 'Bronwyn Avery', 'Editor', '<a href="media.html">Pool safety briefing.mov</a>'),
      ev(D13, '9:05:02 am', 'Pairing code entered', 'refused', 'Owen Phelps', 'Editor', '<a href="screens.html">Northside Library, noticeboard</a>'),
      { datehead: 'Tue 12 Jan 2027' },
      ev(D12, '4:47:19 pm', 'Pushed to screens', 'ok', 'Daniel Okoye', 'Admin', '12 screens'),
      ev(D12, '4:30:44 pm', 'Role changed, Viewer to Editor', 'ok', 'Susan Trevally', 'Owner', 'Nicola Brand'),
    ],
  });
  const roles = table({
    caption: 'People by role',
    recs: true,
    cols: [{ h: 'Role', name: true, w: '104px' }, { h: 'People', num: true, w: '64px' }, { h: 'What the role may do' }],
    rows: [
      { cells: ['Owner', '2', 'Holds the account. The only role that can make someone an Admin or an Owner.'] },
      { cells: ['Admin', '3', 'Adds and removes Editors and Viewers and reads the full audit log, as well as everything an Editor does.'] },
      { cells: ['Editor', '9', 'Runs content and screens: adds media, builds playlists, schedules and layouts, pushes them, and sets up screens.'] },
      { cells: ['Viewer', '6', 'Sees every screen, all content and each reported status. Changes nothing.'] },
    ],
  });
  const body = `
<section class="sec" aria-labelledby="s-status" style="--sec-gap:28px">
<div class="sec__head"><h2 id="s-status">Screen status <span class="sec__count">as at 10:15 am AEDT, Wed 13 Jan 2027</span></h2><span class="sec__links"><button type="button" class="linkbtn">Refresh</button><a href="screens.html">All ${TOTAL} screens</a></span></div>
<dl class="figs">
${fig('In sync', 'circle-check', 'ok', COUNTS.in_sync, 'In sync or standing by')}
${fig('Updating or waiting', 'refresh-cw', 'info', COUNTS.pending, 'Updating, waiting for player or nothing pushed')}
${fig('Needs attention', 'triangle-alert', 'danger', COUNTS.attention, 'Error or not reporting')}
${fig('Not paired', 'circle', 'neutral', COUNTS.not_paired, 'No player paired yet')}
</dl>
</section>

<div class="cols">
<section class="sec" aria-labelledby="s-changes">
<div class="sec__head"><h2 id="s-changes">Changes waiting to be pushed <span class="sec__count">${WAITING} screens</span></h2></div>
${changes}
<p class="note note--below">Nothing changes on a screen until someone presses Push to screens. Editing or assigning only prepares the change.</p>
</section>
<section class="sec" aria-labelledby="s-emergency">
<div class="sec__head"><h2 id="s-emergency">Emergency messages</h2><a class="nowrap" href="#">All messages</a></div>
<h3 class="sublabel">The last message, as sent</h3>
<div class="emsg"><p class="emsg__sev">${ic('triangle-alert', 16)}Warning</p><p class="emsg__h">Extreme heat today</p><p class="emsg__t">Libraries and the Aquatic and Leisure Centre are open as cool spaces until 8 pm.</p></div>
<dl class="rec rec--sm" style="--label:84px">
<div><dt>Sent</dt><dd>Sat 9 Jan 2027, 11:20 am AEDT, by Helen Marsh, Admin</dd></div>
<div><dt>Ended</dt><dd>Sat 9 Jan 2027, 8:00 pm AEDT</dd></div>
<div><dt>Shown on</dt><dd>All screens. 36 of 38 players reported showing it.<span class="sub">No report from Works Depot, lunchroom (not reporting) or Central Library, local history (not paired).</span></dd></div>
</dl>
</section>
</div>

<section class="sec" aria-labelledby="s-attention" style="--sec-gap:44px">
<div class="sec__head"><h2 id="s-attention">Needs attention <span class="sec__count">${COUNTS.attention} screens</span></h2><a href="screens.html">Review screens</a></div>
${attention}
<p class="note note--below">An e-mail alert goes to 4 addresses when a screen stops reporting. A status is what the player software last reported, not proof of what a panel shows.</p>
</section>

<section class="sec" aria-labelledby="s-activity">
<div class="sec__head"><h2 id="s-activity">Recent activity</h2><a href="#">Open the audit log</a></div>
<p class="note">The last 8 events in this organisation, newest first. Records cannot be edited or deleted through the application.</p>
${activity}
</section>

<div class="cols">
<section class="sec" aria-labelledby="s-people">
<div class="sec__head"><h2 id="s-people">People and roles <span class="sec__count">20 people</span></h2><a href="#">Manage users</a></div>
${roles}
</section>
<section class="sec" aria-labelledby="s-library">
<div class="sec__head"><h2 id="s-library">Library</h2><a href="media.html">All media</a></div>
<dl class="rec rec--sm rec--flush" style="--label:132px">
<div><dt>Media files</dt><dd>64<span class="sub">1 processing, 1 failed</span></dd></div>
<div><dt>Playlists</dt><dd>15</dd></div>
<div><dt>Storage</dt><dd>1.9 GB of 20 GB used</dd></div>
<div><dt>Screen licences</dt><dd>38 of 50 in use</dd></div>
</dl>
</section>
</div>`;
  return shell({
    id: 'dashboard',
    title: 'Dashboard',
    lead: `${TOTAL} screens, as each player last reported.`,
    body,
  });
}

// ---------- Media ----------

function media() {
  const MT = { notice: ['Public notice', 'teal'], staff: ['Staff only', 'slate'], season: ['Seasonal', 'amber'], meet: ['Council meetings', 'green'], emerg: ['Emergency', 'red'], lei: ['Leisure', 'sky'] };
  const row = (art, shape, name, sub, kind, details, size, tagKeys, modified, state) => ({
    cells: [
      checkbox(name),
      `<span class="namecell">${thumb(art, shape, kind === 'Video' ? 'film' : 'globe')}<span><a href="#">${esc(name)}</a>${sub ? `<span class="sub">${sub}</span>` : ''}</span></span>`,
      kind,
      Array.isArray(details) ? `${t(details[0])}<span class="sub">${details[1]}</span>` : t(details),
      t(size),
      tags(tagKeys.map((k) => MT[k])),
      dated(modified),
      mark(MEDIA, state),
    ],
  });
  const rows = [
    row('waste-collection', 'land', 'Bin day changes, Australia Day week.png', '', 'Image', '1920 × 1080 px', '388 KB', ['notice'], '13 Jan, 9:58 am', 'ready'),
    row(null, 'land', 'Pool safety briefing.mov', 'The video codec is not supported. Re\u2011encode it as H.264 in MP4.', 'Video', '–', '96.4 MB', ['staff'], '13 Jan, 9:20 am', 'failed'),
    row('summer-in-tarrowmere', 'land', 'Summer in Tarrowmere 2027.mp4', '', 'Video', ['1920 × 1080 px', '0:45'], '38.2 MB', ['season'], '12 Jan, 4:12 pm', 'processing'),
    row('agenda-document', 'land', 'Council meeting agenda, 19 Jan 2027.pdf', '', 'Document', '14 pages', '2.1 MB', ['meet'], '12 Jan, 2:30 pm', 'ready'),
    row('council-meeting', 'land', 'Ordinary Council Meeting, 19 Jan.png', '', 'Image', '1920 × 1080 px', '301 KB', ['meet'], '12 Jan, 2:26 pm', 'ready'),
    row('heat-keep-cool', 'land', 'Hot weather, keep cool.png', '', 'Image', '1920 × 1080 px', '412 KB', ['emerg', 'season'], '9 Jan, 10:48 am', 'ready'),
    row('road-works', 'land', 'Road works, Harbour Street.png', '', 'Image', '1920 × 1080 px', '356 KB', ['notice'], '8 Jan, 3:05 pm', 'ready'),
    row('pool-lanes', 'portrait', 'Lap lanes today.png', '', 'Image', '1080 × 1920 px', '274 KB', ['lei'], '8 Jan, 6:02 am', 'ready'),
    row(null, 'land', 'Road closures list', 'tarrowmere.nsw.gov.au/roads/closures', 'Web page', '–', '–', ['notice'], '7 Jan, 11:40 am', 'ready'),
    row('rates-instalment', 'land', 'Third rates instalment due.png', '', 'Image', '1920 × 1080 px', '298 KB', ['notice'], '6 Jan, 9:15 am', 'ready'),
  ];
  const folders = [['All', 64, true], ['Notices', 18], ['Libraries', 12], ['Leisure', 9], ['Waste and roads', 11], ['Emergency information', 6], ['Council meetings', 8]];
  const body = `
<div class="filters">
${search('q', 'Search media')}
${select('status', 'Status', 'Any status')}
${select('tag', 'Tag', 'Any tag')}
<div class="filters__end">${viewToggle()}<button type="button" class="btn">New folder</button><button type="button" class="btn btn--primary">Add media</button></div>
</div>
<div class="tabrow"><nav aria-label="Folders"><ul class="tabs">${folders.map(([n, c, on]) => `<li><a href="media.html"${on ? ' aria-current="true"' : ''}>${n} <span class="n">${c}</span></a></li>`).join('')}</ul></nav></div>
${table({
  caption: 'Media files, newest first',
  tight: true,
  cols: [{ check: true, w: '34px' }, { h: 'Name', name: true }, { h: 'Kind', w: '84px' }, { h: 'Details', w: '128px', drop: 'lg' }, { h: 'Size', num: true, w: '74px', drop: 'lg' }, { h: 'Tags', w: '148px', drop: 'md' }, { h: 'Modified', w: '142px', sort: 'desc' }, { h: 'Status', w: '102px' }],
  rows,
})}
${pager(1, 10, 64, 'files')}`;
  return shell({ id: 'media', title: 'All media', lead: '64 files. 1.9 GB of 20 GB used.', body });
}

// ---------- Apps ----------

function apps() {
  const room = (x, y, w, h, name, more = '', cls = '') => `<span class="plan__room${cls ? ` ${cls}` : ''}" style="--x:${x}%;--y:${y}%;--pw:${w}%;--ph:${h}%"><b>${name}</b>${more}</span>`;
  const plan = `<figure class="plan">
<div class="plan__map" role="img" aria-label="Civic Centre, ground floor: a route from the entry to the customer service counters. The lift is marked closed.">
<svg class="plan__route" viewBox="0 0 376 208" preserveAspectRatio="none" aria-hidden="true"><path d="M48 178 V112 H86 V84"/></svg>
${room(0, 0, 42, 40, 'Customer service', 'Counters 1 to 6')}
${room(42, 0, 29, 40, 'Payments')}
${room(71, 0, 29, 40, 'Meeting room')}
${room(58, 62, 17, 27, 'Stairs')}
${room(79, 62, 17, 27, 'Lift', 'Closed', 'plan__room--closed')}
<span class="plan__dot plan__dot--dest" style="--x:22.9%;--y:40%"></span>
<span class="plan__dot" style="--x:12.8%;--y:86%"></span>
<span class="plan__here" style="--x:17%;--y:86%">You are here: entry</span>
</div>
<figcaption>Civic Centre, ground floor. A drawing of the map a visitor sees.</figcaption>
</figure>`;
  const row = (name, type, used, updated) => ({ cells: [`<a href="#">${name}</a>`, type, used, dated(updated)] });
  const body = `
<section class="entry" aria-labelledby="wf">
<div>
<h2 id="wf">Wayfinding</h2>
<p>Indoor and outdoor maps that visitors open on their phone from a printed code, and on a touch screen: search for a place, then follow the route.</p>
<dl class="rec" style="--label:116px">
<div><dt>Maps</dt><dd>Civic Centre (3 levels) and Central Library (2 levels)</dd></div>
<div><dt>Closures</dt><dd>${mark({ c: ['1 in force', 'warn', 'triangle-alert'] }, 'c', 'Lift, Civic Centre. Entered by Owen Phelps, Editor, on 12 Jan 2027 at 3:10 pm.')}</dd></div>
</dl>
<div class="entry__acts"><a class="btn" href="#">Open maps</a></div>
</div>
${plan}
</section>
<div class="filters">
${search('q', 'Search apps')}
${select('type', 'Type', 'All types')}
<div class="filters__end"><button type="button" class="btn btn--primary">Create app</button></div>
</div>
<div class="listblock">
${table({
  caption: 'Apps',
  cols: [{ h: 'Name', name: true, sort: 'asc' }, { h: 'Type', w: '200px' }, { h: 'Used in', w: '200px' }, { h: 'Updated', w: '160px' }],
  rows: [
    row('Civic Centre clock', 'Clock', '3 playlists', '4 Jan, 8:40 am'),
    row('Civic Centre directory', 'Directory', '1 playlist', '11 Jan, 2:15 pm'),
    row('Counter closed notice', 'Text', 'Not used', '18 Dec, 4:05 pm'),
    row('Have your say, QR code', 'QR code', '2 playlists', '6 Jan, 10:22 am'),
    row('Library events, QR code', 'QR code', '1 playlist', '5 Jan, 9:30 am'),
    row('Rates instalment countdown', 'Countdown', '1 playlist', '6 Jan, 9:18 am'),
    row('Service notices ticker', 'Ticker', '1 playlist', '13 Jan, 10:02 am'),
    row('Today’s date, foyer', 'Date', '2 playlists', '4 Jan, 8:42 am'),
    row('Works Depot roster notice', 'Text', '1 playlist', '11 Jan, 6:55 am'),
  ],
})}
</div>`;
  return shell({ id: 'apps', title: 'Apps', lead: '9 apps, and wayfinding.', body });
}

// ---------- Playlists ----------

function playlists() {
  const row = (name, desc, items, length, screens, modified, open) => ({
    cls: open ? 'is-open' : '',
    cells: [`<a href="#"${open ? ' aria-current="true"' : ''}>${name}</a><span class="sub">${desc}</span>`, items, length, screens, dated(modified)],
  });
  const item = (art, name, kind, secs) => `<li>${thumb(art)}<span><span class="seq__name">${name}</span><span class="sub">${kind}</span></span><span class="seq__secs">${secs}</span></li>`;
  const body = `
<div class="filters" style="--gap:12px">
${search('q', 'Search playlists')}
<div class="filters__end">${viewToggle()}<button type="button" class="btn btn--primary">New playlist</button></div>
</div>
<div class="split" style="--open-w:432px;--gap:12px">
<div>
${table({
  caption: 'Playlists, newest first',
  cols: [{ h: 'Name and description', name: true }, { h: 'Items', num: true, w: '60px' }, { h: 'Length', num: true, w: '72px' }, { h: 'Screens', num: true, w: '80px' }, { h: 'Modified', w: '128px', sort: 'desc' }],
  rows: [
    row('Service notices', 'Counters, queue and waiting areas', 6, '1:20', 3, '13 Jan, 10:02 am'),
    row('Civic Centre foyer, weekdays', 'The foyer loop outside events', 8, '2:10', 1, '12 Jan, 2:31 pm', true),
    row('Council meeting nights', 'Agenda, gallery rules and order of business', 4, '0:50', 2, '12 Jan, 2:28 pm'),
    row('Works Depot, safety and rosters', 'Staff area. Take 5 and the week’s roster', 5, '1:10', 3, '11 Jan, 6:55 am'),
    row('Aquatic Centre, timetable', 'Lanes, swim school and gym classes', 7, '1:45', 3, '11 Jan, 6:10 am'),
    row('Hot weather and bushfire season', 'Ready to assign on days of extreme heat', 5, '1:15', 0, '9 Jan, 10:50 am'),
    row('Library notices, all branches', 'Hours, events and holds', 9, '2:30', 3, '8 Jan, 4:44 pm'),
    row('Rates and payments', 'Instalment dates and ways to pay', 3, '0:45', 2, '6 Jan, 9:20 am'),
    row('Visitor information, what’s on', 'This week’s events for visitors', 8, '2:20', 3, '5 Jan, 11:05 am'),
    row('Community hall bookings', 'Eastbank hall hire and house rules', 3, '0:45', 3, '4 Jan, 3:30 pm'),
  ],
})}
${pager(1, 10, 15, 'playlists')}
</div>
<section class="open" aria-labelledby="open-h">
<div class="open__top"><p class="open__kicker">Open playlist</p><p class="open__acts"><a href="#">Edit</a><button type="button" class="linkbtn">Duplicate</button><button type="button" class="linkbtn linkbtn--danger">Delete</button></p></div>
<h2 id="open-h">Civic Centre foyer, weekdays</h2>
<dl class="rec" style="--label:108px">
<div><dt>Loop</dt><dd>8 items, 2 min 10 s. Fade; shuffle is off.</dd></div>
<div><dt>Used by</dt><dd><a href="schedules.html">Civic Centre foyer hours</a><span class="sub">Schedule, 1 screen</span></dd></div>
<div><dt>Last change</dt><dd>Priya Deshmukh, Editor<span class="sub">12 Jan 2027, 2:31 pm AEDT</span></dd></div>
</dl>
<h3 class="sublabel">Sequence: the first 5 of 8 items, with seconds on screen</h3>
<ol class="seq">
${item('customer-service-hours', 'Customer service hours', 'Image', '15 s')}
${item('rates-instalment', 'Third rates instalment due', 'Image', '15 s')}
${item('council-meeting', 'Council meeting, 19 Jan', 'Image', '15 s')}
${item('have-your-say', 'Have your say', 'Image', '20 s')}
${item('waste-collection', 'Bin day changes', 'Image', '20 s')}
</ol>
</section>
</div>`;
  return shell({ id: 'playlists', title: 'Playlists', lead: '15 playlists.', body });
}

// ---------- Layouts ----------

function layouts() {
  // Each layout's zones as a small outline: the canvas, and its band filled in at its share.
  const row = (name, main, band, screens, updated, open, portrait = false) => ({
    cls: open ? 'is-open' : '',
    cells: [`<span class="namecell"><span class="zmini${portrait ? ' zmini--portrait' : ''}" style="--zb:${band}"><span></span></span><a href="#"${open ? ' aria-current="true"' : ''}>${name}</a></span>`, main, band, screens, dated(updated)],
  });
  const body = `
<div class="filters">
${search('q', 'Search layouts')}
<div class="filters__end"><button type="button" class="btn btn--primary">Create layout</button></div>
</div>
<div class="split" style="--open-w:432px">
<div>
${table({
  caption: 'Layouts',
  cols: [{ h: 'Name', name: true, sort: 'asc' }, { h: 'Main zone', w: '176px' }, { h: 'Band', num: true, w: '56px' }, { h: 'Screens', num: true, w: '76px' }, { h: 'Updated', w: '128px' }],
  rows: [
    row('Chamber agenda with clock', 'Council meeting nights', '10%', 0, '12 Jan, 2:40 pm'),
    row('Depot roster with safety band', 'Works Depot, safety and rosters', '15%', 1, '11 Jan, 7:02 am'),
    row('Library notices with clock band', 'Library notices, all branches', '10%', 2, '8 Jan, 4:50 pm'),
    row('Notices with service ticker', 'Service notices', '12%', 3, '6 Jan, 9:44 am', true),
    row('Pool timetable, portrait', 'Aquatic Centre, timetable', '20%', 1, '5 Jan, 6:20 am', false, true),
  ],
})}
<p class="note note--below">A layout has two to four zones, each playing a playlist. The main zone speaks for the screen: the screen reports its status from it.</p>
</div>
<section class="open" aria-labelledby="open-h">
<div class="open__top"><p class="open__kicker">Open layout, on a 1920 × 1080 px canvas</p><p class="open__acts"><a href="#">Edit</a><button type="button" class="linkbtn linkbtn--danger">Delete</button></p></div>
<h2 id="open-h">Notices with service ticker</h2>
<div class="canvas" role="img" aria-label="Two zones on a 1920 by 1080 canvas: the main zone fills the top 88 per cent, the band the bottom 12 per cent.">
<div class="zone" style="--x:0%;--y:0%;--zw:100%;--zh:88%"><img src="art/customer-service-hours.svg" alt="" width="480" height="270"><span class="zone__label">Main zone</span></div>
<div class="zone zone--band" style="--x:0%;--y:88%;--zw:100%;--zh:12%"><span class="zone__label">Band</span><span class="zone__ticker" style="--pad:64px">Council meeting Tue 19 Jan, 6 pm · Bin days change in Australia Day week</span></div>
</div>
<p class="note note--caption">The assigned content, drawn. Not a picture of a screen.</p>
<dl class="rec" style="--label:108px">
<div><dt>Main zone</dt><dd><a href="playlists.html">Service notices</a><span class="sub">Playlist, 6 items, 1:20. The top 88% of the canvas.</span></dd></div>
<div><dt>Band</dt><dd><a href="playlists.html">Service ticker</a><span class="sub">Playlist, 1 item, a ticker app. The bottom 12%.</span></dd></div>
<div><dt>Screens</dt><dd>3<span class="sub">Civic Centre, service queue; Customer Service, counters and waiting area</span></dd></div>
</dl>
</section>
</div>`;
  return shell({ id: 'layouts', title: 'Layouts', lead: '5 layouts.', body });
}

// ---------- Schedules ----------

function schedules() {
  const row = (name, def, updated, events, screens, open) => ({
    cls: open ? 'is-open' : '',
    cells: [`<a href="#"${open ? ' aria-current="true"' : ''}>${name}</a><span class="sub">Default: ${def}</span><span class="sub">Updated ${updated}</span>`, events, screens],
  });
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const ev = (from, to, name) => `<div class="ev" style="--from:${from};--to:${to}">${name}</div>`;
  const col = (i) =>
    i < 5
      ? ev(8.5, 10, 'Rates and payments') + ev(12, 14, 'Service notices') + (i === 1 ? ev(17, 21, 'Council meeting nights') : '')
      : i === 5
        ? ev(9, 12, 'Community hall bookings')
        : '';
  const hours = [8, 10, 12, 14, 16, 18, 20].map((h) => `<span style="--at:${h}">${h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`}</span>`).join('');
  const body = `
<div class="filters">
${search('q', 'Search schedules')}
<div class="filters__end"><button type="button" class="btn btn--primary">Create schedule</button></div>
</div>
<div class="split split--left" style="--open-w:400px">
<div>
${table({
  caption: 'Schedules',
  cols: [{ h: 'Name, default playlist, updated', name: true, sort: 'asc' }, { h: 'Events', num: true, w: '60px' }, { h: 'Screens', num: true, w: '72px' }],
  rows: [
    row('Aquatic Centre, daily program', 'Aquatic Centre, timetable', '5 Jan 2027, 6:12 am', 3, 2),
    row('Civic Centre foyer hours', 'Civic Centre foyer, weekdays', '12 Jan 2027, 2:33 pm', 4, 1, true),
    row('Chamber, meeting nights', 'Civic Centre directory', '13 Jan 2027, 9:41 am', 1, 2),
    row('Libraries, opening and closing', 'Library notices, all branches', '8 Jan 2027, 4:52 pm', 3, 2),
  ],
})}
<h2 class="sublabel sublabel--below">Weekly events of the open schedule</h2>
<ul class="plainlist plainlist--sm">
<li>Mon to Fri, 8:30 to 10:00 am: Rates and payments</li>
<li>Mon to Fri, 12:00 to 2:00 pm: Service notices</li>
<li>Tue, 5:00 to 9:00 pm: Council meeting nights</li>
<li>Sat, 9:00 am to 12:00 pm: Community hall bookings</li>
</ul>
</div>
<section class="open" aria-labelledby="open-h">
<div class="open__top"><p class="open__kicker">Open schedule: the week, in the time zone of the screen’s site (Australia/Sydney)</p><p class="open__acts"><a href="#">Edit</a><button type="button" class="linkbtn linkbtn--danger">Delete</button></p></div>
<h2 id="open-h">Civic Centre foyer hours</h2>
<div class="week" role="img" aria-label="The week of this schedule, 7 am to 10 pm. The weekly events are listed beside it.">
<div class="week__day"></div>${days.map((d) => `<div class="week__day">${d}</div>`).join('')}
<div class="week__hours">${hours}</div>${days.map((_, i) => `<div class="week__col">${col(i)}</div>`).join('')}
</div>
<p class="note note--caption note--wide">At every other time the default playlist plays: <a href="playlists.html">Civic Centre foyer, weekdays</a>. Assigned to 1 screen: Civic Centre, foyer.</p>
</section>
</div>`;
  return shell({ id: 'schedules', title: 'Schedules', lead: '4 schedules. Each has a default playlist and weekly events.', body });
}

// ---------- Screens ----------

function screens() {
  // Ten rows in name order, chosen so the first page carries every status word in use.
  const shown = ['Aquatic Centre, pool deck', 'Aquatic Centre, program pool', 'Central Library, entry', 'Central Library, local history', 'Civic Centre, forecourt LED', 'Civic Centre, service queue', 'Council Chamber, public gallery', 'Customer Service, waiting area', 'Northside Library, noticeboard', 'Works Depot, lunchroom'];
  const content = (s) => {
    if (!s.content) return mark(PUSH, 'none');
    const state = s.push === 'up' ? 'Up to date' : mark(PUSH, s.push, '', { inline: true });
    return `${s.content}<span class="sub">${s.kind} · ${state}</span>`;
  };
  // The canvas as a small outline in its own proportions, then its size in words.
  const canvas = (size) => {
    const [w, h] = size.split(' × ').map(Number);
    const k = 20 / Math.max(w, h);
    return `<span class="canvascell"><span class="shape" style="--cw:${Math.max(6, Math.round(w * k))}px;--ch:${Math.max(6, Math.round(h * k))}px"></span>${t(size)}</span>`;
  };
  const rows = SCREENS.filter((s) => shown.includes(s.name)).map((s) => ({
    cells: [checkbox(s.name), `<a href="#">${placed(s.name)}</a>`, st(s.status, s.report), content(s), s.site, canvas(s.canvas), tags(s.tags)],
  }));
  const tabs = [['All', TOTAL, true], ['In sync', COUNTS.in_sync], ['Updating or waiting', COUNTS.pending], ['Needs attention', COUNTS.attention], ['Not paired', COUNTS.not_paired]];
  const body = `
<div class="filters">
${search('q', 'Search screens')}
${select('tag', 'Tag', 'Any tag')}
<div class="filters__end">${viewToggle()}<button type="button" class="btn btn--primary">Add screen</button></div>
</div>
<div class="tabrow"><nav aria-label="Status"><ul class="tabs">${tabs.map(([n, c, on]) => `<li><a href="screens.html"${on ? ' aria-current="true"' : ''}>${n} <span class="n">${c}</span></a></li>`).join('')}</ul></nav><p class="stamp">${STAMP} <button type="button" class="linkbtn">Refresh</button></p></div>
${table({
  caption: 'Screens, as each player last reported',
  tight: true,
  cols: [{ check: true, w: '34px' }, { h: 'Name', name: true, sort: 'asc' }, { h: 'Status', w: '212px' }, { h: 'Content', w: '226px' }, { h: 'Site', w: '154px', drop: 'md' }, { h: 'Canvas', w: '137px', drop: 'lg' }, { h: 'Tags', w: '118px', drop: 'lg' }],
  rows,
})}
${pager(1, 10, TOTAL, 'screens')}`;
  return shell({
    id: 'screens',
    title: 'Screens',
    lead: `${TOTAL} screens, as each player last reported. Screen licences: 38 of 50 in use.`,
    body,
  });
}

// ---------- Reports ----------

function reports() {
  const block = (id, name, site, total, plays, rows, other) => `
<section class="rblock" aria-labelledby="${id}">
<div class="rhead"><h2 id="${id}">${name} <span class="sec__count">site: ${site}</span></h2><p class="rhead__total"><b>${plays} plays</b>, ${total} shown</p></div>
${table({
  caption: `Playback on ${name}`,
  cols: [{ h: 'Item', name: true }, { h: 'Kind', w: '132px' }, { h: 'Plays', num: true, w: '88px' }, { h: 'Time shown', w: '328px' }],
  rows: [...rows.map(([n, k, p, shown, w]) => ({ cells: [n, k, num(p), `<span class="bar" style="--w:${w}px"></span>${shown}`] })), ...(other ? [{ cls: 'other', cells: other }] : [])],
})}
</section>`;
  const body = `
<ul class="plainlist plainlist--lead">
<li>Some playback can be missing, for example when a player was switched off, had no connection for a long time, or restarted. A gap does not always mean that nothing played.</li>
<li>Time when something else was showing, such as an emergency message, is listed separately and is not counted.</li>
</ul>
<div class="filters">
${select('period', 'Period', 'Last 7 days: 6 to 12 Jan 2027')}
<div class="field"><span class="field__label">Screens</span><span class="fieldline">All 38 screens<button type="button" class="linkbtn">Filter screens</button></span></div>
<div class="filters__end"><button type="button" class="btn">${ic('download')}Download summary (CSV)</button><button type="button" class="btn">${ic('download')}Download detail (CSV)</button></div>
</div>
<p class="note note--below note--wide">Each day runs from midnight to midnight in the time zone of the screen’s site. Summary: one row per screen, item and day. Detail: one row per logged play.</p>
<div class="notice notice--warn">${ic('triangle-alert', 20)}<div><h2>About these screens</h2><ul>
<li><strong>Works Depot, lunchroom.</strong> This player has reported no playback since 8 Jan 2027, 3:42 pm AEDT.</li>
<li><strong>Central Library, local history.</strong> No player is paired with this screen, so there is nothing to report.</li>
</ul></div></div>
${block('r1', 'Civic Centre, foyer', 'Civic Centre', '58 h 12 min', '12,408', [
  ['Customer service hours', 'Image', 1912, '7 h 58 min', 120],
  ['Third rates instalment due', 'Image', 1904, '7 h 56 min', 119],
  ['Have your say', 'Image', 1731, '9 h 37 min', 144],
  ['Bin day changes', 'Image', 1730, '9 h 36 min', 144],
  ['Civic Centre clock', 'App, clock', 1726, '7 h 11 min', 108],
], ['Emergency message “Extreme heat today”', 'Not counted', '–', 'Sat 9 Jan, 11:21 am to 8:00 pm (8 h 39 min)'])}
${block('r2', 'Customer Service, counters', 'Customer Service Centre', '41 h 05 min', '9,860', [
  ['Customer service hours', 'Image', 2466, '10 h 16 min', 154],
  ['Third rates instalment due', 'Image', 2465, '10 h 16 min', 154],
  ['Service notices ticker', 'App, ticker', 2465, '10 h 16 min', 154],
], null)}`;
  return shell({
    id: 'reports',
    title: 'Playback report',
    lead: 'Logged by the player. Each player logs what it showed. It cannot tell whether the screen was switched on.',
    body,
  });
}

// ---------- Write ----------

write(SECTOR, 'sign-in.html', signIn());
write(SECTOR, 'dashboard.html', dashboard());
write(SECTOR, 'media.html', media());
write(SECTOR, 'apps.html', apps());
write(SECTOR, 'playlists.html', playlists());
write(SECTOR, 'layouts.html', layouts());
write(SECTOR, 'schedules.html', schedules());
write(SECTOR, 'screens.html', screens());
write(SECTOR, 'reports.html', reports());
console.log('government: 9 pages written');
