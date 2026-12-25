# Lane plan: fable-5-2

Working notes of the lane, written before the three sector builds started. `BRIEF.md` binds; this
page adds what the lane decided so the three sectors stay clearly different. Each sector's own
decisions are in its `DESIGN.md`.

## How the lane is built

- One builder per sector, all on the lane's own model. Each writes only
  `design-exploration/fable-5-2/<sector>/` and `_build/<sector>.mjs`.
- The nine pages are plain static HTML and CSS. `_build/<sector>.mjs` only assembles them (shared
  shell, one set of invented data), using `_build/lib.mjs` (Lucide icons inline, `doc()`,
  `write()`, the navigation order). Run `node design-exploration/fable-5-2/_build/<sector>.mjs`,
  then `node design-exploration/tools/check.mjs fable-5-2 <sector>`.
- Per sector folder: nine `.html`, `tokens.css`, `styles.css`, `fonts/` (the `.woff2` files and
  the licence file from the `@fontsource` package), `art/` (signage artwork as `.svg`, drawn by
  us), `directions/` (one small `.png` per sketched direction), `DESIGN.md`, `screenshots/`
  (exactly the check tool's 10 files), `a11y.json`.
- Colour in `styles.css` only through `var(--token)`. Artwork files may use literal colours.
  Geometry that differs per element (a bar's width, a block's place in a week) may be an inline
  custom property such as `style="--w:62%"`; never a colour.

## The three territories (what must differ)

| | Corporate | Government | Education |
|---|---|---|---|
| Customer (invented, checked by search) | Halvern Group, six offices | Tarrowmere Regional Council, eight sites | Wrenfield University, two campuses |
| Idea | The estate ledger | The public register | The campus noticeboard |
| Skeleton | Dark graphite rail on the left, paper canvas | Dark masthead across the top, white page, text-only side navigation | All light and warm; light sidebar; one deep-coloured "today" panel inside the content |
| Thumbnail read | dark left stripe, hairline ledger | dark top stripe, ruled black-and-white tables | sandstone page, a green block, poster tiles |
| Page ground | warm paper grey | white | sandstone |
| Identity colour | ink (near black); colour only for status and links | navy; blue links | eucalypt green with a marigold highlight |
| Shape | 6 to 8 px radius, hairlines, no shadows | square (0 to 2 px), 1 and 2 px rules | 12 to 16 px radius, soft cards |
| Type | Instrument Sans, Geist Mono for codes and times | Atkinson Hyperlegible Next, 16 px base, its Mono for times and IDs | Besley for headings and numerals, Figtree for the interface |
| Density | compact, 44 to 48 px rows, 13 to 14 px text | roomy, 52 px rows, 16 px text | medium, cards and tiles, 15 px text |
| Organised by | site and time zone | record: who, what, when, result | building and what is on today |
| Dashboard leads with | estate status band and the sites ledger; fits one screen | status figures, changes waiting, emergency messages, the audit trail | today's schedule events, buildings, wayfinding closures |
| List pages | table plus an inspector for the selected item | full-width ruled tables, the selected item drawn under or beside as a record | cards and tiles first, tables where a table is right |
| Sidebar icons | yes, 16 px, quiet | none | yes, in rounded tiles |
| Sign-in | split: graphite panel and paper | masthead and one plain left-aligned column | split: drawn campus scene and a warm card |

A sector may refine its palette and type after its own research and its three sketched
directions. It may not move into another sector's column: only corporate has a dark rail, only
government has a masthead, only education is warm with a coloured panel.

## Shared rules of the lane

- Wording and facts: the fact sheet in `BRIEF.md`, exactly. Status words, push states, media
  states, role names. Never "online", "offline", "display" for the object, uptime, approval,
  groups, live screenshots. A preview is "assigned content", drawn from the library, never what
  the panel shows.
- Counters group as the portal does: In sync (in sync or standing by); Updating or waiting
  (updating, waiting for player, nothing pushed); Needs attention (error, not reporting); Not
  paired.
- Schedules hold weekly events only (days, start, end, playlist). No dated or one-off events.
- A new arrangement of real data is welcome and is listed under "Structural changes".
- Each page's first screenful at 1440 x 900 is a composition: either the page fits, or the fold
  falls between two blocks or inside a long table. Never through a heading, a figure or a
  picture.
- Under 900 px the sidebar becomes a top bar with a `<details>` menu (no script). The dashboard
  at 390 px is designed, not merely stacked.
- Accessibility: skip link, one `main`, labelled `nav`, heading order, real tables with `scope`,
  visible focus on every control, 24 px targets, status never by colour alone, 0 axe violations.
- The demo day differs by sector (corporate Tue 9 Feb 2027, government Wed 13 Jan 2027,
  education Mon 22 Feb 2027), written "9 Feb 2027", with the time zone where a time is a record.

## Sources gathered by the lane (each sector adds its own)

- Internal: `TINNOX_Bid_Requirements_Report.md` (three real tenders read by TINNOX: a TAFE, a
  rail operator and a university). Themes asked for in two or three of the three: roles (TR-06),
  multi-factor sign-in for administrators (TR-05), brand consistency (TR-12), emergency override
  (TR-19), per-screen delivery confirmation (TR-37, TR-38), every significant action audited
  with user and time, refused attempts included (TR-45, TR-46), WCAG 2.1 AA (TR-98).
- Corporate: https://www.digitalsignagetoday.com/blogs/how-to-choose-enterprise-digital-signage-7-key-factors-2/ ,
  https://www.usherwood.com/blog/how-to-choose-the-right-enterprise-digital-signage-solution-for-multiple-locations ,
  https://www.poppulo.com/blog/digital-signage-security , https://credibility.stanford.edu/guidelines
- Government: https://www.digital.gov.au/policy/digital-experience/digital-inclusion-standard/dis-criterion-4-make-it-accessible ,
  https://www.stylemanual.gov.au/style-manual-resources/quick-guides/quick-guide-plain-language ,
  https://www.cyber.gov.au/business-government/asds-cyber-security-frameworks/ism/cyber-security-guidelines/guidelines-for-system-monitoring ,
  https://knowledge.aidr.org.au/resources/australian-warning-system/ ,
  https://humanrights.gov.au/our-work/disability-rights/chapter-3-standards-and-guidelines-digital-accessibility
- Education: https://www.adelaide.edu.au/student-hubs/digital-signage ,
  https://bond.edu.au/system/files/filedepot/38/Digital%20Signage%20Procedure.pdf ,
  https://www.monash.edu/brandbook/digital/campus-screens , https://digitalsignage.ubc.ca/ ,
  https://marcomm.tamu.edu/digital-signage/policies/
- Type: https://www.brailleinstitute.org/freefont/ (Atkinson Hyperlegible, SIL OFL)

## What changed during the builds

Written after the three sectors were built and reviewed. Each sector's `DESIGN.md` has the detail.

- Government dropped the monospace: Atkinson Hyperlegible Mono set times too wide, and the sans
  has tabular figures. Its table text is 15 px, not 16, so six real columns fit beside the
  navigation; body text, fields and buttons stay at 16. The emergency line is on every page, the
  navigation carries counts, and Users and Audit log are links in the masthead.
- Corporate names screens without the city (the Site column carries it), uses a blue of its own
  for "Updating", "Waiting for player" and "Processing", opens the selected item beside the list
  on Media, Apps, Playlists and Layouts, and draws the app previews as the player draws them
  (plain type on one colour), after reading `packages/app-render`.
- Education puts the four counters inside the "today" panel, shows changes waiting as a strip
  with the push sentence, keeps Screens as a table grouped by building tag, and turns the shell
  into a top bar under 1100 px, not 900. Its day line runs 6 am to 10 pm so no event is cut.
- `lib.mjs` follows Lucide's alias names (two icon names are aliases in this package version).
- The thumbnail test was run on the final files: `../thumbnails.png`.
