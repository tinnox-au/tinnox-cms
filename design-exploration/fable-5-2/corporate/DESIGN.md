# Corporate: the estate ledger

Lane `fable-5-2`, sector `corporate`. Invented customer: Halvern Group, an infrastructure advisory and engineering firm with six offices and 64 screens, on Tue 9 Feb 2027 at 9:41 am AEDT. The name was checked by web search on 25 Dec 2026 and matched no organisation.

The nine pages are plain HTML and CSS and open from `file://` with no build step. They were assembled once by `design-exploration/fable-5-2/_build/corporate.mjs` (with `_build/lib.mjs`), which only keeps the shell and the invented data the same on every page and writes the signage artwork to `art/`. The pages carry no script.

## Idea in three sentences

The portal is drawn as a well-kept ledger of the screen estate: a graphite rail, warm paper, hairline-ruled tables, light numerals and a monospace for times and sizes. Sites come first, each in its own time zone, and every screen is one small mark, so 64 screens in six offices are read at a glance and the two that need attention stand out. The interface has almost no colour of its own, so colour only ever means a status, a link or the customer's own brand artwork.

## Sector research

Who buys: a head of internal communications or workplace experience, with IT beside them, at a firm with several offices. What they ask of the software, and what the design does about it:

- **Many sites, seen at once, each in its local time.** Trade guides for enterprise buyers put scale across locations and scheduling in local time first ([Digital Signage Today, "How to choose enterprise digital signage: 7 key factors"](https://www.digitalsignagetoday.com/blogs/how-to-choose-enterprise-digital-signage-7-key-factors-2/); [Usherwood, "How to choose the right enterprise digital signage solution for multiple locations"](https://www.usherwood.com/blog/how-to-choose-the-right-enterprise-digital-signage-solution-for-multiple-locations)). So the dashboard is a ledger of sites, the rail carries each site's clock on every page, and a schedule's week says that each screen follows its own site's time zone.
- **One brand in every lobby.** The same guides treat brand consistency as a matter of central content with local control, and TINNOX's own reading of three Australian tenders found brand consistency asked for in two of three (`TINNOX_Bid_Requirements_Report.md`, TR-12, an internal document). The product has no templates or approval, so the design shows only what is real: "Assigned content" on the dashboard says which playlist, schedule or layout the estate is set to show, on how many screens in how many sites, and whether it has been pushed.
- **Who may do what, and a record of it.** Role-based access, administrator sign-in with a second factor and an audit trail are standard asks (the same two guides; TR-05, TR-06, TR-45). The design keeps the signed-in person and role in the rail, names who changed what in "Changes waiting" and "Recent activity", and says on the sign-in page that each sign-in is recorded.
- **Will I know when a screen stops?** Buyers ask for device status and proof of play (Digital Signage Today's factors 3 and 6; TR-37, TR-38). The design uses only what the product has: status as each player last reported, the time of the last report, and the playback report with its plain statement of what a player can and cannot know. Remote restart is asked for by the same guides and is not in the product; nor are screenshots or uptime figures. None of them is drawn.
- **It has to look like a tool a serious firm would run.** People judge credibility from visual design within moments, and a professional look fitted to the purpose is the advice ([Stanford Web Credibility Project, guidelines](https://credibility.stanford.edu/guidelines); [Nielsen Norman Group, the aesthetic-usability effect](https://www.nngroup.com/articles/aesthetic-usability-effect/)). For an estate manager the purpose is finding, comparing and acting on records, which is a table's job ([Nielsen Norman Group, "Data tables: four major user tasks"](https://www.nngroup.com/articles/data-tables/)); numbers compare best right-aligned in tabular figures ([data.europa.eu data visualisation guide, table design](https://data.europa.eu/apps/data-visualisation-guide/table-design-scannability)).
- **Where the screens are.** Lobbies, client lounges, staff hubs, kitchens and meeting floors, with town halls, safety, people news and visitor welcome as the content ([AVI-SPL, workplace digital signage for enterprise communication](https://avispl.com/blog/workplace-digital-signage-enterprise-communication/)). The invented data follows that.

Most public sources on this buyer are written by vendors or integrators. They are used here for what buyers ask, never for wording, and nothing from any competitor's product is reused. Every link above answered when opened on 25 Dec 2026.

## Directions considered

Three were sketched as rough pages at 1440 x 900 and captured small. The pictures are in `directions/`.

| Direction | What it is | Critique |
|---|---|---|
| **A. The estate ledger** (`directions/a-estate-ledger.png`) | Graphite rail, paper canvas, the four counters in one band, a ledger of sites with local time and counts | Reads at once as a professional's tool and puts the multi-site question first. Risk: a ledger done carelessly is an admin template. It needed a mark of its own and real care in type and alignment. |
| **B. Boardroom glass** (`directions/b-boardroom-glass.png`) | White and airy, a serif greeting, soft cards with shadows, a glowing pill button | Pretty, and wrong. It is today's Apple-like portal with a serif on top: friendly, low in density (five sites where A shows six with every count), and the greeting and glow are the consumer tone the owner wants to leave. |
| **C. Operations wall** (`directions/c-operations-wall.png`) | A full dark monitoring board in capitals and monospace, one tile per site, one lit cell per screen | Striking and dense, but it is a network room's console. The people who run screens are communications staff, the customer's artwork has nowhere to live, and dark-with-glow is "secure" worn as a costume, which the brief rules out. |

**A won**, and took the one good idea in C: one mark per screen. In the built design a site's screens are a row of small marks (full height in sync, short standing by, blue updating or waiting, tall and red needs attention, hollow not paired), so the proportional bar of the first sketch became something exact, and shape and height carry the status without colour. The marks then became the design's signature: on the dashboard, above the Screens table, where a layout is used, and on the sign-in page.

Two more choices came from the sketches. In-sync marks are ink, not green, so a healthy estate is quiet and exceptions are the only colour. And of the two typefaces tried in sketch A, Instrument Sans was kept over Geist: Geist is cleaner at 12 px but close to the system face the portal has now, while Instrument Sans gives headings and names a voice of their own.

## Palette

All values are in `tokens.css`, on `:root`, as plain colours. Portal token names are kept wherever one fits.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f3f2ee` | The page: warm paper |
| `--surface` | `#ffffff` | Sheets: panels, tables, inputs |
| `--surface-2` | `#f7f6f3` | Hovered and selected rows, icon tiles |
| `--surface-3` | `#eceae5` | Control fill: the segmented control's track |
| `--fill` | black 6% | Tag capsules, hover of quiet buttons |
| `--line` | ink 10% | Hairlines: every rule and panel edge |
| `--line-strong` | ink 18% | Edges of secondary buttons and chips, dividers that must show |
| `--line-control` | `#7b7f86` | Edge of inputs, selects and checkboxes (3:1) |
| `--ink` | `#15171a` | Text, and the marks of screens in sync |
| `--ink-2` | `#585c64` | Secondary text, column heads, zero counts |
| `--ink-3` | `#8a8d94` | Disabled only |
| `--accent`, `--accent-hover`, `--on-accent` | `#15171a`, `#2e3138`, `#ffffff` | Filled controls are ink: the push button, create buttons, a pressed chip, meters |
| `--link`, `--link-hover` | `#1c3f8f`, `#142c66` | Text links ("Review", "Audit log", "New folder") |
| `--focus`, `--focus-halo` | `#1c3f8f`, cobalt 20% | Focus ring on paper; ring around the focused search field |
| `--ok`, `--ok-bg` | `#17663a`, `#e7f1ea` | In sync, Ready |
| `--info`, `--info-bg` (new) | `#1c4fa0`, `#e6edf8` | Updating, Waiting for player, Processing: in progress, not a fault |
| `--warn`, `--warn-bg` | `#8a4a00`, `#f6ecdd` | Not reporting, Changes waiting |
| `--danger`, `--danger-bg`, `--danger-text-hover` | `#b42318`, `#fbeae7`, `#8f1a11` | Error, the needs-attention mark, "Send emergency message" |
| `--neutral-bg` | `#e9e7e1` | Meter and bar tracks |
| `--tag-teal` to `--tag-pink` | eight colours | The dot on a tag |
| `--rail`, `--rail-raised`, `--rail-line` (new) | `#15171a`, `#24272c`, white 10% | The graphite rail, its current row, its rules |
| `--rail-ink`, `--rail-ink-2`, `--rail-ink-3` (new) | `#f3f1ec`, `#b6b9bf`, `#9a9da4` | Text on the rail: current, other, small |
| `--rail-mark` (new) | `#c9a86a` | The one warm mark: where you are |
| `--rail-tick`, `--rail-focus` (new) | `#454950`, `#ffffff` | The marks on the sign-in panel; the focus ring on graphite |
| `--tick` (new) | `#15171a` | One screen's mark |
| `--hatch` (new) | ink 5% | The ground of a week where the default playlist runs |

New tokens, 13: `--info`, `--info-bg`, `--rail`, `--rail-raised`, `--rail-line`, `--rail-ink`, `--rail-ink-2`, `--rail-ink-3`, `--rail-mark`, `--rail-tick`, `--rail-focus`, `--tick`, `--hatch`. Portal tokens that are defined but that the nine pages do not happen to use (`--scrim`, `--fill-disabled`, `--nav-icon`, `--on-danger`, the three status tints, the space scale) are kept so the portal's other components (banners, badges, dialogs) would resolve, and so the check tool can measure them. The dark theme, `--glass` and the motion tokens are left out: one theme, no frosted header, no motion.

The signage artwork in `art/` is the customer's, not the interface's: Halvern's petrol `#0f3d3e`, vermilion `#ff6a3d` and paper `#f4f1ea` on all 34 pieces. The 20 slides share one grid and one arc, so the media library itself shows a consistent brand. The 12 app previews and the two zone pieces are drawn as the player draws an app (`packages/app-render`): one text colour on one background colour from the app's settings, bold system type, centred.

## Type

- **Instrument Sans** (variable, 400 to 700, SIL Open Font License 1.1) for the whole interface. File and licence: `fonts/instrument-sans-latin-standard-normal.woff2`, `fonts/LICENSE-instrument-sans.txt`, from `@fontsource-variable/instrument-sans` 5.3.1.
- **Geist Mono** (variable, SIL OFL 1.1) for times, time zones, canvas sizes and lengths, where digits must line up and a code must read as a code. `fonts/geist-mono-latin-wght-normal.woff2`, `fonts/LICENSE-geist-mono.txt`, from `@fontsource-variable/geist-mono` 5.3.1.
- Icons: Lucide 1.73 (ISC), inline SVG. Status shapes, the marks and the small drawings (zones, weeks, canvases, the floor plan) are our own.

| Style | Size / line | Weight | Notes |
|---|---|---|---|
| Counter numerals | 42 / 44 | 400 | Tracking -0.035em, tabular. Large and light: the ledger's totals |
| Page title | 22 / 28 | 600 | -0.014em |
| Panel title | 15 / 24 | 600 | Every panel head is 48 px |
| Inspector title | 17 / 24 | 600 | |
| Body, table cells | 13.5 to 14 / 20 | 400 | Tabular figures everywhere |
| Row name | 13.5 / 20 | 580 | Lighter than a heading, so a full table is not a wall of bold |
| Secondary line, hints | 12 to 12.5 / 16 to 18 | 400 | `--ink-2` |
| Column head | 11.5 / 14 | 600 | Sentence case, `--ink-2` |
| Mono | 11 to 12 | 400 | Word spacing tightened so "9:41 am" reads as one thing |

Radii are small (4, 6, 8 px) and there are no shadows. Space is on an 8 px grid with a 4 px half step: controls are 32 px, rail rows 36 px, panel heads 48 px, the top band 72 px with its title at 12 to 60 px and its controls at 20 to 52 px. A sheet's edge is 1 px and its content is padded 15 px, so text starts 16 px in. Icons, thumbnails and tables have whole, even sizes, so nothing is drawn on a half pixel.

## Accessibility results

From `node design-exploration/tools/check.mjs fable-5-2 corporate`, last full run on the final files (`a11y.json`):

- axe, WCAG 2.0 to 2.2 A and AA, ten captures (nine pages at 1440 x 900 and the dashboard at 390 px): **0 violations**, **0 undecided**.
- Token contrast: **53 of 53 pairs pass**, none unmeasured.
- Sideways scrolling: none. Remote requests: none. Failed requests: none. Broken links: none.

Checked beyond the tool:

- Pairs the tool does not list, measured the same way: `--rail-ink` 15.9:1, `--rail-ink-2` 9.1:1 and `--rail-ink-3` 6.6:1 on the rail (5.5:1 at least on its raised row); `--rail-mark` 8.0:1; `--info` 7.0:1 or better on page, sheet and hovered row; every tag dot 5.0:1 or better on a sheet.
- Status is never colour alone: each status has its own shape and its words; a site's marks differ in height and fill as well as colour, the marks are hidden from assistive technology and the same counts are in the table's cells (in words on a phone).
- Keyboard: tabbed through the dashboard. The skip link is first, then the rail, the page's actions, the content. The focus ring is cobalt on paper and white on the rail, and both were looked at in captures.
- Targets: every link and button was measured at 24 px or more in both directions on all nine pages. A checkbox is drawn at 16 px inside a 24 px label.
- Narrower windows: no page scrolls sideways at 390, 768, 1024 or 1280 px; a table wider than its sheet scrolls inside the sheet.

Not verified:

- No screen reader was used. Landmarks, headings, table headers and names were written with care and pass axe, but nobody has listened to them.
- Only the dashboard was designed at 390 px. The other pages hold together there (toolbars wrap, tables scroll in their sheet) but were not designed as phone pages.
- Zoom to 200% and 400%, text-spacing overrides, forced colours and colour-vision simulation were not tested. The marks' hollow and short forms were chosen with them in mind, not proven.
- The pages are static: no menu, dialog, live region or error state exists to test.
- The artwork's own text contrast is the customer's content and was not measured.

## Tokens only

What swapping `tokens.css` alone would give today's portal, with no change to a component:

- The paper and ink palette: warm page, white sheets, ink text.
- Ink as the accent, so every filled button, checked box, switch, badge and meter turns from blue to near-black; links and focus in cobalt.
- The status colours, with amber and red a step deeper than today, and the tag colours.
- Instrument Sans and Geist Mono through `--font-body` and `--font-mono` (the font files and two `@font-face` rules have to ship with it).
- Small radii through `--r-*` (pills become 4 to 6 px rectangles only where a component uses a radius token), tighter control heights through `--h-*`.

It would not give: the graphite rail (the sidebar sits on `--bg` today and its text and icon colours are the page's), hairline edges on cards (today's cards have no border), the denser rows and smaller type, "Updating" in its own blue with status shapes, or anything listed under structural changes. A theme alone would read as "the same portal in black and cream", which is the outcome the brief warns against.

## Structural changes

Cost is rough: S up to 2 days, M 3 to 5, L more than 5. Estimates assume the portal's existing components and API, and one person.

| Change | Why | Cost |
|---|---|---|
| Graphite rail that also holds the organisation and the signed-in person and role (both are in the header today) | The sector's skeleton; frees the header for the page's own count line and actions | M, 3 days (rail, its 72 px and drawer forms, new rail tokens) |
| Each site's local time in the rail, on every page | Multi-site and time zones are the first thing this buyer asks about | S, 1 day (sites and their zones exist) |
| The four dashboard counters in one band, with the whole estate as one bar under them | One object for "the estate", not four cards | S, 1 day |
| Dashboard "Sites": a row per site with local time, one mark per screen, counts by counter group and changes waiting | The estate at a glance, by the unit the customer thinks in | M, 4 days (per-site counts in the dashboard read, the marks, the phone form as records with the counts in words) |
| Dashboard "Assigned content": each assigned playlist, schedule or layout with its screens, sites and push state | Shows brand consistency with real data | M, 3 days (grouping by assigned item) |
| "Changes waiting" names what changed and who changed it | Accountability before a push | M, 4 days (the cause has to be derived from the push plan and the audit log; the riskiest item here) |
| The dashboard fits 1440 x 900 without scrolling | "At a glance" taken literally | Included in the rows above |
| "Reported 9:41 am AEDT" beside refresh on Dashboard and Screens | Says when the status was true | S, half a day |
| Status shapes, and "Updating", "Waiting for player" and "Processing" in a blue of their own (`--info`) | In progress is not a warning; shapes carry status without colour | S, 1 day |
| Screens: a strip of sites (count, local time, marks) that filters the table | The multi-site view inside the list | M, 3 days (site filter in the list query, the strip) |
| Screens: the assigned content's thumbnail in the Content column, and the canvas drawn to its proportions beside the name | The artwork is the product; portrait and LED canvases are visible at once | S, 2 days |
| A table with the selected row opened beside it (Media: a large preview, folder, tags, default time on screen, where used; Apps: the app drawn as the player draws it, its settings in words, where used; Playlists: sequence, loop drawn to scale, transition, shuffle; Layouts: zones drawn with what plays in each) | Look without leaving the list; the pattern of a professional's tool, and the artwork is seen at a size where it can be read | L, 7 days for the shared pattern and the four pages |
| Media: Kind and Details as the name's second line when the inspector is open | Keeps Size, Tags, Modified and Status in view beside the preview | S, half a day |
| Playlists: the description as the name's second line when the inspector is open | Keeps Items, Length, Screens and Modified in view | S, half a day |
| Layouts: "Screens with this layout", a row per site | Where a layout is in use, by site | S, 2 days |
| Schedules: the selected schedule's week under the list, in the site's time zone (the product defers a calendar view) | A schedule is a shape in time; the list alone cannot show it | M, 5 days (read-only week) |
| Small drawings in list rows: a layout's zones, a schedule's week, a playlist's loop, a screen's canvas | Every object is recognisable before its name is read | S, 2 days for all four |
| Apps: a preview picture per app in the list | The player already draws these apps; the list should show them | M, 3 days (thumbnails from the app renderer) |
| Apps: the selected app opened beside the list: drawn on a 1920 x 1080 canvas, then its type, its settings in plain words (for a countdown: counts down to, label, when it ends, seconds, colours), the playlists that use it, and who updated it and when | The one list that was only a table; an occasional editor sees what the app will draw before opening the editor. All four columns stay in the table | S, 2 days on top of the shared pattern (the preview is the editor's own; "updated by" is read from the audit log, which the app's own record does not hold) |
| Apps: maps and closures counted on the Wayfinding entry, with a small plan | Says what is behind the entry | S, 1 day |
| Reports: a list of screens with totals beside the selected screen's items, and its time shown by day | One screen at a time, in the same pattern as the other pages; the per-day rows exist in the summary file | M, 5 days |
| Sign-in as two panels | First impression in the sector's own voice (the identity provider's pages are themed separately) | S, 1 day |

Not changed: the nine sections and their order, the columns of every list, the wording of statuses and push states, assign-then-push, and every honesty note.

## Review rounds

**First look (after the first full build).** The sites ledger was wider than its panel and its last column was cut; the counters' labels sat at different heights; rows in the right-hand panels wrapped into three lines; the Media toolbar broke into two ragged lines; the time-zone class collided with the layout's zone class, so zone labels came out in monospace; the report's day strip ran off the panel. Changed: a fixed ledger with the local time under the site's name, counters with the numeral beside the label, shorter change lines, four tag chips and "+2", renamed classes, a day strip of seven equal cells.

**Round 1 (all ten pictures).** Wrong: the Apps page was a bare table and the plainest page of the nine; panel titles were the same size as row names, so the hierarchy was flat; the Layouts table wrapped names over two lines and ended far above its inspector; zone labels covered the artwork; the rail had 400 px of nothing under the navigation; thumbnails at 56 px hid the artwork; a "Processing" file claimed to have been uploaded 70 minutes earlier. Changed: preview artwork for all twelve apps and a small floor plan on the Wayfinding entry; panel titles to 15 px; "Staff hub with clock rail" as a shorter name, fixed columns, numbered zone marks keyed to the zone table, and "Screens with this layout" by site under the table; each site's local time in the rail; thumbnails to 64 px; the loop of a playlist drawn to scale; the upload moved to 9:38 am in both the library and the activity list.

**Round 2 (all ten pictures).** Wrong: every row name at 600 made full tables a wall of bold; native checkboxes looked like another product's; six identical calendar icons said nothing; item names in the report were cut by the larger thumbnails; text links were 16 to 20 px tall. Changed: row names to 580; checkboxes drawn in the system; a small drawing of each schedule's week in its row; smaller thumbnails in the report; every link padded to 24 px without moving a line, checkboxes in 24 px labels.

**Round 3 (all ten pictures, and narrower windows).** Wrong at 1440 x 900: the Media page was a good table and nothing more, the most conventional page of the nine, and it showed the artwork only at thumbnail size; the floor plan on the Wayfinding entry was crude; the sign-in caption sat alone at the foot of its panel. Changed: Media takes the list-and-inspector pattern with the selected file large, its facts and where it is used; the plan was redrawn with rooms, doors and one route; the caption moved under the marks it explains. At 1024 px and below, hidden text inside wide tables widened the page, the status filter ran off a phone, and the counters' hints wrapped to five lines. Changed: sheets are positioned so hidden text stays inside them, tables scroll inside their sheet, toolbars wrap, the site strip folds to four and then two columns, counters stack below 1180 px. No page scrolls sideways at 390, 768, 1024 or 1280 px.

**Round 4 (lane review).** The lane's reviewer read all ten pictures and found five things. (1) In the status band the numeral sat in a fixed column, so the label started about 20 px after "57" and about 50 px after "3" and "2": the numeral is now as wide as its digits and the gap is 16 px in all four cells. (2) At 390 px the band's cells kept their own rounded corners, which showed in the middle of the panel's right edge: the cells have no radius now and the band clips its four outer corners. (3) In the Layouts inspector the mark "3" covered the ticker's text: the three marks moved out of the drawing, onto the outer edge of each zone with a short lead line, and the same marks key the zone table; no mark touches artwork. (4) Apps was the one list without its selected item opened and left the lower third of the screen empty: it takes the list-and-inspector pattern with the town hall countdown drawn large, its settings in words, where it is used and who updated it; the Wayfinding entry and the four columns stay. (5) The top-right corner and the rail foot were 1 or 2 px off the grid: the top band's hairline was inside its 72 px, so everything centred in it sat on a half pixel; controls were 34 px and icon buttons 30 px; rail rows had a 35 px pitch and the rail's marks started 20 to 22 px in. Now the band is 72 px to the pixel, controls are 32 px, the title takes 12 to 60 px, rail rows are 36 px, the rail's marks and icons start 24 px in and its labels 48 px, and the foot is 36, 8 and 48 px.

Found on the way and fixed in the same round, because they were the same kind of fault or because item 4 exposed them. The app previews were dressed up: I had drawn them with Halvern's lockup, arcs and boxed numerals, which the player does not do. Read against `packages/app-render`, an app is bold system type in one text colour on one background colour (a clock is one line, a countdown a label over "2 days 00:19", a ticker text running edge to edge, a QR code black on white with its caption beside it, a directory a title bar over striped rows), so all twelve previews and the two zone pieces were redrawn that way, and the two clock apps were renamed for what they can really differ in (12-hour and 24-hour), since a clock always shows the time at the screen's own site. Panel heads were 44 px without a link and 46 px with one: all are 48 px. Odd icon sizes (13, 15 px), 31.5 px thumbnails and collapsed table borders put edges on half pixels: icons are 14 and 16 px, thumbnails whole pixels, tables use separate borders. Sheets' content started 17 px in (16 px padding plus the 1 px edge): it is padded 15 px. The last day of the playback report's strip ran 5 px past its panel's content edge: the strip has the room now and ends on it. The dashboard's rows now end on the grid (192, 592 and 840 px), and no page is taller than 900 px.

**Last look (lane).** At 390 px the first cell of the status band kept the wide layout's 23 px left padding, so "57" started 7 px to the right of the "2" under it. All four cells now start 16 px in, and the numerals and labels of each column line up.

What is still weakest: the inspector pattern leaves the Media and Playlists tables with a few names cut by an ellipsis at 1440 px, and the app previews are plain by nature (bold type on one colour), so the Apps list is quieter than the media library. That is the product, drawn as it is.
