// Corporate sector prototype, "The estate ledger": assembles the nine static pages and the
// signage artwork of design-exploration/fable-5-2/corporate/.
//
//   node design-exploration/fable-5-2/_build/corporate.mjs
//
// The pages are plain HTML and CSS and open from file:// with no build step. This script only
// keeps the shell and the invented data (one customer, one moment) the same on every page.
// Sections: 1 artwork, 2 data, 3 parts, 4 pages, 5 write.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANE, NAV, SETTINGS, doc, esc, icon, num, write } from './lib.mjs';

const SECTOR = 'corporate';

// ---------------------------------------------------------------------------------------------
// 1. Signage artwork for the invented customer, Halvern Group.
// One house style on every slide (two brand colours, one grid, one device), so the media
// library itself shows a consistent brand. Drawn here, written to corporate/art/*.svg.
// The text uses system typefaces: an SVG shown through <img> cannot load a web font.

const C = {
  petrol: '#0f3d3e',
  deep: '#0a2b2c',
  line: '#1f5658',
  paper: '#f4f1ea',
  paperLine: '#dfd9cc',
  sand: '#e6dfd0',
  sandLine: '#d3c9b4',
  verm: '#ff6a3d',
};
const FONT = `'Helvetica Neue', Helvetica, Arial, sans-serif`;

const GROUNDS = {
  petrol: { bg: C.petrol, fg: C.paper, line: C.line },
  paper: { bg: C.paper, fg: C.petrol, line: C.paperLine },
  sand: { bg: C.sand, fg: C.petrol, line: C.sandLine },
  verm: { bg: C.verm, fg: C.deep, line: '#ff8a66' },
};

function svg(w, h, inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}">${inner}</svg>\n`;
}

/** The house grid: lockup top left, category top right, headline bottom left, the short bar. */
function slide({ ground = 'petrol', cat = '', lines = [], sub = '', extra = '', under = '', size = 38, w = 480, h = 270 }) {
  const g = GROUNDS[ground];
  const m = 28;
  const lh = Math.round(size * 1.1);
  const lastBase = h - (sub ? 66 : 50);
  const head = lines
    .map((t, i) => `<text x="${m}" y="${lastBase - (lines.length - 1 - i) * lh}" font-size="${size}" font-weight="700" letter-spacing="-0.9" fill="${g.fg}">${t}</text>`)
    .join('');
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="${g.bg}"/>
<g fill="none" stroke="${g.line}" stroke-width="1.25"><circle cx="${w - 36}" cy="${h + 44}" r="${Math.round(h * 0.56)}"/><circle cx="${w - 36}" cy="${h + 44}" r="${Math.round(h * 0.8)}"/><circle cx="${w - 36}" cy="${h + 44}" r="${Math.round(h * 1.04)}"/></g>
${under}
<rect x="${m}" y="24" width="10" height="10" fill="${ground === 'verm' ? C.deep : C.verm}"/>
<text x="${m + 18}" y="33" font-size="10" font-weight="700" letter-spacing="2.4" fill="${g.fg}">HALVERN</text>
${cat ? `<text x="${w - m}" y="33" text-anchor="end" font-size="9" font-weight="600" letter-spacing="1.6" fill="${g.fg}" opacity="0.72">${cat}</text>` : ''}
${head}
${sub ? `<text x="${m}" y="${h - 40}" font-size="13" fill="${g.fg}" opacity="0.86">${sub}</text>` : ''}
<rect x="${m}" y="${h - 24}" width="36" height="3" fill="${ground === 'verm' ? C.deep : C.verm}"/>
${extra}`,
  );
}

/** A drawn QR code: three finders and a fixed scatter. Not a real code. */
function qr(x, y, size, dark, light) {
  const n = 21;
  const c = size / n;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const finder = (r, k) => (r < 7 && k < 7) || (r < 7 && k >= n - 7) || (r >= n - 7 && k < 7);
  let cells = '';
  for (let r = 0; r < n; r += 1) {
    for (let k = 0; k < n; k += 1) {
      if (finder(r, k)) continue;
      if (rnd() > 0.52) cells += `<rect x="${(x + k * c).toFixed(2)}" y="${(y + r * c).toFixed(2)}" width="${c.toFixed(2)}" height="${c.toFixed(2)}"/>`;
    }
  }
  const eye = (ex, ey) =>
    `<rect x="${ex}" y="${ey}" width="${7 * c}" height="${7 * c}" fill="${dark}"/><rect x="${ex + c}" y="${ey + c}" width="${5 * c}" height="${5 * c}" fill="${light}"/><rect x="${ex + 2 * c}" y="${ey + 2 * c}" width="${3 * c}" height="${3 * c}" fill="${dark}"/>`;
  return `<rect x="${x - 8}" y="${y - 8}" width="${size + 16}" height="${size + 16}" fill="${light}"/><g fill="${dark}">${cells}</g>${eye(x, y)}${eye(x + (n - 7) * c, y)}${eye(x, y + (n - 7) * c)}`;
}

function artwork() {
  const A = {};

  A['values'] = slide({ ground: 'petrol', cat: 'HOW WE WORK', lines: ['Careful work,', 'plainly said.'], sub: 'Halvern Group. Infrastructure advisory and engineering.' });

  A['welcome'] = slide({
    ground: 'paper',
    cat: 'SYDNEY · LEVEL 12',
    lines: ['Welcome', 'to Halvern'],
    sub: 'Please check in at reception. Your host will meet you here.',
    under: `<circle cx="446" cy="150" r="62" fill="${C.verm}"/>`,
  });

  A['town-hall'] = slide({
    ground: 'petrol',
    cat: 'TOWN HALL',
    lines: ['All-hands', 'town hall'],
    sub: 'Thursday 11 February · 10:00 am AEDT · every office',
    under: `<text x="452" y="206" text-anchor="end" font-size="168" font-weight="700" letter-spacing="-8" fill="${C.verm}">11</text><text x="452" y="232" text-anchor="end" font-size="11" font-weight="700" letter-spacing="2.2" fill="${C.verm}">FEBRUARY</text>`,
  });

  A['safety'] = slide({
    ground: 'paper',
    cat: 'SAFETY MOMENT',
    lines: ['Take five', 'before you start'],
    sub: 'Stop. Look. Assess. Then begin.',
    under: `<text x="448" y="200" text-anchor="end" font-size="210" font-weight="700" fill="none" stroke="${C.verm}" stroke-width="2.5">5</text>`,
  });

  A['project-win'] = slide({
    ground: 'petrol',
    cat: 'PROJECT WIN',
    lines: ['Eastern Freight Line', 'stage 2 design'],
    size: 32,
    sub: 'Awarded to our Brisbane rail team. Well done.',
    under: `<g fill="none" stroke="${C.verm}" stroke-width="2.5" stroke-linecap="round"><path d="M250 118h202"/><path d="M262 118c26-44 62-44 88 0"/><path d="M350 118c26-44 62-44 88 0"/><path d="M262 118v26M306 86v32M350 118v26M394 86v32M438 118v26"/></g>`,
  });

  A['anniversary'] = slide({
    ground: 'sand',
    cat: 'PEOPLE',
    lines: ['Twenty years', 'at Halvern'],
    sub: 'Thank you, Marguerite Sloane, Structures, Brisbane.',
    under: `<text x="452" y="196" text-anchor="end" font-size="190" font-weight="700" letter-spacing="-10" fill="none" stroke="${C.petrol}" stroke-width="2">20</text>`,
  });

  A['wifi'] = slide({
    ground: 'paper',
    cat: 'VISITORS',
    lines: ['Guest Wi-Fi'],
    sub: 'Network: Halvern-Guest. Scan, or ask at reception.',
    extra: qr(338, 66, 105, C.petrol, '#ffffff'),
  });

  A['results'] = slide({
    ground: 'petrol',
    cat: 'HALF-YEAR RESULTS',
    lines: ['Revenue', 'up 8 per cent'],
    sub: 'Six months to 31 December 2026',
    under: `<g>${[52, 70, 64, 92].map((v, i) => `<rect x="${296 + i * 32}" y="${214 - v}" width="22" height="${v}" fill="${C.line}"/>`).join('')}<rect x="424" y="${214 - 122}" width="22" height="122" fill="${C.verm}"/><path d="M290 214.5h162" stroke="${C.paper}" stroke-width="1" opacity="0.5"/></g>`,
  });

  A['wellbeing'] = slide({
    ground: 'verm',
    cat: 'WELLBEING',
    lines: ['Flu vaccinations', 'Level 3, 15 to 19 Feb'],
    size: 32,
    sub: 'Book a time on the intranet. It takes ten minutes.',
  });

  A['new-starters'] = slide({
    ground: 'paper',
    cat: 'PEOPLE',
    lines: ['Welcome', 'aboard'],
    sub: 'Six new colleagues joined us this month.',
    extra: `<g font-size="11" fill="${C.petrol}">${[['Anika Rao', 'Water, Sydney'], ['Josh Whitford', 'Rail, Brisbane'], ['Lena Castellano', 'Digital, Melbourne'], ['Tariq Haddad', 'Transport, Perth'], ['Freya Lindqvist', 'Energy, Adelaide'], ['Owen Baptiste', 'Advisory, Canberra']]
      .map(([n, t], i) => `<text x="268" y="${82 + i * 21}" font-weight="700">${n}</text><text x="356" y="${82 + i * 21}">${t}</text><path d="M268 ${88 + i * 21}h184" stroke="${C.paperLine}"/>`)
      .join('')}</g>`,
  });

  A['net-zero'] = slide({
    ground: 'petrol',
    cat: 'SUSTAINABILITY',
    lines: ['Net zero', 'by 2035'],
    sub: 'Office energy is down 31 per cent since 2022.',
    under: `<g fill="none" stroke-width="12"><circle cx="388" cy="124" r="56" stroke="${C.line}"/><path d="M388 68a56 56 0 1 1-53.3 73.3" stroke="${C.verm}" stroke-linecap="round"/></g><text x="388" y="134" text-anchor="middle" font-size="28" font-weight="700" letter-spacing="-0.8" fill="${C.paper}">62%</text>`,
  });

  A['kitchen-notice'] = slide({
    ground: 'sand',
    cat: 'OFFICE NOTICE',
    lines: ['Level 11 kitchen', 'closes 3 pm Friday'],
    size: 32,
    sub: 'Maintenance over the weekend. Level 10 stays open.',
  });

  A['brand-film'] = slide({
    ground: 'petrol',
    cat: 'FILM',
    lines: ['Halvern in', '45 seconds'],
    sub: 'What we build, and how.',
    under: `<circle cx="372" cy="118" r="74" fill="${C.verm}"/><circle cx="330" cy="150" r="74" fill="none" stroke="${C.paper}" stroke-width="2"/>`,
  });

  A['results-film'] = slide({
    ground: 'sand',
    cat: 'HALF-YEAR RESULTS',
    lines: ['The half', 'in 38 seconds'],
    sub: 'A message from the chief executive.',
    under: `<rect x="300" y="60" width="152" height="140" fill="${C.petrol}"/><circle cx="376" cy="130" r="40" fill="none" stroke="${C.verm}" stroke-width="2.5"/>`,
  });

  A['people-moves'] = slide({
    ground: 'paper',
    cat: 'PEOPLE',
    lines: ['People moves,', 'February'],
    sub: 'Promotions, transfers and new team leads.',
    under: `<g fill="${C.petrol}"><circle cx="352" cy="112" r="22"/><circle cx="402" cy="112" r="22" fill="${C.verm}"/><circle cx="377" cy="156" r="22" fill="none" stroke="${C.petrol}" stroke-width="2"/></g>`,
  });

  A['quiet-loop'] = slide({
    ground: 'petrol',
    cat: 'MEETING FLOORS',
    lines: ['Meetings in', 'progress'],
    sub: 'Please keep the corridor quiet. Thank you.',
  });

  // Portrait, 9:16
  A['welcome-portrait'] = svg(
    270,
    480,
    `<rect width="270" height="480" fill="${C.petrol}"/>
<g fill="none" stroke="${C.line}" stroke-width="1.25"><circle cx="250" cy="520" r="170"/><circle cx="250" cy="520" r="250"/><circle cx="250" cy="520" r="330"/></g>
<circle cx="238" cy="92" r="58" fill="${C.verm}"/>
<rect x="24" y="24" width="10" height="10" fill="${C.verm}"/><text x="42" y="33" font-size="10" font-weight="700" letter-spacing="2.4" fill="${C.paper}">HALVERN</text>
<text x="24" y="300" font-size="40" font-weight="700" letter-spacing="-1" fill="${C.paper}">Welcome.</text>
<text x="24" y="344" font-size="40" font-weight="700" letter-spacing="-1" fill="${C.paper}">Take a seat.</text>
<text x="24" y="384" font-size="13" fill="${C.paper}" opacity="0.86">Your host has been told you are here.</text>
<rect x="24" y="436" width="36" height="3" fill="${C.verm}"/>`,
  );

  A['directory-portrait'] = svg(
    270,
    480,
    `<rect width="270" height="480" fill="${C.paper}"/>
<rect x="24" y="24" width="10" height="10" fill="${C.verm}"/><text x="42" y="33" font-size="10" font-weight="700" letter-spacing="2.4" fill="${C.petrol}">HALVERN</text>
<text x="24" y="92" font-size="30" font-weight="700" letter-spacing="-0.8" fill="${C.petrol}">Directory</text>
<g font-size="13" fill="${C.petrol}">${[['12', 'Reception, client suites'], ['11', 'Transport and rail'], ['10', 'Water and energy'], ['9', 'Advisory and digital'], ['3', 'Wellbeing and events'], ['G', 'Lobby, concierge']]
      .map(([l, t], i) => `<path d="M24 ${124 + i * 50}h222" stroke="${C.paperLine}"/><text x="24" y="${156 + i * 50}" font-size="24" font-weight="700" letter-spacing="-0.6">${l}</text><text x="70" y="${154 + i * 50}">${t}</text>`)
      .join('')}</g>
<rect x="24" y="446" width="36" height="3" fill="${C.verm}"/>`,
  );

  // LED ribbon, 3840 x 540 (64:9)
  A['led-ribbon'] = svg(
    960,
    135,
    `<rect width="960" height="135" fill="${C.petrol}"/>
<g fill="none" stroke="${C.line}" stroke-width="1.25"><circle cx="900" cy="170" r="110"/><circle cx="900" cy="170" r="170"/><circle cx="900" cy="170" r="230"/></g>
<rect x="36" y="56" width="22" height="22" fill="${C.verm}"/>
<text x="74" y="84" font-size="46" font-weight="700" letter-spacing="9" fill="${C.paper}">HALVERN</text>
<text x="372" y="80" font-size="24" fill="${C.paper}" opacity="0.9">Infrastructure advisory and engineering</text>`,
  );

  // The first page of a PDF, as its thumbnail
  A['strategy-pdf'] = svg(
    480,
    270,
    `<rect width="480" height="270" fill="#d9d6cf"/>
<rect x="150" y="18" width="180" height="252" fill="#ffffff"/>
<rect x="166" y="36" width="8" height="8" fill="${C.verm}"/><text x="180" y="43" font-size="7" font-weight="700" letter-spacing="1.6" fill="${C.petrol}">HALVERN</text>
<text x="166" y="78" font-size="15" font-weight="700" letter-spacing="-0.3" fill="${C.petrol}">FY27 strategy</text><text x="166" y="96" font-size="15" font-weight="700" letter-spacing="-0.3" fill="${C.petrol}">on a page</text>
<g fill="${C.paperLine}">${[118, 128, 138, 148, 170, 180, 190, 200, 222, 232, 242].map((y, i) => `<rect x="166" y="${y}" width="${[148, 140, 146, 96, 148, 132, 144, 110, 148, 138, 80][i]}" height="4"/>`).join('')}</g>
<rect x="166" y="108" width="24" height="2" fill="${C.verm}"/>`,
  );

  // Built-in apps, drawn as the player draws them (packages/app-render/src/render.ts): one
  // background colour and one text colour from the app's settings, bold system type, centred,
  // sized to the box with 4% of its short side as padding. Quarter scale of 1920 x 1080.
  const SYS = `system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;
  const app = (w, h, bg, inner) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${SYS}" font-weight="700" text-anchor="middle" style="font-variant-numeric:tabular-nums"><rect width="${w}" height="${h}" fill="${bg}"/>${inner}</svg>\n`;
  const t = (x, y, size, fill, text, more = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${more}>${text}</text>`;

  // Clock: one line, fitted to the width. "9:41 am" is en-AU with a 12-hour cycle.
  A['app-clock-12'] = app(480, 270, C.petrol, t(240, 174, 108, C.paper, '9:41 am'));
  A['app-clock-24'] = app(480, 270, C.paper, t(240, 190, 152, C.petrol, '09:41'));
  // Date, long format.
  A['app-date'] = app(480, 270, C.paper, t(240, 147, 35, C.petrol, 'Tuesday 9 February 2027'));
  // Countdown: the label above the value, the label at 0.25 / 0.6 of the value's size.
  const countdown = (bg, fg, label, value, size) => {
    const small = size * (0.25 / 0.6);
    const top = 135 - ((small + size) * 1.15) / 2;
    return app(
      480,
      270,
      bg,
      t(240, (top + small * 0.575 + small * 0.34).toFixed(1), small.toFixed(1), fg, label) + t(240, (top + small * 1.15 + size * 0.575 + size * 0.36).toFixed(1), size, fg, value),
    );
  };
  A['app-countdown-townhall'] = countdown(C.petrol, C.paper, 'The town hall starts in', '2 days 00:19', 70);
  A['app-countdown-quarter'] = countdown(C.paper, C.petrol, 'The quarter closes in', '50 days 07:19', 64);
  // Ticker: the text runs edge to edge, as tall as 0.6 of the height or a quarter of the width.
  const ticker = (bg, fg, text, w = 480, h = 270, x = -36) => {
    const size = Math.min(0.6 * h, 0.25 * w);
    return app(w, h, bg, t(x, (h / 2 + size * 0.34).toFixed(1), size.toFixed(1), fg, text, ' text-anchor="start"'));
  };
  A['app-ticker-safety'] = ticker(C.verm, C.deep, 'Take five before you start');
  A['app-ticker-news'] = ticker(C.petrol, C.paper, 'Town hall this Thursday');
  // QR code: always black on white with a quiet zone; in a wide box the caption sits beside it.
  const qrApp = (bg, fg, lines) => {
    const side = 223;
    const m = side / 29;
    const x0 = 11;
    const y0 = (270 - side) / 2;
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const finder = (r, k) => (r < 7 && k < 7) || (r < 7 && k >= 14) || (r >= 14 && k < 7);
    let cells = '';
    for (let r = 0; r < 21; r += 1) for (let k = 0; k < 21; k += 1) if (!finder(r, k) && rnd() > 0.5) cells += `<rect x="${(x0 + (k + 4) * m).toFixed(2)}" y="${(y0 + (r + 4) * m).toFixed(2)}" width="${(m + 0.05).toFixed(2)}" height="${(m + 0.05).toFixed(2)}"/>`;
    const eye = (k, r) => {
      const ex = x0 + (k + 4) * m;
      const ey = y0 + (r + 4) * m;
      return `<rect x="${ex.toFixed(2)}" y="${ey.toFixed(2)}" width="${(7 * m).toFixed(2)}" height="${(7 * m).toFixed(2)}"/><rect x="${(ex + m).toFixed(2)}" y="${(ey + m).toFixed(2)}" width="${(5 * m).toFixed(2)}" height="${(5 * m).toFixed(2)}" fill="#ffffff"/><rect x="${(ex + 2 * m).toFixed(2)}" y="${(ey + 2 * m).toFixed(2)}" width="${(3 * m).toFixed(2)}" height="${(3 * m).toFixed(2)}"/>`;
    };
    const size = 44;
    const top = 135 - (lines.length * size * 1.15) / 2;
    const caption = lines.map((line, i) => t(357, (top + i * size * 1.15 + size * 0.575 + size * 0.34).toFixed(1), size, fg, line)).join('');
    return app(480, 270, bg, `<rect x="${x0}" y="${y0}" width="${side}" height="${side}" fill="#ffffff"/><g fill="#000000">${cells}${eye(0, 0)}${eye(14, 0)}${eye(0, 14)}</g>${caption}`);
  };
  A['app-qr-wifi'] = qrApp(C.paper, C.petrol, ['Scan for', 'guest', 'Wi-Fi']);
  A['app-qr-survey'] = qrApp(C.sand, C.petrol, ['Tell us', 'how we', 'did']);
  // Text: a heading at 1.6 times the body, over the body.
  A['app-text'] = app(480, 270, C.sand, t(240, 110, 54, C.petrol, 'Quiet, please.') + t(240, 162, 34, C.petrol, 'Meetings are in progress') + t(240, 201, 34, C.petrol, 'on this floor.'));
  // Directory: a title bar, a header row and striped row slots of one height; the arrow is the
  // renderer's own path.
  const directory = (title, head, rows) => {
    const pad = 10.8;
    const w = 480 - 2 * pad;
    const slot = (270 - 2 * pad) / (rows.length + 2);
    const size = 15;
    const base = (i) => (pad + i * slot + slot / 2 + size * 0.35).toFixed(1);
    const cx = { a: pad + 62, b: pad + 78, c: pad + w - 28 };
    const row = (cells, i, fill) =>
      t(cx.a, base(i), size, fill, cells[0], ' text-anchor="end"') +
      t(cx.b, base(i), size, fill, cells[1], ' text-anchor="start"') +
      (cells[2] ? `<path d="M2 10h12V4l8 8-8 8v-6H2z" fill="${fill}" transform="translate(${(cx.c - 9).toFixed(1)} ${(pad + i * slot + slot / 2 - 9).toFixed(1)}) scale(0.75) rotate(${cells[2]} 12 12)"/>` : '');
    return app(
      480,
      270,
      C.paper,
      `<rect x="${pad}" y="${pad}" width="${w}" height="${slot.toFixed(2)}" fill="${C.petrol}"/>${t(pad + 8, base(0), size, C.paper, title, ' text-anchor="start"')}
<rect x="${pad}" y="${(pad + slot).toFixed(2)}" width="${w}" height="${slot.toFixed(2)}" fill="${C.sand}"/>${row(head, 1, C.petrol)}
${rows.map((r, i) => (i % 2 ? `<rect x="${pad}" y="${(pad + (i + 2) * slot).toFixed(2)}" width="${w}" height="${slot.toFixed(2)}" fill="#ebe6da"/>` : '') + row(r, i + 2, C.petrol)).join('')}`,
    );
  };
  A['app-directory-12'] = directory('Level 12', ['Room', 'Name', ''], [['12.01', 'Harbour room', '0'], ['12.02', 'Foreshore room', '0'], ['12.04', 'Client suite', '180'], ['12.07', 'Boardroom', '180'], ['12.09', 'Project room', '-90']]);
  A['app-directory-ground'] = directory('Halvern Group', ['Level', 'Team', ''], [['12', 'Reception and client suites', '-90'], ['11', 'Transport and rail', '-90'], ['10', 'Water and energy', '-90'], ['9', 'Advisory and digital', '-90'], ['3', 'Wellbeing and events', '-90']]);

  // What two zones of the selected layout show: a clock in the side zone, a ticker in the band.
  A['zone-clock'] = app(115, 232, C.petrol, t(57.5, 125.5, 27, C.paper, '9:41 am'));
  A['zone-ticker'] = ticker(C.petrol, C.paper, 'Town hall this Thursday, 10:00 am AEDT, every office', 480, 38, 8);

  return A;
}

/** The brand colours, for the few places a page draws in the customer's style (a ticker band). */
const BRAND = C;

// ---------------------------------------------------------------------------------------------
// 2. The invented world: Halvern Group on Tue 9 Feb 2027 at 9:41 am AEDT. Every page reads from
//    here, so the customer, the people and the counts are the same on all nine.

const ORG = { name: 'Halvern Group', mark: 'HG', licences: 75 };
const ME = { name: 'Priya Nair', role: 'Admin', initials: 'PN' };
const NOW = { day: 'Tue 9 Feb 2027', time: '9:41 am', zone: 'AEDT' };

// One row per site. insync + standby + pending + attention + unpaired = screens.
// "pending" is the counter group Updating or waiting; "attention" is Needs attention.
const SITES = [
  { id: 'syd', name: 'Sydney', note: 'Head office', time: '9:41 am', zone: 'AEDT', screens: 22, insync: 20, standby: 0, pending: 1, attention: 0, unpaired: 1, waiting: 3 },
  { id: 'mel', name: 'Melbourne', time: '9:41 am', zone: 'AEDT', screens: 14, insync: 12, standby: 0, pending: 1, attention: 1, unpaired: 0, waiting: 2 },
  { id: 'bne', name: 'Brisbane', time: '8:41 am', zone: 'AEST', screens: 10, insync: 8, standby: 0, pending: 1, attention: 1, unpaired: 0, waiting: 0 },
  { id: 'per', name: 'Perth', time: '6:41 am', zone: 'AWST', screens: 8, insync: 0, standby: 8, pending: 0, attention: 0, unpaired: 0, waiting: 0, remark: 'All standing by' },
  { id: 'adl', name: 'Adelaide', time: '9:11 am', zone: 'ACDT', screens: 6, insync: 5, standby: 0, pending: 0, attention: 0, unpaired: 1, waiting: 0 },
  { id: 'cbr', name: 'Canberra', time: '9:41 am', zone: 'AEDT', screens: 4, insync: 4, standby: 0, pending: 0, attention: 0, unpaired: 0, waiting: 0 },
];
const sum = (key) => SITES.reduce((n, s) => n + s[key], 0);
const TOTAL = {
  screens: sum('screens'),
  insync: sum('insync') + sum('standby'),
  pending: sum('pending'),
  attention: sum('attention'),
  unpaired: sum('unpaired'),
  waiting: sum('waiting'),
};
if (TOTAL.screens !== 64 || TOTAL.insync + TOTAL.pending + TOTAL.attention + TOTAL.unpaired !== 64) throw new Error('site counts do not add up');

const LIBRARY = { media: 214, playlists: 31, layouts: 9, schedules: 6, apps: 12, used: '38.6 GB', limit: '100 GB', share: 38.6 };

// Screen status, exactly the portal's words. `tone` picks the colour, `glyph` the shape:
// a status is never shown by colour alone.
const STATUS = {
  in_sync: { label: 'In sync', tone: 'ok', glyph: 'dot' },
  standing_by: { label: 'Standing by', tone: 'neutral', glyph: 'ring' },
  updating: { label: 'Updating', tone: 'info', glyph: 'half' },
  not_reporting: { label: 'Not reporting', tone: 'warn', glyph: 'tri' },
  error: { label: 'Error', tone: 'danger', glyph: 'diamond' },
  waiting: { label: 'Waiting for player', tone: 'info', glyph: 'dashring' },
  nothing_pushed: { label: 'Nothing pushed', tone: 'neutral', glyph: 'dash' },
  not_paired: { label: 'Not paired', tone: 'neutral', glyph: 'square' },
};
const PUSH = {
  up_to_date: { label: 'Up to date', tone: 'quiet', glyph: 'check' },
  changes: { label: 'Changes waiting', tone: 'warn', glyph: 'dot' },
  not_pushed: { label: 'Not pushed yet', tone: 'warn', glyph: 'ring' },
  none: { label: 'Nothing assigned', tone: 'neutral', glyph: 'dash' },
  blocked: { label: 'Blocked', tone: 'danger', glyph: 'diamond' },
};
const MEDIA_STATE = {
  ready: { label: 'Ready', tone: 'ok', glyph: 'dot' },
  processing: { label: 'Processing', tone: 'info', glyph: 'half' },
  failed: { label: 'Failed', tone: 'danger', glyph: 'diamond' },
};

const TAGS = {
  Brand: 'teal',
  'Client-facing': 'sky',
  People: 'violet',
  Safety: 'amber',
  'Town hall': 'pink',
  FY27: 'slate',
  Lobby: 'teal',
  'Staff areas': 'violet',
  Kitchens: 'amber',
  'Meeting floors': 'slate',
  LED: 'pink',
};

// The first page of Screens (sorted by name), of 64. `art` is the assigned content's artwork.
const SCREENS = [
  { name: 'Boardroom corridor L12', site: 'Sydney', status: 'updating', report: 'Last report 1 minute ago', content: 'Meeting floors, quiet loop', kind: 'Playlist', art: 'quiet-loop', push: 'up_to_date', canvas: '1920 × 1080', shape: 'land', tags: ['Meeting floors'] },
  { name: 'Breakout L3', site: 'Adelaide', status: 'not_paired', report: 'No report received', content: '', kind: '', art: '', push: 'none', canvas: '1920 × 1080', shape: 'land', tags: ['Staff areas'] },
  { name: 'Client lounge L5', site: 'Brisbane', status: 'error', report: 'Last report 12 minutes ago', content: 'Client lounge portrait', kind: 'Layout', art: 'welcome-portrait', push: 'up_to_date', canvas: '1080 × 1920', shape: 'port', tags: ['Lobby', 'Client-facing'] },
  { name: 'Client lounge L7', site: 'Melbourne', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Client lounge portrait', kind: 'Layout', art: 'welcome-portrait', push: 'up_to_date', canvas: '1080 × 1920', shape: 'port', tags: ['Lobby', 'Client-facing'] },
  { name: 'Collaboration zone L3', site: 'Perth', status: 'standing_by', report: 'Last report 2 minutes ago', content: 'Perth office hours', kind: 'Schedule', art: 'people-moves', push: 'up_to_date', canvas: '1920 × 1080', shape: 'land', tags: ['Staff areas'] },
  { name: 'Ground lobby LED ribbon', site: 'Sydney', status: 'in_sync', report: 'Last report 1 minute ago', content: 'LED ribbon, ground lobby', kind: 'Playlist', art: 'led-ribbon', push: 'up_to_date', canvas: '3840 × 540', shape: 'ribbon', tags: ['Lobby', 'LED'] },
  { name: 'Ground lobby wall', site: 'Sydney', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Lobby wall with ticker', kind: 'Layout', art: 'values', push: 'up_to_date', canvas: '1920 × 1080', shape: 'land', tags: ['Lobby', 'Client-facing'] },
  { name: 'Kitchen L11', site: 'Sydney', status: 'in_sync', report: 'Last report 1 minute ago', content: 'Kitchens, weekday', kind: 'Schedule', art: 'kitchen-notice', push: 'changes', canvas: '1920 × 1080', shape: 'land', tags: ['Kitchens', 'Staff areas'] },
  { name: 'Kitchen L14', site: 'Melbourne', status: 'not_reporting', report: 'Last report 3 hours ago', content: 'Kitchens, weekday', kind: 'Schedule', art: 'kitchen-notice', push: 'up_to_date', canvas: '1920 × 1080', shape: 'land', tags: ['Kitchens', 'Staff areas'] },
  { name: 'Lift lobby L3', site: 'Adelaide', status: 'in_sync', report: 'Last report 2 minutes ago', content: 'Lobby wall with ticker', kind: 'Layout', art: 'values', push: 'up_to_date', canvas: '1920 × 1080', shape: 'land', tags: ['Lobby'] },
];

const ATTENTION = [
  { name: 'Kitchen L14', site: 'Melbourne', status: 'not_reporting', report: 'Last report 3 hours ago' },
  { name: 'Client lounge L5', site: 'Brisbane', status: 'error', report: 'Last report 12 minutes ago' },
];

const CHANGES = [
  { what: 'Town hall day', kind: 'Layout', why: 'Playlist edited', who: 'Tom Aldridge', when: '9:05 am', screens: 4 },
  { what: 'Kitchen L11', site: 'Sydney', kind: 'Screen', why: 'Schedule assigned', who: 'Mei-Ling Zhou', when: '8:47 am', screens: 1 },
];

// What the estate is set to show: each assigned item, the screens that hold it, its push state.
const ASSIGNED = [
  { name: 'Staff hub with clock rail', kind: 'Layout', art: 'people-moves', screens: 14, sites: 5, push: 'up_to_date' },
  { name: 'Kitchens, weekday', kind: 'Schedule', art: 'kitchen-notice', screens: 10, sites: 4, push: 'changes', pushNote: '1 screen' },
  { name: 'Lobby brand loop, national', kind: 'Playlist', art: 'values', screens: 9, sites: 5, push: 'up_to_date' },
  { name: 'Town hall day', kind: 'Layout', art: 'town-hall', screens: 4, sites: 2, push: 'changes', pushNote: '4 screens' },
];

const ACTIVITY = [
  { time: '9:38 am', what: 'Media uploaded', object: 'Half-year results summary.mp4', who: 'Isabel Fontaine' },
  { time: '9:12 am', what: 'Pushed to screen', object: 'Boardroom corridor L12', who: 'Priya Nair' },
  { time: '9:05 am', what: 'Playlist updated', object: 'Town hall, 11 Feb', who: 'Tom Aldridge' },
  { time: '8:47 am', what: 'Schedule assigned to screen', object: 'Kitchen L11', who: 'Mei-Ling Zhou' },
  { time: '8:02 am', what: 'Person signed in', object: '', who: 'Priya Nair' },
];

const FOLDERS = [
  ['All', 214],
  ['Brand', 38],
  ['Campaigns', 31],
  ['People and culture', 44],
  ['Safety', 22],
  ['Town halls', 17],
  ['Offices', 62],
];

// The first page of Media (newest first), of 214.
const MEDIA = [
  { name: 'Half-year results summary.mp4', kind: 'Video', icon: 'film', details: '1920 × 1080 px · 0:38', size: '24.6 MB', tags: ['FY27'], mod: '9 Feb, 9:38 am', state: 'processing', art: 'results-film' },
  { name: 'Town hall, 11 Feb.png', kind: 'Image', icon: 'image', details: '1920 × 1080 px', size: '388 KB', tags: ['Town hall'], mod: '8 Feb, 4:15 pm', state: 'ready', art: 'town-hall', selected: true },
  { name: 'People moves, February.png', kind: 'Image', icon: 'image', details: '1920 × 1080 px', size: '402 KB', tags: ['People'], mod: '8 Feb, 3:52 pm', state: 'ready', art: 'people-moves' },
  { name: 'Level 11 kitchen closes Friday.png', kind: 'Image', icon: 'image', details: '1920 × 1080 px', size: '296 KB', tags: ['People'], mod: '8 Feb, 10:58 am', state: 'ready', art: 'kitchen-notice' },
  { name: 'Careful work, plainly said.png', kind: 'Image', icon: 'image', details: '1920 × 1080 px', size: '412 KB', tags: ['Brand', 'Client-facing'], mod: '5 Feb, 2:18 pm', state: 'ready', art: 'values' },
  { name: 'Welcome to Halvern.png', kind: 'Image', icon: 'image', details: '1920 × 1080 px', size: '356 KB', tags: ['Brand', 'Client-facing'], mod: '5 Feb, 9:26 am', state: 'ready', art: 'welcome' },
  { name: 'Welcome, client lounge.png', kind: 'Image', icon: 'image', details: '1080 × 1920 px', size: '431 KB', tags: ['Client-facing'], mod: '5 Feb, 9:12 am', state: 'ready', art: 'welcome-portrait', shape: 'port' },
  { name: 'Halvern in 45 seconds.mp4', kind: 'Video', icon: 'film', details: '1920 × 1080 px · 0:45', size: '31.2 MB', tags: ['Brand'], mod: '4 Feb, 4:40 pm', state: 'ready', art: 'brand-film' },
  { name: 'Ground lobby ribbon.png', kind: 'Image', icon: 'image', details: '3840 × 540 px', size: '640 KB', tags: ['Brand', 'LED'], mod: '4 Feb, 1:05 pm', state: 'ready', art: 'led-ribbon', shape: 'ribbon' },
  { name: 'Project win, Eastern Freight Line.png', kind: 'Image', icon: 'image', details: '1920 × 1080 px', size: '418 KB', tags: ['FY27'], mod: '3 Feb, 5:02 pm', state: 'ready', art: 'project-win' },
  { name: 'FY27 strategy on a page.pdf', kind: 'Document', icon: 'file-text', details: '4 pages', size: '1.8 MB', tags: ['FY27'], mod: '2 Feb, 11:30 am', state: 'ready', art: 'strategy-pdf' },
  { name: 'Intranet news wall', kind: 'Web page', icon: 'globe', details: 'news.halvern.example', size: '', tags: ['People'], mod: '29 Jan, 3:14 pm', state: 'ready', art: '' },
];

const APP_ICON = { Clock: 'clock', Date: 'calendar', Countdown: 'timer', Ticker: 'move-horizontal', 'QR code': 'qr-code', Text: 'type', Directory: 'list' };
const APPS = [
  { name: 'Clock, 24-hour', type: 'Clock', used: '1 playlist', mod: '1 Feb, 9:20 am', art: 'app-clock-24' },
  { name: 'Clock, lobby', type: 'Clock', used: '3 playlists', mod: '12 Jan, 8:50 am', art: 'app-clock-12' },
  { name: 'Date line, lobby', type: 'Date', used: '2 playlists', mod: '28 Jan, 2:04 pm', art: 'app-date' },
  { name: 'Feedback survey QR', type: 'QR code', used: '', mod: '20 Jan, 10:41 am', art: 'app-qr-survey' },
  { name: 'Ground floor directory', type: 'Directory', used: '1 playlist', mod: '14 Jan, 4:12 pm', art: 'app-directory-ground' },
  { name: 'Level 12 directory', type: 'Directory', used: '1 playlist', mod: '14 Jan, 3:58 pm', art: 'app-directory-12' },
  { name: 'Meeting floor notice', type: 'Text', used: '1 playlist', mod: '2 Feb, 10:09 am', art: 'app-text' },
  { name: 'Quarter-end countdown', type: 'Countdown', used: '', mod: '11 Dec 2026, 9:15 am', art: 'app-countdown-quarter' },
  { name: 'Safety ticker', type: 'Ticker', used: '1 playlist', mod: '2 Feb, 2:40 pm', art: 'app-ticker-safety' },
  { name: 'Staff news ticker', type: 'Ticker', used: '2 playlists', mod: '8 Feb, 4:38 pm', art: 'app-ticker-news' },
  { name: 'Town hall countdown', type: 'Countdown', used: '1 playlist', mod: '9 Feb, 9:02 am', art: 'app-countdown-townhall', selected: true },
  { name: 'Visitor Wi-Fi QR', type: 'QR code', used: '2 playlists', mod: '15 Jan, 11:26 am', art: 'app-qr-wifi' },
];

// The first page of Playlists (newest first), of 31. "screens" counts direct assignment.
const PLAYLISTS = [
  { name: 'Town hall, 11 Feb', desc: 'Countdown, agenda and how to join', items: 5, len: '1:15', screens: 0, mod: '9 Feb, 9:05 am', art: 'town-hall' },
  { name: 'Staff news, week 6', desc: 'The weekly update for staff hubs', items: 9, len: '3:05', screens: 0, mod: '8 Feb, 4:40 pm', art: 'people-moves' },
  { name: 'Kitchen notices', desc: 'Short notices for kitchens and tea points', items: 3, len: '0:30', screens: 0, mod: '8 Feb, 11:02 am', art: 'kitchen-notice' },
  { name: 'Lobby brand loop, national', desc: 'Brand essentials for every client-facing lobby', items: 8, len: '2:10', screens: 9, mod: '5 Feb, 2:20 pm', art: 'values', selected: true },
  { name: 'Client welcome, Sydney', desc: 'Morning welcome for visitors to Level 12', items: 4, len: '0:50', screens: 0, mod: '5 Feb, 9:30 am', art: 'welcome' },
  { name: 'Client welcome, portrait', desc: 'For the portrait screens in client lounges', items: 3, len: '0:40', screens: 0, mod: '5 Feb, 9:14 am', art: 'welcome-portrait', shape: 'port' },
  { name: 'People moves and anniversaries', desc: 'Promotions, transfers and milestones', items: 7, len: '1:45', screens: 0, mod: '4 Feb, 3:55 pm', art: 'anniversary' },
  { name: 'LED ribbon, ground lobby', desc: 'Wordmark and a single line for the ribbon', items: 2, len: '0:40', screens: 1, mod: '4 Feb, 1:08 pm', art: 'led-ribbon', shape: 'ribbon' },
  { name: 'Project wins FY27', desc: 'One slide per win, newest first', items: 6, len: '2:00', screens: 0, mod: '3 Feb, 5:10 pm', art: 'project-win' },
  { name: 'Safety and wellbeing', desc: 'Safety moments and wellbeing notices', items: 6, len: '1:30', screens: 0, mod: '2 Feb, 2:45 pm', art: 'safety' },
  { name: 'Meeting floors, quiet loop', desc: 'A low-key loop for meeting floor corridors', items: 4, len: '1:00', screens: 8, mod: '2 Feb, 10:12 am', art: 'quiet-loop' },
  { name: 'Results week', desc: 'The half-year results, for staff hubs', items: 5, len: '1:35', screens: 0, mod: '27 Jan, 9:05 am', art: 'results' },
];
const SEQUENCE = [
  { name: 'Careful work, plainly said.png', kind: 'Image', secs: '0:15', s: 15, art: 'values' },
  { name: 'Project win, Eastern Freight Line.png', kind: 'Image', secs: '0:15', s: 15, art: 'project-win' },
  { name: 'Welcome to Halvern.png', kind: 'Image', secs: '0:10', s: 10, art: 'welcome' },
  { name: 'Halvern in 45 seconds.mp4', kind: 'Video', secs: '0:45', s: 45, art: 'brand-film' },
  { name: 'Net zero by 2035.png', kind: 'Image', secs: '0:15', s: 15, art: 'net-zero' },
  { name: 'Half-year results.png', kind: 'Image', secs: '0:15', s: 15, art: 'results' },
  { name: 'Guest Wi-Fi.png', kind: 'Image', secs: '0:10', s: 10, art: 'wifi' },
  { name: 'Date line, lobby', kind: 'App · Date', secs: '0:05', s: 5, art: 'app-date' },
];

const LAYOUTS = [
  { name: 'Client lounge portrait', main: 'Client welcome, portrait', band: '18%', screens: 2, mod: '5 Feb, 9:40 am', shape: 'port', zones: 'pb' },
  { name: 'Kitchen, notices and clock', main: 'Kitchen notices', band: '20%', screens: 0, mod: '21 Jan, 2:15 pm', zones: 'mb' },
  { name: 'Lobby wall, two halves', main: 'Client welcome, Sydney', band: '', screens: 0, mod: '18 Jan, 11:02 am', zones: 'ms' },
  { name: 'Lobby wall with ticker', main: 'Lobby brand loop, national', band: '12%', screens: 6, mod: '5 Feb, 2:24 pm', zones: 'mb' },
  { name: 'Meeting floor, three zones', main: 'Meeting floors, quiet loop', band: '12%', screens: 0, mod: '2 Feb, 10:20 am', zones: 'msb' },
  { name: 'Project wall', main: 'Project wins FY27', band: '15%', screens: 0, mod: '3 Feb, 5:14 pm', zones: 'mb' },
  { name: 'Results day', main: 'Staff news, week 6', band: '10%', screens: 0, mod: '27 Jan, 9:08 am', zones: 'mb' },
  { name: 'Staff hub with clock rail', main: 'Staff news, week 6', band: '14%', screens: 14, mod: '8 Feb, 4:42 pm', zones: 'msb', selected: true },
  { name: 'Town hall day', main: 'Town hall, 11 Feb', band: '10%', screens: 4, mod: '3 Feb, 4:30 pm', zones: 'mb' },
];

// `week` is each schedule's weekly events as [days, start hour, end hour], for its small drawing.
const WD = [0, 1, 2, 3, 4];
const SCHEDULES = [
  { name: 'Kitchens, weekday', def: 'Staff news, week 6', events: 4, screens: 10, mod: '8 Feb, 11:05 am', selected: true, week: [[WD, 7, 9], [WD, 11.5, 14], [[3], 9.5, 11.5], [[4], 15, 18]] },
  { name: 'Lobby, client mornings', def: 'Lobby brand loop, national', events: 2, screens: 0, mod: '29 Jan, 4:22 pm', week: [[WD, 8, 10], [[1, 3], 15, 17]] },
  { name: 'Meeting floors, after hours', def: 'Meeting floors, quiet loop', events: 1, screens: 0, mod: '25 Jan, 1:10 pm', week: [[WD, 18, 20]] },
  { name: 'Perth office hours', def: 'Staff news, week 6', events: 3, screens: 8, mod: '1 Feb, 9:24 am', week: [[WD, 7, 9], [WD, 12, 13.5], [[4], 15, 17]] },
  { name: 'Results week', def: 'Lobby brand loop, national', events: 2, screens: 0, mod: '27 Jan, 9:12 am', week: [[[2], 10, 12], [WD, 12, 14]] },
  { name: 'Town hall week', def: 'Staff news, week 6', events: 2, screens: 0, mod: '3 Feb, 4:36 pm', week: [[[3], 9.5, 11.5], [[0, 1, 2], 16, 17.5]] },
];
// Weekly events of "Kitchens, weekday": days 0 (Mon) to 6 (Sun), hours as decimals.
const EVENTS = [
  { days: [0, 1, 2, 3, 4], start: 7, end: 9, label: '07:00 to 09:00', playlist: 'Safety and wellbeing' },
  { days: [0, 1, 2, 3, 4], start: 11.5, end: 14, label: '11:30 to 14:00', playlist: 'Kitchen notices' },
  { days: [3], start: 9.5, end: 11.5, label: '09:30 to 11:30', playlist: 'Town hall, 11 Feb' },
  { days: [4], start: 15, end: 18, label: '15:00 to 18:00', playlist: 'People moves and anniversaries' },
];

// Where the selected layout is assigned: one row per site, in the dashboard's shape.
const LAYOUT_SITES = [
  { name: 'Sydney', screens: 5, insync: 5, standby: 0, pending: 0, attention: 0, unpaired: 0, said: '5 in sync' },
  { name: 'Melbourne', screens: 3, insync: 3, standby: 0, pending: 0, attention: 0, unpaired: 0, said: '3 in sync' },
  { name: 'Brisbane', screens: 3, insync: 2, standby: 0, pending: 1, attention: 0, unpaired: 0, said: '2 in sync, 1 waiting for player' },
  { name: 'Adelaide', screens: 2, insync: 2, standby: 0, pending: 0, attention: 0, unpaired: 0, said: '2 in sync' },
  { name: 'Canberra', screens: 1, insync: 1, standby: 0, pending: 0, attention: 0, unpaired: 0, said: '1 in sync' },
];

// Playback report, last 7 days. The first page of screens, by time shown.
const REPORT = {
  period: 'Last 7 days',
  range: '2 Feb to 8 Feb 2027',
  screens: [
    { name: 'Staff hub L10', site: 'Sydney', plays: '11,020', time: '60 h 01 min' },
    { name: 'Reception wall L12', site: 'Sydney', plays: '13,288', time: '59 h 59 min', selected: true },
    { name: 'Reception wall L7', site: 'Melbourne', plays: '13,290', time: '59 h 58 min' },
    { name: 'Reception wall L2', site: 'Adelaide', plays: '13,270', time: '59 h 54 min' },
    { name: 'Ground lobby wall', site: 'Sydney', plays: '12,940', time: '59 h 41 min' },
    { name: 'Ground lobby LED ribbon', site: 'Sydney', plays: '10,812', time: '59 h 36 min' },
    { name: 'Reception wall L5', site: 'Brisbane', plays: '13,104', time: '59 h 10 min' },
    { name: 'Client lounge L7', site: 'Melbourne', plays: '9,416', time: '58 h 12 min' },
    { name: 'Collaboration zone L3', site: 'Perth', plays: '8,744', time: '54 h 20 min' },
    { name: 'Kitchen L14', site: 'Melbourne', plays: '6,208', time: '41 h 30 min' },
  ],
  items: [
    { name: 'Halvern in 45 seconds.mp4', kind: 'Video', plays: '1,661', time: '20 h 46 min', share: 100, art: 'brand-film' },
    { name: 'Careful work, plainly said.png', kind: 'Image', plays: '1,662', time: '6 h 56 min', share: 33.4, art: 'values' },
    { name: 'Project win, Eastern Freight Line.png', kind: 'Image', plays: '1,662', time: '6 h 56 min', share: 33.4, art: 'project-win' },
    { name: 'Net zero by 2035.png', kind: 'Image', plays: '1,661', time: '6 h 55 min', share: 33.3, art: 'net-zero' },
    { name: 'Half-year results.png', kind: 'Image', plays: '1,661', time: '6 h 55 min', share: 33.3, art: 'results' },
    { name: 'Welcome to Halvern.png', kind: 'Image', plays: '1,661', time: '4 h 37 min', share: 22.2, art: 'welcome' },
    { name: 'Guest Wi-Fi.png', kind: 'Image', plays: '1,660', time: '4 h 37 min', share: 22.2, art: 'wifi' },
    { name: 'Date line, lobby', kind: 'App · Date', plays: '1,660', time: '2 h 18 min', share: 11.1, art: 'app-date' },
  ],
  total: { plays: '13,288', time: '59 h 59 min' },
  days: [
    { day: 'Tue 2 Feb', time: '11 h 59 min', share: 99.9 },
    { day: 'Wed 3 Feb', time: '12 h 00 min', share: 100 },
    { day: 'Thu 4 Feb', time: '12 h 00 min', share: 100 },
    { day: 'Fri 5 Feb', time: '12 h 00 min', share: 100 },
    { day: 'Sat 6 Feb', time: '0 min', share: 0 },
    { day: 'Sun 7 Feb', time: '0 min', share: 0 },
    { day: 'Mon 8 Feb', time: '12 h 00 min', share: 100 },
  ],
};

// ---------------------------------------------------------------------------------------------
// 3. Parts shared by the pages.

const GLYPHS = {
  dot: '<circle cx="5" cy="5" r="4"/>',
  ring: '<circle cx="5" cy="5" r="3.25" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  half: '<circle cx="5" cy="5" r="3.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 1.75a3.25 3.25 0 0 0 0 6.5z"/>',
  dashring: '<circle cx="5" cy="5" r="3.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.1 1.3"/>',
  tri: '<path d="M5 .9 9.4 8.6H.6z"/>',
  diamond: '<path d="M5 .5 9.5 5 5 9.5.5 5z"/>',
  dash: '<rect x="1.5" y="4" width="7" height="2" rx="1"/>',
  square: '<rect x="1.75" y="1.75" width="6.5" height="6.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  check: '<path d="M1.6 5.4 4 7.8 8.5 2.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
};
/** The small shape that goes with a status word. */
const glyph = (name) =>
  `<svg class="glyph" width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" focusable="false">${GLYPHS[name]}</svg>`;
/** A status: shape and words, the colour only as a third signal. */
const pill = (def, cls = '') => `<span class="status status--${def.tone}${cls ? ` ${cls}` : ''}">${glyph(def.glyph)}<span>${def.label}</span></span>`;

const IMG = { land: [64, 36], port: [20, 36], ribbon: [64, 10] };
/** A 16:9 (or portrait, or ribbon) thumbnail of signage artwork, or an icon tile. */
function thumb({ art = '', shape = 'land', app = '', glyphIcon = '' } = {}, big = false) {
  if (app || glyphIcon || !art) {
    return `<span class="thumb thumb--icon${big ? ' thumb--big' : ''}">${icon(glyphIcon || APP_ICON[app] || 'globe', { size: big ? 18 : 16 })}</span>`;
  }
  const [w, h] = IMG[shape];
  return `<span class="thumb thumb--${shape}${big ? ' thumb--big' : ''}"><img src="art/${art}.svg" alt="" width="${w}" height="${h}"></span>`;
}

const tag = (name) => `<span class="tag"><span class="tag__dot tag__dot--${TAGS[name]}"></span>${esc(name)}</span>`;
/** A Tags cell: the first tag and "+N", as the portal does. */
const tagCell = (names) =>
  names.length === 0 ? '' : `${tag(names[0])}${names.length > 1 ? `<span class="tag__more" title="${esc(names.slice(1).join(', '))}">+${names.length - 1}</span>` : ''}`;

/** One mark per screen: full for in sync, short for standing by, coloured for the rest. */
function ticks(site) {
  const marks = [
    ...Array(site.insync).fill('tick'),
    ...Array(site.standby).fill('tick tick--rest'),
    ...Array(site.pending).fill('tick tick--pend'),
    ...Array(site.attention).fill('tick tick--attn'),
    ...Array(site.unpaired).fill('tick tick--none'),
  ];
  return `<span class="ticks" aria-hidden="true">${marks.map((c) => `<i class="${c}"></i>`).join('')}</span>`;
}

function navList(page) {
  const row = (item) => {
    const here = item.id === page;
    if (!item.children) {
      return `<li><a href="${item.href}"${here ? ' aria-current="page"' : ''}>${icon(item.icon, { size: 16 })}<span>${item.label}</span></a></li>`;
    }
    const sub = here
      ? `<ul class="nav nav--sub">${item.children
          .map((c, i) => `<li><a href="${c.href}"${i === 0 ? ' aria-current="page"' : ''}><span>${c.label}</span>${c.planned ? '<span class="planned">Planned</span>' : ''}</a></li>`)
          .join('')}</ul>`
      : '';
    return `<li><a href="${item.href}"${here ? ' class="is-open"' : ''}>${icon(item.icon, { size: 16 })}<span>${item.label}</span>${icon(here ? 'chevron-down' : 'chevron-right', { size: 14, cls: 'nav__chev' })}</a>${sub}</li>`;
  };
  return `<ul class="nav">${NAV.map(row).join('')}</ul>`;
}

const pushButton = () =>
  `<button type="button" class="btn btn--primary">${icon('send', { size: 16 })}<span>Push to screens</span><span class="btn__count"><span aria-hidden="true">${TOTAL.waiting}</span><span class="vh">, ${TOTAL.waiting} screens have changes waiting</span></span></button>`;
const emergencyButton = () => `<button type="button" class="btn btn--danger">${icon('megaphone', { size: 16 })}<span>Send emergency message</span></button>`;

/**
 * The shell: graphite rail, then the page. `actions` come before the push button.
 * `stamp` shows when the status on the page was reported.
 */
function shell({ page, title, heading = title, sub, emergency = false, stamp = false, body }) {
  return doc({
    title,
    bodyClass: `p-${page}`,
    body: `
<a class="skip" href="#main">Skip to main content</a>
<div class="app">
<header class="rail">
<a class="wm" href="dashboard.html">TINNOX<span class="vh"> CMS</span></a>
<button type="button" class="org"><span class="org__mark" aria-hidden="true">${ORG.mark}</span><span class="org__text"><span class="vh">Organisation: </span><strong>${ORG.name}</strong><span class="org__sub">${SITES.length} sites · ${TOTAL.screens} screens</span></span>${icon('chevrons-up-down', { size: 14 })}</button>
<nav aria-label="Sections" class="rail__nav">${navList(page)}</nav>
<div class="rail__sites">
<p class="rail__label">Local time at each site</p>
<ul>${SITES.map((s) => `<li><span>${s.name}</span><span class="mono">${s.time}</span><span class="tz">${s.zone}</span></li>`).join('')}</ul>
</div>
<div class="rail__foot">
<ul class="nav"><li><a href="${SETTINGS.href}">${icon(SETTINGS.icon, { size: 16 })}<span>${SETTINGS.label}</span></a></li></ul>
<button type="button" class="me"><span class="me__av" aria-hidden="true">${ME.initials}</span><span class="me__text"><strong>${ME.name}</strong><span>${ME.role}</span></span>${icon('ellipsis', { size: 16 })}</button>
</div>
</header>
<header class="mtop">
<a class="wm" href="dashboard.html">TINNOX<span class="vh"> CMS</span></a>
<details class="mnav"><summary>${icon('menu', { size: 18 })}<span>Menu</span></summary><nav aria-label="Sections">${navList(page)}</nav></details>
</header>
<main id="main" class="canvas">
<div class="top">
<div class="top__title"><h1>${heading}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>
<div class="top__actions">
${stamp ? `<span class="stamp"><span class="stamp__label">Reported</span> <span class="mono">${NOW.time} ${NOW.zone}</span></span><button type="button" class="iconbtn" aria-label="Refresh">${icon('refresh-cw', { size: 16 })}</button><span class="top__rule" aria-hidden="true"></span>` : ''}
${emergency ? emergencyButton() : ''}
${pushButton()}
</div>
</div>
${body.trim()}
</main>
</div>`,
  });
}

/** A list page's toolbar: search first, then filters, then the end group with the create button. */
function toolbar({ search, filters = '', end = '', create, createIcon = 'plus' }) {
  const id = `q-${search.replace(/\W+/g, '-').toLowerCase()}`;
  return `<div class="toolbar">
<label class="search" for="${id}">${icon('search', { size: 16 })}<span class="vh">${search}</span><input id="${id}" type="search" name="q" placeholder="${search}…" autocomplete="off"></label>
${filters}
<div class="toolbar__end">${end}<button type="button" class="btn btn--primary">${icon(createIcon, { size: 16 })}<span>${create}</span></button></div>
</div>`;
}
const viewToggle = (pressed = 'list') =>
  `<div class="seg seg--icons" role="group" aria-label="View"><button type="button" aria-pressed="${pressed === 'list'}" aria-label="List view">${icon('list', { size: 16 })}</button><button type="button" aria-pressed="${pressed === 'grid'}" aria-label="Grid view">${icon('layout-grid', { size: 16 })}</button></div>`;
const refreshButton = () => `<button type="button" class="iconbtn" aria-label="Refresh">${icon('refresh-cw', { size: 16 })}</button>`;
const rowMenu = (name) => `<button type="button" class="iconbtn iconbtn--row" aria-label="Actions for ${esc(name)}">${icon('ellipsis', { size: 16 })}</button>`;
const check = (name) => `<label class="boxhit"><input type="checkbox" class="box" aria-label="Select ${esc(name)}"></label>`;
const sortable = (label, dir = '') =>
  `<button type="button" class="sort"${dir ? ` aria-label="${label}, sorted ${dir === 'up' ? 'ascending' : 'descending'}"` : ''}>${label}${icon(dir === 'up' ? 'arrow-up' : dir === 'down' ? 'arrow-down' : 'chevrons-up-down', { size: 12 })}</button>`;

function pager({ from, to, of, per = 12 }) {
  return `<div class="pager"><label class="pager__per">Per page <span class="select select--sm"><select name="per" aria-label="Rows per page"><option>${per}</option><option>25</option><option>50</option></select>${icon('chevron-down', { size: 14 })}</span></label><span class="pager__range">${from} to ${to} of ${of}</span><span class="pager__nav"><button type="button" class="iconbtn" aria-label="Previous page" aria-disabled="true">${icon('chevron-left', { size: 16 })}</button><button type="button" class="iconbtn" aria-label="Next page">${icon('chevron-right', { size: 16 })}</button></span></div>`;
}

/** "Name · Site" where a screen is named outside the Screens table. */
const screenName = (s) => `${esc(s.name)} <span class="at">${esc(s.site)}</span>`;

// ---------------------------------------------------------------------------------------------
// 4. Pages.

function dashboard() {
  const counters = [
    { tone: 'ok', g: 'dot', label: 'In sync', n: TOTAL.insync, hint: 'In sync or standing by' },
    { tone: 'info', g: 'half', label: 'Updating or waiting', n: TOTAL.pending, hint: 'Updating, waiting for player or nothing pushed' },
    { tone: 'danger', g: 'tri', label: 'Needs attention', n: TOTAL.attention, hint: 'Error or not reporting' },
    { tone: 'neutral', g: 'square', label: 'Not paired', n: TOTAL.unpaired, hint: 'No player paired yet' },
  ];
  // The same counts in words, for the phone layout, where the number columns are not shown.
  const words = (s) =>
    [
      s.insync ? `${s.insync} in sync` : '',
      s.standby ? `${s.standby} standing by` : '',
      s.pending ? `<strong>${s.pending} updating or waiting</strong>` : '',
      s.attention ? `<strong>${s.attention} needs attention</strong>` : '',
      s.unpaired ? `<strong>${s.unpaired} not paired</strong>` : '',
      s.waiting ? `${s.waiting} with changes waiting` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  const n = (v, strong = false) => `<td class="num${v === 0 ? ' is-zero' : strong ? ' is-flag' : ''}">${v}</td>`;
  const body = `
<section class="panel band" aria-labelledby="h-status">
<h2 id="h-status" class="vh">Screen status</h2>
${counters
  .map(
    (c) => `<a class="counter" href="screens.html">
<span class="counter__n">${c.n}</span>
<span class="counter__text"><span class="counter__label status--${c.tone}">${glyph(c.g)}<span>${c.label}</span></span><span class="counter__hint">${c.hint}</span></span>
</a>`,
  )
  .join('\n')}
<span class="band__bar" aria-hidden="true"><i style="--n:${TOTAL.insync}"></i><i class="is-pend" style="--n:${TOTAL.pending}"></i><i class="is-attn" style="--n:${TOTAL.attention}"></i><i class="is-none" style="--n:${TOTAL.unpaired}"></i></span>
</section>

<div class="dash">
<section class="panel dash__sites" aria-labelledby="h-sites">
<div class="panel__head">
<h2 id="h-sites">Sites</h2>
<span class="panel__meta">One mark per screen</span>
<ul class="key" aria-label="Key to the marks">
<li><i class="tick"></i>In sync</li>
<li><i class="tick tick--rest"></i>Standing by</li>
<li><i class="tick tick--pend"></i>Updating or waiting</li>
<li><i class="tick tick--attn"></i>Needs attention</li>
<li><i class="tick tick--none"></i>Not paired</li>
</ul>
</div>
<table class="ledger ledger--sites">
<thead><tr>
<th scope="col">Site and local time</th>
<th scope="col" class="num">Screens</th>
<th scope="col"><span class="vh">Marks</span></th>
<th scope="col" class="num">In sync or<br>standing by</th>
<th scope="col" class="num">Updating<br>or waiting</th>
<th scope="col" class="num">Needs<br>attention</th>
<th scope="col" class="num">Not<br>paired</th>
<th scope="col" class="num">Changes<br>waiting</th>
</tr></thead>
<tbody>
${SITES.map(
  (s) => `<tr>
<th scope="row"><a class="rowlink" href="screens.html">${s.name}</a><span class="rownote when"><span class="mono">${s.time}</span> <span class="tz">${s.zone}</span></span></th>
<td class="num">${s.screens}</td>
<td class="marks">${ticks(s)}${s.remark ? `<span class="marks__note">${s.remark}</span>` : ''}<span class="marks__sum">${words(s)}</span></td>
${n(s.insync + s.standby)}${n(s.pending, true)}${n(s.attention, true)}${n(s.unpaired, true)}${n(s.waiting, true)}
</tr>`,
).join('\n')}
</tbody>
</table>
</section>

<div class="dash__side">
<section class="panel" aria-labelledby="h-changes">
<div class="panel__head"><h2 id="h-changes">Changes waiting</h2><span class="panel__meta">${TOTAL.waiting} screens</span><a class="panel__link" href="screens.html">Review${icon('chevron-right', { size: 14 })}</a></div>
<ul class="rows">
${CHANGES.map(
  (c) => `<li class="row"><div class="row__main"><span class="row__title">${esc(c.what)}</span>${c.site ? `<span class="at">${c.site}</span>` : `<span class="kind">${c.kind}</span>`}<span class="row__sub">${esc(c.why)} · ${esc(c.who)}, ${c.when}</span></div><div class="row__end"><span class="row__n">${c.screens}</span><span class="row__sub">${c.screens === 1 ? 'screen' : 'screens'}</span></div></li>`,
).join('\n')}
</ul>
<p class="panel__foot">Nothing changes on a screen until someone presses Push to screens.</p>
</section>
<section class="panel dash__attn" aria-labelledby="h-attn">
<div class="panel__head"><h2 id="h-attn">Needs attention</h2><span class="panel__meta">${TOTAL.attention} screens</span><a class="panel__link" href="screens.html">All screens${icon('chevron-right', { size: 14 })}</a></div>
<ul class="rows">
${ATTENTION.map(
  (s) => `<li class="row"><div class="row__main"><a class="row__title rowlink" href="screens.html">${esc(s.name)}</a><span class="row__sub">${s.site}</span></div><div class="row__end">${pill(STATUS[s.status])}<span class="row__sub">${s.report}</span></div></li>`,
).join('\n')}
</ul>
</section>
</div>

<section class="panel dash__assigned" aria-labelledby="h-assigned">
<div class="panel__head"><h2 id="h-assigned">Assigned content</h2><span class="panel__meta">What the estate is set to show</span></div>
<ul class="rows rows--tight">
${ASSIGNED.map(
  (a) => `<li class="row">${thumb(a)}<div class="row__main"><a class="row__title rowlink" href="${a.kind === 'Layout' ? 'layouts' : a.kind === 'Schedule' ? 'schedules' : 'playlists'}.html">${esc(a.name)}</a><span class="row__sub">${a.kind} · ${a.screens} screens in ${a.sites} sites</span></div><div class="row__end">${pill(PUSH[a.push])}${a.pushNote ? `<span class="row__sub">${a.pushNote}</span>` : ''}</div></li>`,
).join('\n')}
</ul>
</section>

<section class="panel dash__activity" aria-labelledby="h-activity">
<div class="panel__head"><h2 id="h-activity">Recent activity</h2><span class="panel__meta">From the audit log</span><a class="panel__link" href="#">Audit log${icon('chevron-right', { size: 14 })}</a></div>
<ol class="feed">
${ACTIVITY.map(
  (a) => `<li><span class="mono feed__time">${a.time}</span><span class="feed__what">${esc(a.what)}${a.object ? `: <strong>${esc(a.object)}</strong>` : ''}</span><span class="feed__who">${esc(a.who)}</span></li>`,
).join('\n')}
</ol>
</section>

<section class="panel dash__library" aria-labelledby="h-library">
<div class="panel__head"><h2 id="h-library">Library</h2><a class="panel__link" href="media.html">Media${icon('chevron-right', { size: 14 })}</a></div>
<dl class="stats">
<div><dt>Media files</dt><dd>${LIBRARY.media}</dd></div>
<div><dt>Playlists</dt><dd>${LIBRARY.playlists}</dd></div>
<div><dt>Layouts</dt><dd>${LIBRARY.layouts}</dd></div>
<div><dt>Schedules</dt><dd>${LIBRARY.schedules}</dd></div>
</dl>
<div class="storage"><div class="storage__line"><span>Storage</span><span><strong>${LIBRARY.used}</strong> of ${LIBRARY.limit} used</span></div><div class="meter" role="img" aria-label="Storage: ${LIBRARY.used} of ${LIBRARY.limit} used"><i style="--w:${LIBRARY.share}%"></i></div></div>
</section>
</div>

<p class="foot"><span>A status is what the player software last reported. It is not proof that a panel is lit.</span><span>Screen licences: ${TOTAL.screens} of ${ORG.licences} in use</span></p>`;
  return shell({
    page: 'dashboard',
    title: 'Dashboard',
    sub: `${TOTAL.screens} screens across ${SITES.length} sites, as each player last reported.`,
    emergency: true,
    stamp: true,
    body,
  });
}

const KIND_HREF = { Playlist: 'playlists.html', Layout: 'layouts.html', Schedule: 'schedules.html' };

/** A screen's canvas, drawn to its proportions. */
const canvasShape = (shape) => `<span class="canvas-shape canvas-shape--${shape}" aria-hidden="true"><i></i></span>`;

function screens() {
  const siteCell = (s, pressed) => `<button type="button" class="sitecell" aria-pressed="${pressed}">
<span class="sitecell__name">${s.name}</span><span class="sitecell__n">${s.screens}</span>
<span class="sitecell__time"><span class="mono">${s.time}</span> <span class="tz">${s.zone}</span></span>
${ticks(s)}
</button>`;
  const filters = `<div class="seg" role="group" aria-label="Status">
<button type="button" aria-pressed="true">All <span class="n">${TOTAL.screens}</span></button>
<button type="button" aria-pressed="false">In sync <span class="n">${TOTAL.insync}</span></button>
<button type="button" aria-pressed="false">Updating <span class="n">${TOTAL.pending}</span></button>
<button type="button" aria-pressed="false">Needs attention <span class="n">${TOTAL.attention}</span></button>
<button type="button" aria-pressed="false">Not paired <span class="n">${TOTAL.unpaired}</span></button>
</div>`;
  const tagChips = `<div class="chips" role="group" aria-label="Tags"><span class="chips__label">Tags</span>${['Lobby', 'Client-facing', 'Staff areas', 'Kitchens', 'Meeting floors', 'LED']
    .map((t) => `<button type="button" class="chip" aria-pressed="false"><span class="tag__dot tag__dot--${TAGS[t]}"></span>${t}</button>`)
    .join('')}</div>`;
  const body = `
<div class="sitestrip" role="group" aria-label="Sites">
<button type="button" class="sitecell sitecell--all" aria-pressed="true"><span class="sitecell__name">All sites</span><span class="sitecell__n">${TOTAL.screens}</span><span class="sitecell__time">${SITES.length} sites</span></button>
${SITES.map((s) => siteCell(s, false)).join('\n')}
</div>
${toolbar({ search: 'Search screens', filters, create: 'Add screen' })}
<div class="toolbar toolbar--second">${tagChips}<div class="toolbar__end">${viewToggle('list')}</div></div>
<section class="panel" aria-label="Screens">
<table class="ledger ledger--screens">
<thead><tr>
<th scope="col" class="boxcol"><label class="boxhit"><input type="checkbox" class="box" aria-label="Select all screens on this page"></label></th>
<th scope="col">${sortable('Name', 'up')}</th>
<th scope="col">${sortable('Status')}</th>
<th scope="col">${sortable('Content')}</th>
<th scope="col">${sortable('Site')}</th>
<th scope="col">Canvas</th>
<th scope="col">Tags</th>
<th scope="col"><span class="vh">Actions</span></th>
</tr></thead>
<tbody>
${SCREENS.map(
  (s) => `<tr>
<td class="boxcol">${check(s.name)}</td>
<th scope="row"><span class="namecell">${canvasShape(s.shape)}<a class="rowlink" href="#">${esc(s.name)}</a></span></th>
<td>${pill(STATUS[s.status])}<span class="cellnote">${s.report}</span></td>
<td>${
    s.content
      ? `<span class="namecell">${thumb(s)}<span class="namecell__text"><a class="plainlink" href="${KIND_HREF[s.kind]}">${esc(s.content)}</a><span class="pushline"><span class="pushline__kind">${s.kind}</span>${pill(PUSH[s.push], 'status--sm')}</span></span></span>`
      : `<span class="namecell"><span class="thumb thumb--land thumb--empty"></span>${pill(PUSH[s.push], 'status--sm')}</span>`
  }</td>
<td>${s.site}</td>
<td><span class="mono">${s.canvas}</span></td>
<td>${tagCell(s.tags)}</td>
<td class="menucol">${rowMenu(s.name)}</td>
</tr>`,
).join('\n')}
</tbody>
</table>
${pager({ from: 1, to: SCREENS.length, of: TOTAL.screens, per: 10 })}
</section>`;
  return shell({
    page: 'screens',
    title: 'Screens',
    sub: `${TOTAL.screens} screens, as each player last reported. Screen licences: ${TOTAL.screens} of ${ORG.licences} in use.`,
    emergency: true,
    stamp: true,
    body,
  });
}

function media() {
  const filters = `<div class="chips" role="group" aria-label="Status">${['Ready', 'Processing', 'Failed'].map((t) => `<button type="button" class="chip" aria-pressed="false">${t}</button>`).join('')}</div>
<span class="toolbar__rule" aria-hidden="true"></span>
<div class="chips" role="group" aria-label="Tags">${['Brand', 'Client-facing', 'People', 'Safety']
    .map((t) => `<button type="button" class="chip" aria-pressed="false"><span class="tag__dot tag__dot--${TAGS[t]}"></span>${t}</button>`)
    .join('')}<button type="button" class="chip" aria-label="2 more tags">+2</button></div>`;
  const body = `
${toolbar({ search: 'Search media', filters, create: 'Add media' })}
<div class="toolbar toolbar--second">
<div class="chips" role="group" aria-label="Folders">${FOLDERS.map(([name, n], i) => `<button type="button" class="chip chip--folder" aria-pressed="${i === 0}">${icon(i === 0 ? 'folder-open' : 'folder', { size: 14 })}${name} <span class="n">${n}</span></button>`).join('')}<button type="button" class="btn btn--sm btn--link">${icon('folder-plus', { size: 14 })}New folder</button></div>
<div class="toolbar__end">${viewToggle('list')}${refreshButton()}</div>
</div>
<div class="split split--media split--stretch">
<section class="panel" aria-label="Media files">
<table class="ledger ledger--media">
<thead><tr>
<th scope="col" class="boxcol"><label class="boxhit"><input type="checkbox" class="box" aria-label="Select all files on this page"></label></th>
<th scope="col">${sortable('Name')}<span class="thnote">with kind and details</span></th>
<th scope="col" class="num">${sortable('Size')}</th>
<th scope="col">Tags</th>
<th scope="col">${sortable('Modified', 'down')}</th>
<th scope="col">Status</th>
<th scope="col"><span class="vh">Actions</span></th>
</tr></thead>
<tbody>
${MEDIA.map(
  (m) => `<tr${m.selected ? ' class="is-selected" aria-selected="true"' : ''}>
<td class="boxcol">${check(m.name)}</td>
<th scope="row"><span class="namecell">${thumb(m)}<span class="namecell__text"><a class="rowlink" href="#">${esc(m.name)}</a><span class="rownote kindline">${icon(m.icon, { size: 12 })}${m.kind}<span class="kindline__details">${m.details}</span></span></span></span></th>
<td class="num">${m.size || '<span class="muted" aria-hidden="true">–</span><span class="vh">No file size</span>'}</td>
<td>${tagCell(m.tags)}</td>
<td class="muted nowrap">${m.mod}</td>
<td>${pill(MEDIA_STATE[m.state])}</td>
<td class="menucol">${rowMenu(m.name)}</td>
</tr>`,
).join('\n')}
</tbody>
</table>
${pager({ from: 1, to: MEDIA.length, of: LIBRARY.media })}
</section>

<aside class="inspector" aria-labelledby="h-inspect">
<div class="inspector__head">
<p class="eyebrow">Image</p>
<h2 id="h-inspect">Town hall, 11 Feb.png</h2>
<div class="inspector__actions"><a class="btn btn--secondary btn--sm" href="#">${icon('pencil', { size: 14 })}Open details</a><button type="button" class="btn btn--secondary btn--sm">${icon('folder-input', { size: 14 })}Move to folder</button></div>
</div>
<div class="inspector__sec">
<figure class="preview"><img src="art/town-hall.svg" alt="The slide: All-hands town hall, Thursday 11 February, 10:00 am AEDT, every office." width="480" height="270"></figure>
<p class="fineprint">The library file, as a screen with a <span class="mono">1920 × 1080</span> canvas would show it.</p>
</div>
<div class="inspector__sec">
<dl class="facts">
<div><dt>Details</dt><dd><span class="mono">1920 × 1080</span> px, PNG</dd></div>
<div><dt>Size</dt><dd>388 KB</dd></div>
<div><dt>Folder</dt><dd>Town halls</dd></div>
<div><dt>Tags</dt><dd>${tag('Town hall')}</dd></div>
<div><dt>Time on screen</dt><dd>15 seconds by default</dd></div>
<div><dt>Used in</dt><dd><a class="plainlink" href="playlists.html">Town hall, 11 Feb</a></dd></div>
<div><dt>Uploaded</dt><dd>8 Feb, 4:15 pm, Tom Aldridge</dd></div>
<div><dt>Status</dt><dd>${pill(MEDIA_STATE.ready)}</dd></div>
</dl>
</div>
</aside>
</div>`;
  return shell({ page: 'media', title: 'Media', heading: 'All media', sub: `${LIBRARY.media} files · ${LIBRARY.used} of ${LIBRARY.limit} used`, body });
}

function apps() {
  const filters = `<span class="select"><select name="type" aria-label="Type"><option>All types</option>${Object.keys(APP_ICON).map((t) => `<option>${t}</option>`).join('')}</select>${icon('chevron-down', { size: 14 })}</span>`;
  const body = `
<section class="panel wayfinding" aria-labelledby="h-wayfinding">
<svg class="plan" width="148" height="64" viewBox="0 0 148 64" fill="none" aria-hidden="true" focusable="false"><rect class="plan__wall" x=".75" y=".75" width="146.5" height="62.5" rx="1.5"/><path class="plan__wall" d="M40 .75V22M78 .75V22M112 .75V22M.75 22H14M22 22H52M60 22H90M98 22H124M132 22h15.25M34 63.25V42M70 63.25V42M106 63.25V42M.75 42H10M18 42h28M54 42h28M94 42h24M126 42h21.25"/><path class="plan__route" d="M12 32h116V13"/><circle class="plan__here" cx="12" cy="32" r="3.25"/><circle class="plan__pin" cx="128" cy="11" r="3.5"/><rect class="plan__closed" x="82" y="47" width="12" height="11" rx="1"/><path class="plan__closed" d="m85 50 6 5m0-5-6 5"/></svg>
<div class="wayfinding__text"><h2 id="h-wayfinding">Wayfinding</h2><p>Indoor and outdoor maps that visitors open on their phone from a printed code, and on a touch screen: search a place, then follow the route.</p></div>
<dl class="wayfinding__facts"><div><dt>Maps</dt><dd>2</dd></div><div><dt>Closures now</dt><dd>1 lift</dd></div></dl>
<a class="btn btn--secondary" href="#">Open maps${icon('arrow-right', { size: 16 })}</a>
</section>
${toolbar({ search: 'Search apps', filters, end: refreshButton(), create: 'Create app' })}
<div class="split split--apps split--stretch">
<section class="panel" aria-label="Apps">
<table class="ledger ledger--apps">
<thead><tr>
<th scope="col">${sortable('Name', 'up')}</th>
<th scope="col">${sortable('Type')}</th>
<th scope="col">${sortable('Used in')}</th>
<th scope="col">${sortable('Updated')}</th>
<th scope="col"><span class="vh">Actions</span></th>
</tr></thead>
<tbody>
${APPS.map(
  (a) => `<tr${a.selected ? ' class="is-selected" aria-selected="true"' : ''}>
<th scope="row"><span class="namecell">${thumb(a)}<a class="rowlink" href="#">${esc(a.name)}</a></span></th>
<td><span class="kindcell">${icon(APP_ICON[a.type], { size: 14 })}${a.type}</span></td>
<td>${a.used || '<span class="muted">Not used</span>'}</td>
<td class="muted nowrap">${a.mod}</td>
<td class="menucol">${rowMenu(a.name)}</td>
</tr>`,
).join('\n')}
</tbody>
</table>
</section>

<aside class="inspector" aria-labelledby="h-inspect">
<div class="inspector__head">
<p class="eyebrow">App · Countdown</p>
<h2 id="h-inspect">Town hall countdown</h2>
<div class="inspector__actions"><a class="btn btn--secondary btn--sm" href="#">${icon('pencil', { size: 14 })}Open editor</a></div>
</div>
<div class="inspector__sec">
<figure class="preview"><img src="art/app-countdown-townhall.svg" alt="The app as the player draws it: the label, The town hall starts in, above the time left, 2 days 00:19, in light text on dark green." width="480" height="270"></figure>
<p class="fineprint">Drawn from the app's settings on a <span class="mono">1920 × 1080</span> canvas. It is not a picture of a screen.</p>
</div>
<div class="inspector__sec">
<dl class="facts">
<div><dt>Type</dt><dd>Countdown</dd></div>
<div><dt>Counts down to</dt><dd>Thu 11 Feb 2027, 10:00 am</dd></div>
<div class="facts__note"><dt class="vh">Time zone</dt><dd>Local time at each screen's site</dd></div>
<div><dt>Label</dt><dd>The town hall starts in</dd></div>
<div><dt>When it ends, show</dt><dd>The town hall has started</dd></div>
<div><dt>Show seconds</dt><dd>Off</dd></div>
<div><dt>Colours</dt><dd>Text <span class="mono">#f4f1ea</span> on <span class="mono">#0f3d3e</span></dd></div>
<div class="facts__rule"><dt>Used in</dt><dd>1 playlist: <a class="plainlink" href="playlists.html">Town hall, 11 Feb</a></dd></div>
<div><dt>Updated</dt><dd>9 Feb, 9:02 am, Tom Aldridge</dd></div>
</dl>
</div>
</aside>
</div>`;
  return shell({ page: 'apps', title: 'Apps', sub: `${LIBRARY.apps} apps, and wayfinding`, body });
}

function playlists() {
  const sel = PLAYLISTS.find((p) => p.selected);
  const body = `
${toolbar({ search: 'Search playlists', end: `${viewToggle('list')}${refreshButton()}`, create: 'New playlist' })}
<div class="split split--stretch">
<section class="panel" aria-label="Playlists">
<table class="ledger ledger--playlists">
<thead><tr>
<th scope="col" class="boxcol"><label class="boxhit"><input type="checkbox" class="box" aria-label="Select all playlists on this page"></label></th>
<th scope="col">${sortable('Name')}<span class="thnote">and description</span></th>
<th scope="col" class="num">${sortable('Items')}</th>
<th scope="col" class="num">${sortable('Length')}</th>
<th scope="col" class="num">${sortable('Screens')}</th>
<th scope="col">${sortable('Modified', 'down')}</th>
<th scope="col"><span class="vh">Actions</span></th>
</tr></thead>
<tbody>
${PLAYLISTS.map(
  (p) => `<tr${p.selected ? ' class="is-selected" aria-selected="true"' : ''}>
<td class="boxcol">${check(p.name)}</td>
<th scope="row"><span class="namecell">${thumb(p)}<span class="namecell__text"><a class="rowlink" href="#">${esc(p.name)}</a><span class="rownote">${esc(p.desc)}</span></span></span></th>
<td class="num">${p.items}</td>
<td class="num"><span class="mono">${p.len}</span></td>
<td class="num${p.screens ? '' : ' is-zero'}">${p.screens}</td>
<td class="muted nowrap">${p.mod}</td>
<td class="menucol">${rowMenu(p.name)}</td>
</tr>`,
).join('\n')}
</tbody>
</table>
${pager({ from: 1, to: PLAYLISTS.length, of: LIBRARY.playlists })}
</section>

<aside class="inspector" aria-labelledby="h-inspect">
<div class="inspector__head">
<p class="eyebrow">Playlist</p>
<h2 id="h-inspect">${esc(sel.name)}</h2>
<p class="inspector__desc">${esc(sel.desc)}</p>
<div class="inspector__actions"><a class="btn btn--secondary btn--sm" href="#">${icon('pencil', { size: 14 })}Open editor</a><button type="button" class="btn btn--secondary btn--sm">${icon('monitor', { size: 14 })}Assign to screens</button></div>
</div>
<div class="inspector__sec">
<div class="inspector__title"><h3>Sequence</h3><span>${sel.items} items · loop <span class="mono">${sel.len}</span></span></div>
<div class="loopbar" role="img" aria-label="The loop drawn to scale: the video takes 45 of its 130 seconds.">${SEQUENCE.map((it) => `<i${it.kind === 'Video' ? ' class="is-video"' : ''} style="--n:${it.s}"></i>`).join('')}</div>
<ol class="seq">
${SEQUENCE.map(
  (it, i) => `<li><span class="seq__n mono">${i + 1}</span>${thumb(it)}<span class="seq__text"><span class="seq__name">${esc(it.name)}</span><span class="seq__kind">${it.kind}</span></span><span class="mono seq__secs">${it.secs}</span></li>`,
).join('\n')}
</ol>
</div>
<div class="inspector__sec">
<dl class="facts">
<div><dt>Transition</dt><dd>Fade</dd></div>
<div><dt>Shuffle</dt><dd>Off</dd></div>
<div><dt>Screens</dt><dd>${sel.screens} in 5 sites, assigned directly</dd></div>
<div><dt>Push state</dt><dd>${pill(PUSH.up_to_date)}</dd></div>
</dl>
</div>
</aside>
</div>`;
  return shell({ page: 'playlists', title: 'Playlists', sub: `${LIBRARY.playlists} playlists`, body });
}

/** A layout's zones, drawn small: m main, s side, b band, p portrait main. */
function zoneGlyph(zones, shape = 'land') {
  return `<span class="zoneglyph zoneglyph--${zones}${shape === 'port' ? ' zoneglyph--port' : ''}" aria-hidden="true"><i class="zg-m"></i>${zones.includes('s') ? '<i class="zg-s"></i>' : ''}${zones.includes('b') ? '<i class="zg-b"></i>' : ''}</span>`;
}

function layouts() {
  const sel = LAYOUTS.find((l) => l.selected);
  const body = `
${toolbar({ search: 'Search layouts', end: refreshButton(), create: 'Create layout' })}
<div class="split split--layouts">
<div class="split__main">
<section class="panel" aria-label="Layouts">
<table class="ledger ledger--layouts">
<thead><tr>
<th scope="col">${sortable('Name', 'up')}</th>
<th scope="col">${sortable('Main zone')}</th>
<th scope="col" class="num">${sortable('Band')}</th>
<th scope="col" class="num">${sortable('Screens')}</th>
<th scope="col">${sortable('Updated')}</th>
<th scope="col"><span class="vh">Actions</span></th>
</tr></thead>
<tbody>
${LAYOUTS.map(
  (l) => `<tr${l.selected ? ' class="is-selected" aria-selected="true"' : ''}>
<th scope="row"><span class="namecell">${zoneGlyph(l.zones, l.shape)}<a class="rowlink" href="#">${esc(l.name)}</a></span></th>
<td class="clip"><a class="plainlink" href="playlists.html">${esc(l.main)}</a></td>
<td class="num">${l.band ? `<span class="mono">${l.band}</span>` : '<span class="muted">None</span>'}</td>
<td class="num${l.screens ? '' : ' is-zero'}">${l.screens}</td>
<td class="muted nowrap">${l.mod}</td>
<td class="menucol">${rowMenu(l.name)}</td>
</tr>`,
).join('\n')}
</tbody>
</table>
</section>

<section class="panel split__under" aria-labelledby="h-where">
<div class="panel__head"><h2 id="h-where">Screens with this layout</h2><span class="panel__meta">${esc(sel.name)} · ${sel.screens} screens in ${LAYOUT_SITES.length} sites, as each player last reported</span></div>
<table class="ledger ledger--where">
<thead><tr><th scope="col">Site</th><th scope="col" class="num">Screens</th><th scope="col"><span class="vh">Marks</span></th><th scope="col">Status</th><th scope="col">Push state</th></tr></thead>
<tbody>
${LAYOUT_SITES.map((s) => `<tr><th scope="row"><a class="rowlink" href="screens.html">${s.name}</a></th><td class="num">${s.screens}</td><td class="marks">${ticks(s)}</td><td>${s.said}</td><td>${pill(PUSH.up_to_date)}</td></tr>`).join('\n')}
</tbody>
</table>
</section>
</div>

<aside class="inspector" aria-labelledby="h-inspect">
<div class="inspector__head">
<p class="eyebrow">Layout · 3 zones</p>
<h2 id="h-inspect">${esc(sel.name)}</h2>
<div class="inspector__actions"><a class="btn btn--secondary btn--sm" href="#">${icon('pencil', { size: 14 })}Open editor</a><button type="button" class="btn btn--secondary btn--sm">${icon('monitor', { size: 14 })}Assign to screens</button></div>
</div>
<div class="inspector__sec">
<figure class="zones" role="img" aria-label="The layout drawn on a 1920 by 1080 canvas: a main zone at the left, a side zone at the right, and a band along the bottom.">
<span class="zonemark zonemark--main">1</span>
<span class="zonemark zonemark--side">2</span>
<div class="zones__canvas">
<div class="zone zone--main"><img src="art/people-moves.svg" alt="" width="480" height="270"></div>
<div class="zone zone--side"><img src="art/zone-clock.svg" alt="" width="115" height="232"></div>
<div class="zone zone--band"><img src="art/zone-ticker.svg" alt="" width="480" height="38"></div>
</div>
<span class="zonemark zonemark--band">3</span>
</figure>
<p class="fineprint">Drawn from the library on a <span class="mono">1920 × 1080</span> canvas. It is not a picture of a screen.</p>
</div>
<div class="inspector__sec">
<table class="minitable">
<thead><tr><th scope="col">Zone</th><th scope="col">Plays</th><th scope="col" class="num">Size</th></tr></thead>
<tbody>
<tr><th scope="row"><span class="zonemark zonemark--inline" aria-hidden="true">1</span>Main zone</th><td><a class="plainlink" href="playlists.html">Staff news, week 6</a></td><td class="num mono">76 × 86%</td></tr>
<tr><th scope="row"><span class="zonemark zonemark--inline" aria-hidden="true">2</span>Side zone</th><td><a class="plainlink" href="playlists.html">Clock rail</a></td><td class="num mono">24 × 86%</td></tr>
<tr><th scope="row"><span class="zonemark zonemark--inline" aria-hidden="true">3</span>Band</th><td><a class="plainlink" href="playlists.html">Staff news ticker</a></td><td class="num mono">100 × 14%</td></tr>
</tbody>
</table>
</div>
<div class="inspector__sec">
<dl class="facts">
<div><dt>Screens</dt><dd>${sel.screens} in 5 sites</dd></div>
<div><dt>Push state</dt><dd>${pill(PUSH.up_to_date)}</dd></div>
<div><dt>Updated</dt><dd>${sel.mod}, Tom Aldridge</dd></div>
</dl>
</div>
</aside>
</div>`;
  return shell({ page: 'layouts', title: 'Layouts', sub: `${LIBRARY.layouts} layouts`, body });
}

/** A schedule's week, drawn small: seven days across, 06:00 to 20:00 down, a block per event. */
function weekGlyph(week) {
  const H = 22;
  const y = (h) => ((h - 6) / 14) * H;
  const days = Array.from({ length: 7 }, (_, d) => `<rect class="wg-day" x="${d * 6}" y="0" width="5" height="${H}"/>`).join('');
  const blocks = week
    .flatMap(([ds, a, b]) => ds.map((d) => `<rect class="wg-ev" x="${d * 6}" y="${y(a).toFixed(2)}" width="5" height="${(y(b) - y(a)).toFixed(2)}"/>`))
    .join('');
  return `<svg class="weekglyph" width="41" height="${H}" viewBox="0 0 41 ${H}" aria-hidden="true" focusable="false">${days}${blocks}</svg>`;
}

function schedules() {
  const sel = SCHEDULES.find((s) => s.selected);
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const FIRST = 6;
  const LAST = 20;
  const hours = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i);
  const col = (d) =>
    `<div class="week__day${d === 1 ? ' is-today' : ''}" role="group" aria-label="${DAYS[d]}">${EVENTS.filter((e) => e.days.includes(d))
      .map((e) => `<div class="event" style="--y:${e.start - FIRST};--h:${e.end - e.start}"><span class="event__name">${esc(e.playlist)}</span><span class="event__time mono">${e.label}</span></div>`)
      .join('')}</div>`;
  const body = `
${toolbar({ search: 'Search schedules', end: refreshButton(), create: 'Create schedule' })}
<section class="panel" aria-label="Schedules">
<table class="ledger ledger--tight ledger--schedules">
<thead><tr>
<th scope="col">${sortable('Name', 'up')}</th>
<th scope="col">${sortable('Default playlist')}</th>
<th scope="col" class="num">${sortable('Events')}</th>
<th scope="col" class="num">${sortable('Screens')}</th>
<th scope="col">${sortable('Updated')}</th>
<th scope="col"><span class="vh">Actions</span></th>
</tr></thead>
<tbody>
${SCHEDULES.map(
  (s) => `<tr${s.selected ? ' class="is-selected" aria-selected="true"' : ''}>
<th scope="row"><span class="namecell">${weekGlyph(s.week)}<a class="rowlink" href="#">${esc(s.name)}</a></span></th>
<td><a class="plainlink" href="playlists.html">${esc(s.def)}</a></td>
<td class="num">${s.events}</td>
<td class="num${s.screens ? '' : ' is-zero'}">${s.screens}</td>
<td class="muted nowrap">${s.mod}</td>
<td class="menucol">${rowMenu(s.name)}</td>
</tr>`,
).join('\n')}
</tbody>
</table>
</section>

<section class="panel weekpanel" aria-labelledby="h-week">
<div class="panel__head">
<h2 id="h-week">${esc(sel.name)}</h2>
<span class="panel__meta">${sel.events} weekly events on ${sel.screens} screens. Each screen follows its own site's time zone.</span>
<ul class="key"><li><i class="swatch swatch--default"></i>Default playlist: ${esc(sel.def)}</li><li><i class="swatch swatch--event"></i>Event</li></ul>
</div>
<div class="week" style="--hours:${LAST - FIRST}">
<div class="week__head" aria-hidden="true"><span></span>${DAYS.map((d, i) => `<span class="${i === 1 ? 'is-today' : ''}">${d}${i === 1 ? ' <em>today</em>' : ''}</span>`).join('')}</div>
<div class="week__body">
<div class="week__axis" aria-hidden="true">${hours.map((h) => `<span style="--y:${h - FIRST}">${String(h).padStart(2, '0')}:00</span>`).join('')}</div>
${DAYS.map((_, d) => col(d)).join('\n')}
</div>
</div>
</section>`;
  return shell({ page: 'schedules', title: 'Schedules', sub: `${LIBRARY.schedules} schedules`, body });
}

function reports() {
  const body = `
<div class="reporthead">
<p class="lede"><strong>Logged by the player.</strong> Each player logs what it showed. It cannot tell whether the screen was switched on. Some playback can be missing, for example when a player was switched off or had no connection for a long time: a gap does not always mean that nothing played.</p>
<div class="reportbar">
<label class="field"><span class="field__label">Period</span><span class="select"><select name="period"><option>Last 7 days</option><option>Yesterday</option><option>Last 30 days</option></select>${icon('chevron-down', { size: 14 })}</span></label>
<div class="field"><span class="field__label">Screens</span><span class="fieldrow"><span class="fieldrow__value">All screens</span><button type="button" class="btn btn--secondary">${icon('funnel', { size: 14 })}Filter screens</button></span></div>
<div class="reportbar__end"><button type="button" class="btn btn--secondary">${icon('download', { size: 16 })}Download summary (CSV)</button><button type="button" class="btn btn--secondary">${icon('download', { size: 16 })}Download detail (CSV)</button></div>
</div>
<p class="fineprint"><span class="mono">${REPORT.range}</span> · Each day runs from midnight to midnight in the time zone of the screen's site.</p>
</div>

<div class="split split--report split--stretch">
<section class="panel" aria-labelledby="h-rscreens">
<div class="panel__head"><h2 id="h-rscreens">Screens</h2><span class="panel__meta">By time shown</span></div>
<table class="ledger ledger--tight ledger--report">
<thead><tr><th scope="col">Screen</th><th scope="col">Site</th><th scope="col" class="num">Plays</th><th scope="col" class="num">Time shown</th></tr></thead>
<tbody>
${REPORT.screens
  .map(
    (s) => `<tr${s.selected ? ' class="is-selected" aria-selected="true"' : ''}><th scope="row"><a class="rowlink" href="#">${esc(s.name)}</a></th><td>${s.site}</td><td class="num">${s.plays}</td><td class="num nowrap">${s.time}</td></tr>`,
  )
  .join('\n')}
</tbody>
</table>
${pager({ from: 1, to: REPORT.screens.length, of: 62, per: 10 })}
</section>

<section class="panel" aria-labelledby="h-ritems">
<div class="panel__head"><h2 id="h-ritems">Reception wall L12 <span class="at">Sydney</span></h2><span class="panel__total"><strong>${REPORT.total.plays}</strong> plays · <strong>${REPORT.total.time}</strong> shown</span></div>
<ol class="days" aria-label="Time shown by day">
${REPORT.days.map((d) => `<li><span class="days__day">${d.day}</span><span class="days__time">${d.time}</span><span class="days__bar" aria-hidden="true"><i style="--w:${d.share}%"></i></span></li>`).join('\n')}
</ol>
<table class="ledger ledger--tight ledger--items">
<thead><tr><th scope="col">Item</th><th scope="col">Kind</th><th scope="col" class="num">Plays</th><th scope="col" class="num">Time shown</th><th scope="col"><span class="vh">Share of time shown</span></th></tr></thead>
<tbody>
${REPORT.items
  .map(
    (it) => `<tr><th scope="row"><span class="namecell">${thumb(it)}<span class="namecell__text"><span class="rowname">${esc(it.name)}</span></span></span></th><td class="muted nowrap">${it.kind}</td><td class="num">${it.plays}</td><td class="num nowrap">${it.time}</td><td class="barcell"><span class="bar" aria-hidden="true"><i style="--w:${it.share}%"></i></span></td></tr>`,
  )
  .join('\n')}
</tbody>
</table>
<p class="panel__foot">Time when something else was showing, such as an emergency message or a placeholder screen, is listed separately in the detail file and is not counted here. 2 screens reported no playback in this period: Breakout L3 (Adelaide) and Project room L11 (Sydney) have no player paired.</p>
</section>
</div>`;
  return shell({ page: 'reports', title: 'Reports', heading: 'Playback report', sub: `${REPORT.period}, ${REPORT.range}`, body });
}

function signIn() {
  // The rail's marks, large: six sites' worth of screens, a few of them not in sync.
  const rows = [22, 14, 10, 8, 6, 4];
  const special = { '0:20': 'pend', '0:21': 'none', '1:12': 'pend', '1:13': 'attn', '2:8': 'pend', '2:9': 'attn', '4:5': 'none' };
  const marks = rows
    .map(
      (n, r) =>
        `<div class="estate__row">${Array.from({ length: n }, (_, i) => `<i class="${r === 3 ? 'is-rest' : special[`${r}:${i}`] ? `is-${special[`${r}:${i}`]}` : ''}"></i>`).join('')}</div>`,
    )
    .join('');
  return doc({
    title: 'Sign in',
    bodyClass: 'p-sign-in',
    body: `
<a class="skip" href="#main">Skip to main content</a>
<div class="signin">
<header class="signin__side">
<span class="wm">TINNOX<span class="vh"> CMS</span></span>
<div class="signin__estate">
<div class="estate" aria-hidden="true">${marks}</div>
<p class="signin__line">Every screen at every site, as each player last reported.</p>
</div>
</header>
<main id="main" class="signin__main">
<div class="signin__box">
<h1>Sign in to TINNOX CMS</h1>
<p class="signin__text">Sign-in happens at your organisation's identity provider and needs your password and a one-time code from your authenticator app.</p>
<a class="btn btn--primary btn--lg signin__btn" href="dashboard.html">Sign in${icon('arrow-right', { size: 16 })}</a>
<p class="signin__help"><a href="#">Trouble signing in?</a></p>
<p class="signin__note">Each sign-in is recorded in your organisation's audit log.</p>
</div>
</main>
</div>`,
  });
}

// ---------------------------------------------------------------------------------------------
// 5. Write the artwork and the pages.

const artDir = join(LANE, SECTOR, 'art');
mkdirSync(artDir, { recursive: true });
const pieces = artwork();
// A piece that was renamed or dropped leaves no file behind.
for (const file of readdirSync(artDir)) if (file.endsWith('.svg') && !(file.slice(0, -4) in pieces)) rmSync(join(artDir, file));
for (const [name, svgText] of Object.entries(pieces)) writeFileSync(join(artDir, `${name}.svg`), svgText);

const pages = { signIn, dashboard, media, apps, playlists, layouts, schedules, screens, reports };
for (const [name, build] of Object.entries(pages)) write(SECTOR, `${name === 'signIn' ? 'sign-in' : name}.html`, build());
console.log(`corporate: ${Object.keys(pages).length} pages, ${Object.keys(pieces).length} artworks`);
