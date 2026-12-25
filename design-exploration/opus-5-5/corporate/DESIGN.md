# Corporate: "Estate console"

Lane opus-5-5, sector corporate. Nine static pages for an invented professional services firm, Halden Rowe, with 38
screens in six offices (Sydney, Melbourne, Brisbane, Perth, Adelaide, Canberra). Open `sign-in.html` and follow the
sidebar. The pages were written with a small generator in the lane's scratch folder; what is committed is plain HTML and
CSS that opens from `file://` with no build step.

## Idea in three sentences

The portal reads as the control room of a company's screen estate: a graphite navigation rail, a warm stone work surface
and white cards with a hairline edge, set in one precise grotesque with numbers aligned like a financial statement. The
dashboard opens on the whole estate at once (every office with its local time, its screens by status and its changes
waiting), so the person responsible for brand and workplace screens sees in one glance where to look. Colour is spent
only on what needs a decision, which leaves the customer's own brand artwork as the most colourful thing on every page.

## Sector research

What corporate buyers of signage software expect, and what it means for this design:

- **Central control, local flexibility.** Corporate communications push brand content to every site while offices add
  local notices ([Pickcel, enterprise checklist](https://pickcel.com/blog/enterprise-digital-signage-features-checklist/);
  [Poppulo, platform checklist](https://www.poppulo.com/digital-signage/blog/digital-signage-platform-checklist)). Here:
  one "Lobby loop, all offices" runs on five receptions, local playlists sit beside it, and the dashboard is organised by
  office.
- **IT has a veto.** IT managers look for central management, separation of publishing rights from device administration,
  and honest monitoring ([TelemetryTV, what IT managers need](https://www.telemetrytv.com/posts/ttv-what-it-managers-need-from-digital-signage/);
  [Poppulo, IT security](https://www.poppulo.com/digital-signage/blog/improve-it-security-with-centralized-signage-management);
  [Digital Signage Today, choosing enterprise signage](https://www.digitalsignagetoday.com/blogs/how-to-choose-enterprise-digital-signage-7-key-factors-2/)).
  These are vendor or trade sources, so they show what is sold as much as what is bought. Here: roles in words, the
  person behind every change, status words that say what the player last reported, and no claim the product cannot back.
- **Credibility is judged visually, before features.** Restraint, controlled density and type-led hierarchy are what make
  financial dashboards feel trustworthy ([Stripe dashboard breakdown, 925 Studios](https://www.925studios.co/blog/stripe-dashboard-design-breakdown);
  [NN/g, dashboards and preattentive attributes](https://www.nngroup.com/articles/dashboards-preattentive/): length and
  position read fastest, so status is a bar of lengths plus words, not a wall of coloured tiles).
- **Uptime is asked for; the product does not measure it.** TINNOX's own analysis of three Australian public-sector
  tenders (local file `TINNOX_Bid_Requirements_Report.md`, not in the repository) found per-screen delivery confirmation
  mandatory and availability reporting requested. The design answers with what exists: status now, the last report and
  the not-reporting alert, never a percentage.
- **Brand consistency is a business driver** in large organisations (same analysis), so the media library is shown as a
  brand library: one artwork system across town hall, wellbeing, safety and client stories.

## Directions considered

1. **Estate console (chosen).** Graphite rail, warm stone canvas, hairline cards, Instrument Sans, a deep indigo accent
   used only for the main action, selection and links. Dashboard: one status band, an offices table with local time,
   needs attention and changes waiting with the people who made them.
2. **Boardroom report.** An editorial one-pager: large serif numerals, sentences instead of tables, warm paper.
   Critique: elegant for a monthly summary, slow for daily work; reads as marketing; serif editorial overlaps with the
   academic feel the education prototype needs.
3. **Glass and light.** Today's Apple-like look, pushed further: frosted surfaces, soft shadows, more whitespace.
   Critique: too close to the current portal to make a buyer feel anything new; consumer, not enterprise; low density
   once an estate passes a few dozen screens.
4. **Command centre.** Dark interface, neon status lights, a wall of screen tiles. Critique: promises monitoring the
   product does not have (no uptime, no live pictures), tires the eye in all-day use, and feels technical rather than
   premium.

Why the estate console won: it is the only one that is efficient and calm at the same time. The dark rail and stone
canvas are recognisable at thumbnail size, the office table answers the corporate buyer's first question ("are all my
sites fine?"), and the restraint makes the customer's own brand content the hero.

## Palette

Plain values in `tokens.css`. Portal token names are kept wherever one fits; new tokens are marked NEW.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f3f2ee` | Warm stone page |
| `--surface` | `#ffffff` | Cards, tables, fields |
| `--surface-2` | `#f8f7f3` | Inset fills, hovered and selected rows, group rows |
| `--surface-3` | `#eae8e2` | Segmented track, control fill, outlined canvas glyphs |
| `--line` / `--line-strong` | ink 10% / 18% | Hairlines between rows and around cards / control borders |
| `--line-control` | `#84837e` | Text input and checkbox boundary (3:1) |
| `--ink` / `--ink-2` / `--ink-3` | `#17191c` / `#585b61` / `#8c8e92` | Text / secondary text / disabled only |
| `--accent` / `--accent-hover` | `#2c3a84` / `#232f6c` | Push to screens, primary buttons, meter fill, selected-row marker |
| `--on-accent` | `#ffffff` | Text on the accent |
| `--link` / `--link-hover` | `#2c3a84` / `#1b2455` | Links and text actions |
| `--focus` | `#3550c4` | Focus outline on light surfaces |
| `--nav-icon` | `#7b818a` | Rail icons: 4.5:1 on the rail, 3:1 on the page, so the check's pair is a true pair |
| `--ok` / `--ok-bg` | `#1d6a3a` / `#e5efe7` | In sync, Ready, Up to date |
| `--warn` / `--warn-bg` | `#934e00` / `#f6ecdf` | Updating, Not reporting, Waiting for player, Processing, Changes waiting |
| `--danger` / `--danger-bg` | `#b0281f` / `#f8e7e4` | Error, Failed, Blocked; the emergency button's text |
| `--neutral-bg` | `#ebe9e4` | Meter and bar tracks |
| `--tag-*` | teal `#0f7a8a`, sky `#2f5fd0`, slate `#6b6e74`, green `#2a7a44`, amber `#a35a00`, red `#c0362c`, violet `#5d4ed0`, pink `#c2306a` | Tag dots |
| `--nav-bg` NEW | `#17191c` | Graphite rail and the phone top bar |
| `--nav-ink` / `--nav-ink-2` NEW | `#eef0f2` / `#a7abb2` | Rail text / rail secondary text (15.4:1 and 7.6:1) |
| `--nav-fill` / `--nav-fill-hover` / `--nav-line` NEW | white 8% / 5% / 9% | Current rail row / hover / rail rules |
| `--nav-marker` / `--nav-focus` NEW | `#a8b5ff` | Current-page marker and focus outline on the rail (9:1) |
| `--seg-sync` / `--seg-pending` / `--seg-attention` / `--seg-unpaired` NEW | `#2f7d4b` / `#c7801a` / `#b0281f` / `#b9b7b0` | Lengths of the status bars; the words beside each bar carry the same counts |
| `--canvas` / `--zone-empty` NEW | `#0d0f11` / `#22262b` | Drawn screen bezels behind wide and portrait artwork, layout canvas |
| `--overlay` / `--on-overlay` / `--label-on-art` NEW | ink 66% / white / white 95% | Kind marks and numbered badges on artwork |
| `--ev-a` / `--ev-b` NEW | `#e5e8f5` / `#f4eadb` | Schedule week blocks (ink-2 on them is 5.6:1 and 5.7:1) |

The customer's artwork (Halden Rowe's ink green, sand, copper and sage) is literal colour inside SVG and is not part of
the theme.

## Type

One family: **Instrument Sans** (SIL OFL 1.1, from `@fontsource-variable/instrument-sans` 5.3.1, weights 400 to 700 and
widths 75 to 100 %, file and licence in `fonts/`). It is a crisp, slightly narrow grotesque that stays readable at 12.5 px
and gives numbers a confident, financial look.

| Style | Size / line | Weight | Notes |
|---|---|---|---|
| Page title | 27 / 32 | 650 | -0.025em |
| Counter numerals | 40 / 44 | 600 | width 92 %, tabular, -0.03em |
| Card title | 15 / 20 | 650 | |
| Body and table text | 14 / 20 (13.5 in tables) | 400 to 600 | tabular numbers for times, counts, sizes |
| Secondary lines | 12.5 / 17 | 400 | `--ink-2` |
| Table headers, labels | 12 / 16 | 600 | sentence case, `--ink-2` |
| Wordmark | 15 | 650 | 0.2em tracking, "CMS" visually hidden |

## Accessibility results

From `node design-exploration/tools/check.mjs opus-5-5 corporate` (last full run on the final files, in `a11y.json`):

- **0 axe violations** (WCAG 2.0 to 2.2, A and AA) on all nine pages at 1440 x 900 and the dashboard at 390 px.
- **53 of 53 token contrast pairs pass**; none unmeasured. I also checked the new rail and block pairs with the same maths:
  `--nav-ink` on `--nav-bg` 15.4, `--nav-ink-2` on `--nav-bg` 7.6 and on the current-row fill 6.1, `--nav-icon` on
  `--nav-bg` 4.5, `--nav-focus` on `--nav-bg` 9.0, `--ink-2` on `--ev-a` 5.6 and on `--ev-b` 5.7, `--seg-pending` on
  white 3.2.
- No sideways scrolling, no remote requests, no failed requests, no broken sidebar links.
- **252 undecided items, all `color-contrast`.** Nearly all are text inside the customer's signage artwork (SVG text
  over drawn backgrounds, marked `aria-hidden`); axe cannot measure text over a picture. The rest are the zone badges on
  the layout drawing (ink on white 95%, about 17:1) and, on the sign-in page, the wordmark and the caption over the drawn
  lobby (about 15:1 and 6.8:1 against the darkest and lightest parts of the gradient). All checked by eye.
- Structure: skip link, one `main`, one `h1`, an `h2` for every section, tables with captions and `th scope`, row
  headers in the offices table, `aria-current` in the rail, `role="meter"` for storage, 24 px or larger targets, a
  2 px focus outline with offset on every control.

Checked outside the tool: keyboard focus, by tabbing in a script and capturing the result (the rail's outline is
`--nav-focus` on graphite, the content's `--focus` with a 2 px offset; both clearly visible), and every page at 1280,
1100 and 1024 px wide: no sideways scroll (side panels stack under 1200 px; the screens table drops Tags under 1280 px
and Canvas under 1200 px). Below 1000 px the screens table needs the collapsed rail, which is not designed here.

Not verified: a screen reader listening pass, a keyboard walk through real interactions (these pages are a visual
design; buttons do not act), 200 % zoom and 320 px reflow on pages other than the dashboard, Windows forced colours, and
hover states.

## Tokens only

A theme alone (new values for the existing portal tokens, `--font-body` set to Instrument Sans, smaller radii and control
heights) would give a warmer and more precise version of today's portal: stone page, indigo accent, ink selection,
square-ish 8 px controls instead of pills, the new typeface and tabular numerals. It would keep today's layout: the
sidebar flat on the page, borderless 20 px cards, four separate counter cards, pill buttons and the header with the
organisation capsule. It would not give the graphite rail (the portal has no sidebar background token), the hairline
cards, the office table or any of the arrangements below. Recognisability at thumbnail size comes mostly from the
structural changes, not from the tokens.

## Structural changes

Each is a new arrangement of data the product already has, unless the row says otherwise.

| Change | Why | Cost |
|---|---|---|
| Graphite navigation rail; the organisation selector and the signed-in person move into it from the header | The rail is the sector's signature and frees the header for the page's own actions | S, 1 day (nav tokens, `Sidebar` and `AccountMenu` CSS, move two controls) |
| Cards with a hairline edge and a 12 px radius | Precision over softness | S, 0.5 day (`Card` CSS) |
| Status band: the four counters in one card with an estate bar | One reading of the whole estate instead of four tiles | S, 1 day |
| Offices table on the dashboard: local time, screens, status bar with status words, changes waiting per site | Answers "are all my offices fine?"; uses the site's time zone, which the product stores | M, 3 days (counts by site from the overview endpoint, new card) |
| Changes waiting lists the person and time behind each change | Accountability where the push decision is made | M, 2 days (join pending changes to the audit log) |
| Recent activity as a table: what happened with its object, person with role, time | Faster to scan than a list of sentences | S, 0.5 day |
| Media grid with a folder column and tag chips over the grid | Shows the library as a brand library | S, 1 day (grid view exists) |
| Playlists list with the open playlist beside it: filmstrip, loop timeline, the screens it is on | Brand consistency visible: one loop, five receptions | M, 2 days |
| Layouts: zone schematics in the rows and the open layout drawn to its real canvas (5760 x 1080 LED) | Custom LED canvases are a TINNOX strength | M, 2 days (reuse the editor's preview) |
| Schedules: week view of the open schedule in its site's time zone, events numbered in list order | The deferred calendar view; makes overlaps and the default visible | M, 3 days |
| Screens grouped by office (with time zone and local time), needs attention first; canvas glyphs instead of thumbnails | Estate by site; glyphs show shape without suggesting a live picture | M, 1.5 days |
| Playback report: estate totals and "by item, across all screens" beside the per-screen table | The summary a brand team asks for; built from the same logged plays | M, 2 days |
| Apps: wayfinding card with a drawn floor map; the open app previewed beside the list | Shows the visitor journey the product supports | S, 1.5 days |
| Sign-in split in two: drawn lobby with an LED wall, the sign-in steps explained | Sets the tone before the first page | S, 0.5 day |

## Review rounds

**Round 1** (first full capture of all ten images). The rail showed list bullets and its current-page marker sat in the
wrong place. The organisation button had an accessible name that left out its visible text, chip groups carried
`aria-label` without a role, and the report's filter buttons were named by their label only (axe: 13 findings). In the
offices table the address and local time wrapped onto three lines and a "Needs attention" column repeated the status
words. The media filters wrapped onto a second line by accident. The playlists table ran under the side panel. Wide LED
artwork floated small in 16:9 tiles. The wayfinding map was cropped. The sign-in drawing showed the customer's brand
before anyone had signed in. On the phone the most urgent cards came last. Fixed: list styles, names and roles; local
time got its own column and the status words now use the real status names; media filters split into a search row and a
tag row with the view controls; the playlist description moved under the name in a fixed-layout table; wide and portrait
artwork sit on a drawn screen; the map was redrawn; the sign-in scene became abstract; on the phone the cards are ordered
needs attention, changes waiting, offices, activity, library.

**Round 2.** The counter labels did not line up, because the grid stretched short counters. Recent activity wrapped its
object column. The screens list showed artwork in its thumbnails, which could be read as live screenshots, a feature the
product does not have: replaced by outlined canvas glyphs drawn to each screen's real ratio. The layout drawing was too
small in a side panel: the layouts page now lists the layouts with zone schematics and draws the open layout across the
full width at its true 16:3 ratio, with its zones numbered. App names were cut short; the app table got fixed widths. The
schedule grid lines did not match the hour labels. The sign-in scene was cropped in the portrait panel and was redrawn for
it. On the phone the library card shrank to its content and the office rows kept a stray rule. All fixed; 0 violations.

**Round 3** (full-length captures, narrower windows, and the three sectors side by side). In full-length captures the
graphite rail stopped at the first screen's height; the rail colour now runs the whole page, and the content column has
its own solid page colour so axe can still measure its text. Narrower laptop windows made the screens and report tables
overflow; side panels now stack under 1200 px and the screens table drops Tags, then Canvas. The person in the rail showed
a team ("Admin · Workplace experience"): the product stores only a name and a role per person, so the team was removed
(the education review spotted it). The three dashboards at thumbnail size with the wordmark hidden
(`../dashboards-thumbnail.png`): corporate reads at once as the graphite rail, stone page and office table, and nothing
needed to change for recognisability. Final full check: 0 violations, 53 of 53 pairs, 252 undecided (artwork text).
