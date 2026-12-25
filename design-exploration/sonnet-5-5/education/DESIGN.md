# Education: Wattlebrook University, "Campus prospectus"

Prototype for the TINNOX CMS portal, education sector. Open `sign-in.html` and follow the sidebar. The customer, its two sites, its eight buildings and every person are invented (quick web searches found no organisation called Wattlebrook University). "Now" in the data is Thursday 3 Dec 2026, 2:07 pm AEDT. Nothing here is wired up: only the sidebar links and the sign-in button work.

## Idea in three sentences

Wattlebrook University runs 52 screens in eight buildings through many occasional hands, so this portal is organised the way a campus prospectus is: by building, by poster and by timetable. A sandstone page, an editorial serif and a drawn campus give it the warmth of the institution it serves, while restrained tints, exact status words and visible last-report times keep it credible for the people who run the estate. Staff find what is on, where and what needs them from a building tile, a poster wall or a week grid, without learning a signage vocabulary.

## Sector research

Most of this is vendor material or university signage policy; where a claim comes from a vendor it is a buyer expectation, not a measured fact.

**What education buyers expect of signage software**

- **Central control, delegated publishing.** Universities keep one central team and let departments run their own screens; governance (roles, who may publish, who is the administrator) is the first thing a guide tells a campus to settle. Departments name an administrator and new users are trained before they get access, so the estate has many occasional users. Sources: [Poppulo on higher-education signage governance](https://www.poppulo.com/blog/higher-education-digital-signage-questions), [Syracuse University](https://answers.atlassian.syr.edu/wiki/x/tR1TCQ), [University of Houston](https://uh.edu/infotech/services/e-comm/digital-signage/managing-signage/).
- **Screens are known by building and place.** Campus pages list signs by building, campus and spot (a lobby, a lift area) and let a message go to one location or to all of them. Sources: [Loyola University Chicago](https://www.luc.edu/its/services/classroomtechnologies/digitalsignage/), [Augusta University](https://augusta.edu/dcm/digital-signage.php), [University of Nebraska Omaha](https://unomaha.edu/university-communications/our-services/digital-signs.php), and the vendor claim of building-level dashboards at [Fugo](https://www.fugo.ai/industries/university/).
- **Events and wayfinding are the daily work.** Screens promote campus events and orientation, and new students and visitors need help finding buildings. Sources: [University of Utah](https://it.utah.edu/node4/posts/2022/january/digital-signs.php), [Poppulo on campus safety and wayfinding](https://www.poppulo.com/blog/campus-digital-signage-safety).
- **Closures matter to wayfinding.** Campuses publish lift and route outages and offer accessible-route layers on their maps. Sources: [Georgetown elevator outages](https://facilities.georgetown.edu/elevator-outages/), [Cal State San Marcos elevator status](https://news.csusm.edu/new-mechanism-provides-notification-of--operational-status-of--campus-elevators/), [University of Maryland physical access](https://accessibility.umd.edu/campus-areas/physical-access).
- **An emergency message must look the same everywhere, and be rare.** Guidance asks for a consistent look and placement on all screens; one university reserves signage for high-severity events only. Sources: [Sharp NEC whitepaper](https://assets.sharpnecdisplays.us/documents/whitepapers/how-to-use-digital-signage-for-campus-emergency.pdf), [Toronto Metropolitan University](https://www.torontomu.ca/community-safety-security/tmu-safe/digital-signage/), [Campus Safety Magazine](https://campussafetymagazine.com/?p=77506).
- **Short copy, accessible type.** One campus policy caps a sign at about 40 words; another warns that small, low-contrast text excludes people. Sources: [Notre Dame](https://onmessage.nd.edu/policies-and-guidelines/digital-signage/), [Harvard](https://privsec.harvard.edu/best-practices-digital-signage). The W3C minimum pointer target of 24 by 24 CSS pixels ([WCAG 2.2, 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)) is what the 24 px rule of the check tool tests.

**What university brands do with type.** Many pair a serif for headlines with a sans for body text: the serif carries tradition and warmth, the sans keeps long lists readable. Sources: [University of Vermont](https://www.uvm.edu/stratcomm/brand/typography), [Iowa State](https://brandmarketing.iastate.edu/?p=23), [University of Houston-Clear Lake](https://www.uhcl.edu/marketing-communications/brand/web/web-typography), [Queen's University](https://www.queensu.ca/digital-engagement/guiding-principles/brand/typography), [Progress, on education sites](https://www.progress.com/blogs/best-practices-choosing-typography-education-websites-apps).

**What that did to the design**

- The dashboard answers "which building needs me?" first: status counts per building tile, each tile a link to that building's screens (a new arrangement of real data, marked structural below).
- Media opens as a poster wall because campus content is posters, slides and short films; the table columns of the portal (name, kind, details, size, tags, modified, status) are all still on every card.
- Schedules shows a week grid because staff think in "Tuesdays and Thursdays, 4 to 6 pm", and the portal's own schedule is exactly a list of weekly events in the site's time zone.
- Apps leads with Wayfinding and its closures because a closed lift is the thing visitors meet first.
- Type follows the university convention: an editorial serif for titles and numerals, a friendly humanist sans for everything that is read in a table.
- Warmth never replaces honesty: every status keeps its exact word, a shape and, where it exists, the player's last report. There is no "online" and no uptime figure anywhere.

## Directions considered

1. **Campus map.** Buildings organise everything: an illustrated skyline, one tile per building in its tag colour, wayfinding with closures. Strong sector fit and the product really has building tags. Critique: taken literally (a map as the home page) it would imply a geographic map of screens, which the product does not have, and it would hide the screen list. Kept as tiles and as the Wayfinding feature, never as the navigation.
2. **Prospectus / editorial.** Sandstone paper, an editorial serif for titles and big numerals, posters shown as pinned artwork. Credible and scholarly, and it is how universities already present themselves. Critique: on its own it risks looking stuffy and low in density for people who run 50 screens. Kept, with compact counters, small illustrations and plain tables where status must be scanned.
3. **Student app.** Bright primaries, blobs, large friendly icons. Critique: childish for the staff who run the estate and the owner's own complaint about a competitor (too friendly, not professional). Rejected.
4. **Timetable first.** The week grid as the home page. Critique: signage is organised by what is on which screen, not by classes, and the dashboard would lose the status counts. Rejected for the home page, kept where it belongs: Schedules.
5. **Neutral admin template.** White cards, grey page, one blue accent: today's portal with a green accent. Critique: no sector signal, and three sectors would collapse into one look. Rejected.

**Why the winner won.** Directions 1 and 2 together, with 4 on Schedules, are the only combination that is recognisable as a campus at thumbnail size (a green illustrated band over cream, pastel building tiles, a sandstone sidebar with a skyline) and still serves the status-first job of the portal. The colour comes from the product's own tag palette, so the building colours are real data.

**Decisions recorded**

- Eight buildings, not nine: the portal's tag palette has eight colours, so each building has its own. Business School is on a second site (City Studios); the other seven are on Bellfield Campus, both in Australia/Melbourne.
- 52 screens: 44 In sync (35 In sync and 9 Standing by), 5 Updating or waiting, 2 Needs attention, 1 Not paired. 5 screens show Changes waiting and 1 is Blocked (its playlist holds a media file that failed). Screen licences 52 of 80.
- "Updating", "Waiting for player" and "Nothing pushed" use a new blue-grey information tone, so green stays the interface colour without being mistaken for "In sync".
- The screen list on the dashboard is not a screen group: counts are computed from the screens' building tag; nothing can be pushed or assigned to a building.
- Wayfinding closures (Lift B2, Stair 3, a path) are real product features; the campus map is an illustration of the wayfinding map, not a map of screens.
- Sign-in has no user name or password field, as in the product. Its fine print says the data is invented.
- No dark theme (one theme is enough).

## Palette

Defined in `tokens.css` on `:root`, plain values, ahead of any media query. 103 properties, 62 of them colours; the portal's names are kept wherever one fits and the new ones are marked "new". Colours appear in `style.css` only through these properties (the inline SVG artwork uses literal colours, as the brief allows).

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f6f0e4` | Page behind everything: sandstone cream. |
| `--surface` | `#fffdf8` | Cards, inputs, table panels, tiles: warm white. |
| `--surface-2` | `#efe6d3` | Sidebar, soft panels, the mat behind posters and zone drawings, stat blocks. |
| `--surface-3` | `#e4d8be` | Storage meter track, “Planned” label, mosaic cells, selected sub-item. |
| `--row-selected-hover` | `#f3ecdc` | Table row hover; today’s column in the week timetable. |
| `--glass` | `rgb(246 240 228 / 0.88)` | Translucent overlay fill. Kept for the portal theme; not used in this prototype. |
| `--scrim` | `rgb(30 42 37 / 0.42)` | Backdrop behind dialogs. Kept for the portal theme; not used here. |
| `--fill` | `rgb(80 58 20 / 0.07)` | Translucent fill over the page: segmented-control track, selected sub-item. |
| `--fill-hover` | `rgb(80 58 20 / 0.11)` | Hover on sidebar items and icon buttons. |
| `--fill-disabled` | `rgb(80 58 20 / 0.05)` | Disabled fill. Kept for the portal theme; not used here. |
| `--line` | `rgb(80 58 20 / 0.14)` | Hairlines between rows, list items and cards. |
| `--line-strong` | `rgb(80 58 20 / 0.26)` | Borders of secondary buttons, chips and the organisation selector; the table header rule. |
| `--line-control` | `#857a62` | Boundary of text fields, selects and checkboxes (3:1 or better on every surface). |
| `--ink` | `#1e2a25` | Text and titles: deep green-black. |
| `--ink-2` | `#57564a` | Secondary text, labels and meta lines (4.5:1 or better on every surface and tint). |
| `--ink-3` | `#8a816d` | Decorative only (separator dots, neutral tag dot). Never text that must be read. |
| `--accent` | `#1d5a4a` | Filled controls: primary button, active sidebar pill, checked box, meter fill. Eucalypt green. |
| `--accent-hover` | `#154a3c` | Hover of filled controls. |
| `--accent-deep` | `#123f33` | Darkest green: text on the soft green tint, selected chips. |
| `--accent-bg` | `#dcebe1` | Soft green tint: selected chips, icon tiles, selected schedule. |
| `--on-accent` | `#ffffff` | Text on filled green. |
| `--link` | `#17604d` | Links and text buttons. |
| `--link-hover` | `#0d4a3b` | Hover of links. |
| `--nav-icon` | `#1d5a4a` | Sidebar icons and other icons that mark a place. |
| `--focus` | `#1b5fa6` | Focus ring (3 px blue, deliberately not the interface green). |
| `--focus-halo` | `rgb(27 95 166 / 0.2)` | Soft ring round a focused field. Kept for the portal theme; not used here. |
| `--focus-on-dark` | `#fffdf8` | Focus ring on the green campus band and the sign-in panel. |
| `--hero` | `#17503f` | Campus band behind the dashboard title and the sign-in panel. |
| `--hero-2` | `#1f604d` | Lawn tone under the mobile campus band. |
| `--on-hero` | `#fffdf8` | Title text on the campus band. |
| `--on-hero-2` | `#cfe1d4` | Secondary text on the campus band. |
| `--ok` | `#1f6a36` | In sync, Standing by, Ready, Up to date: text and icon. |
| `--ok-bg` | `#e0eedb` | Tint behind an ok status chip. |
| `--ok-hover` | `#185a2d` | Kept for the portal theme (switch that is on); not used here. |
| `--info` | `#1d5f93` | Updating, Waiting for player, Nothing pushed, Processing: text and icon. New token. |
| `--info-bg` | `#dfeaf4` | Tint behind an info status chip. New token. |
| `--warn` | `#8c5000` | Not reporting, Changes waiting: text and icon. |
| `--warn-bg` | `#f5e5c3` | Tint behind a warning chip and the report’s “About these screens” box. |
| `--danger` | `#a43a25` | Error, Failed, Blocked, Needs attention counter, emergency button. |
| `--danger-bg` | `#f7dfd7` | Tint behind a danger chip; background of the emergency button. |
| `--danger-text-hover` | `#86301f` | Hover colour of the emergency button’s text. |
| `--danger-solid-hover` | `#8d2f1d` | Kept for the portal theme (filled destructive button); not used here. |
| `--on-danger` | `#ffffff` | Text on a filled danger control (checked pair; the prototype has no filled danger button). |
| `--neutral-bg` | `#e9e1ce` | Tint behind neutral chips (Not paired, Not pushed yet) and untagged tags. |
| `--chip-pressed-hover` | `#33433c` | Kept for the portal theme; not used here. |
| `--tag-teal` | `#0f7a74` | Tag colour of Library: dot, building illustration, map outline. |
| `--tag-teal-bg` | `#d9eeeb` | Tint of the Library tag: chip and building tile. |
| `--tag-sky` | `#2c6fa6` | Tag colour of Science Hub: dot, building illustration, map outline. |
| `--tag-sky-bg` | `#dde9f4` | Tint of the Science Hub tag: chip and building tile. |
| `--tag-slate` | `#5d6a75` | Tag colour of Engineering Workshop: dot, building illustration, map outline. |
| `--tag-slate-bg` | `#e3e7ea` | Tint of the Engineering Workshop tag: chip and building tile. |
| `--tag-green` | `#4b8a2d` | Tag colour of Business School: dot, building illustration, map outline. |
| `--tag-green-bg` | `#e3eed8` | Tint of the Business School tag: chip and building tile. |
| `--tag-amber` | `#b4690c` | Tag colour of Student Hub: dot, building illustration, map outline. |
| `--tag-amber-bg` | `#f6e6c6` | Tint of the Student Hub tag: chip and building tile. |
| `--tag-red` | `#b4432c` | Tag colour of Sports Centre: dot, building illustration, map outline. |
| `--tag-red-bg` | `#f6ded6` | Tint of the Sports Centre tag: chip and building tile. |
| `--tag-violet` | `#6a4fb0` | Tag colour of Arts and Humanities: dot, building illustration, map outline. |
| `--tag-violet-bg` | `#e8e2f5` | Tint of the Arts and Humanities tag: chip and building tile. |
| `--tag-pink` | `#b4457a` | Tag colour of Health Sciences: dot, building illustration, map outline. |
| `--tag-pink-bg` | `#f5dfe9` | Tint of the Health Sciences tag: chip and building tile. |
| `--art-shadow` | `rgb(80 58 20 / 0.26)` | Shadow under posters and zone drawings (new). |

Tag colours are the portal's eight, one per building; each also has a tint (new). Other new tokens: `--accent-bg`, `--accent-deep`, `--hero`, `--hero-2`, `--on-hero`, `--on-hero-2`, `--focus-on-dark`, `--info`, `--info-bg`, the eight `--tag-*-bg` tints (the eight tag colours keep the portal's names, with values of my own), `--font-display`, `--r-xl`, `--shadow-card`, `--shadow-lift`, `--art-shadow`. Not colours (kept from the portal where they fit): radii `--r-*` (6 to 28 px and pill), space `--s-1` to `--s-9`, control heights, shadows, motion (all 0: the prototype has no animation), layout `--sidebar-w` 272 px, `--header-h` 64 px, `--gutter` 36 px, `--content-max` 1280 px. Several portal tokens are defined for drop-in compatibility and not used by the prototype (`--glass`, `--scrim`, `--fill-disabled`, `--focus-halo`, `--ok-hover`, `--danger-solid-hover`, `--chip-pressed-hover`, `--focus-ring`, the motion and stacking tokens).

Contrast, from the check tool's 53 token pairs: none fails. The lowest text pair is `--danger` on `--danger-bg` at 5.13:1 (needs 4.5); the lowest boundary pair is `--line-control` on `--surface-2` at 3.41:1 (needs 3). Extra pairs I rely on (ink and secondary ink on every tag tint, the info tone, the hero text) were checked with the same formula: 103 pairs in all, none failing.

## Type

Two open-licence families, self-hosted from the `@fontsource-variable` packages (SIL Open Font License 1.1; the licence texts sit beside the files in `fonts/`):

| Role | Family | Where |
|---|---|---|
| Display | Newsreader Variable (roman and italic, weight 500 mostly) | Page titles (42 px), panel titles (23 to 27 px), building and playlist names (19 to 21 px), the large numerals of the counters (54 px) and stats (24 to 30 px) |
| Interface | Figtree Variable (weights 400 to 700) | Everything that is read in a list: body 16 px, tables 15 px, meta lines 13 to 14.5 px, labels 12.5 px in capitals with 0.08em tracking, buttons 15.5 px at 650, the TINNOX wordmark at 700 with 0.26em tracking |

Fallbacks are Iowan Old Style, Georgia and the system UI stack, so text does not jump if a font fails. Numbers in tables use `font-variant-numeric: tabular-nums lining-nums`.

Why these two: I put six pairings on one page with real table text and large numerals. Fraunces made the numerals quirky ("44" and "2" read as a trend, not an institution); Literata was heavy at title size; Source Serif 4 was correct but cold; Newsreader has the bookish, slightly warm texture of a prospectus and holds up at 54 px. Figtree is round enough to be friendly and structured enough to stay legible at 13 px in a dense table; Nunito Sans was too soft, Source Sans 3 too dry beside Newsreader. Only the Latin subsets are shipped (three font files, about 140 KB).

## Accessibility results

From `node design-exploration/tools/check.mjs sonnet-5-5 education` (last full run, on the final files; `a11y.json` and the ten screenshots are from it):

- **axe-core, WCAG 2.0 to 2.2 A and AA:** 0 violations on all nine pages at 1440 x 900 and on the dashboard at 390 px.
- **Token contrast pairs:** 53 measured, 0 failing, 0 unmeasured.
- **Sideways scrolling:** none at 1440; I also checked every page at 390, 900, 1024, 1100 and 1280 px with my own script: none (tables and the week grid scroll inside their own focusable regions).
- **Remote requests, failed requests, broken sidebar links:** none.
- **Undecided (25):** all are `<text>` elements inside decorative drawings that axe cannot place on a background: 8 map labels on Apps and 17 zone labels on Layouts. Each is dark ink on a light tint chosen by hand (ink on the tag tints is 11.5:1 or better); the drawings are `aria-hidden` or `role="img"` with a text label that says what the labels say. Every other element on every page is decided.

What the design does for access:

- Landmarks and structure: skip link, one `header`, `nav` (the mobile menu is a `<details>` with its own labelled `nav`, no script), one `main`, one `h1`, ordered headings, real tables with captions and `scope`, labelled controls, decorative SVG `aria-hidden`.
- Status is never colour alone: every status has its own icon shape and its exact word (In sync, Standing by, Updating, Waiting for player, Nothing pushed, Not reporting, Error, Not paired; push states and media states likewise), and the last-report time sits beside it.
- Focus: a 3 px blue ring with a 2 px offset on every control (looked at on a tile, a table checkbox, a chip, the top-bar buttons); on the green campus band the ring turns cream. Targets are at least 24 x 24 px (axe's `target-size` rule passes), links in running text are underlined, nothing animates.
- Text sizes: status words and last-report lines are 13 px or more; the smallest text is 11.5 px (the capital labels ITEMS, LENGTH, BAND and the event times in the week grid, which also exist as hidden text). Secondary text is at least 4.5:1 on every surface and tint.

What I could not verify:

- No real assistive technology was run (VoiceOver, NVDA, JAWS, TalkBack): only axe-core rules and my own keyboard focus screenshots. Reading order and the wording of the hidden labels are unlistened.
- Chromium only. The `<details>` menu, `text-wrap: balance`, the line clamp and the CSS grid week view were not seen in Safari or Firefox.
- Text zoom to 200 % and reflow at 320 px were not tested (390 px is the narrowest width checked).
- Forced-colours mode, print and colour-vision simulators were not run. The tinted chips rely on text and shape, not on hue, but I did not simulate it.
- I did not tab through all nine pages end to end; focus order was reasoned from the DOM order.
- The tiny text inside the map and zone drawings is decorative and not meant to be read at this size; I did not check it against any size rule.

## Tokens only

If only `apps/portal/src/styles/tokens.css` is replaced by this file's values, the existing portal components would give:

- The sandstone page, warm white cards, the eucalypt accent on buttons, links, focus and the active nav item, the hero green wherever a component reads `--accent`, the warm line and ink colours, the status colours, and the eight tag colours on tag dots.
- Serif page and panel titles: the portal's headings read `--font-head`, so Newsreader would arrive with one token and a new `@font-face`. They would keep the portal's bold 34 px and 21 px sizes; the lighter 42 px title and the large numerals of this design need CSS changes.
- A friendlier shape language where components read `--r-*` (14 and 20 px radii, the pill buttons the portal already has).
- The portal's own contrast pairs (the list its `tokens.test.ts` and the check tool use) pass for the light theme against these values; that test also expects a dark block, which this file does not have.

A theme alone would not give: the campus band and its drawing, the building tiles, the number-left counters, filled status chips with an information tone, soft card shadows (portal cards have none and read no shadow token), the poster mat, mosaics and zone drawings, the week grid, the wayfinding feature, the sidebar skyline, or the sign-in illustration. It also gives the portal one more theme to carry: the portal has a single light and dark pair today.

## Structural changes

Costs are for one developer including the portal's own tests (`pages.a11y`, `draftSaves`, `tokens.test`). S is a day or less, M two to four days, L five or more. Rows marked "data" lay out real data in a new arrangement.

| Change | Why | Cost |
|---|---|---|
| Sector theme file and self-hosted Newsreader and Figtree (`tokens.css`, `fonts.css`), a theme choice stored per organisation | One look per sector instead of one for everyone; fonts must be self-hosted under the portal's CSP | M, 3 days (the theme switch and a token test per theme are most of it) |
| Information tone and filled variant for `StatusPill`, new icons per status | Updating, Waiting for player and Nothing pushed must differ from the green interface; chips carry shape and word | S, 1 day |
| Sidebar: sandstone, active pill, skyline art | Sector identity at thumbnail size | S, 1 day |
| Page header: display serif, actions beside the title | Editorial voice | S, 0.5 day |
| Dashboard campus band (`PageHero`) with overlapping counters, one SVG asset | The sector's signature; counters become number-left tiles | M, 2 days |
| Dashboard "Screens by building" tiles: group the screens by building tag, count by status, one drawing per tag colour (data) | Shows which building needs attention; the drawings are design assets | M, 3 to 4 days (an aggregate on the API or grouping in the client, eight drawings, tests) |
| Dashboard two-column layout: changes waiting, needs attention, library, recent activity | Fits the first screenful | S, 1 day |
| Media poster wall as the default view: mat, checkbox, menu, status and tag chips | Posters are the content | M, 2 to 3 days (a grid view exists; the card and the sizing rules are new) |
| Playlists card grid with a mosaic of the first items (data) | Recognise a playlist by what is in it | M, 3 days (needs the first three item thumbnails in the list response) |
| Layouts card grid with a zone drawing (data) | Recognise a layout by its zones | M, 3 days (reuse the layout preview at small size; the list needs the zone list) |
| Schedules master-detail with a week timetable (data) | The portal's own README lists a calendar view as deferred; a week grid is how staff think | L, 7 to 9 days (new component, time-zone handling, overlapping events, accessibility, list plus detail) |
| Apps: Wayfinding feature card with the closures list (data) and a map picture | Closures are the first thing visitors meet | M, 3 to 4 days with an illustrated map; L, 7 days or more if it must draw the real map data |
| Screens: building filter row, canvas icon tile, default sort by status | Same table, campus vocabulary; sort exists | S, 1 day |
| Reports: options and notes side by side, inline bars for time shown (data) | Calmer reading; the bars repeat the table's own numbers | S, 1 day |
| Sign-in: split layout with an illustration | Sector identity on the first page | S, 1 day |
| Responsive rules for every page below 1200 px (tiles, cards, grids, menu) | The prototype is only designed at 1440 and 390; the rest needs real work | M, 2 days |

## Review rounds

I opened every PNG with the image viewer each round, looked at the dashboard at 390 px, and used my own scripts for what a screenshot cannot show (where the bottom edge of the viewport falls, axe's undecided items, sideways scroll).

**Round 1: first full set of nine pages and the 390 px dashboard.**

- Dashboard: the fold sliced the third row of tiles and the panels row, so the first screenful looked cut off by accident (the lead's early look said the same). I rebuilt it as two columns aligned to the four counters: eight tiles in four rows on the left, changes waiting and needs attention on the right, both ending between cards. The hero came down from 196 to 172 px, the counters were re-laid as number-left tiles (about 145 to 92 px), and the cards' links moved into their headings so "Needs attention" stopped wrapping.
- The campus drawing had a hard vertical seam at its left edge (fixed with a fade and hills that start at the bottom) and two glow rings that extended past the drawing's box, which made axe unable to decide the colours of the header text above it (rings pulled inside).
- Sign-in: the sun was cropped away by the scaling and the title was overlapped by the drawing's box (rebuilt as a sky and a ground drawing with a clear text area).
- Media: three toolbar rows (merged to two) and cards of 339 px so the fold cut the second row (cards 297 px, two full rows).
- Apps: the Wayfinding card took 455 px and pushed the table out (341 px; the closures are one compact list; the button sits in the sub-heading row) and map markers covered the labels.
- Playlists: mosaic cells cropped headlines in half and a "Fade" badge added clutter (art is contained on a mat; badge dropped; cards sized for two rows).
- Layouts: the header collapsed to 8 px. Cause: the report's bar-chart class `.bar` collided with the header's `.bar` (renamed). Cards were too tall.
- Schedules: the "Now" label sat on top of the lunch event's text, and the week built from table cells with row spans made 30 text items undecided for axe (rebuilt as a CSS grid with a list of events per day and a dot and line for now).
- Screens: the name column wrapped to three and four lines and rows reached about 96 px (fixed column widths; the content cell lost its type word; the table is sorted by status so the first screenful holds exactly the seven screens that need a look).
- Reports: the notes card was stretched with 150 px of blank (the "About these screens" box moved under it).
- 390 px: building art squeezed the names to two words per line, chips squeezed the list rows, and desktop fold margins leaked in (art moved to the bottom corner of the tile, rows stack, margins reset).

**Round 2: second full look at all pages after those fixes, plus 2x crops of the dashboard, media cards and the screens table.**

- Hero: too much air between the title and the line under it (tighter line height). Schedules: event times were clipped (allowed to wrap), the grid was 20 px taller than the viewport (row height 32 px).
- The fold again: Screens cut row 8 in half (rows 76 px so seven end at 888), Reports cut its first table row (43 px rows), Layouts and Playlists tuned so the second row ends before the fold and the next one starts after it.
- Data and wording: "Standing by" and "Nothing assigned" never appeared on any page, so one screen of each was added; "15 %" became "15%"; a map flag sat on a label.
- Drawings: map and zone labels were too small to read, so secondary lines went and the rest grew; every shape was brought inside its drawing's box so axe could place the text next to it (undecided items fell from 68 to 25).
- Robustness: below 1200 px the top bar overflowed (organisation name hidden under 1100 px, single column dashboard); hidden text inside table scrollers made whole pages scroll sideways at 390 px (scrollers are now positioned); the 390 px campus band and counters were separated so no drawing sits under a label.

**Round 3: final look at the ten PNGs of the last full run.**

- No page has a text line, a heading or a button cut by the bottom edge; only cards and table rows that plainly continue cross it. The dashboard, Layouts and Schedules fit entirely; Media shows two full rows; Screens ends its seventh row at the fold.
- Keyboard focus was looked at on a building tile, a table checkbox and a chip: a clear ring on each.
- Left as it is: on a phone the Screens table and the week grid scroll inside their own regions instead of restacking, the drawings' tiny labels, no dark theme, and the Settings link in the sidebar goes nowhere (it is outside the nine pages).
