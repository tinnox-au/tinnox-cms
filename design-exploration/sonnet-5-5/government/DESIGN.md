# Government direction: "Register"

Sector UI exploration for the TINNOX CMS portal, lane `sonnet-5-5`. Customer shown: Tallowood Shire Council, an invented council (a quick web search found no organisation of that name); every person, site and screen is invented. Nine static pages, `tokens.css` and `style.css`, no script, no remote request; open `sign-in.html` from `file://`.

## Idea in three sentences

A council's screens answer to ratepayers and auditors, so this design makes accountability the structure of the page: paper and ink, a heavy rule over every section, and who, what, when and result printed wherever something changed. Plain does not mean unfinished, because one hyper-legible typeface, a strict 4, 2 and 1 pixel rule vocabulary, square corners and a single signal colour kept for emergencies and errors give the portal the seriousness of a register. Every status is a distinct shape plus its exact word, the emergency panel opens the dashboard with its last reach and who may send, and nothing decorative competes with the record.

## Sector research

What a council, agency or department buyer expects of signage software, and what I did with it. Most sources are council policies and university or vendor pages; I found no council or agency standard written for signage software itself, so these are practices, not requirements.

- **An emergency message outranks everything scheduled, and its provenance matters.** Council noticeboard policies put emergency notices ahead of scheduled content and name who may approve them ([Narrandera Shire Council, digital community noticeboards policy](https://www.narrandera.nsw.gov.au/sites/default/files/2025-08/pol160_digital_community_noticeboards_policy_2025.pdf); [Burdekin Shire Council, permanent electronic message board policy](https://www.burdekin.qld.gov.au/files/assets/public/v/1/about-council/documents/policies/permanent_electronic_message_board_policy.pdf)); [Shoalhaven City Council](https://www.shoalhaven.nsw.gov.au/News-and-feedback/News-and-media/News/Digital-emergency-screens-ready-to-provide-vital-information) installed screens to carry emergency information as well as everyday content. Done here: the dashboard opens on an emergency panel (state, last message, who sent it, how many players reported showing it, who may send) and the red button sits in the page header on Dashboard and Screens.
- **Community notices are reviewed and are not advertising; day-to-day content is council's own.** Burdekin's policy bans commercial and advertising content, and councils such as Narrandera take free community listings only after review; [Cardinia Shire's digital screen guidelines](https://www.cardinia.vic.gov.au/downloads/file/3103/digital_screen_guidelines) describe screens used to promote bookable spaces, services and programs. Done here: the demonstration content is notices, opening hours, grants, water restrictions, fire danger and bin changes, never promotion.
- **Who can change what, and who did.** Sensitive information on a sign is kept behind a login ([Michigan State University, manual of business procedures section 291](https://controller.msu.edu/manual-of-business-procedures/section-291)), and signage devices belong on their own network segment ([Harvard privacy and security, digital signage](https://privsec.harvard.edu/best-practices-digital-signage)). A vendor's government page lists role-based access and audit logging ([Revel Digital](https://reveldigital.com/solutions/government)); that is a product claim, not a requirement. Audit-log interface guidance says to show the actor apart from the affected object, show time zones, and not imply more than was recorded ([SaaSFrame, audit log patterns](https://www.saasframe.io/patterns/audit-log), a pattern collection). Done here: the Recent activity table is the audit log's own shape (time to the second, action and code, object, person with role, result; the codes are the portal's own, so `display.update` appears there as it does in today's audit log, which still uses the old object name in code), every list page says who last changed an item, and the audit note repeats the product's own sentence that records cannot be edited or deleted through the application.
- **Accessibility is a purchasing condition.** Australian government practice treats WCAG 2.2 AA as the baseline, checked against AS EN 301 549 when buying ICT ([Digital Inclusion Standard, criterion 4](https://www.digital.gov.au/policy/digital-experience/digital-inclusion-standard/dis-criterion-4-make-it-accessible); [NSW Government accessibility standards for ICT](https://www.info.buy.nsw.gov.au/resources/government-accessibility-standards-for-ict)). Two success criteria shaped the design most: colour is never the only signal ([1.4.1 Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)) and targets are at least 24 by 24 CSS pixels ([2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)). I make no conformance claim; see Accessibility results for what was and was not checked.
- **Plain language and Style Manual conventions.** Times take a colon and a lower-case am or pm after a non-breaking space; months are written out in running text and shortened only where space is tight, as in tables ([Australian Government Style Manual, dates and time](https://www.stylemanual.gov.au/node/140)). Done here: "3 December 2026" in sentences, "3 Dec 2026" in tables.
- **What is not a portal matter.** Backup power and a separate network segment for critical screens are recommended ([Harvard](https://privsec.harvard.edu/best-practices-digital-signage)); the design says nothing about them and claims no security property.

## Directions considered

**A. "Service portal"** (large type, blue links, strong high-contrast focus, in the manner of public-facing government sites). Critique: it copies the look of an existing government design system, which the brief forbids, and it reads as a public website rather than an operator tool: big marketing-style spacing wastes the screen a person managing 24 or 240 screens needs. Rejected.

**B. "Register"** (paper and ink, ruled sections instead of cards, text-forward, shape plus word for status, who, what, when and result everywhere, emergency red as the only signal colour). Critique: plain can look unfinished, and a ledger can feel dry. Mitigations built in: a strict rule vocabulary, one family at several weights, real tabular figures, generous but even rows, and information that earns its place (the "last message" facts, "modified by" lines). Chosen, because accountability becomes visible in the structure itself and because it is the least like the other two sectors at thumbnail size: no dark block, no card, no colour block.

**C. "Operations centre"** (dark, red, amber and green tiles). Critique: it is decorative alarm, it leans on colour for state, it contradicts "nothing decorative", and an alarming first impression is the wrong register for a place that is quiet nearly every day. Rejected.

**D. "Friendly civic app"** (soft cards, pastel, rounded pills). Critique: it is the owner's own complaint about the competitor (too friendly, not professional, does not feel secure). Rejected.

**E. "Register with a dark masthead"** (the same system with a charcoal band across the top, considered while building). Critique: it makes the portal look like a corporate intranet at thumbnail size and puts a dark block on a page whose whole point is paper and ink; the thick masthead rule gives the same anchoring without it. Rejected after the first sketch.

What changed from the starting sketch while building: the left navigation became a ruled text-only index that begins directly under the masthead rule (the lead asked for one deliberate edge there); icons are used only where they carry meaning (status, result, what a control does), never as decoration; the emergency strip grew from a sentence into a "last message" fact row, because a facts grid reads faster than prose and makes the reach figure impossible to miss; and "modified by" lines were added to every list, which is the register idea applied to the lists.

## Palette

One theme. Paper `#f4f1e8` for the page, white only where people type or read closely, near-black ink for text and every heavy rule, a deep slate-blue for links, and red kept for emergency messages and the Error status. Every colour is a plain value on `:root` in `tokens.css`; `style.css` holds no colour value at all. Token names follow `apps/portal/src/styles/tokens.css`; tokens marked **new** are not in the portal's file.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f4f1e8` | Page, the current navigation tab. Ink on it: 15.8:1 |
| `--surface` | `#ffffff` | Inputs, secondary buttons, the emergency panel, a selected row, table checkboxes |
| `--surface-2` | `#ebe7da` | The navigation column, thumbnail backing |
| `--surface-3` | `#ddd8c8` | Hover fill of buttons and navigation rows, the hatched "processing" thumbnail |
| `--row-selected-hover` | `#fbf9f3` | Row hover |
| `--scrim` | `rgb(21 24 28 / 0.4)` | Reserved for dialogs; not used on these pages |
| `--fill`, `--fill-hover`, `--fill-disabled` | ink at 6, 10 and 4 % | `--fill-disabled` is the disabled "previous page" button; the other two are kept for token parity and not used |
| `--line` | `#d1ccbb` | Hairlines between rows |
| `--line-strong` | `#8f8978` | The rule between groups of a panel, panel and segmented-control separators |
| `--line-control` | `#6a6556` | Border of an input, chip or small button (5.2:1 on paper, 5.8:1 on white) |
| `--rule` (**new**) | `#15181c` | The heavy rule: masthead underline (4 px), section top rule and table head rule (2 px) |
| `--ink` | `#15181c` | Text |
| `--ink-2` | `#4a4e54` | Secondary text (7.4:1 on paper, 5.9:1 on `--surface-3`) |
| `--ink-3` | `#666a70` | Disabled controls only (4.8:1 on paper) |
| `--accent` | `#1c2a3a` | Fill of the primary button (ink, not a colour accent) |
| `--accent-hover` | `#101b27` | Primary button, hover |
| `--on-accent` | `#ffffff` | Text on the primary button (14.6:1) |
| `--link` | `#0a4a80` | Links, always underlined (8.1:1 on paper, 9.1:1 on white) |
| `--link-hover` | `#062f55` | Link hover (thicker underline as well) |
| `--nav-icon` | `#4a4e54` | Defined for parity; the navigation has no icons |
| `--focus` | `#0a58ca` | The focus ring, 3 px with a 3 px gap (5.7:1 on paper, 6.4:1 on white, 4.5:1 on the darkest tint) |
| `--focus-halo` | `rgb(10 88 202 / 0.2)` | Defined for parity; not used |
| `--ok`, `--ok-bg`, `--ok-hover` | `#1b6a37`, `#e1eee3`, `#14532a` | In sync, Standing by, Up to date, Ready, Succeeded (5.9:1 on paper, 5.5:1 on its tint); the tint and hover are defined, not used |
| `--warn`, `--warn-bg` | `#85480a`, `#f6e6cc` | Not reporting, Refused, the report caution bar (6.4:1 on paper); the tint is defined, not used |
| `--danger`, `--danger-bg` | `#a8001b`, `#f8e0e2` | Emergency red: the emergency button, the panel's left bar, Error, Failed, Blocked (6.9:1 on paper, 7.8:1 on white) |
| `--danger-text-hover` | `#7f0014` | Emergency button text on hover |
| `--danger-solid-hover` | `#8c0016` | Defined for parity; not used |
| `--on-danger` | `#ffffff` | Defined for parity; not used |
| `--info`, `--info-bg` (**new**) | `#0a4a80`, `#dfe9f3` | Updating, Waiting for player, Changes waiting. The portal reuses its blue accent for these; here blue is not an accent, so the status gets its own token. The tint is not used |
| `--neutral-bg` | `#e4e0d4` | Defined for parity; not used |
| `--chip-pressed-hover` | `#2d333a` | Defined for parity; not used |
| `--tag-teal`, `-sky`, `-slate`, `-green`, `-amber`, `-red`, `-violet`, `-pink` | `#00717f`, `#0a58ca`, `#5b6068`, `#1b6a37`, `#a35a00`, `#a8001b`, `#5a4bc2`, `#b02763` | The square beside a tag's name; the name always follows. Each is at least 4.6:1 on paper. Red is not used for a tag here |
| `--art-teal-dark`, `-teal`, `-sand`, `-paper`, `-ink`, `-terracotta`, `-amber`, `-red`, `-water`, `-water-light`, `-water-deep`, `-green`, `-grey` (**new**) | `#0e4a5c`, `#1a7a8c`, `#efe6d2`, `#fbfaf6`, `#14181c`, `#c4553a`, `#f2a900`, `#b3261e`, `#2a8fbd`, `#cfe6f3`, `#0f3f66`, `#2f7d4f`, `#c9c6bb` | Not interface colours: the invented council's own colours on its demonstration artwork (posters, notices, QR slides). Only inline SVG reads them, through the `f-` and `s-` classes at the end of `style.css`, so no colour value sits in the stylesheet |

Other new tokens: `--focus-width` (3 px), `--focus-offset` (3 px) and `--border-control` (2 px). Shape tokens are the portal's names with square values: `--r-xs` 0, `--r-sm` and `--r-md` 2 px, `--r-lg` 3 px and `--r-pill` 2 px (there are no pills; `--r-xs`, `--r-md` and `--r-lg` are defined for parity and not used). The spacing tokens `--s-1` to `--s-9` keep the portal's values and are not used: this stylesheet writes its 4 px grid as plain lengths. Control heights `--h-sm` 36, `--h-md` 44 and `--h-lg` 48 px; layout `--sidebar-w` 256 px, `--header-h` 68 px, `--content-max` 1280 px, `--gutter` 40 px (16 px under 900 px wide).

## Type

**Atkinson Hyperlegible Next** (variable, weights 200 to 800) for everything, and **Atkinson Hyperlegible Mono** for identifiers, times and canvas sizes. Both are SIL Open Font Licence 1.1, copied from the `@fontsource-variable` packages (version 5.3.1) with their licence texts into `fonts/`; no font is loaded from anywhere else.

Why this face: it was drawn by the Braille Institute to keep letters and numbers apart for low-vision readers ([Wikipedia](https://en.wikipedia.org/wiki/Atkinson_Hyperlegible); [project repository](https://github.com/googlefonts/atkinson-hyperlegible); [Print magazine on the Next release](https://www.printmag.com/type-tuesday/atkinson-hyperlegible-next-applied-design/)). That makes the accessibility story visible in the product's typography, which suits this sector. The claim is a design intent: the sources describe it, and I found no controlled study of reading performance. Its slashed zero is built in and cannot be turned off; it stays, because for ids, times and counts "0" and "O" must never be confused.

I set the same dashboard table in three candidates before choosing (Atkinson Hyperlegible Next, IBM Plex Sans, Source Sans 3). Plex read as corporate and Source Sans as light and neutral; Atkinson is wider, more open and plainer in the numerals, and it differs most from the typefaces the other sectors are likely to use.

| Role | Size and weight | Notes |
|---|---|---|
| Page title (`h1`) | 34 px / 1.15, 650 | 30 px on a phone; 46 px on sign-in |
| Section title (`h2`) | 21 px / 1.25, 650 | Always under a 2 px rule |
| Body | 16 px / 1.5, 400 | Sentence case throughout; no capital-letter styling in CSS, no italics |
| Table text | 15 px / 1.4; secondary line 13.5 px in `--ink-2` | Header cells 14 px, 650 |
| Counters | 48 px, 600, tabular numerals | |
| Mono | 13 to 14 px | Audit action codes, times to the second, canvas sizes, durations |
| Wordmark | 18 px, 700, tracking 0.32 em | Type only, no logo |

Dates: "3 December 2026" in sentences, "3 Dec 2026" in tables, times as "2:07 pm" with a non-breaking space; "AEDT" is stated with the "as at" lines and the pager note, and the schedule note names the time zone.

## Accessibility results

From `node design-exploration/tools/check.mjs sonnet-5-5 government` on the final files (`a11y.json`):

- axe-core, WCAG 2.0 to 2.2 A and AA tags, nine pages at 1440 x 900 plus the dashboard at 390 x 844: **0 violations, 0 undecided** on every page (passes per page: 31 to 50).
- The 53 contrast pairs of `tokens.css`: **0 failing** (lowest of all 4.51:1, `--focus` on the darkest tint, which needs 3:1; lowest text pair 5.36:1, `--ok` on `--surface-2`, which needs 4.5:1).
- No page scrolls sideways at 1440 or at the dashboard's 390; no remote or failed request; no broken `.html` link.

Also done by hand, because axe cannot judge it:

- Every status, push state, media state and audit result is a distinct silhouette (disc with tick, ring with dot, circular arrows, hourglass, triangle, octagon, minus in a circle, dashed square, tick, upward arrow, ban) plus the exact word; I checked the shapes at 2x in the screenshots.
- Keyboard: I tabbed through the Screens page and looked at the focus ring on the skip link, the organisation button, a navigation row, a filter button, a sort button and a row menu; the ring is 3 px with a 3 px gap and shows on paper, white and a tinted row. Two clipped rings (full-width navigation rows, the segmented control) were found this way and fixed with inset rings.
- Landmarks and structure: skip link, one banner, one `nav` with a label, one `main`, one footer, one `h1` and ordered `h2`/`h3`; every table has a caption, `th` with `scope`, and `aria-sort` on the sorted column; icon-only buttons have names; decorative SVG is hidden from assistive technology.
- Targets: nothing interactive is smaller than 24 px (checkboxes); sort buttons are 28, chips and row menus 36, segmented buttons 40 and primary controls 44 px.
- Phone: the navigation opens from a "Menu" button on a hidden checkbox (no script), tested by clicking it; the dashboard tables become labelled records (`role` attributes keep their table semantics after the display change).
- Overflow: all nine pages tested at 390 and 768 px wide; the wide tables scroll inside their own labelled, focusable region.
- Markup: the nine pages pass html-validate's recommended rule set (run once from a scratch folder, with only style-only rules relaxed: inline style attributes, void-element style, doctype case) with no errors; it caught one redundant `aria-label` on the menu checkbox, which I removed.

What I could not verify:

- Real assistive technology (VoiceOver, NVDA, JAWS, TalkBack): none was run. In particular the checkbox menu and the stacked records on a phone need a screen-reader pass.
- Other browsers: all checks ran in Chromium. The phone menu uses `:has()`, which current Safari and Firefox support but older ones do not.
- Forced-colours and Windows high-contrast mode; 200 % and 400 % text zoom and reflow (only the 390 px layout was tested); print; colour-vision simulation (the design does not depend on colour, but I did not simulate it).
- Whether the status shapes are learnable without the words: they never appear without them, so that was not tested.
- Nothing here is a conformance claim. Automated tools find a fraction of real problems; an AS EN 301 549 style report would need a manual audit.
- Not designed: the links "Settings", "Audit log", "View emergency messages", "Trouble signing in?" and the row menus go nowhere (`href="#"` or a button that does nothing); the grid view, the emergency page, Settings and the editors are outside the nine pages.

## Tokens only

What a pure theme change of the existing portal would give for this sector. The portal's tokens already carry colour, type family, radii, control heights, the focus ring (`--focus-ring`, which `base.css` uses for every component) and shadows. Setting them to this file's values would give: the paper page and ink text; muted status colours; Atkinson in place of the system face; square corners (every pill and 20 px card radius becomes 2 to 3 px); no shadows; 44 px controls; a heavier focus ring (3 px with a gap) on all components; and a primary button in ink instead of blue.

What it would not give, and the portal would still look like itself: white boxes on the page instead of ruled sections (`.tx-card` and `.tx-table-card` keep their fill), a sidebar-first shell with a sticky frosted page header, statuses as a coloured dot beside a word (`StatusPill` draws an 8 px dot unless given an icon), blue links without underlines in tables, no emergency panel and no accountability lines. A theme alone is about a day and a half of work and yields perhaps a third of this look: right temperature and type, wrong structure.

## Structural changes

Cost: S up to 1 day, M 2 to 4 days, L 5 days or more, for one developer with tests, against the current portal code (`apps/portal/src/shell/`, `ui/`, `styles/`, about 5,900 lines of CSS and 3,400 lines in `shell/`). **Structural** marks a new arrangement of real data.

| Change | Why | Cost |
|---|---|---|
| Masthead above a ruled, text-only index navigation (replaces the sidebar-first shell; keep the phone drawer and the skip link) | One quiet edge; the organisation, the person and the role always visible | M, 4 days (`AppShell`, `Sidebar`, `PageHeader`, `shell.css` 993 lines, collapsed and drawer variants, shell tests) |
| Ruled sections instead of cards: no fill, 2 px top rule; white kept for inputs, the emergency panel and a selected row | Reads as a record, not an app; no rounded boxes | M, 3 days (`Card`, `DataTable` wrapper, `Banner`; then a visual pass over every page) |
| Shape plus word for every status: 8 player statuses, 5 push states, 3 media states, 3 audit results | Colour is never the only signal; silhouettes differ | S, 1.5 days (`StatusPill` already takes an icon; add the mapping, sizes and a test per word) |
| Focus ring 3 px with a 3 px gap; 2 px control borders | Visible on every background; clear control edges | M, 2 days (ring is a token; borders touch `controls.css`, `forms.css`, `button.css`; update the token test) |
| Table rhythm: 2 px head rule, 54 px rows, two-line cells, sort state on the head cell | Ledger rhythm, easier scanning | S, 1 day (`table.css`) |
| **Structural.** "Modified by" under every date on Media, Playlists, Layouts, Schedules and Apps lists | Who and when beside every item, not only in the audit log | L, 5 days (last editor per object on five list endpoints, from a column or from `audit_event` with an index; RLS and tenant tests; list UI) |
| **Structural.** Emergency panel on the dashboard: state, last message, severity, who sent it, ended, players that reported showing it, who may send | Emergency readiness and provenance visible before anything else | M, 3 days (dashboard endpoint: latest ended message, its per-screen "reported showing" count, number of Owners and Admins; the figures exist in the emergency feature) |
| **Structural.** Person with role beside every actor in Recent activity; "People with access" counts | Accountability; roles are real but the audit list does not show them | M, 2 days (counts come from the users list; the role at the time needs storing in the audit detail, otherwise it shows the current role) |
| **Structural.** "As at" time on Dashboard and Screens; one-line status notes under section titles | A status is true at a time; says what the word means | S, 0.5 day |
| Counters as one ruled row with shapes | Reads as a ledger header | S, 0.5 day |
| **Structural.** Weekly events table with a Monday to Sunday matrix, in the site's time zone | When something plays, at a glance, without opening the editor | M, 2 days (read-only view of the events the editor already holds) |
| Layout drawing with each zone's size in pixels on the screen's canvas | Zones become checkable | S, 1 day (the editor preview exists; add labels) |
| **Structural.** Wayfinding row on Apps with the maps and the closures in force | Closures are real and visitors rely on them | S, 1 day (needs a closure count from the maps API; the card exists) |
| Phone dashboard: tables become labelled records | Readable at 390 px without sideways scroll | S, 1.5 days |
| Sign-in as two ruled columns with a steps list | Says what will happen before the identity provider takes over | S, 0.5 day |

Total about 28 days for the whole direction; a theme-only start is the first 1.5 of them.

## Review rounds

I looked at every PNG with the Read tool (and at 2x crops for detail) after each pass; the fold of each page was also measured with a script that reports what the bottom edge of a 1440 x 900 window cuts through. The lead also looked at the first dashboard and asked for two things, which are folded into rounds 1 and 2.

**Round 1: first full build of nine pages and the phone dashboard.** What I saw wrong:

- The bottom edge of the dashboard sliced the Library numerals from their labels; on Media it cut through a row and the footer; on Reports it cut a heading in half; on Layouts and Schedules through a drawing and a row. Changed: rows, toolbars, thead and footer were tightened, Library numbers made inline, and each page was measured until the bottom edge fell between rows or sections (Media, Playlists, Screens and Sign-in now fit whole, footer included).
- The left of the navigation had a thin strip and a doubled hairline under the masthead (the lead's second point). Changed: the navigation is a ruled index that starts directly under the 4 px rule; the current page is a paper tab with a heavy bar, and groups are separated by 2 px rules.
- Phone dashboard: a label on its own line for every value made each record nine lines and the page 5,850 px tall; the page scrolled sideways (the emergency facts); the menu checkbox sat outside a landmark (axe). Changed: label and value on one line, compact records for Changes waiting and Recent activity, the facts stack, the checkbox moved into the header (`:has()`), and the page is 4,761 px.
- Media: the file name ran into the failure message, which wrapped to five lines. Screens: the page header wrapped, status and push state broke over three lines. Reports: download buttons stacked unevenly, and text blocks had no space under their headings. Changed: block names, a wider message measure, a fixed-width column set for Screens with the push state on its own line, a controls row, and a two-column "How to read this report" next to "About these screens".
- Sign-in had an empty lower half and edges that did not line up with the footer. Changed: two ruled columns, centred as a block, wordmark and footer on the same edge.
- Smaller: "Not a person" as a role for the player software (now its short id), cramped number headings, facts lists with the number hugging its label.

**Round 2: after the lead's note and a second look at 2x.** What I saw wrong:

- The emergency strip was one sentence and a note, and the dashboard's bottom edge landed on the next section's rule. Changed: a "last message" fact row (heading, severity and reach, sent and by whom, ended, players that reported showing it), a line saying who may send, and the Needs attention table now ends exactly at the bottom edge with the next section clearly below it.
- Lists had a date but nobody to answer for it. Changed: "by <person>" under every date on Media, Playlists, Layouts, Schedules and Apps, and every "modified today" time was matched to an event in the Recent activity list, so no page contradicts another.
- The selected-row marker was clipped by the scrolling table wrapper, focus rings on full-width navigation rows and in the segmented control were cut off, the wordmark's focus area was the whole 256 px cell, and sort buttons sat 4 px above plain header text. Changed: bar plus white lead drawn inside the wrapper's padding, inset rings, a link sized to its text, headers aligned on the middle.
- Content cells on the dashboard showed push state as plain words; now they carry the same mark as everywhere else. Sorted columns now state `aria-sort`.

**Round 3: final pass on all ten captures.**

- Rows on each list page were set to heights that put a row boundary at the bottom edge (Media 48 px, Playlists, Layouts and Schedules 54, Apps 58, Reports 48); Reports' first screen now ends after its third row.
- Phone: the separator in compact records lost its spaces; fixed with non-breaking spaces. The mobile menu was opened and photographed: it is a full-width ruled index, the Menu button turns ink while open.
- Thumbnail test (my own, wordmark hidden, 25 % size): cream page, a thick black line under the top, a white panel with a red left bar, a ruled four-column counter row; no dark block and no card. It reads as a printed register and not as either of the other two directions.
- Small things found on the last look: the portrait canvas mark pushed its screen name 8 px left of the others (marks now sit in a fixed 26 px slot), and the checkboxes were 22 px (now 24 px, the WCAG 2.2 minimum, with a 28 px cell around them).
- Final full run: 0 axe violations, 0 undecided, 0 failing contrast pairs, no sideways scroll, no remote request, no broken link.
