# Corporate: "Estate console"

Lane `sonnet-5-5`, sector `corporate`. The invented customer is **Kinsworth Partners**, an advisory firm with six offices and 46 screens (a quick web search found no organisation of that name; every person and place on the pages is invented). The pages show Thursday 3 Dec 2026, 2:07 pm. Open `sign-in.html` and use the sidebar.

## Idea in three sentences

Corporate buyers run many offices and need two answers at once: does every office show the same thing, and which office has trouble right now. TINNOX becomes an estate console, with a quiet graphite rail, a cool light canvas, dense tabular data that puts every office's status mix on the first screen, and an inspector beside each list so a file, screen or layout can be checked without leaving the list. Trust comes from restraint rather than badges: each status is a shape plus the product's own word and its last report, and brand consistency is shown as plain facts such as the one band that closes every layout.

## Sector research

**Who buys, and what they ask for.** Workplace technology and facilities teams, internal communications and HR, and brand or marketing teams of firms with several offices. Almost every source below is vendor marketing, so I used them for what buyers are told to ask, not for evidence. I found no independent survey of the IT-side security criteria.

- One dashboard for many sites, with central playlists and dated campaigns, so that no office is still showing last quarter's poster (the point these vendors make): [Fugo, enterprise features](https://www.fugo.ai/blog/enterprise-digital-signage-features/), [Rise Vision, enterprise buyers](https://www.risevision.com/blog/best-digital-signage-software-for-enterprise-organizations), [Digital Signage Today, seven factors](https://www.digitalsignagetoday.com/blogs/how-to-choose-enterprise-digital-signage-7-key-factors-2/).
- IT wants fleet health without a site visit: status, error alerts and diagnostics ([TelemetryTV, what IT managers need](https://www.telemetrytv.com/posts/ttv-what-it-managers-need-from-digital-signage/)).
- Permissions that separate who publishes from who administers devices, and audit logs ([Fugo](https://www.fugo.ai/blog/enterprise-digital-signage-features/), [Poppulo, platform checklist](https://www.poppulo.com/blog/digital-signage-platform-checklist)).
- Communications and HR staff must publish without an IT ticket, and "we sent it" is not enough: they want to know the message was shown ([Appspace](https://www.appspace.com/blog/whats-the-best-digital-signage-for-internal-communications/), [Staffbase](https://staffbase.com/blog/digital-signage-for-workplaces), [IPP](https://playipp.com/resources/digital-signage-employee-communications/)).

**Visual and interaction conventions I checked.**

- Master-detail suits long lists with a lot of detail per row ([SAP design system](https://www.sap.com/design-system/hcm/patterns/structure-and-layout/master-detail/usage)); a non-modal panel on the right lets people look at one record while the table stays in view ([Nielsen Norman Group, data tables](https://nngroup.com/articles/data-tables)).
- Status must not rely on colour: pair it with a shape or symbol and text, and name shape-only indicators for assistive technology ([Dynatrace, status and health](https://developer.dynatrace.com/design/patterns/status-and-health/), [Mass.gov, data visualization accessibility](https://www.mass.gov/info-details/data-visualization-accessibility)).
- Pointer targets are 24 by 24 CSS px at least unless spacing makes up for it ([W3C, WCAG 2.2 target size](https://www.w3.org/WAI/WCAG22/understanding/target-size-minimum.html)); axe's `target-size` rule is on in the check tool.

**What I took from it.**

- *Two jobs, one screen:* the dashboard answers "which office has trouble" with an estate-by-site matrix, and the Layouts page answers "is the brand consistent" with a plain fact from the data: all four layouts end in the same band playlist, so 27 screens in six offices show the same line.
- *"Uptime" is not a number here.* The product has no uptime percentages or history, so uptime means what exists: the status now, the last report time, and the e-mail alert ("E-mail alerts are on" under Needs attention).
- *"We sent it" is answered honestly:* every status says it is what the player last reported, the screen inspector repeats that it is not proof of what a physical screen shows, and the playback report leads with what it cannot tell.
- *Non-technical editors:* names are plain ("Reception wall", "Corporate standard"), art thumbnails show the content, and the inspector shows where a file is used before anyone deletes it.

## Directions considered

**A. Control room.** A dark interface with glowing tiles. *Critique:* it reads premium and technical, but brand teams must judge artwork on a neutral light surface, glowing colour leans on colour for state, and long tables tire the eye. *Rejected.*

**B. Estate console (chosen).** A dark graphite rail, a cool light canvas, hairline panels with 8 px radii, one refined accent, tabular figures, and a master-detail inspector on every list. *Why it won:* premium here comes from restraint and typographic precision, it answers both buyer jobs (brand consistency and fleet status) without decoration, and it keeps the page's list visible while showing one item open. Its risk is looking like a generic admin template, so the effort went into the details: matched shape-and-word statuses, a whole-estate bar, a per-office status mix, and content-true artwork instead of grey boxes.

**C. Brand gallery.** Content first, huge previews, minimal chrome. *Critique:* lovely for Media and Playlists but weak for fleet status, and fleet status is half the buyer's job. *Folded into B* as 64 by 36 px thumbnails in every list and a large preview at the top of every inspector.

**D. Region and site tree.** Navigation as a tree of regions and offices. *Critique:* the product has no groups or regions, and a tree would imply screen groups, which are not in the product. *Rejected;* the office totals stay a dashboard arrangement of real data (marked structural below).

**Smaller decisions.**

- *Primary action in ink navy, not blue.* A cobalt button would shout on every page. Navy keeps "Push to screens" the heaviest object in the header and leaves the one saturated colour, cobalt, for links, selection and focus. The count chip on the button ("7") is the number of screens with changes waiting.
- *Organisation switcher in the rail, not the header.* In a multi-office customer it is a place to stand, so it sits under the wordmark; the header keeps the person with their role and the two global actions.
- *Typeface.* I set one table, one big number and one mono line in six candidates (Geist, Instrument Sans, Hanken Grotesk, Schibsted Grotesk, Inter Tight, IBM Plex Sans) and chose Instrument Sans: it is narrower, which matters for an eight-column matrix, it has real tabular figures (I measured "1111", "0000" and "8888" at the same width), and it looks precise without looking cold.
- *Artwork.* Thumbnails are drawn in SVG as one brand system (deep navy, warm sand, brass, one cobalt, a serif headline) so that the Media, Playlists, Layouts and Screens pages visibly show a consistent brand.

## Palette

One light theme. Every colour is a token in `tokens.css` (plain values, all on `:root`, before the first `@media`). Tokens marked **New** are not in the portal's `tokens.css`.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f1f3f7` | Page canvas behind the panels (cool light grey) |
| `--surface` | `#ffffff` | Panels, table bodies, inputs, the top bar |
| `--surface-2` | `#f7f8fb` | Table header row, hovered row, quiet blocks, weekend columns |
| `--surface-3` | `#e6eaf1` | Avatar and icon wells, thumbnail wells, tile backgrounds |
| `--row-selected` | `#eaf0fe` | The chosen row of a list (with a 3 px cobalt bar). New |
| `--row-selected-hover` | `#e2eafc` | The chosen row when hovered |
| `--glass` | `rgb(255 255 255 / 0.82)` | Frosted bars (kept for the real build; not drawn here) |
| `--scrim` | `rgb(13 24 40 / 0.42)` | Behind dialogs (kept for the real build; not drawn here) |
| `--fill` | `rgb(14 28 46 / 0.06)` | Neutral tag and chip fill, icon-button hover |
| `--fill-hover` | `rgb(14 28 46 / 0.1)` | Meter track, pressed neutral fill |
| `--fill-disabled` | `rgb(14 28 46 / 0.04)` | Disabled fills (kept for the real build) |
| `--line` | `#dce2ea` | Hairlines between rows, panels and sections |
| `--line-strong` | `#c3ccd8` | Borders of buttons, chips, segmented controls and previews |
| `--line-control` | `#73819a` | Border of text inputs, selects and checkboxes (3:1 on white) |
| `--ink` | `#0e1b2d` | Body and heading text, tabular figures |
| `--ink-2` | `#485669` | Secondary text, column labels, hints (4.5:1 on every surface) |
| `--ink-3` | `#8794a8` | Glyphs and the "Not paired" bar segment only, never read text |
| `--accent` | `#13243d` | Primary button, selected chips and segments, checked boxes: ink navy, on purpose |
| `--accent-hover` | `#213a5e` | Primary button on hover |
| `--on-accent` | `#ffffff` | Text and glyphs on --accent |
| `--accent-soft` | `#37588a` | The count chip on the Push to screens button. New |
| `--link` | `#1d45cf` | Links, the selected-row marker, Updating text |
| `--link-hover` | `#14339e` | Link on hover |
| `--nav-icon` | `#3a5bd0` | Type tiles (playlist, schedule icons) in the content area; 3:1 on the page |
| `--focus` | `#2a55e6` | The 2 px focus ring on light surfaces |
| `--focus-halo` | `rgb(42 85 230 / 0.2)` | Soft halo around a focused field (kept for the real build) |
| `--ok` | `#146c38` | In sync, Standing by, Ready, Up to date |
| `--ok-bg` | `#e2f1e7` | Tint behind ok text; Side zone in zone icons |
| `--ok-hover` | `#0f5a2d` | Switch that is on (kept for the real build) |
| `--warn` | `#8c4600` | Not reporting, the caution panel, Band zone in zone icons |
| `--warn-bg` | `#fbebd7` | Tint behind warn text and the caution panel |
| `--danger` | `#b8101f` | Error, Failed, Blocked, the emergency button, needs-attention counts |
| `--danger-bg` | `#fbe5e8` | Tint behind danger text, the blocked note, count pills |
| `--danger-text-hover` | `#96091a` | Emergency button on hover |
| `--danger-solid-hover` | `#9f0b1b` | Filled destructive button on hover (kept for the real build) |
| `--on-danger` | `#ffffff` | Text on a filled danger button |
| `--info` | `#1d45cf` | Updating, Waiting for player, Nothing pushed, Changes waiting, Processing, Main zone in zone icons. New |
| `--info-bg` | `#e4eafc` | Tint behind info text, type tiles, schedule events. New |
| `--neutral-bg` | `#e7ebf1` | Neutral chip background |
| `--chip-pressed-hover` | `#213a5e` | Pressed chip on hover |
| `--tag-teal` | `#0d7a82` | Tag dot: Client |
| `--tag-sky` | `#2860d8` | Tag dot: Brand, Reception |
| `--tag-slate` | `#56647b` | Tag dot: levels, Training |
| `--tag-green` | `#217a44` | Tag dot: Open plan |
| `--tag-amber` | `#a15508` | Tag dot: Safety, Kitchen |
| `--tag-red` | `#bf222c` | Tag dot: Café |
| `--tag-violet` | `#6648d0` | Tag dot: HR, Lift lobby |
| `--tag-pink` | `#b2306e` | Tag dot: Comms, Town hall |
| `--chrome` | `#0d1828` | The navigation rail. New |
| `--chrome-2` | `#15243b` | Rail hover and the organisation switcher. New |
| `--chrome-3` | `#1d3253` | The current rail item. New |
| `--chrome-line` | `#26394f` | Hairlines inside the rail. New |
| `--on-chrome` | `#f2f5fa` | Primary text and the wordmark on the rail. New |
| `--on-chrome-2` | `#aebbd0` | Rail labels and sub-labels (4.5:1 on --chrome). New |
| `--chrome-icon` | `#93a7c6` | Rail icons (3:1 on --chrome). New |
| `--chrome-mark` | `#7f9cff` | Current-page marker and focus ring on the rail. New |

### Shape, size and layout tokens that differ from the portal

| Token | Portal | Here | Why |
|---|---|---|---|
| `--r-sm` / `--r-md` / `--r-lg` | 10 / 12 / 20 px | 6 / 8 / 12 px | Rectangular controls and tighter panels read as a tool, not an app |
| `--r-pill` | 980 px | 980 px | Kept, but only the count chips and the Planned tag use it here; buttons and chips use `--r-sm` |
| `--h-sm` / `--h-md` / `--h-lg` | 32 / 40 / 44 px | 28 / 34 / 40 px | Density |
| `--sidebar-w`, `--header-h`, `--gutter` | 240, 72 (88 in the shell), 32 px | 216, 64, 24 px | More room for lists |
| `--inspector-w` | n/a | 292 px. **New** | Width of the inspector beside a list |
| `--t-fast`, `--t`, `--t-slow` | 120, 200, 320 ms | 0 ms | Nothing is animated in the prototype |

All 53 token pairs that the check tool tests pass; I also tested the rail pairs (`--on-chrome`, `--on-chrome-2`, `--chrome-icon`, `--chrome-mark` on the three chrome fills), the tag dots on white, `--info` and `--info-bg`, and `--on-accent` on `--accent-soft` with a small script of my own, and they pass at 4.5:1 (text) or 3:1 (glyphs).

## Type

| Role | Face | Size / weight | Notes |
|---|---|---|---|
| Interface | Instrument Sans Variable (OFL) | 13.5 px / 400 body, 13 px / 600 names, 12.5 px / 400 secondary | Sentence case; tabular figures on every number column |
| Page title | Instrument Sans | 19 px / 600, tracking -0.015em | The `h1` in the top bar |
| Panel heading | Instrument Sans | 14 px / 600 | `h2` |
| Column and field labels | Instrument Sans | 10.5 to 11 px / 600, upper case, +0.03 to +0.06em | Never used for reading text |
| Big numbers | Instrument Sans | 36 px / 450, tabular, -0.03em | The four counters |
| Wordmark | Instrument Sans | 14 px / 700, +0.3em | Text only, no logo |
| Ids, times, sizes | Geist Mono Variable (OFL) | 11.5 to 12 px | "Last report" times in the activity list, canvas sizes, time zones, durations |
| Artwork headlines | Instrument Serif (OFL) | inside thumbnails only | The customer's brand voice, never interface text |

Fonts are self-hosted from `@fontsource-variable/instrument-sans`, `@fontsource-variable/geist-mono` and `@fontsource/instrument-serif` (latin subset, `.woff2`), each with its licence text, in `fonts/`. No remote request is made: the check tool reports none. The fallback stack is `system-ui` and friends.

## Accessibility results

From the last full run of `node design-exploration/tools/check.mjs sonnet-5-5 corporate` on the final files (WCAG 2.0 to 2.2, A and AA axe tags, nine pages at 1440 x 900 and the dashboard at 390 px):

- **axe violations: 0.** Axe ran 431 passing rule checks across the ten captures.
- **Undecided (needs a human look): 5**, all colour-contrast: layouts: color-contrast x3; screens: color-contrast x1; sign-in: color-contrast x1. All five are text drawn inside decorative artwork: the ticker text and the zone chips of the layout preview (white on `#0e1f3a`, `#0e1b2d` on white), the ticker line of the screen mock-up (white on `#0e1f3a`), and the TINNOX wordmark over the line art of the sign-in panel (`--on-chrome` on `--chrome`, about 16:1). I looked at each; none is a problem. (The first full run listed 17: they were text under previews whose arcs ran past the picture's edge, which axe reads as an overlap; I clipped the arcs to the artwork.)
- **Contrast pairs of `tokens.css`: 53 of 53 pass.** No sideways scrolling at 1440 or 390; no remote requests; no broken sidebar link.
- **Also checked by script:** no sideways scroll at 1280, 1100, 1024, 820 and 390 px on any page; tab order and focus ring on the Media page (I pressed Tab 40 times: skip link, rail, header, filters, the scroll region, then each row's checkbox, name link and menu; the ring is 2 px cobalt on light surfaces and 2 px light cobalt on the rail).
- **By design:** a skip link, one `main`, a labelled `nav`, one `h1` per page and ordered headings, real tables with captions and `scope`, every control labelled, decorative SVG `aria-hidden`, status as shape plus word, `aria-current="page"` on the current link, 24 px targets, links in running text underlined, no animation.

**What I could not verify.**

- No screen reader (VoiceOver, NVDA, JAWS) was run; names and roles come from axe and from reading the markup.
- Keyboard use was checked by script on one page, not walked by hand on all nine. The phone menu is a CSS checkbox with no script, so Escape does not close it and I did not test it with assistive technology.
- Chromium only (Playwright). `text-wrap: balance`, `-webkit-line-clamp`, `aspect-ratio` and `clip-path` have fallbacks but are untested in Safari and Firefox.
- Text zoom to 200 %, reflow at 320 px, Windows forced-colours mode, print and colour-blindness simulations were not run. No status relies on colour alone, so forced colours should keep every state readable, but I have not seen it.
- The 18 px row checkboxes pass the 24 px target rule through spacing, not size.
- One light theme only; no dark theme.

## Tokens only

What replacing the portal's `tokens.css` and `fonts.css` with these files would give, with no component change (roughly half a day, plus the contrast test in `tokens.test.ts`):

- The cool grey canvas, ink-navy text and primary button, cobalt links, focus ring and tags, new status tints and the "Updating" blue.
- Instrument Sans and Geist Mono instead of Inter and the system face.
- Rectangular buttons, chips and segmented controls: `button.css`, `chips.css`, `controls.css` and `shell.css` all take their radius from `--r-pill`, so setting it to 6 px changes them at once; `--r-lg` at 12 px instead of 20 px tightens the cards.
- Denser controls (`--h-sm`, `--h-md`, `--h-lg`), a 64 px header and a 216 px sidebar from `--header-h` and `--sidebar-w`, and a 24 px gutter.

What a theme alone does not give: the dark rail (the sidebar is painted with `--bg`, so the rail needs the `--chrome*` tokens and changes to the sidebar and nav-item rules in `shell.css` and `nav.css`), the single KPI strip, the estate matrix, status shapes, the inspector, the denser tables, the to-scale layout preview, the week view and the art thumbnails. The portal would look like a restyled version of itself: pale sidebar, four separate tiles, full-width tables.

## Structural changes

Costs are rough and assume the existing kit in `apps/portal/src/ui` (`DataTable`, `StatusPill`, `Thumb`, `Facts`, `Meter`) and the Lucide icons already in use. S is up to 1 day, M is 2 to 4 days, L is 5 days or more. **Structural** marks a new arrangement of real data.

| Change | Why | Cost |
|---|---|---|
| Dark navigation rail with the organisation switcher under the wordmark (`Sidebar.tsx`, `shell.css`, `nav.css`, `--chrome*` tokens, focus rings on dark, new pairs in `tokens.test.ts`) | Strong silhouette; separates navigation from work; a home for the switcher | M, 2 days |
| Solid 64 px top bar instead of the 88 px frosted header: title and subtitle stacked, the person with their role, the Push button with its count (`Page.tsx`, `PageHeader.tsx`, `AccountMenu.tsx`) | More room for lists; the role is shown next to the person; the count is on the button already on phones | M, 2 days |
| KPI strip: one panel, four columns, a whole-estate bar (replaces the four tiles of `ScreensCard.tsx`) | The tiles hide proportion; the bar shows it at once | S, 1 day |
| **Structural: "Estate by site" matrix** with status mix, a count per status, changes waiting and a totals row. Needs screens grouped by site: client-side from the screens list for a few hundred screens, otherwise a summary endpoint | Answers "which office has trouble" | M, 3 days (L, 6 days if an API summary is needed) |
| Dashboard recomposed in two stacks that fit 1440 x 900: compact Changes waiting (two rows, "and 5 more", the blocked note), Needs attention with the e-mail alert line, a compact Library (`DashboardPage.tsx`, `dashboard.css`, phone layout) | One composed first screen | M, 2 days |
| **Master-detail inspector** on Media, Apps, Playlists and Screens: selected row, `?selected=` in the URL, a right panel with preview, facts, where it is used and actions; reuses `Thumb` and `Facts`; the Screens inspector needs the screen detail fetch | Check or push one thing without leaving the list ([NN/g](https://nngroup.com/articles/data-tables), [SAP](https://www.sap.com/design-system/hcm/patterns/structure-and-layout/master-detail/usage)) | L, 8 to 10 days for four pages (M, 3 days for one) |
| **Structural: Layouts and Schedules detail panels** under the list: a to-scale layout preview with its real content and zone labels (reusing `LayoutPreview.tsx`), the zone list, "On 11 screens"; a week view of events (new; stage B deferred a calendar view) | The product's best explanation of itself is a picture of zones and of a week | M, 4 days |
| Dense table skin: 52 px rows, sticky header with small upper-case labels, status glyph plus word, "+N" tag overflow, a marker on the chosen row (`DataTable.tsx`, `table.css`, `StatusPill.tsx`) | Eight columns fit beside an inspector; shapes make status readable without colour | M, 3 days |
| Status glyph set (shape plus word) as one component for tables, the matrix, KPIs and inspectors | Status is never colour alone | S, 1 day |
| Fixed-height list pages: the panel scrolls inside, the paging footer stays visible, the scroll region is focusable (`layout.css`) | The first screenful is always composed | S, 1 day |
| Art thumbnails for playlist and app rows and mini zone diagrams for layouts (needs the built-in app renderers of `packages/app-render` in the portal) | Rows read at a glance | M, 3 days |
| Reports in two columns: tables on the left, "How to read this report" and "About these screens" on the right | The tables are above the fold; the honest notes stay visible | S, 1 day |
| **Structural: "Brand consistency, as the data shows it"** line on Layouts, "Plays on N screens" on Playlists, "On N screens" lists | Plain facts that answer the brand buyer without new features | S, 1 day |
| Sign-in split layout with line artwork | A quiet first impression; no new function | S, 0.5 day |
| Phone dashboard: the matrix becomes a list, KPIs 2 x 2, a menu button (the portal already has a drawer) | 390 px | S, 1 day |

Total: about 25 to 35 working days for the whole direction; the dark rail, header, KPI strip, matrix and dashboard alone (about 10 days) already change the first impression.

## Review rounds

**Round 1: first full build, all nine pages and the 390 px dashboard.** I opened every PNG and saw:

- *Dashboard.* Matrix header cells ran out of their columns ("CHANGES WAITING" was clipped by the panel edge); the right column (535 px) was far taller than the table, leaving a hollow under it; Library and Recent activity were cut by the fold; the KPI descriptions left one-word last lines; the organisation name was truncated in the rail ("Kinsworth Partn…"); the blocked note ended in an ellipsis; "Changes waiting" was repeated on every row of the panel called Changes waiting.
- *Media.* Details, Size and Modified were too tight (sizes and dates wrapped, "Document" ran into the next column); the folder chips ran off the edge; the inspector had a hollow at the bottom.
- *Screens.* The last-report line was cut, canvas sizes wrapped, and "Layout:" prefixes ate the content column.
- *Layouts and Schedules.* The "On 11 screens" names wrapped in two lines; the 30 minute event had no room for its label; the events table was cramped.
- *Reports.* The honest notes sat above everything and pushed the tables off screen, and the tables had a wide empty gap between item and numbers.
- *Sign-in and phone.* A stray brass tick on the sign-in art; "All screens" wrapped on the phone.
- *axe:* 13 violations: label-in-name on the organisation button (every page), duplicate landmark labels on three list pages, the phone menu's checkbox outside a landmark, one low-contrast count.

Changed: columns re-budgeted per page in pixels with the name as the flexible column and two-line names; shorter details ("1920 x 1080", "1:12 · 1080p"); tags show one chip and a "+N"; Reports became two columns with the notes on the right and one sentence for all unreporting screens; the organisation button's accessible name now contains its visible text; the scroll regions got their own labels; the menu checkbox moved into the `nav`; the count lost its opacity.

**Round 2: second full look.** I opened all ten PNGs again and saw:

- *Dashboard.* Still about 130 px too tall: the fold cut through Library and Recent activity. I measured the panels with a script and recomposed the page into a left stack (matrix, activity) and a right stack (changes, attention, library), moved the site hint of Changes waiting rows to the right, cut the activity list to three rows, compacted Library into two plain numbers, and tightened paddings until the last panel ends at y = 876 of 900.
- *Lists.* Tag chips were clipped at the column edge; the "used in" lists on Layouts kept a narrow first column (a flex row that would not size; replaced with a two-column grid); the failed upload (the product's honest Failed state) was below the fold, so it moved to the third row; 56 x 32 thumbnails were too small to carry the brand, so they became 64 x 36.
- *Layouts.* The zone drawing was flat colour blocks that told nothing about the brand, so it now shows the real content of the main zone and the band with zone labels, and each list row has a mini zone diagram; the same idea replaced the generic icon tiles on Playlists (first item's artwork) and Apps (the app's own preview, plus a small map for Wayfinding).
- *Filmstrip.* The numbers covered the artwork; they moved under each frame.
- *Phone.* The "All offices" row had a hollow under it and doubled indents.

**Round 3: final look at all ten captures after the last edit.** I saw and fixed:

- the unpaired screen showed "Nothing assigned" twice (content and push state);
- the Reports filter fields were misaligned and the download buttons floated above them;
- the schedule's hour lines were 2 px off the hour labels (a gradient that did not match the row height);
- the layout preview's zone chips covered the artwork and the ticker text was cut; the clock app's "pm" overlapped its digits;
- the matrix headers wrapped "IN SYNC" into two lines;
- the Push button lacked the count that the real button carries; I added it;
- "Audit log" linked to Reports (it now stays a placeholder link, since there is no audit page in the nine);
- axe listed 17 contrast items as undecided, all under artwork previews; the cause was arcs and tracks drawn past the picture's edge, so the artwork now stays inside its box and 5 undecided items remain (text inside decorative artwork);
- about 15 unused CSS rules were removed, and no colour literal remains outside `tokens.css` (checked by script; the artwork colours live in the inline SVG).

After each round I re-ran the check tool; the committed `screenshots/` and `a11y.json` come from the last full run on the final files.
