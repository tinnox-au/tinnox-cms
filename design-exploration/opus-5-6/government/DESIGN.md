# Government: the register

Prototype customer: **Eastmere City Council**, an invented council (a web search found no council of that name). 58 screens at 8 sites, Thursday 17 December 2026, 2:14 pm AEDT, with an extreme heat warning on the screens. Signed in: Margaret Doyle, Admin.

Open `sign-in.html` and press Sign in, or open `dashboard.html`.

## Idea in three sentences

The portal is a public register: ruled white paper, one entry to a line, and beside a change the person, the time and the result. Nothing decorates it: two weights of rule, one ledger green and one typeface drawn for people with low vision do all the work, and a status is always a word with its own shape. An officer who is asked who changed a notice, when, and which screens it is on can answer from the page that is already open.

## Sector research

What public sector buyers in Australia are held to, and what it led to here.

| What the source says | What it led to |
|---|---|
| Auditors found councils that kept no log of who used key systems and what they did there, that did not review access, and in one case shared accounts between staff. [WA Auditor General, Report 23: 2020-21](https://audit.wa.gov.au/reports-and-publications/reports/local-government-general-computer-controls/) (read) | The top of every page says who is signed in, for which organisation and in which role. A change always carries a person's name. |
| Among the findings: event logs that were not kept for long enough. [WA Auditor General, Report 27: 2019-20](https://audit.wa.gov.au/reports-and-publications/reports/information-systems-audit-report-2020-lg/general-computer-controls-findings/) (read) | Recent activity is a full table on the dashboard, with refused requests in it, and the audit log is one press away. One file shows its own history. |
| 32 councils did not review user access regularly and 29 had gaps around privileged users. [Audit Office of NSW, Local Government 2024](https://www.audit.nsw.gov.au/our-work/reports/local-government-2024) (read) | The four roles are explained in one sentence each, in the product's own words, before anyone signs in. |
| Digital services must leave nobody out: the Disability Discrimination Act, the latest WCAG and plain language. [Digital Service Standard, criterion 3](https://digital.gov.au/policy/digital-experience/digital-service-standard/criterion-3) (read) | WCAG 2.2 AA as the floor, 16 px text, short sentences, labels that never disappear, no meaning by colour alone. |
| Tables need a name, marked header cells and a simple structure. [Australian Government Style Manual, tables](https://www.stylemanual.gov.au/structuring-content/tables) (read) | One table style on all pages. Every table has a name and every header cell its scope. |
| One national system with three levels, always in the same form, so that people know what a warning means. [Australian Warning System](https://www.australianwarningsystem.com.au/) (read; its icons and colours are not copied) | The live message has one fixed place and form on every page and starts with the word for its severity. |
| Council sign policies put emergency notices before all others and give one officer the duty to check content. [Burdekin](https://www.burdekin.qld.gov.au/files/assets/public/v/1/about-council/documents/policies/permanent_electronic_message_board_policy.pdf), [Narrandera POL160](https://www.narrandera.nsw.gov.au/sites/default/files/2025-08/pol160_digital_community_noticeboards_policy_2025.pdf) (**seen only as a search summary**, the sites did not open) | "Send emergency message" is on every page, and the live message says who sent it and when it ends. |

Found, but not read in full, so nothing here rests on them: the [Digital Inclusion Standard](https://www.digital.gov.au/policy/digital-experience/digital-inclusion-standard) and the Style Manual on [accessibility and inclusion](https://www.stylemanual.gov.au/user-needs/accessibility-and-inclusion).

The product has no approval step, so the pages show none, although a policy like the second one would want it. They show no uptime figure either, because the product keeps none, and they make no claim about certification or compliance.

## Directions considered

Sketches of all three are in `directions.png`. They were drawn before the data was settled, so their numbers differ from the pages.

| Direction | Critique | Result |
|---|---|---|
| **A. Service blue.** Navy header, pale grey page, white cards, four figures on top. | Familiar and safe. But it is the usual look of public service portals, so it comes close to copying a government design system, and nothing in it says who did what. | Rejected |
| **B. Operations board.** Black and yellow, large blocks coloured by status. | Strong on the day of an emergency. But it shouts on the other 360 days, it leans on colour, and it makes a library look like a control room. | Rejected |
| **C. The register.** White paper, black rules, green alternate rows, every fact in a labelled cell. | Plain, dense and calm, and it prints. Risks: it can look like a form nobody loves, so it stands or falls with the typesetting, and it needs real pictures of the signs to stay alive. | **Chosen** |

C won because accountability is not a feature added to it. It is the layout: a register is a list of entries with a name, a time and a result, and that is also what makes it easy to read, to print and to use with assistive technology.

## Palette

All names of the portal's `tokens.css` are kept. `--ink` on white is 17.9:1.

| Token | Value | Use |
|---|---|---|
| `--bg`, `--surface` | `#ffffff` | Paper |
| `--surface-2` | `#ecf4ee` | Ledger green: every second row |
| `--surface-3`, `--fill`, `--fill-hover` | `#dbe9df`, `#e4ece6`, `#d5e1d8` | Schedule events, hover |
| `--ink` | `#101915` | Text, and the ground of a pressed filter |
| `--ink-2` | `#414e47` | Labels and second line (8.7:1) |
| `--ink-3` | `#74817a` | Hatching of closed hours, and the word on a button that is switched off; no other text |
| `--line` | `#b9c7be` | Light lines inside a table: the hours of the week, the totals on a phone |
| `--line-strong` | `#101915` | Every rule: 1 px between parts, 2 px to open and close a register; edges of buttons |
| `--line-control` | `#56655d` | Thin lines in the floor plan (6.1:1) |
| `--accent`, `--accent-hover`, `--on-accent` | `#15462f`, `#0c3020`, `#ffffff` | Current page, "Push to screens", Sign in |
| `--link`, `--link-hover` | `#15462f`, `#0a2518` | Links, always underlined |
| `--focus` | `#1746c7` | Focus ring only, so that it is never mistaken for something else (7.7:1) |
| `--ok` | `#1d5e3d` | In sync, Standing by, Ready |
| `--warn`, `--warn-bg` | `#774800`, `#fdf0cc` | Needs attention, Not reporting; ground of the live message |
| `--danger` | `#a01b12` | Error, Failed, Refused, a closed lift |
| `--tag-teal` to `--tag-pink` | eight muted hues | The small square beside a tag's name |

**New tokens (3):** `--rule` (2 px, the heavy rule), `--row-h` (33 px, one line of a register), `--art-edge` (the hairline around a picture of a sign). `tokens.css` also gives a value to every other name the portal has, such as `--ok-bg` and `--danger-bg`, used here or not, so that it can replace the portal's file. All corners are 0 and all transitions take 0 ms. No page draws a shadow: `--shadow-1` and `--shadow-2` are `none`, and `--shadow-3`, for menus and dialogs, is a plain 2 px line.

The strong colours in the pictures (yellow, brick, navy, teal) belong to the council's artwork, not to the theme.

## Type

One family, **Atkinson Hyperlegible Next**, with **Atkinson Hyperlegible Mono** for checksums and dimensions (SIL Open Font License 1.1, from `@fontsource-variable`, files and licences in `fonts/`). It was drawn for readers with low vision: I, l and 1 cannot be mixed up, and a zero is slashed so that it is never an O. For a register of names, times and pixel sizes that is a reason, not a taste.

| Role | Size and line | Weight |
|---|---|---|
| Sign-in title | 52 / 56 px | 750 |
| Page title | 31 / 40 px | 750 |
| Total on the dashboard | 28 / 34 px, tabular figures | 750 |
| Section title | 19 / 24 px (18 px in the live message and in the margin of the sign-in page) | 700 |
| Navigation | 17 px, second level 16 px | 400, current page 700 |
| Text and table cells | 16 / 22 px, tabular figures; 15 px in windows from 641 to 1439 px | 400, names 650 |
| Column heading | 15 / 18 px | 650 |
| Label over a value | 14 / 18 px, the smallest text | 400 |
| Button | 16 px, Sign in 20 px | 650 |
| Checksum, dimension | 14 px, mono | 400 to 500 |
| Wordmark | 21 px, spaced 0.07 em | 800 |

The lettering in the artwork is Hanken Grotesk (SIL Open Font License) turned into outlines, so the pictures need no font file. All pictures are drawn for this prototype. The QR codes are real and lead to the reserved `eastmere.example`. Icons are Lucide (ISC licence), inline.

## Accessibility results

From the last full run of `check.mjs opus-5-6 government` on the final files (`a11y.json`):

- **0 axe violations** on the nine pages at 1440 px and the dashboard at 390 px (WCAG 2.0 to 2.2, A and AA).
- **53 contrast pairs measured, 0 failing.** The lowest text pair is 6.2:1, the lowest edge 5.5:1. No sideways scroll, no remote or failed request, no broken link.
- **15 undecided**, all of them contrast where a line, a picture or a neighbour touches the text: 9 on `apps.html` (names on the floor plan), 5 on `layouts.html` (dimensions, one paragraph) and 1 on `playlists.html`. Looked at by eye and measured from the rendered pixels: all 15 are 17.9:1.

Also checked with scripts of our own, in Chromium:

- **Widths:** 320, 390, 768, 1024, 1280, 1440 and 1920 px. No page scrolls sideways; below 1000 px a wide register scrolls inside its own box. From 320 to 1920 px, in steps of 30 px, no text runs over other text or a control and none is cut off. Every link, button and field is at least 24 px high and wide.
- **Keyboard:** Tab was walked through all nine pages (3 stops on the sign-in page, 37 to 62 on the others). Skip link first, no stop without a ring, no stop hidden behind something. A field in the form row shows the ring around its whole cell.
- **Text spacing** (WCAG 1.4.12): with the larger spacing no text is cut and no page scrolls sideways.
- **Forced colours**, switched on in Chromium: current page, pressed filters, status shapes, tags, the week's events and the time line stay visible (`portal.css`, one block near the end).
- **Reading order:** the accessibility tree of each page was read from top to bottom as text. Every table has a name, every header cell a scope, every row menu says whose it is ("Actions for Pool deck, north").
- **Print:** the playback report prints as a record, without navigation and buttons.

Status is never colour alone: a dot, a half dot, a triangle, a square and a dash, each with its word. On a phone the table of sites has only the shapes over its columns; the four totals above it say what they mean, and a screen reader still gets the words.

**Could not be verified:** a real screen reader, speech control, contrast themes on a real Windows computer, browsers other than Chromium, zoom to 400% in a browser window (a width of 320 px stands in for it), and people with disability using the pages. Menus and dialogs are not built here, so their keyboard path is open. Only the dashboard has a layout of its own for a phone, as the brief asks. These are results of a prototype, not a statement of conformance.

## Tokens only

A theme alone (new values for the existing names, plus the two font files) gives white paper, ink-black lines, bottle green instead of blue, square corners, no shadows and Atkinson Hyperlegible. It takes about **1 to 2 days** including the contrast tests. It already reads as sober. But it is only a plain portal: without the labelled header, the names beside the changes and the ruled registers, nothing in it is about accountability.

## Structural changes

"What it needs" comes from reading `packages/contracts` and the portal's code; the days are a rough guess for one person, with tests.

| Change | Why | Rough cost | What it needs |
| --- | --- | --- | --- |
| **Frame:** header of labelled cells (organisation, person, role, time at your sites), navigation in words only | Who is acting, for whom and in which role is the first question of any audit | S, 2 days | Portal shell only. Needs a rule for sites in more than one time zone |
| **Frame:** the live emergency message as a formal notice in one fixed place, and "Send emergency message" on every page | Reads as an official act: what, by whom, until when, on how many screens. In an emergency nobody should have to look for the button | S, 1 day | Portal only: the banner already has these facts and both buttons; today the button to send one is on the dashboard, Screens and the emergency page |
| **All lists:** search, filters and the main button as one row of labelled cells on top of the table | The question a list answers stays readable, also on paper; a label never disappears | S, 2 days | Portal only, in the shared list parts |
| **Dashboard:** counts by site | Councils are organised by building; one line for each says where to go | S, 1 day | Portal only: every screen, its site and its status are already loaded |
| **Dashboard:** changes waiting listed by content, not by screen | "What will change?" comes before "where?" | S, 1 day | Portal only: regroup the push plan |
| **Name of the person** beside a file, playlist, layout, schedule or waiting change | The heart of this direction: a change without a name is not a record | M, 2 to 3 days | API: objects only store when they changed, not who; the audit log knows |
| **History of one object** beside its details | Answers "who touched this notice?" without searching the log | M, 2 to 3 days | A filter by object in the audit API, and an index for it (a migration) |
| **Media, Playlists, Layouts, Schedules:** an entry opens in place, between two heavy rules | The list stays in view, so the reader keeps their place | M, 4 to 5 days | Portal: one more call for an opened playlist or schedule |
| **Playlists:** the open entry as a numbered run sheet with seconds | Shows what people will see, in order | S, 1 to 2 days | Portal only, with the call above |
| **Layouts:** the open entry as a measured drawing, with the pixels on each assigned screen | Designers and suppliers ask for exactly these numbers | S, 2 days | Portal only: the list already has every zone in per cent and its playlist |
| **Schedules:** the open entry as a week, with closed hours, the time now and a sentence on overlaps | Opening hours are the daily question in a library or a pool | M, 3 days | Portal: one more call for the events of one schedule |
| **Screens:** grouped by site, with the counts of each site in its row | 58 screens fit on one page, and a problem still shows when its site is closed | M, 2 days | Portal only |
| **Apps:** a map's plan with the walking and the step-free route, and its closures | A closed lift is a legal and a human matter, and it is hidden behind a link today | M, 3 days | Portal: it already draws a published map in its preview; the Apps page needs that map loaded |
| **Reports:** the covered time said once for each screen, the limits of the report beside the downloads, a print style | A report is evidence, so it has to say what it cannot prove | S, 1 to 2 days | Portal only |
| **Sign-in:** what is recorded, what each role can do, and help in place | Tells people before they act that their actions are kept | S, 1 day | Portal only: the role sentences exist |
| **Smaller windows:** navigation behind "Menu" below 1280 px; on a phone the dashboard's tables become records | A squeezed table cannot be read | S, 2 days | Portal shell and dashboard |

Together about 30 to 35 days, after the design is settled. The header, the form row, the counts by site, the names and the history carry most of the effect: about 9 to 11 days.

## Review rounds

**Round 1, every page at 1440 px.**
- Dashboard: the last row had no closing rule and three headings ran into each other. Untrue: the activity table had a column for the role, which an audit record does not hold. Column removed, headings set on two lines.
- Media: dates and sizes broke onto two lines and the page was 11 px taller than the window. Columns measured again.
- Playlists: the page numbers were cut off and the first picture was larger than the others. All eight items now have the same frame.
- Layouts: the ticker in the drawing stopped in the middle of a word, and the table of zones wrapped.
- Schedules: names ran out of their boxes and the time line crossed the text. What happens when two events overlap is now also said in words.
- Screens: every line repeated its site and cells had up to four lines. The site is now the group and each screen has one line.
- Apps: type and explanation ran together, and the step-free route used the colour of the focus ring. It is now a dashed black line.
- Reports and sign-in: notes and margin headings wrapped, and the right edge was off the margin.

**Round 2, every page at 1440 px, dashboard, media and layouts at double size, compared with the portal's code.**
- Not in line: the counts of a site stood beside the columns below them, push states floated, the run sheet was 1 px off, the tables of the sign-in page stood 12 px outside the text. All set on one grid.
- Not consistent: numbers were sometimes words, and the buttons of an open entry on Media stood in another place than elsewhere. Numbers from 2 are now numerals.
- Not as in the product: the report listed items in no clear order. They now run longest time first, as in the portal.
- Two faults found by axe, both corrected: buttons inside a description list, and a heading that skipped a level.

**Round 3, seven widths, keyboard, forced colours, text spacing, print.**
- 1280 px: columns on the dashboard touched, names wrapped, a heading on the sign-in page ran into its table.
- 1024 px: the time in the header wrapped, the report's form row ran past the edge, a checksum crossed a rule.
- Forced colours: the current page, pressed filters, tags and the key to the week disappeared. A block in the style sheet gives them back.
- Text spacing: the two columns of the dashboard overlapped. They now go below each other when they need more room.
- Screen reader: four tables on the dashboard had no name. Print: "Menu" was still on the paper.

**Round 4, the finished pages once more.**
- Untrue: the sign-in page said that failed attempts are recorded. The product does store them, but no organisation can read them, so the sentence is gone.
- Not consistent: on Schedules the buttons of the open entry were still at the lower left. They are now at the lower right on all four pages.
- The ring around a filter lost its right edge under the next cell, the hatching of closed hours was too faint, and at 1280 px the words in the report's search field were cut. All corrected.
- A check of every text, every 30 px of width, found more: on a phone the map's name lay over its status, at 320 px the page numbers stood one word to a line, and between 650 and 1040 px the words in some search fields were cut. All corrected.
