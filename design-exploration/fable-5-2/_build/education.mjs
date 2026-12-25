// Education sector ("The campus noticeboard"): assembles the nine static pages and the poster
// artwork of design-exploration/fable-5-2/education/.
//
//   node design-exploration/fable-5-2/_build/education.mjs
//
// The pages are plain HTML and CSS and need no build step to open. This script only keeps the
// shell and the invented data (Wrenfield University) the same on every page.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LANE, NAV, SETTINGS, doc, esc, icon as libIcon, num, write } from './lib.mjs';

const SECTOR = 'education';
const OUT = join(LANE, SECTOR);

/**
 * Some Lucide names are aliases: a file that only re-exports another icon. The lane's `icon()`
 * reads drawings, so an alias is followed to its drawing here first.
 */
const ICON_DIR = (() => {
  for (let dir = LANE; ; dir = dirname(dir)) {
    const at = join(dir, 'node_modules/lucide-react/dist/esm/icons');
    if (existsSync(at)) return at;
    if (dirname(dir) === dir) throw new Error('lucide-react not found');
  }
})();
function drawingName(name) {
  for (let hop = 0; hop < 4; hop++) {
    const file = join(ICON_DIR, `${name}.mjs`);
    if (!existsSync(file)) throw new Error(`no Lucide icon named ${name}`);
    const alias = /export \{ default \} from '\.\/([\w-]+)\.mjs'/.exec(readFileSync(file, 'utf8'));
    if (!alias) return name;
    name = alias[1];
  }
  return name;
}
const icon = (name, opts) => libIcon(drawingName(name), opts);

/* ------------------------------------------------------------------------------------------
 * Artwork: posters in one invented house style for Wrenfield University.
 * Five colours, one headline face from the system fonts, one arch motif, a small text name.
 * ---------------------------------------------------------------------------------------- */

const C = { plum: '#3b1d3a', night: '#2a1329', coral: '#e2583a', wattle: '#f2b441', cream: '#fbf3e0', sage: '#b9cdb6', white: '#ffffff' };
const SANS = `'Avenir Next','Avenir','Segoe UI','Helvetica Neue',Arial,sans-serif`;
const SERIF = `Georgia,'Times New Roman',serif`;

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${SANS}">\n${body.trim()}\n</svg>\n`;
/** The university's name as plain letterspaced text, with a small arch before it. No emblem. */
const name = (x, y, fill) =>
  `<g fill="${fill}"><path d="M${x} ${y}a5.5 5.5 0 0 1 11 0v0h-3.4a2.1 2.1 0 0 0-4.2 0z"/><text x="${x + 16}" y="${y}" font-size="8.6" font-weight="800" letter-spacing="1.5">WRENFIELD UNIVERSITY</text></g>`;
/** Arches standing on the line y, centred on cx: the motif every poster shares. */
const arches = (cx, y, rings) =>
  rings.map(([r, fill]) => `<path d="M${cx - r} ${y}a${r} ${r} 0 0 1 ${2 * r} 0z" fill="${fill}"/>`).join('');

/** A drawn code that looks like a QR code and encodes nothing. */
function qr(x, y, size, fg, bg) {
  const n = 21;
  const m = size / (n + 2);
  let seed = 20270222;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const finder = (r, c) => {
    for (const [fr, fc] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      const dr = r - fr;
      const dc = c - fc;
      if (dr >= -1 && dr <= 7 && dc >= -1 && dc <= 7) {
        if (dr === -1 || dr === 7 || dc === -1 || dc === 7) return 0;
        return dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) ? 1 : 0;
      }
    }
    return null;
  };
  let cells = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const f = finder(r, c);
      const on = f === null ? rnd() > 0.52 : f === 1;
      if (on) cells += `<rect x="${(x + m * (c + 1)).toFixed(2)}" y="${(y + m * (r + 1)).toFixed(2)}" width="${(m + 0.15).toFixed(2)}" height="${(m + 0.15).toFixed(2)}"/>`;
    }
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${size * 0.07}" fill="${bg}"/><g fill="${fg}">${cells}</g>`;
}

const ART = {
  'welcome.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.plum}"/>
${arches(402, 270, [[150, C.coral], [108, C.wattle], [66, C.cream], [28, C.plum]])}
<text x="30" y="84" fill="${C.cream}" font-size="27" font-weight="600">Welcome to</text>
<text x="27" y="140" fill="${C.wattle}" font-size="56" font-weight="800" letter-spacing="-1.4">Wrenfield</text>
<rect x="30" y="164" width="34" height="4" fill="${C.coral}"/>
<text x="30" y="192" fill="${C.cream}" font-size="13" font-weight="600">Orientation week, 22 to 26 February</text>
${name(30, 246, C.cream)}`),

  'find-your-way.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.cream}"/>
<path d="M240 250c34-4 42-30 72-34s50 22 82 10 28-26 34-50" fill="none" stroke="${C.coral}" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 13"/>
<circle cx="428" cy="176" r="9" fill="${C.coral}"/><circle cx="428" cy="176" r="3.4" fill="${C.cream}"/>
<text x="30" y="58" fill="${C.coral}" font-size="10.5" font-weight="800" letter-spacing="2">NEW HERE?</text>
<text x="27" y="110" fill="${C.plum}" font-size="54" font-weight="800" letter-spacing="-1.5">Find your</text>
<text x="27" y="162" fill="${C.plum}" font-size="54" font-weight="800" letter-spacing="-1.5">way</text>
<text x="30" y="192" fill="${C.plum}" font-size="13" font-weight="600">Scan for the campus map</text>
<rect x="328" y="24" width="128" height="128" rx="12" fill="${C.plum}"/>
${qr(338, 34, 108, C.plum, C.cream)}
${name(30, 246, C.plum)}`),

  'clubs-fair.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.coral}"/>
<circle cx="404" cy="58" r="72" fill="${C.wattle}"/><circle cx="452" cy="196" r="54" fill="${C.plum}"/>
<circle cx="330" cy="176" r="34" fill="${C.cream}"/><circle cx="318" cy="66" r="13" fill="${C.plum}"/><circle cx="388" cy="246" r="17" fill="${C.wattle}"/>
<text x="27" y="96" fill="${C.cream}" font-size="48" font-weight="800" letter-spacing="-1.2">Clubs and</text>
<text x="27" y="146" fill="${C.cream}" font-size="48" font-weight="800" letter-spacing="-1.2">societies</text>
<text x="30" y="180" fill="${C.plum}" font-size="14" font-weight="800">Mondays and Wednesdays, 12 to 2 pm</text>
<text x="30" y="199" fill="${C.cream}" font-size="13" font-weight="600">Lawn walk, City campus</text>
${name(30, 246, C.cream)}`),

  'library-late.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.sage}"/>
<circle cx="380" cy="118" r="84" fill="${C.plum}"/>
<circle cx="380" cy="118" r="66" fill="none" stroke="${C.sage}" stroke-width="1.5" stroke-dasharray="1.5 33.05"/>
<path d="M380 118V64" stroke="${C.cream}" stroke-width="6" stroke-linecap="round"/><path d="M380 118l-36-21" stroke="${C.wattle}" stroke-width="6" stroke-linecap="round"/>
<circle cx="380" cy="118" r="6" fill="${C.cream}"/>
<text x="27" y="98" fill="${C.plum}" font-size="52" font-weight="800" letter-spacing="-1.4">Library</text>
<text x="27" y="148" fill="${C.plum}" font-size="52" font-weight="800" letter-spacing="-1.4">open late</text>
<rect x="30" y="166" width="34" height="4" fill="${C.coral}"/>
<text x="30" y="194" fill="${C.plum}" font-size="13" font-weight="700">Until 10 pm, Monday to Thursday</text>
${name(30, 246, C.plum)}`),

  'shuttle.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.cream}"/>
<rect width="480" height="74" fill="${C.plum}"/>
<text x="30" y="47" fill="${C.cream}" font-size="27" font-weight="800" letter-spacing="-0.5">Campus shuttle</text>
<text x="450" y="46" fill="${C.wattle}" font-size="13" font-weight="700" text-anchor="end">City to Riverbend, 12 minutes</text>
<g font-size="12" font-weight="800" fill="${C.coral}" letter-spacing="1"><text x="30" y="104">LEAVES CITY, STUDENT HUB</text><text x="30" y="178">LEAVES RIVERBEND, MAIN HALL</text></g>
<g font-size="19" font-weight="700" fill="${C.plum}">
<text x="30" y="136">7:30</text><text x="100" y="136">8:00</text><text x="170" y="136">8:30</text><text x="240" y="136">9:00</text><text x="310" y="136">9:30</text><text x="380" y="136">10:00</text>
<text x="30" y="210">7:45</text><text x="100" y="210">8:15</text><text x="170" y="210">8:45</text><text x="240" y="210">9:15</text><text x="310" y="210">9:45</text><text x="380" y="210">10:15</text></g>
<path d="M30 150h420M30 224h420" stroke="${C.plum}" stroke-opacity=".18"/>
<text x="450" y="247" fill="${C.plum}" font-size="11" font-weight="600" text-anchor="end">Then every 30 minutes until 6:30 pm</text>
${name(30, 247, C.plum)}`),

  'careers-expo.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.wattle}"/>
<path d="M480 0v150a150 150 0 0 1-150-150z" fill="${C.coral}"/><path d="M480 0v96a96 96 0 0 1-96-96z" fill="${C.plum}"/><path d="M480 0v44a44 44 0 0 1-44-44z" fill="${C.wattle}"/>
<g fill="${C.plum}">${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${330 + (i % 3) * 40}" y="${178 + Math.floor(i / 3) * 34}" width="26" height="20" rx="3" opacity="${i === 4 ? 1 : 0.28}"/>`).join('')}</g>
<text x="27" y="110" fill="${C.plum}" font-size="62" font-weight="800" letter-spacing="-1.6">Careers</text>
<text x="27" y="166" fill="${C.plum}" font-size="62" font-weight="800" letter-spacing="-1.6">expo</text>
<text x="30" y="198" fill="${C.plum}" font-size="13.5" font-weight="800">Thursday 4 March, 10 am to 3 pm</text>
<text x="30" y="216" fill="${C.plum}" font-size="13" font-weight="500">Main Hall, Riverbend campus</text>
${name(30, 246, C.plum)}`),

  'guild-vote.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.plum}"/>
<rect x="318" y="52" width="132" height="132" rx="18" fill="${C.cream}"/>
<path d="M349 120l26 27 46-58" fill="none" stroke="${C.coral}" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>
<text x="24" y="136" fill="${C.coral}" font-size="104" font-weight="800" letter-spacing="-4">Vote</text>
<text x="30" y="172" fill="${C.cream}" font-size="20" font-weight="700">Student Guild election</text>
<text x="30" y="196" fill="${C.wattle}" font-size="13" font-weight="700">Polls open 1 to 5 March at the Student Hub</text>
${name(30, 246, C.cream)}`),

  'exam-timetable.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.cream}"/>
<g>${Array.from({ length: 20 }, (_, i) => {
    const hot = [6, 7, 13].includes(i);
    return `<rect x="${308 + (i % 5) * 30}" y="${58 + Math.floor(i / 5) * 30}" width="24" height="24" rx="4" fill="${hot ? C.coral : C.sage}" opacity="${hot ? 1 : 0.7}"/>`;
  }).join('')}</g>
<rect x="308" y="36" width="144" height="10" rx="3" fill="${C.plum}"/>
<text x="27" y="100" fill="${C.coral}" font-size="52" font-weight="800" letter-spacing="-1.4">Exam</text>
<text x="27" y="150" fill="${C.plum}" font-size="52" font-weight="800" letter-spacing="-1.4">timetable</text>
<text x="30" y="184" fill="${C.plum}" font-size="13.5" font-weight="700">The semester 1 timetable is out.</text>
<text x="30" y="202" fill="${C.plum}" font-size="13" font-weight="500">Check yours in the student portal.</text>
${name(30, 246, C.plum)}`),

  'tonight.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.night}"/>
<circle cx="430" cy="52" r="27" fill="${C.wattle}"/><circle cx="418" cy="44" r="25" fill="${C.night}"/>
<g fill="${C.cream}" opacity=".55"><circle cx="330" cy="30" r="1.6"/><circle cx="392" cy="112" r="1.3"/><circle cx="446" cy="132" r="1.6"/><circle cx="262" cy="88" r="1.2"/><circle cx="428" cy="24" r="1.2"/></g>
<text x="27" y="84" fill="${C.cream}" font-size="34" font-weight="800" letter-spacing="-0.8">Tonight on campus</text>
<g font-size="15" font-weight="800" fill="${C.wattle}"><text x="30" y="128">5:30 pm</text><text x="30" y="160">6:00 pm</text><text x="30" y="192">7:00 pm</text></g>
<g font-size="15" font-weight="500" fill="${C.cream}"><text x="112" y="128">Twilight market, Lawn walk</text><text x="112" y="160">Film night, Main Hall</text><text x="112" y="192">Trivia, Student Hub</text></g>
<path d="M30 139h330M30 171h330" stroke="${C.cream}" stroke-opacity=".16"/>
${name(30, 246, C.cream)}`),

  'sport-classes.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.cream}"/>
<rect width="196" height="270" fill="${C.coral}"/>
${arches(98, 270, [[78, C.wattle], [46, C.coral]])}
<text x="26" y="78" fill="${C.cream}" font-size="38" font-weight="800" letter-spacing="-1">Sports</text>
<text x="26" y="118" fill="${C.cream}" font-size="38" font-weight="800" letter-spacing="-1">Centre</text>
<text x="28" y="146" fill="${C.plum}" font-size="13.5" font-weight="800">Classes today</text>
<g font-size="15" font-weight="800" fill="${C.coral}"><text x="224" y="64">6:30 am</text><text x="224" y="104">12:15 pm</text><text x="224" y="144">5:30 pm</text><text x="224" y="184">6:45 pm</text></g>
<g font-size="15" font-weight="600" fill="${C.plum}"><text x="312" y="64">Swim squad</text><text x="312" y="104">Lunchtime yoga</text><text x="312" y="144">Indoor cycling</text><text x="312" y="184">Social netball</text></g>
<path d="M224 78h226M224 118h226M224 158h226" stroke="${C.plum}" stroke-opacity=".16"/>
<text x="224" y="247" fill="${C.plum}" font-size="11" font-weight="600">Free for students in orientation week</text>`),

  'public-lecture.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.plum}"/>
<g fill="none" stroke-width="5" stroke-linecap="round"><path d="M300 40c34 22 4 46 36 68s6 48 38 70 8 46 40 66" stroke="${C.coral}"/><path d="M336 28c34 22 4 46 36 68s6 48 38 70 8 46 40 66" stroke="${C.wattle}"/><path d="M372 16c34 22 4 46 36 68s6 48 38 70 8 46 40 66" stroke="${C.sage}"/></g>
<text x="30" y="58" fill="${C.wattle}" font-size="10.5" font-weight="800" letter-spacing="2.2">PUBLIC LECTURE</text>
<text x="28" y="106" fill="${C.cream}" font-family="${SERIF}" font-style="italic" font-size="38">The quiet life</text>
<text x="28" y="148" fill="${C.cream}" font-family="${SERIF}" font-style="italic" font-size="38">of rivers</text>
<text x="30" y="184" fill="${C.cream}" font-size="13.5" font-weight="700">Professor Imogen Hartley</text>
<text x="30" y="203" fill="${C.sage}" font-size="12.5" font-weight="500">Wednesday 3 March, 6 pm. Arts and Law, room 2.14</text>
${name(30, 246, C.cream)}`),

  'key-dates.svg': svg(480, 270, `
<rect width="480" height="270" fill="#e6dfd0"/>
<rect x="150" y="34" width="236" height="250" rx="3" fill="${C.white}" opacity=".7" transform="rotate(4 268 150)"/>
<rect x="110" y="26" width="236" height="262" rx="3" fill="${C.white}"/>
<rect x="110" y="26" width="236" height="8" fill="${C.plum}"/>
<text x="130" y="68" fill="${C.plum}" font-size="17" font-weight="800">Semester 1 key dates</text>
<text x="130" y="84" fill="${C.plum}" font-size="8.5" font-weight="600" opacity=".7">Wrenfield University, 2027</text>
<g font-size="11" fill="${C.plum}">${[['1 Mar', 'Teaching starts'], ['12 Mar', 'Last day to add a subject'], ['19 Mar', 'Census date'], ['2 Apr', 'Mid-semester break'], ['28 May', 'Teaching ends'], ['7 Jun', 'Exams begin']]
    .map(([d, t], i) => `<text x="130" y="${112 + i * 26}" font-weight="800" fill="${C.coral}">${d}</text><text x="186" y="${112 + i * 26}" font-weight="500">${t}</text><path d="M130 ${121 + i * 26}h196" stroke="${C.plum}" stroke-opacity=".14"/>`).join('')}</g>`),

  'hub-menu.svg': svg(270, 480, `
<rect width="270" height="480" fill="${C.plum}"/>
${arches(135, 480, [[118, C.coral], [82, C.wattle], [46, C.plum]])}
<text x="26" y="52" fill="${C.wattle}" font-size="10.5" font-weight="800" letter-spacing="2.2">STUDENT HUB</text>
<text x="23" y="112" fill="${C.cream}" font-size="58" font-weight="800" letter-spacing="-1.5">Café</text>
<text x="26" y="140" fill="${C.cream}" font-size="13.5" font-weight="600">Open 7:30 am to 4 pm</text>
<g font-size="14.5" fill="${C.cream}">${[['Flat white', '4.50'], ['Toasted sandwich', '8.00'], ['Soup of the day', '7.50'], ['Salad bowl', '11.00'], ['Banana bread', '5.00']]
    .map(([t, p], i) => `<text x="26" y="${188 + i * 34}" font-weight="600">${t}</text><text x="244" y="${188 + i * 34}" font-weight="800" fill="${C.wattle}" text-anchor="end">${p}</text><path d="M26 ${199 + i * 34}h218" stroke="${C.cream}" stroke-opacity=".16"/>`).join('')}</g>`),

  'level-guide.svg': svg(270, 480, `
<rect width="270" height="480" fill="${C.cream}"/>
<rect width="270" height="118" fill="${C.sage}"/>
<text x="23" y="64" fill="${C.plum}" font-size="40" font-weight="800" letter-spacing="-1">Library</text>
<text x="26" y="90" fill="${C.plum}" font-size="14" font-weight="700">Level guide</text>
<g>${[['3', 'Quiet study', 'Silent floor, 140 desks'], ['2', 'Group rooms', 'Rooms 2.01 to 2.18'], ['1', 'Collections', 'Help desk, printing'], ['G', 'Entry', 'Returns, café, lockers']]
    .map(([l, t, s], i) => `<text x="26" y="${186 + i * 72}" fill="${C.coral}" font-size="50" font-weight="800">${l}</text><text x="84" y="${166 + i * 72}" fill="${C.plum}" font-size="17" font-weight="800">${t}</text><text x="84" y="${185 + i * 72}" fill="${C.plum}" font-size="11.5" font-weight="500">${s}</text><path d="M26 ${204 + i * 72}h218" stroke="${C.plum}" stroke-opacity=".16"/>`).join('')}</g>
${name(26, 458, C.plum)}`),

  'start-here.svg': svg(270, 480, `
<rect width="270" height="480" fill="${C.coral}"/>
${arches(135, 480, [[150, C.wattle], [108, C.plum], [66, C.cream], [28, C.coral]])}
<text x="26" y="56" fill="${C.plum}" font-size="10.5" font-weight="800" letter-spacing="2.2">ORIENTATION WEEK</text>
<text x="22" y="128" fill="${C.cream}" font-size="68" font-weight="800" letter-spacing="-2">Start</text>
<text x="22" y="190" fill="${C.cream}" font-size="68" font-weight="800" letter-spacing="-2">here</text>
<text x="26" y="226" fill="${C.plum}" font-size="14.5" font-weight="800">Orientation desk</text>
<text x="26" y="246" fill="${C.cream}" font-size="13.5" font-weight="600">Level 1, Student Hub</text>
<path d="M30 270h72m-22-20 22 20-22 20" fill="none" stroke="${C.plum}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`),

  'web-library-hours.svg': svg(480, 270, `
<rect width="480" height="270" fill="#e6dfd0"/>
<rect x="34" y="26" width="412" height="262" rx="9" fill="${C.white}"/>
<path d="M34 35a9 9 0 0 1 9-9h394a9 9 0 0 1 9 9v19H34z" fill="#d8cfbd"/>
<circle cx="51" cy="40" r="3.6" fill="${C.coral}"/><circle cx="63" cy="40" r="3.6" fill="${C.wattle}"/><circle cx="75" cy="40" r="3.6" fill="${C.sage}"/>
<rect x="96" y="32" width="250" height="16" rx="8" fill="${C.white}"/><text x="108" y="43.5" fill="${C.plum}" font-size="8.5" font-weight="600" opacity=".75">library.wrenfield.example/hours</text>
<rect x="34" y="54" width="412" height="30" fill="${C.plum}"/><text x="54" y="73.5" fill="${C.cream}" font-size="9" font-weight="800" letter-spacing="1.4">WRENFIELD UNIVERSITY LIBRARY</text>
<text x="54" y="116" fill="${C.plum}" font-size="21" font-weight="800" letter-spacing="-0.4">Opening hours this week</text>
<g font-size="11.5" fill="${C.plum}">${[['Monday to Thursday', '7:30 am to 10 pm'], ['Friday', '7:30 am to 8 pm'], ['Saturday', '9 am to 6 pm'], ['Sunday', '10 am to 6 pm']]
    .map(([d, t], i) => `<rect x="54" y="${132 + i * 30}" width="372" height="24" rx="4" fill="${i % 2 ? C.white : C.cream}"/><text x="66" y="${148 + i * 30}" font-weight="700">${d}</text><text x="414" y="${148 + i * 30}" font-weight="600" text-anchor="end">${t}</text>`).join('')}</g>`),

  'this-is-wrenfield.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.plum}"/>
<circle cx="352" cy="150" r="70" fill="${C.wattle}"/>
<path d="M0 198c70-44 138-52 214-22s150 30 266-22v116H0z" fill="${C.coral}"/>
<path d="M0 226c84-34 170-26 250 0s150 22 230-14v58H0z" fill="${C.sage}"/>
<path d="M0 252c90-20 180-16 270 0s140 10 210-6v24H0z" fill="${C.cream}"/>
<text x="27" y="76" fill="${C.cream}" font-size="40" font-weight="800" letter-spacing="-1">This is Wrenfield</text>
<text x="30" y="102" fill="${C.wattle}" font-size="13.5" font-weight="700">A short film for new students</text>`),

  'flu-clinic.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.sage}"/>
<circle cx="384" cy="112" r="78" fill="${C.cream}"/>
<path d="M384 68v88M340 112h88" stroke="${C.coral}" stroke-width="26" stroke-linecap="round"/>
<text x="27" y="98" fill="${C.plum}" font-size="52" font-weight="800" letter-spacing="-1.4">Free flu</text>
<text x="27" y="148" fill="${C.plum}" font-size="52" font-weight="800" letter-spacing="-1.4">shots</text>
<rect x="30" y="166" width="34" height="4" fill="${C.coral}"/>
<text x="30" y="194" fill="${C.plum}" font-size="13.5" font-weight="800">Student clinic, Health Sciences level 1</text>
<text x="30" y="212" fill="${C.plum}" font-size="13" font-weight="500">Weekdays 9 am to 4 pm. Bring your student card.</text>
${name(30, 246, C.plum)}`),

  'walk-safe.svg': svg(480, 270, `
<rect width="480" height="270" fill="${C.cream}"/>
<path d="M480 270H300a180 180 0 0 1 180-180z" fill="${C.sage}"/>
<circle cx="436" cy="46" r="22" fill="${C.wattle}"/>
<g fill="${C.plum}"><circle cx="330" cy="236" r="5"/><circle cx="354" cy="214" r="5"/><circle cx="384" cy="200" r="5"/><circle cx="414" cy="182" r="5"/><circle cx="446" cy="172" r="5"/></g>
<text x="27" y="96" fill="${C.plum}" font-size="38" font-weight="800" letter-spacing="-1">Walking back late?</text>
<text x="30" y="124" fill="${C.plum}" font-size="15" font-weight="600">Campus security will walk with you.</text>
<rect x="30" y="146" width="226" height="46" rx="10" fill="${C.plum}"/>
<text x="46" y="176" fill="${C.cream}" font-size="19" font-weight="800">Call (03) 5550 0142</text>
<text x="30" y="214" fill="${C.plum}" font-size="12" font-weight="600">Every night, from dusk until the last shuttle</text>
${name(30, 246, C.plum)}`),
};

ART['led-careers.svg'] = svg(480, 90, `
<rect width="480" height="90" fill="${C.wattle}"/>
<path d="M480 0v90h-96a96 96 0 0 1 96-90z" fill="${C.coral}"/><path d="M480 34v56h-56a56 56 0 0 1 56-56z" fill="${C.plum}"/>
<text x="18" y="50" fill="${C.plum}" font-size="36" font-weight="800" letter-spacing="-1">Careers expo</text>
<text x="252" y="38" fill="${C.plum}" font-size="13" font-weight="800">Thursday 4 March</text>
<text x="252" y="56" fill="${C.plum}" font-size="12" font-weight="500">Main Hall, Riverbend</text>
<text x="20" y="74" fill="${C.plum}" font-size="7.5" font-weight="800" letter-spacing="1.4">WRENFIELD UNIVERSITY</text>`);

/** The sign-in page's picture: a campus with screens on its walls. Flat shapes, the poster arches again. */
const S = { sky: '#1b4a3b', hill: '#235847', ground: '#163d31', dark: '#123228', stone: '#f1e2bf', stone2: '#f8eed3', shade: '#dfcca1', roof: '#cf6a45', leaf: '#7fb295', leaf2: '#5a9b80', path: '#f6f1e6', sun: '#f0b041' };
ART['campus-scene.svg'] = svg(780, 900, `
<rect width="780" height="900" fill="${S.sky}"/>
<circle cx="590" cy="292" r="80" fill="${S.sun}"/>
<path d="M0 556c120-58 250-44 400-10s262-40 380-8v362H0z" fill="${S.hill}"/>
<g fill="none" stroke="${S.path}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity=".75"><path d="M452 214l11 8 11-8"/><path d="M492 246l8 6 8-6"/></g>
<!-- tower -->
<path d="M392 384l53-50 53 50z" fill="${S.roof}"/>
<rect x="404" y="384" width="82" height="336" fill="${S.stone2}"/>
<circle cx="445" cy="424" r="14" fill="${S.sky}"/><path d="M445 424v-8M445 424l6 4" stroke="${S.stone2}" stroke-width="2.6" stroke-linecap="round"/>
<path d="M431 512v-24a14 14 0 0 1 28 0v24z" fill="${S.dark}"/>
<!-- main building -->
<rect x="88" y="462" width="338" height="16" fill="${S.roof}"/>
<rect x="96" y="478" width="322" height="242" fill="${S.stone}"/>
<rect x="96" y="478" width="322" height="10" fill="${S.shade}"/>
<g fill="${S.dark}">${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${120 + i * 50}" y="508" width="24" height="34" rx="3"/>`).join('')}</g>
<g fill="${S.dark}">${[0, 1, 2, 3, 4].map((i) => `<path d="M${116 + i * 60} 720v-66a22 22 0 0 1 44 0v66z"/>`).join('')}</g>
<rect x="96" y="566" width="322" height="6" fill="${S.shade}"/>
<!-- a screen on the main building -->
<rect x="212" y="580" width="92" height="52" rx="4" fill="${C.night}"/>
<rect x="216" y="584" width="84" height="44" rx="2" fill="${C.wattle}"/>
<path d="M300 584v30a30 30 0 0 1-30-30z" fill="${C.coral}"/><rect x="222" y="600" width="34" height="5" rx="2.500" fill="${C.plum}"/><rect x="222" y="610" width="24" height="5" rx="2.500" fill="${C.plum}"/>
<!-- modern block with a large screen -->
<rect x="512" y="534" width="252" height="12" fill="${S.shade}"/>
<rect x="520" y="546" width="236" height="174" fill="${S.stone2}"/>
<rect x="544" y="570" width="156" height="90" rx="5" fill="${C.night}"/>
<rect x="549" y="575" width="146" height="80" rx="2" fill="${C.plum}"/>
<path d="M639 655a40 40 0 0 1 56-36v36z" fill="${C.coral}"/><path d="M659 655a26 26 0 0 1 36-24v24z" fill="${C.wattle}"/><path d="M677 655a14 14 0 0 1 18-13v13z" fill="${C.cream}"/>
<rect x="559" y="590" width="58" height="8" rx="4" fill="${C.wattle}"/><rect x="559" y="606" width="40" height="6" rx="3" fill="${C.cream}"/><rect x="559" y="618" width="46" height="6" rx="3" fill="${C.cream}" opacity=".6"/>
<rect x="716" y="644" width="26" height="76" rx="3" fill="${S.dark}"/>
<!-- trees -->
<rect x="52" y="640" width="8" height="84" fill="${S.dark}"/><circle cx="34" cy="634" r="34" fill="${S.leaf2}"/><circle cx="64" cy="606" r="46" fill="${S.leaf}"/>
<rect x="490" y="676" width="7" height="48" fill="${S.dark}"/><circle cx="493" cy="656" r="30" fill="${S.leaf2}"/>
<rect x="762" y="640" width="8" height="84" fill="${S.dark}"/><circle cx="772" cy="610" r="50" fill="${S.leaf}"/>
<!-- ground, path and a wayfinding totem -->
<path d="M0 720h780v180H0z" fill="${S.ground}"/>
<path d="M247 720h26c8 66 62 124 150 180H206c30-58 46-116 41-180z" fill="${S.path}"/>
<ellipse cx="598" cy="846" rx="52" ry="7" fill="${S.dark}"/>
<rect x="570" y="712" width="56" height="134" rx="8" fill="${C.night}"/>
<rect x="576" y="718" width="44" height="106" rx="3" fill="${C.coral}"/>
<path d="M576 824a22 22 0 0 1 44 0z" fill="${C.wattle}"/><path d="M586 824a12 12 0 0 1 24 0z" fill="${C.plum}"/>
<rect x="582" y="730" width="26" height="6" rx="3" fill="${C.cream}"/><rect x="582" y="742" width="18" height="6" rx="3" fill="${C.cream}"/>
<path d="M584 766h20m-7-7 7 7-7 7" fill="none" stroke="${C.plum}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`);

function writeArt() {
  mkdirSync(join(OUT, 'art'), { recursive: true });
  for (const [file, text] of Object.entries(ART)) writeFileSync(join(OUT, 'art', file), text);
}

/* ------------------------------------------------------------------------------------------
 * The invented world: Wrenfield University on Monday 22 February 2027, 8:50 am AEDT.
 * One set of numbers for all nine pages.
 * ---------------------------------------------------------------------------------------- */

const ME = { name: 'Ravi Menon', role: 'Admin', initials: 'RM' };
const ORG = { name: 'Wrenfield University', meta: '2 campuses · 86 screens' };
const WAITING = 6;
const TOTAL = { screens: 86, licences: 100, buildings: 12, media: 412, playlists: 58, layouts: 14, schedules: 5, apps: 11 };

/** The portal's eight status words, each with a shape. Colour is the third signal. */
const STATUS = {
  in_sync: { label: 'In sync', tone: 'ok', icon: 'circle-check' },
  standing_by: { label: 'Standing by', tone: 'neutral', icon: 'circle-pause' },
  updating: { label: 'Updating', tone: 'info', icon: 'refresh-cw' },
  not_reporting: { label: 'Not reporting', tone: 'warn', icon: 'triangle-alert' },
  error: { label: 'Error', tone: 'danger', icon: 'octagon-alert' },
  waiting: { label: 'Waiting for player', tone: 'warn', icon: 'hourglass' },
  nothing_pushed: { label: 'Nothing pushed', tone: 'neutral', icon: 'circle-dashed' },
  not_paired: { label: 'Not paired', tone: 'neutral', icon: 'link-2-off' },
};
const st = (kind, text) => {
  const s = STATUS[kind];
  return `<span class="st st--${s.tone}">${icon(s.icon, { size: 15 })}${esc(text ?? s.label)}</span>`;
};

const COUNTERS = [
  { n: 79, label: 'In sync', hint: 'or standing by', icon: 'circle-check' },
  { n: 3, label: 'Updating or waiting', hint: 'or nothing pushed', icon: 'refresh-cw' },
  { n: 2, label: 'Needs attention', hint: 'error or not reporting', icon: 'triangle-alert' },
  { n: 2, label: 'Not paired', hint: 'no player paired yet', icon: 'link-2-off' },
];

/** Buildings are screen tags. `most` is the content assigned to most of the building's screens. */
const BUILDINGS = [
  { name: 'Library', campus: 'City', screens: 12, line: ['in_sync', 'All 12 in sync'], most: 'Library, term hours', art: 'library-late' },
  { name: 'Student Hub', campus: 'City', screens: 14, line: ['updating', '1 updating'], most: 'Orientation week, City campus', art: 'welcome' },
  { name: 'Science', campus: 'City', screens: 9, line: ['not_paired', '1 not paired'], most: 'Science faculty notices', art: 'exam-timetable' },
  { name: 'Engineering', campus: 'City', screens: 8, line: ['not_reporting', '1 not reporting'], most: 'Engineering notices', art: 'careers-expo' },
  { name: 'Health Sciences', campus: 'City', screens: 7, line: ['in_sync', 'All 7 in sync'], most: 'Health Sciences notices', art: 'flu-clinic' },
  { name: 'Arts and Law', campus: 'City', screens: 6, line: ['updating', '1 updating'], most: 'Arts and Law notices', art: 'public-lecture' },
  { name: 'Business School', campus: 'City', screens: 7, line: ['in_sync', 'All 7 in sync'], most: 'Business School notices', art: 'key-dates' },
  { name: 'Chancellery', campus: 'City', screens: 5, line: ['in_sync', 'All 5 in sync'], most: 'Visitors and events', art: 'this-is-wrenfield' },
  { name: 'Riverbend Learning Centre', campus: 'Riverbend', screens: 7, line: ['waiting', '1 waiting for player'], most: 'Riverbend campus, weekdays', art: 'shuttle' },
  { name: 'Sports Centre', campus: 'Riverbend', screens: 5, line: ['not_reporting', '1 not reporting'], most: 'Sports Centre, daily', art: 'sport-classes' },
  { name: 'Halls of Residence', campus: 'Riverbend', screens: 4, line: ['standing_by', 'All 4 standing by'], most: 'Halls of Residence notices', art: 'tonight' },
  { name: 'Main Hall', campus: 'Riverbend', screens: 2, line: ['not_paired', '1 not paired'], most: 'Main Hall, events', art: 'careers-expo' },
];

/** The four schedules in use, with Monday's weekly events. Hours on a 24 hour clock. */
const DAY = { from: 6, to: 22 };
const TODAY = [
  { name: 'Orientation week, City campus', screens: 17, events: [[8, 11, 'Find your way'], [12, 14, 'Clubs fair'], [17, 21, 'Tonight on campus']] },
  { name: 'Library, term hours', screens: 12, events: [[9, 12, 'Library tours'], [17, 22, 'Library open late']] },
  { name: 'Sports Centre, daily', screens: 5, events: [[6, 11, 'Morning classes'], [16, 20, 'Evening classes']] },
  { name: 'Riverbend campus, weekdays', screens: 7, events: [[7.5, 10.5, 'Shuttle times'], [11.5, 14, 'Lunch menus']] },
];
const NOW = 8 + 50 / 60;
const clock = (h) => {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  const h12 = ((hh + 11) % 12) + 1;
  return `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`;
};
const pct = (h) => ((Math.min(Math.max(h, DAY.from), DAY.to) - DAY.from) / (DAY.to - DAY.from)) * 100;
/** "8 am", "7:30 am". */
const hour = (h) => clock(h).replace(':00', '');
/** A time range that never needs to break: "8 to 11 am", "5 to 9 pm", "11:30 am to 2 pm". */
const range = (a, b) => {
  const half = (h) => (h < 12 ? ' am' : ' pm');
  return half(a) === half(b) ? `${hour(a).replace(half(a), '')} to ${hour(b)}` : `${hour(a)} to ${hour(b)}`;
};

const CLOSURES = [
  { kind: 'Lift', icon: 'lift', place: 'Library, level 2 to 3', reason: 'Lift out of service', until: 'until Wed 24 Feb, 5 pm', map: 'City campus' },
  { kind: 'Stairs', icon: 'stairs', place: 'Science, east stair', reason: 'Works', until: 'until Fri 26 Feb, 6 pm', map: 'City campus' },
  { kind: 'Path', icon: 'path', place: 'Lawn walk', reason: 'Event', until: 'today, 11 am to 3 pm', map: 'City campus' },
];

const ATTENTION = [
  { name: 'Engineering, level 2 foyer', status: 'not_reporting', report: 'Last report 3 hours ago' },
  { name: 'Sports Centre, entry', status: 'not_reporting', report: 'Last report 26 minutes ago' },
];

const ACTIVITY = [
  { who: 'Ravi Menon', i: 'RM', c: '', what: 'Person signed in', obj: '', when: '8:44 am' },
  { who: 'Jess Tanaka', i: 'JT', c: 'b', what: 'Playlist updated', obj: 'Guild noticeboard', when: '8:31 am' },
  { who: 'Jess Tanaka', i: 'JT', c: 'b', what: 'Media added', obj: 'Guild election, vote.png', when: '8:27 am' },
  { who: 'Aroha Ngata', i: 'AN', c: 'c', what: 'Pushed to screen', obj: 'Library, entry', when: '8:05 am' },
  { who: 'Tom Whitfield', i: 'TW', c: 'd', what: 'Wayfinding closure added', obj: 'City campus map', when: '7:52 am' },
  { who: 'Priyanka Rao', i: 'PR', c: 'e', what: 'Screen updated', obj: 'Science, level 1 foyer', when: 'Fri 19 Feb, 4:46 pm' },
];

/** Own drawings where Lucide has none, in Lucide's line style. */
const OWN = {
  lift: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m9.5 10 2.5-2.5 2.5 2.5"/><path d="m9.5 14 2.5 2.5 2.5-2.5"/>',
  stairs: '<path d="M3 20h5v-5h5v-5h5V5h3"/>',
  path: '<circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><path d="M7 19h6a4 4 0 0 0 0-8h-2a4 4 0 0 1 0-8h6" stroke-dasharray="2.5 3"/>',
};
const own = (nameOf, size = 16) =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${OWN[nameOf]}</svg>`;

const poster = (art, { tall = false, cls = '', alt = '' } = {}) =>
  `<span class="poster${tall ? ' poster--tall' : ''}${cls ? ` ${cls}` : ''}"><img src="art/${art}.svg" alt="${esc(alt)}" width="${tall ? 270 : 480}" height="${tall ? 480 : 270}"></span>`;

/* ------------------------------------------------------------------------------------------
 * Shell
 * ---------------------------------------------------------------------------------------- */

function navList(current, { tiles = true } = {}) {
  const item = (n) => {
    const here = n.id === current;
    const open = n.children && current.startsWith('media');
    const glyph = tiles ? `<span class="nav__tile">${icon(n.icon, { size: 16 })}</span>` : icon(n.icon, { size: 16 });
    if (!n.children) return `<li><a class="nav__item" href="${n.href}"${here ? ' aria-current="page"' : ''}>${glyph}${n.label}</a></li>`;
    const kids = open
      ? `<ul class="nav__sub">${n.children
          .map(
            (c) =>
              `<li><a class="nav__item" href="${c.href}"${c.id === 'media-all' ? ' aria-current="page"' : ''}>${icon(c.icon, { size: 15 })}${c.label}${c.planned ? '<span class="cap">Planned</span>' : ''}</a></li>`,
          )
          .join('')}</ul>`
      : '';
    return `<li><a class="nav__item${open ? ' nav__item--open' : ''}" href="${n.href}">${glyph}${n.label}${icon(open ? 'chevron-down' : 'chevron-right', { size: 16, cls: 'nav__chev' })}</a>${kids}</li>`;
  };
  return `<ul class="nav">${NAV.map(item).join('')}</ul>`;
}

const pushButton = () =>
  `<button type="button" class="btn btn--primary">${icon('send', { size: 16 })}Push to screens<span class="btn__count">${WAITING}<span class="vh"> screens have changes waiting</span></span></button>`;
const emergencyButton = () => `<button type="button" class="btn btn--danger">${icon('megaphone', { size: 16 })}Send emergency message</button>`;
const whoButton = () =>
  `<button type="button" class="who"><span class="avatar avatar--lg" aria-hidden="true">${ME.initials}</span><span class="who__text"><span class="who__name">${ME.name}</span> <span class="who__role">${ME.role}</span></span><span class="vh">, account menu</span></button>`;

/**
 * One page inside the shell. `current` is a NAV id ("media-all" for the media page);
 * `emergency` adds the header's emergency button, as the portal does on Dashboard and Screens.
 */
function shell({ current, title, sub, body, emergency = false, h1 = title, bodyClass = '' }) {
  return doc({
    title,
    bodyClass,
    body: `
<a class="skip" href="#main">Skip to main content</a>
<div class="app">
<header class="mbar">
  <a class="wm" href="dashboard.html" translate="no">TINNOX<span class="vh"> CMS</span></a>
  <details class="mnav">
    <summary>${icon('menu', { size: 20 })}<span>Menu</span></summary>
    <nav aria-label="Sections, menu">${navList(current, { tiles: false })}
    <ul class="nav"><li><a class="nav__item" href="${SETTINGS.href}">${icon(SETTINGS.icon, { size: 16 })}${SETTINGS.label}</a></li></ul></nav>
  </details>
</header>
<aside class="side">
  <a class="wm" href="dashboard.html" translate="no">TINNOX<span class="vh"> CMS</span></a>
  <button type="button" class="org"><span><span class="org__name">${ORG.name}</span><span class="org__meta">${ORG.meta}</span></span>${icon('chevrons-up-down', { size: 16 })}<span class="vh">, organisation</span></button>
  <nav aria-label="Sections">${navList(current)}</nav>
  <div class="side__foot">
    <a class="help" href="dashboard.html#how">${icon('circle-help', { size: 18 })}<span><strong>How publishing works</strong><span>Four steps, on the dashboard</span></span></a>
    <ul class="nav"><li><a class="nav__item" href="${SETTINGS.href}"><span class="nav__tile">${icon(SETTINGS.icon, { size: 16 })}</span>${SETTINGS.label}</a></li></ul>
  </div>
</aside>
<main class="main" id="main" tabindex="-1">
<div class="main__in">
  <div class="head">
    <div class="head__text">
      <h1>${h1}</h1>
      ${sub ? `<p class="head__sub">${sub}</p>` : ''}
    </div>
    <div class="head__actions">${emergency ? emergencyButton() : ''}${pushButton()}${whoButton()}</div>
  </div>
${body.trim()}
</div>
</main>
</div>`,
  });
}

/* ------------------------------------------------------------------------------------------
 * Dashboard
 * ---------------------------------------------------------------------------------------- */

function dayLine() {
  const rows = TODAY.map((s) => {
    const blocks = s.events
      .map(([a, b, label]) => {
        const on = NOW >= a && NOW < b;
        const cls = `ev${on ? ' ev--now' : ''}${b > DAY.to ? ' ev--open-end' : ''}${a < DAY.from ? ' ev--open-start' : ''}`;
        return `<span class="${cls}" style="--s:${pct(a).toFixed(2)};--w:${(pct(b) - pct(a)).toFixed(2)}"><span>${esc(label)}<span class="vh">, ${range(a, b)}${on ? ', on now' : ''}</span></span></span>`;
      })
      .join('');
    return `<li class="day__row"><a class="day__name" href="schedules.html">${esc(s.name)}<span class="vh">, ${s.screens} screens</span></a><div class="day__track">${blocks}</div></li>`;
  }).join('');
  const ticks = [];
  for (let h = DAY.from; h < DAY.to; h += 2) ticks.push(h);
  const axis = ticks.map((h) => `<span><b>${hour(h)}</b>${h + 2 === DAY.to ? `<em>${hour(DAY.to)}</em>` : ''}</span>`).join('');
  const onScreens = TODAY.reduce((n, s) => n + s.screens, 0);
  const list = TODAY.flatMap((s) => s.events.map(([a, b, label]) => ({ a, b, label, s: s.name })))
    .sort((x, y) => x.a - y.a || x.b - y.b)
    .map((e) => {
      const on = NOW >= e.a && NOW < e.b;
      return `<li><span class="day__what"><strong>${esc(e.label)}</strong><span>${esc(e.s)}</span></span><span class="day__time num">${range(e.a, e.b)}${on ? ' <span class="day__on">On now</span>' : ''}</span></li>`;
    })
    .join('');
  return `
  <div class="day">
    <div class="day__head"><p><strong>Monday’s weekly events</strong>, from the ${TODAY.length} schedules in use on ${onScreens} screens</p><a href="schedules.html">All schedules</a></div>
    <div class="day__chart">
      <div class="day__axis" style="--n:${ticks.length}" aria-hidden="true">${axis}</div>
      <div class="day__now" style="--now:${pct(NOW).toFixed(2)}" aria-hidden="true"><span>Now ${clock(NOW)}</span></div>
      <ul>${rows}</ul>
    </div>
    <ul class="day__list">${list}</ul>
  </div>`;
}

function buildingCard(b) {
  return `<li class="card bcard">
    ${poster(b.art, { alt: `Assigned to most screens: ${b.most}` })}
    <div class="bcard__body">
      <h3 class="bcard__name"><a href="screens.html">${esc(b.name)}</a></h3>
      <p class="bcard__st">${st(b.line[0], b.line[1])}${b.line[1].startsWith('All') ? '' : ` <span class="muted">of ${b.screens}</span>`}</p>
    </div>
  </li>`;
}

function dashboard() {
  const city = BUILDINGS.filter((b) => b.campus === 'City');
  const body = `
<section class="today" aria-labelledby="today-h">
  <div class="today__left">
    <p class="today__eyebrow">Today on campus</p>
    <h2 class="today__date" id="today-h">Monday 22 February</h2>
    <ul class="counts">${COUNTERS.map((c) => `<li><a class="count" href="screens.html"><span class="count__n num">${c.n}</span><span class="count__label">${icon(c.icon, { size: 15 })}${c.label}</span><span class="count__hint">${c.hint}</span></a></li>`).join('')}</ul>
  </div>
  ${dayLine()}
</section>

<section class="strip" aria-labelledby="changes-h">
  <span class="strip__n num" aria-hidden="true">${WAITING}</span>
  <p class="strip__text"><strong id="changes-h">${WAITING} screens have changes waiting</strong>: Student Hub, main stair wall; Student Hub, café queue and 4 more.<br>Nothing changes on a screen until you press Push to screens.</p>
  <a class="btn btn--sm" href="screens.html">Review and push</a>
</section>

<div class="grid-2 dash-row">
  <section aria-labelledby="b-h">
    <div class="sec-head">
      <h2 id="b-h">Buildings</h2>
      <div class="sec-head__end">
        <div class="seg" role="group" aria-label="Campus">
          <button type="button" class="seg__opt" aria-pressed="true">City campus <span class="seg__n">8</span></button>
          <button type="button" class="seg__opt" aria-pressed="false">Riverbend <span class="seg__n">4</span></button>
        </div>
      </div>
    </div>
    <ul class="bgrid">${city.map(buildingCard).join('')}</ul>
    <p class="small muted bnote">Buildings are screen tags. A poster is the content assigned to most of a building’s screens, not a picture of a screen.</p>
  </section>

  <div class="stack">
    <section class="card card--pad" aria-labelledby="c-h">
      <div class="card__head"><h2 id="c-h">Wayfinding closures<span class="count-pill">${CLOSURES.length}</span></h2><a class="link link--go small" href="apps.html">Maps${icon('chevron-right', { size: 15 })}</a></div>
      <ul class="rows">${CLOSURES.map((c) => `<li><span class="tile tile--warn">${own(c.icon)}</span><span class="rows__main"><span class="rows__title">${c.kind} · ${esc(c.place)}</span><span class="rows__sub">${esc(c.reason)} · ${esc(c.until)}</span></span></li>`).join('')}</ul>
      <p class="card__note">Maps on visitors’ phones route around these now.</p>
    </section>
    <section class="card card--pad" aria-labelledby="a-h">
      <div class="card__head"><h2 id="a-h">Needs attention<span class="count-pill">${ATTENTION.length}</span></h2><a class="link link--go small" href="screens.html">All screens${icon('chevron-right', { size: 15 })}</a></div>
      <ul class="rows">${ATTENTION.map((a) => `<li><span class="rows__main"><span class="rows__title"><a href="screens.html">${esc(a.name)}</a></span><span class="rows__sub rows__sub--st">${st(a.status)}<span>${esc(a.report)}</span></span></span></li>`).join('')}</ul>
    </section>
  </div>
</div>

<div class="grid-2 dash-row dash-row--next">
  <section class="card card--pad" aria-labelledby="r-h">
    <div class="card__head"><h2 id="r-h">Recent activity</h2><a class="link link--go small" href="#">Audit log${icon('chevron-right', { size: 15 })}</a></div>
    <ul class="feed">${ACTIVITY.map((a) => `<li><span class="avatar avatar--lg${a.c ? ` avatar--${a.c}` : ''}" aria-hidden="true">${a.i}</span><span><span class="feed__what"><strong>${esc(a.what)}</strong>${a.obj ? `: ${esc(a.obj)}` : ''}</span><span class="feed__who">${esc(a.who)}</span></span><span class="feed__when">${esc(a.when)}</span></li>`).join('')}</ul>
  </section>
  <div class="stack">
  <section class="card card--pad" aria-labelledby="l-h">
    <div class="card__head"><h2 id="l-h">Library</h2><a class="link link--go small" href="media.html">All media${icon('chevron-right', { size: 15 })}</a></div>
    <div class="lib">
      <div class="lib__tile"><span class="lib__n num">${num(TOTAL.media)}</span><span class="lib__l">media files</span></div>
      <div class="lib__tile"><span class="lib__n num">${TOTAL.playlists}</span><span class="lib__l">playlists</span></div>
    </div>
    <p class="kv"><span>Media being prepared</span><span class="st st--warn">${icon('loader', { size: 15 })}1 processing</span></p>
    <p class="kv"><span>Storage</span><span class="num">61.4 GB of 150 GB used</span></p>
    <div class="meter" style="--w:40.9"><span></span></div>
  </section>
  <section class="card card--pad" aria-labelledby="p-h">
    <div class="card__head"><h2 id="p-h">People and alerts</h2><a class="link link--go small" href="#">Users${icon('chevron-right', { size: 15 })}</a></div>
    <p class="people"><strong class="num">46 people</strong> can sign in to this organisation.</p>
    <dl class="roles">
      <div><dt>Owners</dt><dd class="num">2</dd></div>
      <div><dt>Admins</dt><dd class="num">4</dd></div>
      <div><dt>Editors</dt><dd class="num">31</dd></div>
      <div><dt>Viewers</dt><dd class="num">9</dd></div>
    </dl>
    <p class="card__note">${icon('mail', { size: 15 })}An e-mail goes to 3 addresses when a screen stops reporting.</p>
  </section>
  </div>
</div>

<section class="card card--pad dash-row" id="how" aria-labelledby="h-h">
  <div class="card__head"><h2 id="h-h">How publishing works</h2><p class="small muted">Four steps, the same for every building.</p></div>
  <ol class="steps">
    <li class="step"><span class="step__n" aria-hidden="true">1</span><h3><a href="media.html">Add media</a></h3><p>Upload an image, a video or a PDF, or add a web page.</p></li>
    <li class="step"><span class="step__n" aria-hidden="true">2</span><h3><a href="playlists.html">Put it in a playlist</a></h3><p>Set the order and the seconds each item stays on screen.</p></li>
    <li class="step"><span class="step__n" aria-hidden="true">3</span><h3><a href="screens.html">Assign it to screens</a></h3><p>A screen takes one playlist, one schedule or one layout.</p></li>
    <li class="step"><span class="step__n" aria-hidden="true">4</span><h3>Push to screens</h3><p>Nothing changes on a screen until you push.</p></li>
  </ol>
</section>`;
  return shell({
    current: 'dashboard',
    title: 'Dashboard',
    sub: `${TOTAL.screens} screens in ${TOTAL.buildings} buildings, as each player last reported.`,
    emergency: true,
    body,
  });
}

/* ------------------------------------------------------------------------------------------
 * Parts the list pages share
 * ---------------------------------------------------------------------------------------- */

const search = (label) =>
  `<label class="search"><span class="vh">${label}</span>${icon('search', { size: 17 })}<input type="search" name="q" placeholder="${label}" autocomplete="off"></label>`;
const chip = (text, { on = false, n = null, dot = '' } = {}) =>
  `<button type="button" class="chip" aria-pressed="${on}">${dot ? `<span class="dot dot--${dot}"></span>` : ''}${text}${n === null ? '' : ` <span class="chip__n">${n}</span>`}</button>`;
const viewToggle = (view) =>
  `<div class="seg seg--icons" role="group" aria-label="View"><button type="button" class="seg__opt" aria-pressed="${view === 'list'}">${icon('list', { size: 17 })}<span class="vh">List</span></button><button type="button" class="seg__opt" aria-pressed="${view === 'grid'}">${icon('layout-grid', { size: 17 })}<span class="vh">Grid</span></button></div>`;
const refresh = () => `<button type="button" class="iconbtn">${icon('refresh-cw', { size: 18 })}<span class="vh">Refresh</span></button>`;
const create = (text) => `<button type="button" class="btn btn--primary">${icon('plus', { size: 17 })}${text}</button>`;
const more = (what) => `<button type="button" class="rowbtn">${icon('ellipsis', { size: 18 })}<span class="vh">Actions for ${esc(what)}</span></button>`;
function pager({ per, range, inside = false }) {
  return `<nav class="pager${inside ? ' pager--in' : ''}" aria-label="Pages">
    <label for="per">Per page</label><span class="select"><select id="per" name="per"><option>${per}</option></select>${icon('chevron-down', { size: 16 })}</span>
    <span class="pager__range">${range}</span>
    <button type="button" class="iconbtn" aria-disabled="true">${icon('chevron-left', { size: 18 })}<span class="vh">Previous page</span></button>
    <button type="button" class="iconbtn">${icon('chevron-right', { size: 18 })}<span class="vh">Next page</span></button>
  </nav>`;
}
const KIND = { Image: 'image', Video: 'film', 'PDF document': 'file-text', 'Web page': 'globe' };

/* ------------------------------------------------------------------------------------------
 * Media
 * ---------------------------------------------------------------------------------------- */

const MEDIA = [
  { name: 'Guild election, vote.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Events', 'pink'], art: 'guild-vote' },
  { name: 'Welcome to Wrenfield.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Orientation', 'amber'], art: 'welcome' },
  { name: 'This is Wrenfield.mp4', kind: 'Video', details: '1920 × 1080 px · 0:45', tag: ['Orientation', 'amber'], art: 'this-is-wrenfield' },
  { name: 'Find your way.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Wayfinding', 'sky'], art: 'find-your-way' },
  { name: 'Clubs and societies fair.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Events', 'pink'], art: 'clubs-fair' },
  { name: 'Orientation desk.png', kind: 'Image', details: '1080 × 1920 px', tag: ['Orientation', 'amber'], art: 'start-here', tall: true },
  { name: 'Library open late.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Library', 'teal'], art: 'library-late' },
  { name: 'Shuttle timetable.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Wayfinding', 'sky'], art: 'shuttle' },
  { name: 'Semester 1 key dates.pdf', kind: 'PDF document', details: '2 pages', tag: ['Faculties', 'violet'], art: 'key-dates' },
  { name: 'Library opening hours', kind: 'Web page', details: 'library.wrenfield.example/hours', tag: ['Library', 'teal'], art: 'web-library-hours' },
  { name: 'Sports Centre classes.mp4', kind: 'Video', details: 'Being prepared', tag: ['Sport', 'green'], state: 'Processing' },
  { name: 'Careers expo.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Events', 'pink'], art: 'careers-expo' },
  { name: 'Open day 2026 recap.mov', kind: 'Video', details: '', tag: null, state: 'Failed', why: 'The video codec is not supported. Re-encode the video as H.264 in an MP4 container.' },
  { name: 'Public lecture, rivers.png', kind: 'Image', details: '1920 × 1080 px', tag: ['Events', 'pink'], art: 'public-lecture' },
  { name: 'Student Hub café menu.png', kind: 'Image', details: '1080 × 1920 px', tag: ['Campus life', 'green'], art: 'hub-menu', tall: true },
];

function mediaCard(m) {
  const state = m.state ?? 'Ready';
  const pic =
    state === 'Processing'
      ? `<span class="poster poster--state poster--wait"><span>${icon('loader', { size: 15 })}Processing</span></span>`
      : state === 'Failed'
        ? `<span class="poster poster--state poster--fail">${icon('triangle-alert', { size: 26 })}</span>`
        : poster(m.art, { tall: m.tall });
  const status =
    state === 'Ready'
      ? `<span class="st st--ok">${icon('circle-check', { size: 15 })}Ready</span>`
      : state === 'Processing'
        ? `<span class="st st--warn">${icon('loader', { size: 15 })}Processing</span>`
        : `<span class="st st--danger">${icon('octagon-alert', { size: 15 })}Failed</span>`;
  return `<li class="card mcard">
    ${pic}
    <div class="mcard__body">
      <h2 class="mcard__name"><a href="#">${esc(m.name)}</a></h2>
      ${m.why ? `<p class="mcard__why">${esc(m.why)}</p>` : `<p class="mcard__meta">${icon(KIND[m.kind], { size: 15 })}<span>${m.kind} · ${esc(m.details)}</span></p>`}
      ${m.why ? '' : `<p class="mcard__foot">${m.tag ? `<span class="tag"><span class="dot dot--${m.tag[1]}"></span>${m.tag[0]}</span>` : ''}${status}</p>`}
      ${m.why ? `<p class="mcard__foot">${status}</p>` : ''}
    </div>
  </li>`;
}

function media() {
  const body = `
<div class="bar">
  <div class="bar__start">
    ${search('Search media')}
    <span class="bar__sep" aria-hidden="true"></span>
    ${chip('Ready')}${chip('Processing', { n: 1 })}${chip('Failed', { n: 1 })}
    <span class="bar__sep" aria-hidden="true"></span>
    ${chip('Orientation', { dot: 'amber' })}${chip('Events', { dot: 'pink' })}${chip('Wayfinding', { dot: 'sky' })}
  </div>
  <div class="bar__end">${create('Add media')}</div>
</div>
<div class="bar">
  <div class="bar__start" role="group" aria-label="Folders">
    ${chip('All', { on: true, n: 412 })}${chip('Orientation', { n: 38 })}${chip('Events', { n: 96 })}${chip('Library', { n: 44 })}${chip('Faculties', { n: 168 })}${chip('Campus life', { n: 66 })}
    <button type="button" class="chip chip--add">${icon('folder-plus', { size: 16 })}New folder</button>
  </div>
  <div class="bar__end">
    <label class="vh" for="sort">Sort</label><span class="select"><select id="sort" name="sort"><option>Newest first</option></select>${icon('chevron-down', { size: 16 })}</span>
    ${viewToggle('grid')}${refresh()}
  </div>
</div>
<ul class="mgrid page-body">${MEDIA.map(mediaCard).join('')}</ul>
${pager({ per: 15, range: '1 to 15 of 412' })}`;
  return shell({ current: 'media-all', title: 'All media', sub: `${num(TOTAL.media)} files · 61.4 GB of 150 GB used`, body });
}

/* ------------------------------------------------------------------------------------------
 * Apps
 * ---------------------------------------------------------------------------------------- */

const APPS = [
  ['Campus clock', 'Clock', 'clock', '6 playlists', '12 Feb 2027'],
  ['Campus map code', 'QR code', 'qr-code', '7 playlists', '8 Feb 2027'],
  ['Campus notices', 'Ticker', 'move-horizontal', '5 playlists', '19 Feb 2027'],
  ['Census date', 'Countdown', 'timer', '1 playlist', '15 Feb 2027'],
  ['Guild election, scan to vote', 'QR code', 'qr-code', '1 playlist', 'Today, 8:22 am'],
  ['Library hours this week', 'Ticker', 'move-horizontal', '2 playlists', '19 Feb 2027'],
  ['Library level directory', 'Directory', 'list-ordered', '1 playlist', '10 Feb 2027'],
  ['Room change notice', 'Text', 'type', 'Not used', '3 Feb 2027'],
  ['Science building directory', 'Directory', 'list-ordered', '2 playlists', '10 Feb 2027'],
  ['Semester 1 starts', 'Countdown', 'timer', '3 playlists', '15 Feb 2027'],
  ['Today’s date', 'Date', 'calendar-days', '4 playlists', '12 Feb 2027'],
];

/**
 * The City campus as a small map, in the hand of the sign-in scene: stone footprints, a lawn,
 * trees, paths that bend. The route goes round the closed Lawn walk; the three closures are the
 * dashboard's. The names are HTML over the picture, so they stay text. It is no real campus.
 */
const MAP = { w: 690, h: 228 };
const MARK = { route: '#1b4a3b', here: '#f0b041', pin: '#b3471f', shut: '#8a4b00', stone: '#f3ecdf', shade: '#e2d6bf', lawn: '#235847', lawn2: '#2c6a55' };
const tree = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const closed = (x, y) => `<g transform="translate(${x} ${y})"><circle r="8.500" fill="${MARK.shut}" stroke="${S.path}" stroke-width="2"/><path d="M-4 0h8" stroke="${S.path}" stroke-width="2" stroke-linecap="round"/></g>`;
ART['campus-map.svg'] = svg(MAP.w, MAP.h, `
<rect width="${MAP.w}" height="${MAP.h}" fill="${S.sky}"/>
<path d="M0 0h690v14C560 26 470 4 345 12S120 28 0 16z" fill="${S.ground}"/>
<path d="M0 228h690v-16c-130-12-230 8-345 2S110 204 0 214z" fill="${S.ground}"/>
<!-- the lawn -->
<path d="M212 120c0-26 58-32 133-32s133 6 133 32-58 32-133 32-133-6-133-32z" fill="${MARK.lawn}"/>
<path d="M236 120c12-16 60-22 109-22s97 6 109 22" fill="none" stroke="${MARK.lawn2}" stroke-width="2" stroke-linecap="round" stroke-dasharray="2 9"/>
<!-- paths -->
<g fill="none" stroke="${S.path}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">
<path d="M192 120C196 92 250 84 345 84S494 92 498 120"/>
<path d="M192 120C196 148 250 156 345 156S494 148 498 120"/>
<path d="M192 120C250 108 300 132 345 120S440 108 498 120"/>
<path d="M192 120C140 118 80 130 10 126"/>
<path d="M498 120C560 118 620 128 680 122"/>
<path d="M76 92C78 106 90 117 106 122"/>
<path d="M248 72C250 80 262 82 270 87"/>
<path d="M404 80v6"/>
<path d="M534 92C528 104 512 114 498 120"/>
<path d="M92 166C96 150 110 134 128 125"/>
<path d="M294 164v-8"/>
<path d="M432 170C432 164 430 160 428 154"/>
<path d="M596 160C594 146 580 132 560 124"/>
</g>
<!-- buildings: Library, Science, Engineering, Health Sciences, Arts and Law, Student Hub, Business School, Chancellery -->
<g fill="${MARK.stone}">
<path d="M38 24h118v36h-44v32H38z"/>
<path d="M196 20h84v14h20v38H196z"/>
<path d="M338 22h132v28h-46v30h-40V50h-46z"/>
<path d="M522 32l112-10 10 60-114 10z"/>
<path d="M36 166h112v50h-30v-22H66v22H36z"/>
<rect x="232" y="164" width="124" height="52" rx="16"/>
<path d="M398 170h70v18h46v30H398z"/>
<rect x="550" y="160" width="92" height="52" rx="4"/>
</g>
<g fill="none" stroke="${MARK.shade}" stroke-width="2" stroke-linecap="round">
<path d="M46 32h102M46 68v16"/><path d="M204 28h68M204 64h88"/><path d="M346 30h116M392 58v14M416 58v14"/><path d="M532 40l96-8"/>
<path d="M44 174h96M44 190v18M140 190v18"/><path d="M406 178h54M406 210h100"/><path d="M558 204h76"/>
</g>
<circle cx="334" cy="198" r="8" fill="${MARK.shade}"/><circle cx="334" cy="198" r="3.500" fill="${MARK.lawn}"/>
<rect x="621" y="166" width="14" height="14" rx="2" fill="${S.roof}"/>
<g fill="${S.roof}"><rect x="68" y="88" width="16" height="5" rx="2"/><rect x="240" y="68" width="16" height="5" rx="2"/><rect x="396" y="76" width="16" height="5" rx="2"/><rect x="526" y="88" width="16" height="5" rx="2" transform="rotate(-5 534 90)"/><rect x="84" y="165" width="16" height="5" rx="2"/><rect x="286" y="163" width="16" height="5" rx="2"/><rect x="424" y="169" width="16" height="5" rx="2"/><rect x="588" y="159" width="16" height="5" rx="2"/></g>
<!-- trees -->
${[[176, 34, 8, S.leaf], [187, 48, 6, S.leaf2], [318, 36, 7, S.leaf2], [324, 56, 5, S.leaf], [494, 42, 7, S.leaf], [506, 60, 5, S.leaf2], [664, 98, 8, S.leaf], [674, 84, 5, S.leaf2], [22, 104, 7, S.leaf], [32, 150, 6, S.leaf2], [176, 186, 8, S.leaf], [190, 202, 6, S.leaf2], [206, 178, 5, S.leaf2], [374, 186, 7, S.leaf], [382, 204, 5, S.leaf2], [532, 196, 8, S.leaf], [543, 178, 5, S.leaf2], [660, 196, 8, S.leaf2], [670, 178, 5, S.leaf], [252, 104, 5, S.leaf], [436, 137, 5, S.leaf], [420, 102, 4, S.leaf2], [270, 138, 4, S.leaf2]].map(([x, y, r, f]) => tree(x, y, r, f)).join('')}
<!-- the Lawn walk is closed; the route goes round by the north path -->
<path d="M192 120C250 108 300 132 345 120S440 108 498 120" fill="none" stroke="${MARK.shut}" stroke-width="7" stroke-dasharray="3 5"/>
<path d="M596 160C594 146 580 132 560 124C540 119 518 119 498 120C494 92 440 84 345 84S196 92 192 120C162 119 132 120 106 122C90 117 78 106 76 96" fill="none" stroke="${MARK.route}" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="0.100 7"/>
${closed(345, 120)}${closed(138, 42)}${closed(288, 54)}
<g transform="translate(76 90)"><path d="M0 9c-6-7-9-11-9-15a9 9 0 0 1 18 0c0 4-3 8-9 15z" fill="${MARK.pin}" stroke="${S.path}" stroke-width="1.500"/><circle cy="-6" r="3" fill="${S.path}"/></g>
<g transform="translate(596 160)"><circle r="8.500" fill="${S.dark}"/><circle r="6.200" fill="${S.path}"/><circle r="4" fill="${MARK.here}"/></g>
<g fill="${S.path}" opacity=".8"><path d="M664 16l5 12-5-3-5 3z"/><text x="664" y="40" font-size="8" font-weight="800" text-anchor="middle">N</text></g>`);

const MAP_LABELS = [
  [84, 44, 'Library'], [240, 50, 'Science'], [404, 37, 'Engineering'], [580, 57, 'Health Sciences'],
  [92, 181, 'Arts and Law'], [286, 184, 'Student Hub'], [456, 204, 'Business School'], [594, 191, 'Chancellery'],
];
function campusMap() {
  const label = (x, y, text, cls = '') => `<span class="map__l${cls ? ` map__l--${cls}` : ''}" style="--x:${((x / MAP.w) * 100).toFixed(2)};--y:${((y / MAP.h) * 100).toFixed(2)}">${text}</span>`;
  return `<img src="art/campus-map.svg" width="${MAP.w}" height="${MAP.h}" alt="Map of the City campus: eight buildings round a lawn. A route runs from the Chancellery round the north of the lawn to the Library, because the Lawn walk is closed. Closures are marked at the Library lift, the Science east stair and the Lawn walk.">
<div aria-hidden="true">${MAP_LABELS.map(([x, y, text]) => label(x, y, text)).join('')}${label(300, 104, 'Lawn walk', 'lawn')}</div>`;
}

function apps() {
  const rows = APPS.map(
    ([name, type, ic, used, when]) => `<tr>
      <td><div class="cell-name"><span class="tile tile--app">${icon(ic, { size: 18 })}</span><a href="#">${esc(name)}</a></div></td>
      <td>${type}</td><td${used === 'Not used' ? ' class="muted"' : ''}>${used}</td><td class="num">${when}</td><td class="r">${more(name)}</td></tr>`,
  ).join('');
  const body = `
<section class="card way" aria-labelledby="way-h">
  <div>
    <div class="way__lead"><span class="tile tile--app">${icon('map', { size: 18 })}</span><h2 id="way-h">Wayfinding</h2></div>
    <p>Indoor and outdoor maps that visitors open on their phone from a printed code, or use on a touch screen: search a place, then follow the route.</p>
    <dl class="facts">
      <dt>Maps</dt><dd>City campus, Riverbend campus</dd>
      <dt>Printed codes</dt><dd>14 links in use</dd>
      <dt>Closures today</dt><dd>1 lift, 1 stair, 1 path</dd>
    </dl>
    <div class="way__go"><a class="btn" href="#">${icon('arrow-right', { size: 16 })}Open maps</a></div>
  </div>
  <div>
    <div class="map">${campusMap()}</div>
    <ul class="legend" aria-hidden="true">
      <li><span class="lg lg--here"></span>You are here</li>
      <li><span class="lg lg--route"></span>Route on a phone</li>
      <li><span class="lg lg--to">${icon('map-pin', { size: 15 })}</span>Destination</li>
      <li><span class="lg lg--shut"></span>Closure: routes go round it</li>
    </ul>
  </div>
</section>

<div class="bar dash-row">
  <div class="bar__start">
    ${search('Search apps')}
    <label class="vh" for="type">Type</label><span class="select"><select id="type" name="type"><option>All types</option></select>${icon('chevron-down', { size: 16 })}</span>
  </div>
  <div class="bar__end">${refresh()}${create('Create app')}</div>
</div>
<div class="card page-body">
  <table class="tbl">
    <caption class="vh">Apps</caption>
    <thead><tr><th scope="col"><span class="tbl__sort">Name${icon('arrow-up', { size: 14 })}</span></th><th scope="col">Type</th><th scope="col">Used in</th><th scope="col">Updated</th><th scope="col"><span class="vh">Actions</span></th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</div>`;
  return shell({ current: 'apps', title: 'Apps', sub: `${TOTAL.apps} apps and Wayfinding`, body });
}

/* ------------------------------------------------------------------------------------------
 * Playlists
 * ---------------------------------------------------------------------------------------- */

const OPEN_PLAYLIST = {
  name: 'Guild noticeboard',
  desc: 'Student Guild: the election, clubs and what is on tonight.',
  seq: [
    { name: 'Guild election, vote.png', kind: 'Image', secs: '10 s', art: 'guild-vote' },
    { name: 'Guild election, scan to vote', kind: 'QR code', secs: '12 s', app: 'qr-code' },
    { name: 'Clubs and societies fair.png', kind: 'Image', secs: '10 s', art: 'clubs-fair' },
    { name: 'Tonight on campus.png', kind: 'Image', secs: '10 s', art: 'tonight' },
    { name: 'This is Wrenfield.mp4', kind: 'Video', secs: '0:45', art: 'this-is-wrenfield' },
    { name: 'Walking back late.png', kind: 'Image', secs: '8 s', art: 'walk-safe' },
  ],
};
const PLAYLISTS = [
  { name: 'Welcome to Wrenfield', desc: 'Default loop for orientation week.', items: 7, len: '1:48', screens: 0, mod: '19 Feb 2027', arts: ['welcome', 'this-is-wrenfield'] },
  { name: 'Find your way', desc: 'Maps, shuttle and orientation desk.', items: 4, len: '0:45', screens: 0, mod: '17 Feb 2027', arts: ['find-your-way', 'shuttle'] },
  { name: 'Library today', desc: 'Hours, tours and study spaces.', items: 5, len: '0:58', screens: 0, mod: '18 Feb 2027', arts: ['library-late', 'web-library-hours'] },
  { name: 'Science faculty notices', desc: 'Exams, lectures and key dates.', items: 6, len: '1:10', screens: 7, mod: '16 Feb 2027', arts: ['exam-timetable', 'public-lecture'] },
  { name: 'Engineering notices', desc: 'Expo, placements, employer visits.', items: 5, len: '0:55', screens: 4, mod: '15 Feb 2027', arts: ['careers-expo', 'key-dates'] },
  { name: 'Health Sciences notices', desc: 'Clinic hours and placements.', items: 4, len: '0:40', screens: 5, mod: '12 Feb 2027', arts: ['flu-clinic', 'key-dates'] },
  { name: 'Sports Centre notices', desc: 'Classes, pool lanes and courts.', items: 6, len: '1:05', screens: 0, mod: '12 Feb 2027', arts: ['sport-classes', 'walk-safe'] },
  { name: 'Tonight on campus', desc: 'Events tonight and the security walk.', items: 5, len: '0:50', screens: 0, mod: '19 Feb 2027', arts: ['tonight', 'walk-safe'] },
];

function playlists() {
  const o = OPEN_PLAYLIST;
  const seq = o.seq
    .map(
      (it, i) => `<li>
      ${it.app ? `<span class="poster poster--app">${icon(it.app, { size: 30 })}<span>QR code</span></span>` : poster(it.art)}
      <span class="seq__name">${esc(it.name)}</span>
      <span class="seq__meta"><span class="seq__n" aria-hidden="true">${i + 1}</span>${it.kind} · ${it.secs}</span>
    </li>`,
    )
    .join('');
  const cards = PLAYLISTS.map(
    (p) => `<li class="card pcard">
      <div class="collage">${poster(p.arts[0])}<div class="collage__side">${poster(p.arts[1])}<span class="collage__more">${p.items - 2} more</span></div></div>
      <h3><a href="#">${esc(p.name)}</a></h3>
      <p class="pcard__desc">${esc(p.desc)}</p>
      <dl class="pcard__facts">
        <div><dt class="vh">Items</dt><dd class="num">${p.items} items</dd></div>
        <div><dt class="vh">Length</dt><dd class="num">${p.len}</dd></div>
        <div><dt class="vh">Screens</dt><dd class="num">${p.screens} ${p.screens === 1 ? 'screen' : 'screens'}</dd></div>
        <div><dt class="vh">Modified</dt><dd class="num muted">${p.mod}</dd></div>
      </dl>
    </li>`,
  ).join('');
  const body = `
<div class="bar">
  <div class="bar__start">${search('Search playlists')}</div>
  <div class="bar__end">${viewToggle('grid')}${refresh()}${create('New playlist')}</div>
</div>

<section class="card open open--split page-body" aria-labelledby="open-h">
  <div class="open__info">
    <p class="eyebrow">Open playlist · modified today, 8:31 am</p>
    <h2 id="open-h">${o.name}</h2>
    <p class="open__desc">${o.desc}</p>
    <ul class="pills">
      <li class="pill">${icon('list-ordered', { size: 15 })}6 items</li>
      <li class="pill">${icon('clock', { size: 15 })}Length 1:35</li>
      <li class="pill">${icon('blend', { size: 15 })}Fade</li>
      <li class="pill">${icon('shuffle', { size: 15 })}Shuffle off</li>
      <li class="pill">${icon('monitor', { size: 15 })}6 screens</li>
      <li class="pill pill--warn">${icon('send', { size: 15 })}Changes waiting</li>
    </ul>
  </div>
  <div class="open__seq">
    <div class="open__seq-head"><h3>Sequence</h3><a class="btn btn--sm" href="#">${icon('pencil', { size: 15 })}Edit playlist</a></div>
    <ol class="seq">${seq}</ol>
  </div>
</section>

<section class="dash-row" aria-labelledby="all-h">
  <div class="sec-head"><h2 id="all-h">All playlists</h2><p class="small muted">Screens counts the screens that have the playlist assigned directly.</p></div>
  <ul class="pgrid">${cards}</ul>
  ${pager({ per: 8, range: '1 to 8 of 58' })}
</section>`;
  return shell({ current: 'playlists', title: 'Playlists', sub: `${TOTAL.playlists} playlists`, body });
}

/* ------------------------------------------------------------------------------------------
 * Layouts
 * ---------------------------------------------------------------------------------------- */

const zone = (x, y, w, h, inner, cls = '') => `<div class="lay__z${cls ? ` lay__z--${cls}` : ''}" style="--x:${x};--y:${y};--w:${w};--h:${h}">${inner}</div>`;
const zArt = (x, y, w, h, art, tall = false) => zone(x, y, w, h, `<img src="art/${art}.svg" alt="" width="${tall ? 270 : 480}" height="${tall ? 480 : 270}">`);
const zTicker = (x, y, w, h, text) => zone(x, y, w, h, esc(text), 'ticker');
const zClock = (x, y, w, h) => zone(x, y, w, h, '8:50<small>Mon 22 Feb</small>', 'clock');
const zClockBand = (x, y, w, h) => zone(x, y, w, h, '8:50 am', 'ticker lay__z--mid');
const zList = (x, y, w, h, title) => zone(x, y, w, h, `${esc(title)}<i></i><i></i><i></i><i></i><i></i>`, 'list');
const zQr = (x, y, w, h) => zone(x, y, w, h, icon('qr-code', { size: 26 }), 'qr');

const LAYOUTS = [
  {
    name: 'Welcome with notices band', main: 'Welcome to Wrenfield', band: '12%', bandOf: 'Campus ticker', zones: 2, screens: 9, when: '19 Feb 2027', ar: '16 / 9',
    draw: zArt(0, 0, 100, 88, 'welcome') + zTicker(0, 88, 100, 12, 'Library open until 10 pm tonight   ·   Clubs fair, Lawn walk, 12 to 2 pm'),
  },
  {
    name: 'Library entry, four zones', main: 'Library today', band: '12%', bandOf: 'Library hours ticker', zones: 4, screens: 4, when: '18 Feb 2027', ar: '16 / 9',
    draw: zArt(0, 0, 68, 88, 'library-late') + zClock(68, 0, 32, 30) + zList(68, 30, 32, 58, 'Library levels') + zTicker(0, 88, 100, 12, 'Today 7:30 am to 10 pm   ·   Friday 7:30 am to 8 pm'),
  },
  {
    name: 'Student Hub menu board', main: 'Student Hub café menu', band: '14%', bandOf: 'Clock band', zones: 2, screens: 2, when: '16 Feb 2027', ar: '9 / 16', cls: 'tall',
    draw: zArt(0, 0, 100, 86, 'hub-menu', true) + zClockBand(0, 86, 100, 14),
  },
  {
    name: 'Sports Centre classes board', main: 'Sports Centre notices', band: '12%', bandOf: 'Campus ticker', zones: 3, screens: 3, when: '12 Feb 2027', ar: '16 / 9',
    draw: zArt(0, 0, 66, 88, 'sport-classes') + zArt(66, 0, 34, 88, 'start-here', true) + zTicker(0, 88, 100, 12, 'Pool lanes 3 and 4 closed for squad until 8 am'),
  },
  {
    name: 'Atrium wall, Business School', main: 'Business School notices', band: 'None', bandOf: '', zones: 2, screens: 1, when: '9 Feb 2027', ar: '8 / 3', cls: 'wide',
    draw: zArt(0, 0, 62, 100, 'this-is-wrenfield') + zArt(62, 0, 38, 100, 'exam-timetable'),
  },
  {
    name: 'Wayfinding totem', main: 'Find your way', band: '24%', bandOf: 'Map code band', zones: 2, screens: 5, when: '17 Feb 2027', ar: '9 / 16', cls: 'tall',
    draw: zArt(0, 0, 100, 76, 'start-here', true) + zQr(0, 76, 100, 24),
  },
];

function layouts() {
  const cards = LAYOUTS.map(
    (l) => `<li class="card lcard">
      <div class="lay-stage"><div class="lay${l.cls ? ` lay--${l.cls}` : ''}" style="--ar:${l.ar}" aria-hidden="true">${l.draw}</div></div>
      <h2><a href="#">${esc(l.name)}</a></h2>
      <dl class="lfacts">
        <dt>Main zone</dt><dd>${esc(l.main)}</dd>
        <dt>Band</dt><dd>${l.band === 'None' ? '<span class="muted">None</span>' : `${l.band} · ${esc(l.bandOf)}`}</dd>
      </dl>
      <p class="lcard__foot"><span><strong>${l.zones} zones</strong> · ${l.screens} ${l.screens === 1 ? 'screen' : 'screens'}</span><span>Updated ${l.when}</span></p>
    </li>`,
  ).join('');
  const body = `
<div class="bar">
  <div class="bar__start">${search('Search layouts')}<p class="small muted">Two to four zones, each playing a playlist.</p></div>
  <div class="bar__end">${refresh()}${create('Create layout')}</div>
</div>
<ul class="lgrid page-body">${cards}</ul>
${pager({ per: 6, range: '1 to 6 of 14' })}`;
  return shell({ current: 'layouts', title: 'Layouts', sub: `${TOTAL.layouts} layouts`, body });
}

/* ------------------------------------------------------------------------------------------
 * Schedules
 * ---------------------------------------------------------------------------------------- */

const SCHEDULES = [
  { name: 'Exam period, City campus', def: 'Quiet please, exams', events: 1, screens: 0, when: '3 Feb 2027' },
  { name: 'Library, term hours', def: 'Library today', events: 2, screens: 12, when: '18 Feb 2027' },
  { name: 'Orientation week, City campus', def: 'Welcome to Wrenfield', events: 3, screens: 17, when: '19 Feb 2027', open: true },
  { name: 'Riverbend campus, weekdays', def: 'Riverbend notices', events: 2, screens: 7, when: '16 Feb 2027' },
  { name: 'Sports Centre, daily', def: 'Sports Centre notices', events: 2, screens: 5, when: '12 Feb 2027' },
];
const WEEK = { from: 7, to: 21 };
/** Weekly events of the open schedule: days (0 is Monday), start, end, playlist, tint. */
const WEEK_EVENTS = [
  { days: [0, 1, 2, 3, 4], a: 8, b: 11, name: 'Find your way', tint: 1 },
  { days: [0, 2], a: 12, b: 14, name: 'Clubs fair', tint: 2 },
  { days: [0, 1, 2, 3], a: 17, b: 21, name: 'Tonight on campus', tint: 4 },
];

function schedules() {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = WEEK.to - WEEK.from;
  const times = Array.from({ length: hours / 2 + 1 }, (_, i) => `<span style="--i:${i * 2}">${hour(WEEK.from + i * 2)}</span>`).join('');
  const cols = days
    .map((d, i) => {
      const evs = WEEK_EVENTS.filter((e) => e.days.includes(i))
        .map((e) => `<div class="wev${e.tint > 1 ? ` wev--${e.tint}` : ''}" style="--a:${e.a - WEEK.from};--d:${e.b - e.a}">${esc(e.name)}<small>${range(e.a, e.b)}</small></div>`)
        .join('');
      const now = i === 0 ? `<div class="week__now" style="--at:${(NOW - WEEK.from).toFixed(3)}" aria-hidden="true"></div>` : '';
      return `<div class="week__col${i === 0 ? ' week__col--today' : ''}" role="group" aria-label="${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]}">${evs}${now}</div>`;
    })
    .join('');
  const list = SCHEDULES.map(
    (c) => `<li class="card scard"${c.open ? ' aria-current="true"' : ''}>
      <h2><a href="#">${esc(c.name)}</a></h2>
      <p class="scard__d">Default playlist: ${esc(c.def)}</p>
      <p class="scard__f"><span>${icon('calendar-clock', { size: 15 })}${c.events} ${c.events === 1 ? 'event' : 'events'}</span><span>${icon('monitor', { size: 15 })}${c.screens} screens</span><span class="muted">Updated ${c.when}</span></p>
    </li>`,
  ).join('');
  const body = `
<div class="bar">
  <div class="bar__start">${search('Search schedules')}<p class="small muted">A default playlist, and weekly events that take over at their times.</p></div>
  <div class="bar__end">${refresh()}${create('Create schedule')}</div>
</div>
<div class="sched page-body">
  <ul class="slist">${list}</ul>
  <section class="card week" aria-labelledby="week-h">
    <div class="open__head">
      <div>
        <p class="eyebrow">Open schedule · the week</p>
        <h2 id="week-h">Orientation week, City campus</h2>
      </div>
      <div class="open__end"><a class="btn" href="#">${icon('pencil', { size: 16 })}Edit schedule</a></div>
    </div>
    <div class="week__meta"><p>Times are in the site’s time zone: City campus, Australia/Melbourne (AEDT). On 17 screens.</p><p class="week__nowkey"><i aria-hidden="true"></i>Now, Monday 8:50 am</p></div>
    <div class="week__grid" style="--hours:${hours};--hh:34px">
      <div></div>${days.map((d, i) => `<div class="week__day${i === 0 ? ' week__day--today' : ''}">${d}${i === 0 ? '<span>Today</span>' : ''}</div>`).join('')}
      <div class="week__times" aria-hidden="true">${times}</div>${cols}
    </div>
    <ul class="wkey">
      <li><strong>Welcome to Wrenfield</strong><span>Default playlist, all other times</span></li>
      <li class="k1"><strong>Find your way</strong><span>Mon to Fri, 8 to 11 am</span></li>
      <li class="k2"><strong>Clubs fair</strong><span>Mon and Wed, 12 to 2 pm</span></li>
      <li class="k4"><strong>Tonight on campus</strong><span>Mon to Thu, 5 to 9 pm</span></li>
    </ul>
  </section>
</div>`;
  return shell({ current: 'schedules', title: 'Schedules', sub: `${TOTAL.schedules} schedules`, body });
}

/* ------------------------------------------------------------------------------------------
 * Screens
 * ---------------------------------------------------------------------------------------- */

const CKIND = { playlist: 'list-video', schedule: 'calendar-days', layout: 'layout-template' };
const SCREEN_GROUPS = [
  {
    building: 'Engineering', campus: 'City campus', n: 8, sum: [['in_sync', '7 in sync'], ['not_reporting', '1 not reporting']],
    rows: [
      { name: 'Engineering, level 2 foyer', status: 'not_reporting', report: 'Last report 3 hours ago', content: 'Engineering notices', kind: 'playlist', canvas: '1920 × 1080', tags: [['Foyer', 'sky']], art: 'careers-expo' },
      { name: 'Engineering, north entry', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Orientation week, City campus', kind: 'schedule', canvas: '1920 × 1080', tags: [['Entry', 'amber']], art: 'find-your-way' },
      { name: 'Engineering, south entry', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Orientation week, City campus', kind: 'schedule', canvas: '1920 × 1080', tags: [['Entry', 'amber']], art: 'find-your-way' },
      { name: 'Engineering, level 1 workshop', status: 'in_sync', report: 'Last report 2 minutes ago', content: 'Engineering notices', kind: 'playlist', canvas: '1920 × 1080', tags: [['Teaching', 'violet']], art: 'careers-expo' },
      { name: 'Engineering, level 1 totem', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Wayfinding totem', kind: 'layout', canvas: '1080 × 1920', tags: [['Entry', 'amber']], art: 'start-here', shape: 'tall' },
      { name: 'Engineering, maker space', status: 'in_sync', report: 'Last report 2 minutes ago', content: 'Maker space ribbon', kind: 'playlist', canvas: '1920 × 360', tags: [['Teaching', 'violet']], art: 'led-careers', shape: 'strip' },
      { name: 'Engineering, level 3 lounge', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Engineering notices', kind: 'playlist', canvas: '1920 × 1080', tags: [['Lounge', 'green']], art: 'careers-expo' },
      { name: 'Engineering, level 4 tea room', status: 'in_sync', report: 'Last report 4 minutes ago', content: 'Engineering notices', kind: 'playlist', canvas: '1920 × 1080', tags: [['Staff', 'slate']], art: 'careers-expo' },
    ],
  },
  {
    building: 'Sports Centre', campus: 'Riverbend campus', n: 5, sum: [['in_sync', '4 in sync'], ['not_reporting', '1 not reporting']],
    rows: [
      { name: 'Sports Centre, entry', status: 'not_reporting', report: 'Last report 26 minutes ago', content: 'Sports Centre, daily', kind: 'schedule', canvas: '1920 × 1080', tags: [['Entry', 'amber']], art: 'sport-classes' },
      { name: 'Sports Centre, gym floor', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Sports Centre, daily', kind: 'schedule', canvas: '1920 × 1080', tags: [['Lounge', 'green']], art: 'sport-classes' },
      { name: 'Sports Centre, pool deck', status: 'in_sync', report: 'Last report 2 minutes ago', content: 'Sports Centre classes board', kind: 'layout', canvas: '1920 × 1080', tags: [['Lounge', 'green']], art: 'sport-classes' },
      { name: 'Sports Centre, courts', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Sports Centre classes board', kind: 'layout', canvas: '1920 × 1080', tags: [['Lounge', 'green']], art: 'sport-classes' },
    ],
  },
];

function screens() {
  const row = (r) => `<tr>
    <td><div class="cell-name"><span class="thumb"><span class="thumb__c${r.shape ? ` thumb__c--${r.shape}` : ''}"><img src="art/${r.art}.svg" alt="" width="${r.shape === 'tall' ? 270 : 480}" height="${r.shape === 'tall' ? 480 : r.shape === 'strip' ? 90 : 270}"></span></span><a href="#">${esc(r.name)}</a></div></td>
    <td>${st(r.status)}<span class="cell-sub">${r.report}</span></td>
    <td><div class="cell-content">${icon(CKIND[r.kind], { size: 15 })}<a href="#">${esc(r.content)}</a></div><span class="push">Up to date</span></td>
    <td>${r.campus}</td>
    <td class="num nowrap">${r.canvas}</td>
    <td><div class="tags">${r.tags.map(([t, c]) => `<span class="tag"><span class="dot dot--${c}"></span>${t}</span>`).join('')}</div></td>
    <td class="r">${more(r.name)}</td>
  </tr>`;
  const cols = '<colgroup><col class="c-name"><col class="c-status"><col class="c-content"><col class="c-site"><col class="c-canvas"><col class="c-tags"><col class="c-more"></colgroup>';
  const heads = '<tr><th scope="col">Name</th><th scope="col">Status</th><th scope="col">Content</th><th scope="col">Site</th><th scope="col">Canvas, px</th><th scope="col">Tags</th><th scope="col"><span class="vh">Actions</span></th></tr>';
  const groups = SCREEN_GROUPS.map(
    (g, i) => `<section aria-labelledby="grp-${i}">
    <div class="grp"><h2 class="grp__name" id="grp-${i}">${g.building}</h2><span class="grp__meta">${g.campus} · ${g.n} screens</span><span class="grp__sum">${g.sum.map(([k, t]) => st(k, t)).join('')}</span></div>
    <table class="tbl tbl--screens">
      <caption class="vh">Screens in ${g.building}</caption>
      ${cols}
      <thead class="vh">${heads}</thead>
      <tbody>${g.rows.map((r) => row({ ...r, campus: g.campus })).join('')}</tbody>
    </table>
  </section>`,
  ).join('');
  const tags = [['Engineering', 8], ['Sports Centre', 5], ['Library', 12], ['Student Hub', 14]];
  const body = `
<div class="bar">
  <div class="bar__start">
    ${search('Search screens')}
    <div class="seg" role="group" aria-label="Status">
      <button type="button" class="seg__opt" aria-pressed="true">All <span class="seg__n">86</span></button>
      <button type="button" class="seg__opt" aria-pressed="false">In sync <span class="seg__n">79</span></button>
      <button type="button" class="seg__opt" aria-pressed="false">Updating <span class="seg__n">3</span></button>
      <button type="button" class="seg__opt" aria-pressed="false">Needs attention <span class="seg__n">2</span></button>
      <button type="button" class="seg__opt" aria-pressed="false">Not paired <span class="seg__n">2</span></button>
    </div>
  </div>
  <div class="bar__end">${create('Add screen')}</div>
</div>
<div class="bar">
  <div class="bar__start" role="group" aria-label="Building tags">
    <span class="bar__label">Building tags</span>
    ${tags.map(([t, n]) => chip(t, { n })).join('')}
    <button type="button" class="chip chip--add">8 more${icon('chevron-down', { size: 15 })}</button>
  </div>
  <div class="bar__end">
    <label class="vh" for="order">Order</label><span class="select"><select id="order" name="order"><option>Needs attention first</option></select>${icon('chevron-down', { size: 16 })}</span>
    ${viewToggle('list')}${refresh()}
  </div>
</div>
<div class="card page-body scr">
  <table class="tbl tbl--screens" aria-hidden="true">${cols}<thead>${heads}</thead></table>
  ${groups}
  <div class="scr__foot"><p class="small muted">The small pictures show each screen’s assigned content, drawn from the library. They are not pictures of the screens.</p>${pager({ per: 15, range: '1 to 12 of 86' })}</div>
</div>`;
  return shell({
    current: 'screens',
    title: 'Screens',
    sub: `${TOTAL.screens} screens, as each player last reported. Screen licences: ${TOTAL.screens} of ${TOTAL.licences} in use.`,
    emergency: true,
    body,
  });
}

/* ------------------------------------------------------------------------------------------
 * Reports
 * ---------------------------------------------------------------------------------------- */

const REPORT = [
  {
    screen: 'Student Hub, main stair wall', meta: 'Student Hub · City campus · 1920 × 1080 px', plays: 21069, time: '90 h 15 min',
    rows: [
      ['This is Wrenfield.mp4', 'Video', 'this-is-wrenfield', 3010, '37 h 37 min', 41.7],
      ['Shuttle timetable.png', 'Image', 'shuttle', 3009, '12 h 32 min', 13.9],
      ['Welcome to Wrenfield.png', 'Image', 'welcome', 3012, '8 h 22 min', 9.3],
      ['Find your way.png', 'Image', 'find-your-way', 3011, '8 h 21 min', 9.3],
      ['Clubs and societies fair.png', 'Image', 'clubs-fair', 3010, '8 h 21 min', 9.3],
      ['Library open late.png', 'Image', 'library-late', 3009, '8 h 21 min', 9.3],
      ['Campus clock', 'App', null, 3008, '6 h 41 min', 7.4],
    ],
  },
  {
    screen: 'Library, entry', meta: 'Library · City campus · 1080 × 1920 px', plays: 23944, time: '86 h 27 min',
    rows: [
      ['Semester 1 key dates.pdf', 'PDF document', 'key-dates', 5986, '33 h 15 min', 38.5],
      ['Library level guide.png', 'Image', 'level-guide', 5987, '19 h 57 min', 23.1, 'tall'],
      ['Library open late.png', 'Image', 'library-late', 5986, '16 h 37 min', 19.2],
      ['Walking back late.png', 'Image', 'walk-safe', 5985, '16 h 37 min', 19.2],
    ],
  },
];

function reports() {
  const card = (r, i) => `<section class="card rep" aria-labelledby="rep-${i}">
    <div class="rep__head">
      <div><h2 id="rep-${i}">${esc(r.screen)}</h2><p class="rep__meta">${r.meta}</p></div>
      <p class="rep__total"><strong class="num">${r.time} shown</strong>${num(r.plays)} plays logged</p>
    </div>
    <table class="tbl tbl--rep">
      <caption class="vh">${esc(r.screen)}: items played, 15 to 21 February 2027</caption>
      <colgroup><col><col class="r-kind"><col class="r-plays"><col class="r-time"><col class="r-share"></colgroup>
      <thead><tr><th scope="col">Item</th><th scope="col">Kind</th><th scope="col" class="r">Plays</th><th scope="col" class="r">Time shown</th><th scope="col">Share of the time shown</th></tr></thead>
      <tbody>${r.rows
        .map(
          ([n, kind, art, plays, time, share, shape]) => `<tr>
        <td><div class="cell-name">${art ? `<span class="thumb${shape ? ` thumb--${shape}` : ''}"><img src="art/${art}.svg" alt="" width="480" height="270"></span>` : `<span class="thumb thumb--none">${icon('clock', { size: 16 })}</span>`}<span>${esc(n)}</span></div></td>
        <td>${kind}</td><td class="r num">${num(plays)}</td><td class="r num nowrap">${time}</td>
        <td><div class="share"><div class="share__bar" style="--w:${share}"><span></span></div><span class="share__n">${share.toFixed(1)}%</span></div></td>
      </tr>`,
        )
        .join('')}</tbody>
    </table>
  </section>`;
  const body = `
<p class="lead">Logged by the player. Each player logs what it showed. It cannot tell whether the screen was switched on.</p>
<p class="lead">Some playback can be missing, for example when a player was switched off, had no connection for a long time, or restarted. A gap does not always mean that nothing played.</p>

<section class="card filters" aria-label="Report settings">
  <div>
    <label class="field-label" for="period">Period</label>
    <span class="select"><select id="period" name="period"><option>Last 7 days</option></select>${icon('chevron-down', { size: 16 })}</span>
    <p class="hint">Mon 15 to Sun 21 Feb 2027. Days run midnight to midnight in each site’s time zone.</p>
  </div>
  <div>
    <p class="field-label" id="scr-l">Screens</p>
    <div class="filters__chips" role="group" aria-labelledby="scr-l">
      <span class="filters__n">2 of 86 screens</span>
      <button type="button" class="btn">${icon('funnel', { size: 16 })}Filter screens</button>
    </div>
    <p class="hint">Student Hub, main stair wall and Library, entry.</p>
  </div>
  <div>
    <p class="field-label">Download</p>
    <div class="filters__dl">
      <button type="button" class="btn">${icon('download', { size: 16 })}Download summary (CSV)</button>
      <button type="button" class="btn">${icon('download', { size: 16 })}Download detail (CSV)</button>
    </div>
    <p class="hint">Summary: a row per screen, item and day. Detail: a row per logged play. Both use today’s names and tags.</p>
  </div>
</section>
${REPORT.map(card).join('')}`;
  return shell({ current: 'reports', title: 'Playback report', sub: 'What each chosen screen’s player logged, 15 to 21 February 2027', body });
}

/* ------------------------------------------------------------------------------------------
 * Sign-in
 * ---------------------------------------------------------------------------------------- */

function signIn() {
  return doc({
    title: 'Sign in',
    bodyClass: 'signin',
    body: `
<header class="scene">
  <div class="scene__top">
    <p class="wm" translate="no">TINNOX<span class="vh"> CMS</span></p>
    <p class="scene__line">The campus noticeboard, on every screen.</p>
  </div>
  <div class="scene__pic" aria-hidden="true"><img src="art/campus-scene.svg" alt="" width="780" height="900"></div>
</header>
<main class="gate" id="main">
  <div class="gate__in">
    <div class="card gate__card">
      <h1>Sign in to TINNOX CMS</h1>
      <p>Sign-in happens at your organisation’s identity provider. Have these two things ready:</p>
      <ul class="need">
        <li>${icon('key-round', { size: 18 })}Your password</li>
        <li>${icon('smartphone', { size: 18 })}A one-time code from your authenticator app</li>
      </ul>
      <a class="btn btn--primary btn--lg" href="dashboard.html">Sign in</a>
      <p class="gate__help"><a class="link" href="#">Trouble signing in?</a></p>
    </div>
  </div>
</main>`,
  });
}

/* ------------------------------------------------------------------------------------------
 * Main
 * ---------------------------------------------------------------------------------------- */
// MAIN
writeArt();
write(SECTOR, 'dashboard.html', dashboard());
write(SECTOR, 'media.html', media());
write(SECTOR, 'apps.html', apps());
write(SECTOR, 'playlists.html', playlists());
write(SECTOR, 'layouts.html', layouts());
write(SECTOR, 'schedules.html', schedules());
write(SECTOR, 'screens.html', screens());
write(SECTOR, 'reports.html', reports());
write(SECTOR, 'sign-in.html', signIn());
