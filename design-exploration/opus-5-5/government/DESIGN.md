# Government: "Public register"

Prototype for an invented council, Wattlebrook City Council (a web search found no council of that name): 42 screens at six sites, all in Australia/Sydney. Nine pages, plain HTML and CSS, open from `file://`. The pages were written by a small generator script kept outside the repository; the committed HTML and CSS need no build step.

## Idea in three sentences

The portal reads like a public register: white pages, black type, ruled tables and plain sentences that say what each player last reported and who changed what, and when. Accountability sits where the work happens instead of in a separate place: the dashboard opens on the emergency message record, every list names the person who last changed an object, and the signed-in person's role is stated in words. Nothing is decorative, so the few signals that remain (an error, changes waiting, an emergency control) are impossible to miss for a council auditor and an occasional editor alike.

## Sector research

What public-sector buyers expect of software like this:

- **Accessibility is a requirement, not a feature.** The Digital Service Standard asks agencies to make services accessible, now to WCAG 2.2 AA ([DTA, "Make it accessible"](https://www.dta.gov.au/node/847); [Style Manual, agency responsibilities](https://www.stylemanual.gov.au/node/220); [W3C summary of Australian policy](https://www.w3.org/WAI/policies/australia); [Intopia on DSS 2.0](https://intopia.digital/?p=3580)). So the design puts legibility first: 16 px body text, a typeface drawn for low-vision readers, strong contrast, underlined links and a heavy focus ring.
- **They expect to review logs.** The Information Security Manual's security monitoring guidance asks which events are logged, how they are monitored and how long they are kept ([cyber.gov.au, ISM guidelines for system monitoring](https://www.cyber.gov.au/business-government/asds-cyber-security-frameworks/ism/cyber-security-guidelines/guidelines-for-system-monitoring)). A privacy and security office advises reviewing access logs regularly, and warns that signage can fail in an emergency ([Harvard privacy and security, digital signage](https://privsec.harvard.edu/best-practices-digital-signage)). So the audit ledger is on the dashboard, with times to the second and a result for every row, and status stays honest about what the player reported.
- **Roles, audit and emergency messages limited to authorised senders.** Vendors selling to government lead with these ([Revel Digital, government](https://reveldigital.com/solutions/government); [Rise Vision, government](https://www.risevision.com/industries/government); [Visix white paper](https://www.visix.com/download/whitepapers/Visix-StreamlineCommunicationswithDigitalSignageforGovernmentAgencies.pdf)). These are vendor marketing pages, read as signals of what buyers ask for, not as evidence.
- **TINNOX's own tender analysis.** TINNOX read three Australian public-sector tender packs (a state training provider, a state rail operator and a university; local file `TINNOX_Bid_Requirements_Report.md`, not in the repository). Role-based access appeared in all three. An audit of every significant action, with user and time, was mandatory for the rail operator, and so was an emergency override of the schedule. Two asked for WCAG 2.1 AA. Per-screen delivery confirmation was asked for too. Buyers want evidence over claims.
- **What not to copy.** State design systems have their own looks and typefaces: NSW uses Public Sans ([NSW Design System, typography](https://designsystem.nsw.gov.au/core/typography)), Queensland Health uses Noto Sans ([QH design system](https://design-system.health.qld.gov.au/styles/typography)), and the Department of Agriculture's system uses system fonts ([typography tokens](https://design-system.agriculture.gov.au/foundations/tokens/typography)). This prototype avoids their typefaces, their navy header bands and the yellow focus of the UK's system. Plain words and sentence case follow the [Style Manual](https://www.stylemanual.gov.au/).

## Directions considered

1. **Public register (chosen).** A white page, ruled sections instead of cards, a full-width top bar with the organisation, person and role, and a white side navigation. Black primary buttons, square corners, Atkinson Hyperlegible Next. An emergency record box and an audit ledger on the dashboard, and "changed by" on every list.
2. **Civic navy.** A navy header band and side navigation, white content. *Critique:* it is the look of state and federal sites, so it would read as imitating government branding, which the brief forbids. A heavy band also takes the first screen, and navy says "department", not "accountable".
3. **Control room.** Dark, dense and monospaced, with every screen as a status light. *Critique:* it suggests monitoring the product does not have (no uptime, no live pictures), it is hard for low-vision users, and it intimidates the occasional library or customer-service editor.
4. **Friendly public service.** Soft colours, rounded cards and illustrations. *Critique:* this is the owner's complaint about Yodeck (too friendly, not professional, does not feel secure).

**Why the register won.** Restraint plus visible accountability makes "secure" believable without padlocks or badges. It serves both readers a council has: the auditor who wants the record, and the editor who wants to know what to do next. At thumbnail size it is unmistakable next to the corporate and education prototypes: white, black rules, big black numerals and an ink-ruled record box.

## Palette

| Token | Value | Use |
|---|---|---|
| `--bg` | `#ffffff` | Page background |
| `--surface` | `#ffffff` | Sections and fields: sections are ruled, not boxed |
| `--surface-2` | `#f4f4f2` | Hovered rows, the current navigation row, the "Your access" box, week tracks |
| `--surface-3` | `#e8e8e5` | Control fill |
| `--row-selected-hover` | `#eeeeeb` | A chosen row that is also hovered |
| `--fill` / `--fill-hover` / `--fill-disabled` | black 6 % / 10 % / 4 % | Quiet hover of the organisation button |
| `--line` | `#cfcfca` | Row rules and vertical rules between cells |
| `--line-strong` | `#0b0c0e` | The ink rule that opens every section, table header rules, the record box |
| `--line-control` | `#5f6166` | 2 px borders of fields, chips and selects (6.2:1) |
| `--ink` | `#0b0c0e` | Text, numerals, the primary button |
| `--ink-2` | `#474a50` | Secondary text, meta lines, people and times under names (8.9:1) |
| `--ink-3` | `#7a7d82` | Disabled only |
| `--accent` / `--accent-hover` | `#0b0c0e` / `#34373c` | Primary button ("Push to screens", "Add media") |
| `--on-accent` | `#ffffff` | Text on the primary button |
| `--link` / `--link-hover` | `#1849a9` / `#0b0c0e` | Links, always underlined (8.2:1) |
| `--nav-icon` | `#34373c` | Side navigation icons |
| `--focus` / `--focus-halo` | `#1d4ed8` / blue 20 % | 3 px focus outline, 2 px offset (6.7:1 on white) |
| `--ok` / `--ok-bg` | `#0f6b37` / `#e7f2ea` | In sync, Ready, Succeeded |
| `--warn` / `--warn-bg` | `#8a4600` / `#fbefe1` | Not reporting, Updating, Changes waiting, warning severity, the closure note |
| `--danger` / `--danger-bg` | `#b3191b` / `#fbe9e8` | Error, Failed, "Send emergency message", the Needs attention numeral |
| `--on-danger` | `#ffffff` | Text on a filled danger control |
| `--neutral-bg` | `#ececea` | Storage meter track |
| `--notice` / `--notice-bg` (NEW) | `#1849a9` / `#e8eefa` | Emergency severity "notice"; the report's separately listed emergency row |
| `--canvas` / `--canvas-line` (NEW) | `#1d1e21` / `#7a7d82` | Drawn LED canvas in the layout schematic and its zone outlines |
| `--overlay` / `--on-overlay` (NEW) | ink 72 % / `#ffffff` | Kind marks over thumbnails, the selected zone outline |
| `--tag-*` | teal `#00788a`, sky `#1d5fc9`, slate `#5f6166`, green `#1f7a3f`, amber `#9a5200`, red `#b3191b`, violet `#5b46c9`, pink `#b62a63` | Square tag markers, each 3:1 or more on white |

Other tokens: radii `--r-xs` to `--r-md` 2 px, `--r-lg` 0 (sections have no corners). Control heights 36, 44 and 48 px. Sidebar 264 px, top bar 56 px, content up to 1176 px, gutter 40 px.

## Type

- **Atkinson Hyperlegible Next** (Braille Institute, SIL OFL 1.1, from `@fontsource-variable/atkinson-hyperlegible-next` 5.3.1; `fonts/OFL-atkinson-hyperlegible-next.txt`) for everything. Its letters are drawn so that similar ones differ (I, l and 1; 0 and O). Its zero is slashed in every style. That is deliberate in the font, and it suits a register full of times, pixel sizes and counts, so it was kept.
- Sizes: body 16/24; table cells 15/22; small 14/20 (nothing smaller than 13); page title 36/44 at 700; section title 22/28 at 700; dashboard numerals 56/64 at 700 with tabular figures.
- **Atkinson Hyperlegible Mono** (OFL, `fonts/OFL-atkinson-hyperlegible-mono.txt`) for audit times to the second and for action codes such as `display.offline_alert`: the ledger look, used sparingly.
- Prose stays under about 70 characters a line. Links are always underlined, because the blue alone does not separate them from text for everyone.

## Accessibility results

From `node design-exploration/tools/check.mjs opus-5-5 government`, last full run on the final files (`a11y.json`):

- **axe (WCAG 2.0 to 2.2, A and AA): 0 violations** on all nine pages at 1440 × 900 and on the dashboard at 390 px.
- **Token contrast: 53 of 53 pairs pass**, none unmeasured. The extra pairs I checked myself also pass: notice 7.0:1 on its tint, link 6.7:1 on the control fill, every tag colour 5.2:1 or more on white, and canvas outlines 4.0:1 on the drawn canvas.
- **Sideways scroll:** none. **Remote requests:** none. **Broken sidebar links:** none.
- **Undecided: 150 items, all of the same kind.** They are text inside signage artwork (`aria-hidden` SVG thumbnails on media and playlists, the wayfinding map and the foyer wall drawing), which axe cannot measure. I checked them by eye and by computing the artwork's own pairs: white on bark charcoal 14:1, charcoal on wattle yellow 7.8:1, pale yellow on charcoal 11:1, white on eucalypt green 6.3:1, white on storm blue 8.7:1, "Lift 2 closed" red on map paper 4.9:1, green label on pale yellow 5.0:1.
- Structure: a skip link, one `main`, a `header` top bar, a labelled `nav`, one `h1`, an `h2` per section, real tables with `scope="col"`, visible captions or hidden captions on every table, and a visible label for every field. Controls are 36 to 48 px tall. Status is never shown by colour alone: every status has an icon of its own and its words.
- **Not verified:** a listening pass with a real screen reader; keyboard operation beyond native elements (nothing opens in this static prototype); zoom to 400 % and reflow at 320 px on pages other than the dashboard; Windows high-contrast mode; the focus order on the phone layout.

## Tokens only

Putting this `tokens.css` alone on today's portal would give a white page, black primary buttons, 2 px corners, 44 px controls, the Atkinson faces, darker secondary text, underlined blue links and a 3 px blue focus. That is perhaps 40 % of the feeling. It would also break one thing: today's cards are white without borders on a grey page, and with `--bg` and `--surface` both white they would vanish. The register look also needs component styles that tokens cannot express: sections opened by an ink rule, table headers with an ink rule, the record box and the side navigation's left bar. Those are restyles of `Card`, `CardHeader`, `DataTable` and the sidebar (about 2 days), not new components.

## Structural changes

New arrangements of data the product already has, unless the cost note says otherwise.

| Change | Why | Cost |
|---|---|---|
| Full-width top bar holding the organisation selector, the person with a role capsule, "Audit log" and "Sign out" (moved out of the page header) | You always see who you are signed in as and with which role | S, 1 day |
| Ruled-section page style: no cards, an ink rule opens each section, tables have an ink header rule | The register look; sober and scannable | M, 2 days |
| Emergency record on the dashboard: last message, severity, sent and cleared by whom, how many players reported showing it | Emergency messaging as a visible strength; data is in the emergency message list | M, 2 days |
| Status counters with their breakdown ("27 in sync, 6 standing by") and a "View N screens" link | Honest detail, and one step to the filtered list | S, 0.5 day |
| "Changes waiting" with the change, the person and the time | Who changed what, before anyone pushes; needs a join of pending changes to audit events | M, 2 days |
| "Alert e-mail" column in "Needs attention" (when the not-reporting alert was recorded) | Shows that the e-mail alert has fired; read from the screen's alert state | M, 1.5 days |
| "Your access" box naming what the role may do and how many people hold each role | Roles stated in words, not hidden in a menu | S, 0.5 day |
| Recent activity as an audit ledger: date and time to the second, action and code, result, person and role, object | Accountability on the first page | S, 1 day (reuses the audit table) |
| "Modified" or "Updated" with the person on the media, playlist, layout, schedule and app lists | Accountability on every list; needs the last actor per object | M, 2 days |
| Schedule week drawn as day rows with numbered events, plus the events table in list order | The weekly pattern at a glance, and why the higher event wins | M, 3 days |
| Layout schematic on the overview: canvas with dimension lines, zone numbers outside the drawing, a zones table | Shows LED canvases honestly, as a drawing and not a picture | M, 2 days (reuses the editor's preview) |
| Playback report: the emergency message's time as its own row, listed separately and not counted | Already a rule of the report, now visible | S, 0.5 day |
| Screens list: each screen drawn as an outline of its canvas (landscape, portrait, LED strip) instead of a picture | Shape at a glance without suggesting a live screenshot, which the product does not have | S, 0.5 day |
| Wayfinding closure stated in words on Apps (what is closed, until when, the step-free route) | Accessibility of routes is the point of the closure | S, 1 day |
| Sign-in: "What happens next" steps, the note that sign-in attempts are recorded, and how to get an account | Sets expectations; the audit note is true (attempts are audited whatever their result) | S, 0.5 day |
| Dashboard at 390 px: emergency record first, counters two by two, tables as stacked rows, a compact ledger | Phone use by the on-call person | S, 1 day |

## Review rounds

**Round 1 (first build: looked at all ten screenshots).**
- Dashboard: the emergency record's five fact columns were cramped and wrapped to three lines. It now has four facts, each a bold line and a quiet line.
- The status cells' links sat at different heights because the hints wrapped differently. The cells now stretch, the link is pinned to the bottom and the numerals sit in a fixed-height row.
- "Needs attention": screen names broke over three lines. The name now comes first with the site on its own line, the columns have fixed widths, and the alert time no longer wraps.
- Media: the filters took two rows, and the kind chips repeated the sidebar's Images, Videos, Documents and Web pages. The kind chips are gone; search, status, folder and "Add media" share one line.
- Playlists, layouts and schedules: a labelled search block plus a section title pushed the content to the fold. The search and the create button moved into the section's title row, so the layout drawing and the schedule week now start in the first screenful.
- Apps: the wayfinding map was cropped ("ustomer service"), so it was redrawn at the panel's own proportions. The two columns' top rules did not line up (a sibling margin), which is fixed.
- Screens: "Add screen" fell onto a line of its own. A shorter status label ("Updating") and a narrower search fixed it.
- Reports: times such as "5 h 53 min" wrapped. Time columns no longer wrap.
- Sign-in: the footer floated mid-page and the step titles were grey. The page is now full height and the titles are ink.
- 390 px: rows had "Screen:" labels and the ledger made the page 5,224 px long. Names now come first without a label and ledger rows are compact (action and result, then time, person, object): 4,440 px.

**Round 2 (fresh pass over every page, plus full-page captures).**
- Layout drawing: the zone numbers sat on the artwork, and the band's "2" covered its clock. The numbers moved to a ruled column outside the canvas.
- Schedule week: two-line day names made the rows tall. Day names are now one line ("Mon 21 Dec") with today marked in ink, and short event bars end with an ellipsis.
- Dashboard full page: the audit ledger, squeezed into two thirds of the width, wrapped names and objects. The ledger is now full width, with "Your access" and "Library" side by side above it.
- Apps: the text app's words appeared twice (in the preview and in the fact list). The preview now carries the words as its accessible name, and the fact list gives the type and where the app is used.
- 390 px: the emergency facts sat in two narrow columns. They are now one ruled column.
- Final full check: 0 violations, 53 of 53 pairs, no sideways scroll, no broken links. The 251 undecided items are all artwork text, checked by eye.

**Round 3 (lane review, with the three sectors side by side).**
- Screens: the list showed signage artwork in each row's thumbnail. Next to a status it reads as a live picture of the screen, which the product does not have. Each row now shows the screen's canvas as an ink outline drawn to its ratio (dashed when no player is paired).
- Dashboard: the emergency record said only that "the other 3 screens are not paired". It now accounts for all 42: 37 of 39 paired screens reported showing the message, 2 paired screens were not reporting at the time, and 3 are not paired.
- The three dashboards at thumbnail size with the wordmark hidden (`../dashboards-thumbnail.png`): government reads at once as the white register with black rules, big black numerals and the ruled record box. Nothing changed for recognisability.
- Final full check: 0 violations, 53 of 53 pairs, no sideways scroll, no broken links; 150 undecided, all artwork text.
