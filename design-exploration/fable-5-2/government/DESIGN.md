# Government: the public register

Sector prototype of the TINNOX CMS portal for a government buyer. Lane `fable-5-2`. The invented
customer is Tarrowmere Regional Council: 38 screens on 8 sites, 20 people, demo moment Wed 13 Jan
2027, 10:15 am AEDT, signed in as Helen Marsh, Admin.

Open `sign-in.html` from the file system; its button leads to the dashboard and the side
navigation links the other eight pages. The nine pages are plain HTML and CSS with no script
and no build step. They were assembled by `../_build/government.mjs` (one shell, one data set)
and are committed as written. `tokens.css` holds every colour, `styles.css` refers to colour only
through tokens, and the only inline styles are geometry as custom properties (a column's
measure, a zone's rectangle, an event's place in the week). `fonts/` holds the typeface and its
licence, `art/` twenty signage artworks drawn for this council as SVG, `directions/` the four
sketches below.

## Idea in three sentences

The portal reads like a well-kept public register: a plain masthead says whose system it is and who is signed in with which role, and under it every page is ruled tables and records in black on white. Every figure says when it was true, every change names a person and their role, a refusal is shown as plainly as a success, and the emergency line sits on every page with the record of the last message. Colour is kept for links and for status, and a status always carries a shape and words as well, set in a typeface made for readers with low vision.

## Sector research

What a government buyer expects, and what the design does about it.

**Accessibility is policy, and procurement scores it.** The Australian Government's Digital
Inclusion Standard asks agencies to comply with the Disability Discrimination Act 1992, the
latest version of WCAG and the Style Manual
([criterion 4](https://www.digital.gov.au/policy/digital-experience/digital-inclusion-standard/dis-criterion-4-make-it-accessible)).
States buy against AS EN 301 549: NSW uses it to set the functional performance and the
accessibility it requires when it procures ICT
([buy.nsw](https://www.info.buy.nsw.gov.au/resources/government-accessibility-standards-for-ict)),
and Queensland gives the same advice
([forgov.qld](https://www.forgov.qld.gov.au/service-design-and-delivery/design-public-services/digital-accessibility/buy-accessible-ict-products-and-services)).
WCAG 2.2 added a 24 px minimum target and a focus that is never hidden
([what's new in 2.2](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/),
[target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)). In the
three tenders TINNOX has read (`TINNOX_Bid_Requirements_Report.md`, internal), WCAG 2.1 AA is a
stated requirement in two (TR-98). So: a 16 px base, labels above every field, 44 px controls,
24 px checkboxes, a thick ring for focus, and no status that depends on colour.

**Accountability is audited.** The Information Security Manual asks that each logged event
records its date and time, the user or process, and a description
([guidelines for system monitoring](https://www.cyber.gov.au/business-government/asds-cyber-security-frameworks/ism/cyber-security-guidelines/guidelines-for-system-monitoring),
ISM-0585). The Audit Office of NSW found in its 2024 report on local government that 32 councils
did not review user access periodically and that 29 had gaps in how they restrict and monitor
privileged users
([Local government 2024](https://www.audit.nsw.gov.au/our-work/reports/local-government-2024)).
The tenders ask for every significant action audited with user and time, refused attempts
included (TR-45, TR-46), for roles (TR-06) and for a second factor at sign-in (TR-05). So: the
role stands beside every name, Users and Audit log are plain links in the masthead, the
dashboard carries the audit trail with its result column (Succeeded, Failed, Refused) and a
table of who holds which role and what the role may do, and the sign-in page says that a
one-time code is needed and that every attempt is recorded.

**A warning must reach every screen, and it must be possible to show afterwards that it did.**
Emergency override is mandatory in one of the tenders and named in the other two (TR-19), with
per-screen delivery confirmation (TR-37, TR-38). Public warnings in Australia follow the
Australian Warning System, three levels with nationally consistent icons
([AIDR](https://knowledge.aidr.org.au/resources/australian-warning-system/)); those belong to
the emergency services, so the prototype uses the product's own three severities (emergency,
warning, notice) with its own plain marks and imitates none of that system. Councils do open
libraries and pools as cool spaces in extreme heat and announce it on their own channels
([an example](https://www.cbcity.nsw.gov.au/your-council/media-centre/beat-heat-pools-and-libraries-open-late-saturday)),
which is the demo's last message. So: one line under the masthead on every page says whether a
message is showing and holds "Send emergency message"; the dashboard keeps the record of the
last one: who sent it, to which screens, when it ended, and that 36 of 38 players reported
showing it, with the two that did not named.

**Plain language is a standard too.** The Style Manual's four habits are structure, careful
words, active voice and short sentences
([quick guide](https://www.stylemanual.gov.au/style-manual-resources/quick-guides/quick-guide-plain-language)),
with headings in sentence case and little punctuation
([headings](https://www.stylemanual.gov.au/style-manual-resources/government-writing-handbook/editors-tips/headings)).
So: navigation in words, a lead sentence under every title, notes that say what a figure is not
("not proof of what a panel shows"), and no icon that stands alone.

**The typeface.** Atkinson Hyperlegible was made by the Braille Institute for readers with low
vision; its letters and figures are drawn to be told apart, and it is free under the SIL Open
Font License ([Braille Institute](https://www.brailleinstitute.org/freefont/),
[source](https://github.com/googlefonts/atkinson-hyperlegible-next)). I found the makers' own
account of it, not an independent study, so the prototype claims only what can be seen: an I, an
l and a 1 that differ, and a zero with a stroke through it, which matters in a table of times,
sizes and counts.

Not cited: the Australian Human Rights Commission's guidance on digital accessibility, which
refused my link check. No competitor's wording or look was used.

## Directions considered

Four sketches, each a rough dashboard at 720 x 450, in `directions/`.

| | Direction | What it is | Critique |
|---|---|---|---|
| A | **The public register** (`a-public-register.png`) | Navy masthead, white page, navigation in words, sections under ink rules, figures in one ruled row, the audit trail as a table | Sober and clear at a glance, and the only one where "who, what, when, result" is the composition itself. Its risk is bareness: it stands or falls on exact rules, measures and alignment. |
| B | Service console (`b-service-console.png`) | A navy sidebar application with icon navigation, rounded white cards on grey, pills | A recoloured commercial product. Friendly, and the same skeleton as the lane's corporate sector. Nothing in it says accountable. |
| C | Plain form (`c-plain-form.png`) | No masthead, a black top rule, one narrow column, very large type, a summary list | Honest but it drifts into the look of public-sector form pages, which the brief forbids imitating, and a narrow column cannot hold a six-column list of screens or show status at a glance. |
| D | Gazette (`d-gazette.png`) | The register with a serif for headings and figures, double rules, small capitals for labels, a paper ground | The most "official", and the most decorative: letter-spaced capitals and italics read worse, and the warm paper moves into the education sector's ground. Its one good idea, figures without boxes, was kept. |

A won. Against the lane's starting direction it changed in these ways:

- The emergency line is on every page, not only on the dashboard. It is where a live message's
  banner goes, so at rest it says "No emergency message is showing" and holds the button.
- The monospace was dropped. Atkinson Hyperlegible Mono set times so wide that the columns it
  was meant to steady fell apart; the sans has tabular figures of one width at every weight, so
  a column of times lines up without it.
- Table text is 15 px on 22, not 16: six real columns do not fit at 16 px beside a 240 px
  navigation. Body text, fields and buttons stay at 16.
- The navigation carries counts (Media 64, Screens 38), so it reads as the register's index.
- The open item of a list is a record beside the list, under the same ink rule: a playlist's
  sequence, a layout's zones drawn to scale, a schedule's week.

## Palette

One light theme. Portal token names are kept wherever one fits.

| Token | Value | Use |
|---|---|---|
| `--bg`, `--surface` | `#ffffff` | The page and every field. There are no cards. |
| `--surface-2` | `#f2f4f6` | The emergency line, the chosen navigation row, the open row of a list, a notice |
| `--surface-3` | `#e4e8ec` | Ground of a drawn canvas |
| `--ink` | `#0b1620` | Text, the ink rules, the focus ring |
| `--ink-2` | `#3d4954` | Secondary text, neutral status (7.48:1 on `--surface-3`) |
| `--line` | `#c6cdd4` | The rule between rows |
| `--line-strong` | `#0b1620` | The rule over a section and under a table's head |
| `--line-control` | `#55616d` | Boundary of fields, checkboxes and thumbnails (5.74:1 or more) |
| `--accent`, `--accent-hover`, `--on-accent` | `#12305a`, `#0b2242`, `#ffffff` | Filled controls: Push to screens, the chosen view, the current-page bar |
| `--link`, `--link-hover` | `#0b4aa2`, `#072f6b` | Links, always underlined |
| `--focus` | `#0b1620` | A 3 px ring, 2 px clear of the control |
| `--ok`, `--ok-bg` | `#0c5a2c`, `#e3f1e8` | In sync, Ready, Succeeded |
| `--warn`, `--warn-bg` | `#7a4200`, `#f9eedc` | Not reporting, Changes waiting, Processing, a warning message |
| `--danger`, `--danger-bg` | `#a1170f`, `#fbe9e7` | Error, Failed, Refused, Send emergency message |
| `--tag-*` | eight values | The square beside a tag's name |
| `--r-*` | `2px`, `0px` | Square: 2 px only takes the needle point off a control |
| `--h-md` | `44px` | Height of fields and buttons |

New tokens, all needed by the structure: `--mast` `#10243e`, `--mast-ink` `#ffffff`,
`--mast-ink-2` `#c8d3df`, `--mast-line` `#45597a`, `--mast-focus` `#ffffff` (the masthead and
the focus ring on it), `--info` `#0b4aa2` ("Updating"), `--rule` `2px` (the ink rule),
`--measure` `68ch` (the longest line of prose), `--emergency-band-h` `52px`.

Kept from the portal with values but not used on these nine pages: `--row-selected-hover`,
`--glass`, `--scrim`, `--fill*`, `--ink-3`, `--nav-icon`, `--focus-halo`, `--ok-bg`, `--ok-hover`,
`--neutral-bg`, `--on-danger`, `--danger-solid-hover`, `--chip-pressed-hover`, `--font-mono`, the
space scale `--s-*`, the shadows (all `none`), the motion durations (all 0) and the stacking
levels. They are there so the file could stand in for the portal's, and so the check tool can
measure every pair it knows.

## Type

Atkinson Hyperlegible Next, variable weight, self-hosted from `@fontsource-variable/atkinson-hyperlegible-next`
5.3.1 (Latin and Latin Extended, SIL OFL 1.1, licence in `fonts/`). One family, three weights:
400, 600 for a row's name and a status, 700 for headings, labels and buttons.

| Style | Size / line | Weight |
|---|---|---|
| Page title | 34 / 40 (30 / 36 on a phone; 44 / 52 on sign-in) | 700 |
| Lead sentence | 18 / 28 | 400 |
| Section title | 22 / 28 | 700 |
| Figures | 56 / 60 | 700, proportional figures |
| Body, fields, buttons, navigation | 16 / 24 | 400 and 700 |
| Table text, records | 15 / 22 | 400, 600 for the name, tabular figures |
| Table head, second lines, captions | 14 / 20 | 700 and 400 |

Tables use tabular figures, which in this family have one width at every weight. In a list, a
date with a time is two parts of the cell, each set to the right with no comma between them, so
"9 Jan" stands under "13 Jan" and "10:48 am" under "9:58 am", colon under colon. A column of
times alone (the audit trail) is set to the right by a figure space before a single-digit hour.
A screen's name breaks only after its place ("Central Library," then "local history"), and the
columns are measured so that a name of ordinary length keeps one line at 1440 px. No capitals
for emphasis, no italics, no letter-spacing but the wordmark's.

## Accessibility results

From `node design-exploration/tools/check.mjs fable-5-2 government` on the committed files
(`a11y.json`):

- axe, WCAG 2.0 to 2.2 A and AA, on the nine pages at 1440 x 900 and the dashboard at 390 px:
  **0 violations**, **0 undecided**. Rules passed per page: 31 to 54.
- Token contrast: **53 of 53 pairs pass**. Lowest text pair `--danger` on `--danger-bg` 6.77:1
  (needs 4.5); lowest boundary `--line-control` on `--surface-2` 5.74:1 (needs 3).
- No page scrolls sideways, no remote request, no failed request, no broken link.

Two things the tool first could not decide, and what was done: text in the wayfinding plan was
SVG, so the plan was rebuilt as HTML boxes on a solid ground and axe measures it; the day lines
in the recent activity table were header cells without data cells, so they are plain cells now
and every row carries its full date as hidden text.

Checked by hand: no page scrolls sideways at 768, 1024 and 1280 px either (columns leave by
priority under 1360 px; the open record moves under its list); every status, result and push
state has a shape and words; links are underlined; the skip link is first in the tab order.

Not verified, and not claimed: a listening pass with a screen reader; a keyboard walk (the
prototype has no behaviour to walk: menus do not open, the phone menu is a `<details>` and was
not captured open); zoom to 200 and 400 per cent as distinct from narrow windows; forced
colours and Windows high contrast; rendering outside Chromium on macOS; AS EN 301 549 as a
whole. This is a design prototype and carries no conformance claim or certification.

## Tokens only

What a theme alone would give the portal: the white ground and ink text, navy for filled
controls and blue for links, the three status colours, square corners (the radius tokens), 44 px
controls, a dark focus ring, no shadows. With the font files shipped beside it, also the
typeface. The portal would then look sober, and nothing more: its cards, its dots for status,
its header capsule, its icon navigation and its dashboard would all still be there, only
squarer and navy.

Everything that makes it a register is structure: the masthead, the emergency line, navigation
in words, the rules that replace cards, shapes for status, labels above filters, and the
records of who, what, when and result.

## Structural changes

Costs are for the portal as it is (React, the component kit in `apps/portal/src/ui`), by one
person who knows it. S is up to 2 days, M up to 5, L more.

| Change | Why | Cost |
|---|---|---|
| Masthead across the top: wordmark, organisation, the signed-in person with their role, and Users, Audit log and Sign out as plain links (replaces the header capsule and the account menu) | The buyer asks whose system this is and who may do what; the role is never a click away | M, 4 days |
| Emergency line under the masthead on every page: the state in words, when the last one ended, "Send emergency message" for Owners and Admins | Emergency override is a gate in tenders; the line is where the live banner already goes | S, 2 days |
| Side navigation in words, with counts | Plain language; the navigation becomes the register's index | S, 2 days (one small counts read) |
| Status, result and push state as a shape plus words, in lists and counters | Status must not depend on colour or on a dot | S, 2 days |
| Lists as ruled tables without cards; a first tag and "+N" (exists); a canvas outline beside a screen's size and a zones outline beside a layout's name; columns that leave by priority | Exact, printable, dense enough for six real columns | M, 4 days |
| Filters with a label above each control; the status filter and the folders as counted tabs | Labels that stay visible; counts where the choice is made | S, 2 days |
| Dashboard: the four counters in one ruled row with "as at" and a plain Refresh | A figure says when it was true | S, 1 day |
| Dashboard: "Changes waiting" lists each screen with what changed, by whom and when | The push is the accountable act; this joins the push plan with the audit log | M, 4 days (API: last change per waiting screen) |
| Dashboard: the last emergency message as a record (as sent, sender, sent, ended, players that reported showing it, those that did not) | The proof asked for after an event | S, 2 days (the data is on the emergency page) |
| Dashboard: recent activity as a table with result and role, under day lines | An audit trail a manager can read | S, 2 days (role at the time needs a join) |
| Dashboard: people by role with what each role may do; library and licences as a record | Access reviews are an audit finding in councils | S, 2 days (Admins and Owners only) |
| The open item beside its list: a playlist's sequence, a layout's zones drawn to scale, each with last change and where used | The page speaks without opening an editor; the list stays | L, 8 days |
| No three-dot row menu: a row is opened by its name, its actions are words on the open record (Edit, Duplicate, Delete), and ticked rows are acted on together | Nothing is hidden behind an icon | S, 2 days |
| A schedule's week drawn from its weekly events, with the events in words beside it | A week is how a council thinks about opening hours and meeting nights | M, 5 days (new view; the editor has no calendar yet) |
| Wayfinding entry with its maps, the closures in force and who entered them, and a drawing of a map | Closures are safety information with an author | S, 2 days |
| Playback report: a bar for time shown; time that was not counted (an emergency message) as a row in the screen's table | Reads at a glance; ties the report to the emergency record | S, 2 days |
| Sign-in: "What you need" as a record, and the audit sentence | Says plainly what will happen before the identity provider opens | S, 1 day |
| Narrow screens: a table becomes stacked records (title, then label and value) | Nothing is squeezed or scrolled sideways on a phone | M, 3 days |
| A date with a time as two right-aligned parts of its cell; names that break only after the place | Columns of days and times that line up | S, 1 day |
| Self-hosted Atkinson Hyperlegible Next | Legibility for low vision, visibly | S, 1 day (fonts and the Keycloak and Cognito themes) |

Merged for width, with nothing lost: Playlists shows the description under the name; Schedules
shows the default playlist and the update time under the name.

## Review rounds

**Before round 1 (first build).** Read all ten captures. The monospace looked like a typewriter
and widened every time column: dropped. The dashboard's fold cut through the emergency record
and the "changes" table had four cramped columns with names on three lines: rebuilt as three
columns with the change under the screen's name, and the emergency section shortened to the
record alone (the line under the masthead already says none is showing). Tables at 16 px wrapped
"388 KB" and "1920 x 1080 px": table text to 15 px, no wrapping inside a size or a time,
navigation to 240 px. "As at" stood under every title, also where nothing is reported: kept only
on the dashboard's status section and the screens list. Sign-in floated at the top of an empty
page: given a foot at the bottom of the window that carries the audit sentence.

**Round 1.** Read all ten again. Dashboard: the section title "Emergency messages none showing"
ran onto two lines and the fold touched the record: title shortened, counts made smaller and
secondary, the next section pushed clear of the fold. Screens: "Last report 1 minute ago" broke
over two lines, names broke at random and tags stacked: columns re-measured so every row is two
lines, names break only after the place, tags show the first and "+N". Playlists: the open
record ran past the fold through a thumbnail: facts shortened, the sequence shows the first 5 of
8 at 52 px a row, and the whole record now ends above the fold. Layouts and Schedules: the week
was under the table and cut in half: moved beside it, the list narrowed to three columns with
default playlist and update time under the name, events show the playlist's name only. Media:
the table scrolled sideways: measures fixed, list dates without the year as in the portal.
Reports: the site read as part of the screen's name: separated. Phone: records were one value
per line and the page 6,570 px tall: label and value side by side, a role beside its name, the
band reduced to its state and button; 5,150 px.

**Round 2.** Read all ten again, and the lower halves from full-page captures. Times did not
line up down a column: figure spaces. A portrait thumbnail showed a corner of its picture: the
thumbnail's layout fixed. A failed file's reason took three lines and pushed the fold through a
thumbnail: one line shorter. Tab counts were underlined apart from their labels: counts no
longer underlined. The navigation was a mostly empty column: counts added. Axe's two undecided
findings closed (above). A double rule had appeared over the report tables: removed. Pages
checked at 768, 1024 and 1280 px: Media scrolled sideways at 1280, so columns now leave by
priority and the open record moves under its list. Playlists' fold cut a row's second line:
24 px less above the list on that page, and it now ends on a rule. Every screen's canvas is
drawn as a small outline beside its size (portrait, landscape, LED ribbon), and every layout's
zones as an outline with its band filled in. Ad hoc inline styles replaced by classes, so only
geometry properties remain inline.

Sign-in sat high on the page with an empty lower half: now set in the optical middle between
masthead and foot. The lists gave no sign of their order and the open records no way to act:
the sorted column carries an arrow (and `aria-sort`), and each open record has Edit, Duplicate
or Delete in words.

**Lane review.** The lane's coordinator read all ten captures and asked for one more round.
Dates with times: the figure space after the comma read as a typing mistake ("13 Jan,  9:58 am"),
so in every list (Media, Apps, Playlists, Layouts) the date and the time are now two
right-aligned parts of the cell with no comma; the audit trail's times stay as they were. The
open row: its last figure touched the edge of the fill, and its name stood 14 px inside the
other names; the fill now reaches 14 px past the table on both sides (Playlists, Layouts,
Schedules), so the name and the figure keep their columns and stand the same distance inside.
Screens: nearly every name broke over two lines; the gutter between columns is 16 px on the two
widest lists, Status and Content gave up their spare width, one schedule got a shorter name, and
every name on the first page keeps one line. "Aquatic and Leisure Centre" in Site still takes
two lines: it needs 41 px that no other column can give without wrapping. Media: the same
check; a video's length moved under its size, and all ten names keep one line. Sign-in: the rule
over "What you need" stood 11 px above the heading's cap line and now stands on it, and the
block was 32 px above the middle of the space between masthead and foot and is now 10 px above
it. The full check was run again: 0 violations, 0 undecided, 53 of 53 pairs.

**What is still weakest.** The sign-in page is correct and plain and has no picture, by intent;
beside the other sectors it will look bare. The side navigation is words and numbers only, which is the
point, and leaves a tall white column on short lists. Grid view is drawn as a control only.
The artwork uses system typefaces, because an SVG shown as a picture cannot load a font.
