# Education: "Campus"

Lane opus-5-5, education sector. Invented customer: Kestrel Ridge University (a web search found no university of that
name), three campuses: Ridge campus and City campus (Australia/Brisbane, AEST) and Riverbend campus (Australia/Sydney,
AEDT, one hour ahead in summer). 64 screens in eight buildings, ten people. "Now" is Friday 25 December 2026, 8:42 am AEST,
with the campus closed for the summer break until 4 January.

## Idea in three sentences

The portal is organised the way a campus is: by campus and building, with the noticeboard of event posters and the week's timetable at its centre.
Warm paper, a deep jacaranda page band and serif headings make it feel like the university's own publication, while one plain guidance line on every page tells an occasional editor what the page is for.
It stays credible to IT and procurement through the product's honest status words, visible roles and accountability, and an emergency control that is always within reach but never loud.

## Sector research

What university and TAFE buyers expect of signage software, and what that means for the design:

- **One platform, many departments publishing.** Universities run signage centrally and hand departments their own
  screens: the University of Houston's central service helps departments with content and wayfinding
  ([UH digital signage](https://www.uh.edu/infotech/services/e-comm/digital-signage/)); Nebraska Omaha's central team
  curates a campus playlist while departments add their own
  ([UNO interior digital signage](https://unomaha.edu/office-of-strategic-marketing-and-communications/marketing-and-brand/interior-digital-promotional-signage.php)).
  Design consequence: many people who use the portal a few times a term, so every page says what it is for, and people
  appear by name and role next to what they changed.
- **Emergency alerts on every sign.** Campus police and emergency management put alerts on the signs
  ([University of Pittsburgh](https://services.pitt.edu/TDClient/33/Portal/KB/ArticleDet?ID=282),
  [University of Utah](https://it.utah.edu/node4/posts/2022/january/digital-signs.php),
  [University of Vermont](https://www.uvm.edu/stratcomm/digital-signage)). Design consequence: "Send emergency message"
  sits in the page band on the dashboard and Screens, and the dashboard keeps the record of the last message.
- **Directions and wayfinding.** Campus signs give directions and parking or construction updates (Utah, above; vendor
  view: [BrightSign on campus signage](https://www.brightsign.biz/?p=13642), and
  [Poppulo for higher education](https://www.poppulo.com/digital-signage/higher-education), both vendor marketing).
  Design consequence: Wayfinding is the first thing on the Apps page, with a drawn campus map and the current closure in
  words, including the step-free route.
- **Learnability over speed for occasional users.** Learnability matters most for things used rarely
  ([NN/g, Usability 101](https://www.nngroup.com/articles/usability-101-introduction-to-usability/)); consistency and
  learning by doing help complex tools
  ([NN/g, heuristics for complex applications](https://www.nngroup.com/articles/usability-heuristics-complex-applications/)).
  Design consequence: the same page band, the same guidance line and the same building grouping on every page, and a
  short "How a layout works" card where the concept is least familiar.
- **TINNOX's own tender analysis** (three Australian public-sector tenders, two of them education; local file
  `TINNOX_Bid_Requirements_Report.md`, not in the repository): brand consistency is a stated business driver; accessible
  routing is mandatory for campus wayfinding; WCAG 2.1 AA is a stated requirement; emergency information must be updated
  promptly; role-based access across many departments is expected.

What buyers expect, in one line: welcoming but credible, never childish; organised by place; usable by someone who signs
in twice a term.

## Directions considered

1. **Campus (chosen).** Warm paper, a deep jacaranda page band, Source Serif 4 headings with Figtree, buildings as the
   organising idea, event posters as the noticeboard, a week view of schedules, a guidance line on every page.
2. **Student app.** Bright colours, big rounded tiles, playful icons and illustrations. Critique: it reads as a consumer
   app for students, not a tool for the communications office; IT and procurement would not trust it; it is exactly the
   "too friendly" look the owner dislikes.
3. **Academic journal.** Cream paper, all-serif type, dense columns, almost no colour. Critique: credible, but cold, slow
   to scan for status, and hard for occasional users; it looks like a document, not a tool.
4. **Neutral SaaS (today's portal).** Grey page, white cards, one blue. Critique: competent and generic; nothing in it
   says "campus", so a university buyer would not feel it was made for them.

Why Campus won: grouping by building answers the occasional user's first question ("where is my screen?"), the week view
answers the second ("when does it change?"), and the jacaranda band plus serif headings give a thumbnail no other sector
prototype has. The sidebar is light paper (not a dark rail) and the band carries the page title, so the structure differs
from the corporate prototype, not only the colour.

## Palette

All tokens are on `:root` in `tokens.css`, as plain values. Portal token names are kept; NEW marks tokens the portal does
not have.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f6f3ec` | Warm paper page |
| `--surface` | `#ffffff` | Cards, tables, the sign-in card |
| `--surface-2` | `#fbf9f4` | Table header, hovered rows, building tiles |
| `--surface-3` | `#ede8de` | Control fill (segmented track) |
| `--ink` | `#1f1a24` | Text (aubergine black) |
| `--ink-2` | `#5c5563` | Secondary text, captions, table headers |
| `--ink-3` | `#8f8994` | Disabled only, dot of a neutral status |
| `--line` / `--line-strong` | ink at 10 % / 20 % | Hairlines, secondary button edge |
| `--line-control` | `#857f86` | Edge of search fields, selects, checkboxes (3:1) |
| `--accent` / `--accent-hover` | `#4f3191` / `#3f2577` | Deep jacaranda: primary buttons, selected chips, badges, meters |
| `--on-accent` | `#ffffff` | Text on the accent |
| `--link` / `--link-hover` | `#4f3191` / `#2e1a5c` | Links and text actions |
| `--nav-icon` | `#6a4fb0` | Sidebar icons |
| `--focus` | `#6a3fd6` | 3 px focus outline |
| `--ok` / `--ok-bg` | `#1d6b3c` / `#e6f0e8` | In sync, Ready, Up to date |
| `--warn` / `--warn-bg` | `#8f4b00` / `#f8ecdc` | Updating, Not reporting, Changes waiting, closures |
| `--danger` / `--danger-bg` | `#b4232a` / `#f9e8e7` | Error, Failed |
| `--neutral-bg` | `#ece7dd` | Meter track, neutral icon circle |
| `--tag-*` | teal `#0f7a86`, violet `#6a4fb0`, amber `#a35600`, green `#2f7a47`, pink `#c03172` … | Tag dots |
| `--nav-bg` NEW | `#f0ebe1` | The paper sidebar column |
| `--nav-current` NEW | `#ffffff` | Current sidebar row, the organisation card |
| `--accent-soft` NEW | `#ece4fa` | Selected table row, app icon tiles, guidance numbers |
| `--band-bg` NEW | `#3b2370` | The jacaranda page band |
| `--band-ink` / `--band-ink-2` NEW | `#ffffff` / `#ddd3f2` | Title and guidance line on the band (8.8:1) |
| `--band-btn` / `--band-btn-hover` NEW | `#4b3184` / `#573c95` | "Send emergency message" on the band |
| `--band-line` NEW | white 28 % | Edge of that button |
| `--band-focus` NEW | `#f3c969` | Focus outline on the band (8:1) |
| `--band-art` NEW | white 16 % | The faint roofline drawing in the band (decoration) |
| `--ev-a` / `--ev-b` / `--ev-c` NEW | `#ebe4fa` / `#e2efe8` / `#f6ead6` | Week view event blocks |
| `--tint-a` / `--tint-b` / `--tint-c` NEW | `#ebe4fa` / `#e2efe8` / `#f8e6dc` | Avatar circles of people |
| `--canvas` NEW | `#17131c` | Drawn screens (layout preview, portrait posters) |
| `--overlay` / `--on-overlay` NEW | ink at 72 % / `#ffffff` | Badges over artwork (item count, video mark) |

Poster artwork (inline SVG) uses the invented university brand: jacaranda `#4f3191`, deep `#2a1a52`, lilac `#b9a3e8`,
eucalypt `#2f6b55`, gum leaf `#9cc3ab`, sandstone `#e9d8b4`, coral `#e46b4f`, with a small wing mark (no crest, no shield).

## Type

- **Source Serif 4** (SIL OFL 1.1, from `@fontsource-variable/source-serif-4`, `fonts/`): page titles 40/46 at 650 in
  the band (32/38 on a phone), card titles 21/28 at 650, building names 17.5/22, schedule and report headings. Optical
  sizing on. It is what makes the portal read like a university publication rather than an app.
- **Figtree** (SIL OFL 1.1, from `@fontsource-variable/figtree`, `fonts/`): everything else. Body 15/22, table text
  14 to 15, captions 13/18, labels 12.5 to 13.5 at 650, big counters 42/46 at 700 with tabular figures. Its open shapes
  keep small text friendly for occasional users without looking childish.
- Sentence case everywhere; no all-caps in the interface (posters use spaced capitals as the university's own artwork).

## Accessibility results

From the last full run of `node design-exploration/tools/check.mjs opus-5-5 education` on the final files
(`a11y.json`):

- **axe (WCAG 2.0 to 2.2, A and AA): 0 violations** on all nine pages and the 390 px dashboard.
- **Token contrast: 53 of 53 pairs pass.** Extra pairs of the new tokens, checked with the same maths: band text 8.8:1,
  band focus 8.1:1, `--band-ink` on `--band-btn` over 10:1, `--nav-icon` on `--nav-bg` 5.2:1, `--ink-2` on `--nav-bg`
  above 4.5:1, ink and ink-2 on every event and avatar tint above 4.5:1, accent on `--accent-soft` above 4.5:1.
- **No sideways scrolling** at 1440 px or at 390 px; **no remote requests**; **no broken sidebar links**.
- **Undecided: 174**, checked by eye. 173 are text inside the poster artwork (aria-hidden inline SVG: playlists 85,
  media 73, apps 8, layouts 7 items), which is signage content, not interface text; axe cannot measure text in SVG.
  One is interface text: the item-count badge on playlist covers (white on a 72 % ink overlay). Worst case, over a pure
  white picture, the badge background is about `#58555b`, so white text keeps more than 7:1.
- Built in, not measured by the tool: skip link first, one `main#main`, one `h1`, `h2` per section, real tables with
  `th scope`, visible 3 px focus outlines (a separate yellow outline on the band), targets of at least 24 px (most 32 to
  40 px), status always in words beside its dot, the layout preview and the week view as labelled pictures with the same
  facts in text.
- **Not verified:** a screen reader listening pass; keyboard walk-through of real behaviour (the prototype's controls are
  real buttons and links but do nothing); 200 % zoom and reflow on pages other than the dashboard; forced-colours mode;
  the phone layout of pages other than the dashboard (only the dashboard is designed at 390 px).

## Tokens only

A theme alone (changing `tokens.css` and the fonts in today's portal) would give: the warm paper page, the jacaranda
accent on buttons, chips, meters and links, Source Serif 4 headings through `--font-head`, Figtree text, rounder corners,
and the status colours. That gets the colour and type of the sector, perhaps a third of the feeling. It would not give
the page band with its guidance line, the buildings grid, screens grouped by building, the week view, the wayfinding card
or the poster-first media and playlist grids; at thumbnail size a tokens-only education theme would still look like
today's portal in purple.

## Structural changes

Each is a new arrangement of data the product already has, except where noted. Costs are rough, for one developer who
knows the portal.

| Change | Why | Cost |
|---|---|---|
| Page band: the title, a one-line guidance sentence and the page's actions on a jacaranda band, with the organisation in its eyebrow | Orients occasional users on every page; the sector's signature at thumbnail size | S, 1 day |
| Guidance sentence for every page ("A playlist plays its items in order…") | Learnability for people who use it twice a term | S, 0.5 day |
| Organisation selector and the person moved from the header to the sidebar | Frees the band for the title and actions | S, 0.5 day |
| Buildings grid on the dashboard: screens counted by building tag, with each building's status mix | "Where is my screen?" answered at a glance | M, 3 days (counts by tag in the overview, plus a setting for which tags are buildings, which is new) |
| Screens grouped by building, one group open and the others collapsed with their status summary | The whole campus on one page; the long list becomes navigable | M, 2 days |
| Week view of the selected schedule on the Schedules page, events numbered in list order, default shown | "When does it change?" without opening the editor | M, 3 days |
| Wayfinding card first on Apps, with a drawn map and the current closure and step-free route in words | Wayfinding and accessible routing are what campus buyers ask for | M, 2 days |
| Layout drawn on the Layouts page, with zones numbered and a "How a layout works" card | The least familiar concept, explained where it is used | S, 1.5 days |
| Media and playlists shown as poster grids first; playlist cards say who changed them last and whether their screens are up to date or have changes waiting | A noticeboard people recognise; accountability for many contributors | M, 2 days (audit join and a per-playlist push summary) |
| People shown with avatar initials and role next to every change and activity | Many contributors; who did what | S, 1 day |
| Emergency record on the dashboard (none showing, the last message, how many screens reported showing it) | Safety visible without being loud | M, 1.5 days |
| Campus filter on Screens ("All campuses"): a filter by site, a new control; the product's list filters by status and tags | Each campus team looks at its own screens first | S, 0.5 day |
| Screens list: each screen drawn as an outline of its canvas (landscape, portrait, LED strip) instead of a picture | Shape at a glance without suggesting a live screenshot, which the product does not have | S, 0.5 day |

Not shown, on purpose: people's departments (the product has a name and a role per person, no department field), dated
events, approval workflows and any uptime figure.

## Review rounds

**Round 1** (first full run, all ten captures opened and read):
- The roofline drawing in the band ran under the guidance line and showed through the translucent emergency button.
  Actions moved to the top right, the drawing made smaller and kept to the bottom right, the band text given a maximum
  width, and the band button made solid (`--band-btn`).
- The organisation card wrapped to four lines; its second line is now "3 campuses".
- Counter cards stretched to equal height and spread their rows, so the numbers sat at different heights; rows now start
  at the top. The "In sync" hint was shortened.
- Building tiles had uneven heights and a wrapping count line; each tile now shows the count, then a ruled status list
  ("11 in sync", "1 not reporting"), and tiles in a row are equal.
- Media and playlists used five columns, leaving one orphan tile; both are four columns now, so 16 files and 12
  playlists fill whole rows. Folder chips lost their icons and fit one line; tile meta lost the department.
- Poster text collided with drawings on "O-Week" and "Talk to someone"; graphics moved and type sizes adjusted.
- Sign-in: the jacaranda trees were puffy, cartoon-like balls; they are now umbrella canopies of small blossoms on thin
  branches. A footer line sat on top of the drawing and was removed.
- Reports: the period and screens buttons were named only by their labels (axe `label-content-name-mismatch`); they are
  now named by label plus their own text.

**Round 2** (all pages again, plus full-page captures):
- Playlist cards said only "Up to date"; they now say "Screens up to date", "Changes waiting on 2 screens" or "Not on any
  screen yet". The count badge moved from over the poster headline to the bottom left.
- The Screens tags column repeated "No other tags" on most rows; it now shows a dash, with the words for screen readers.
- The Residences poster's body text touched the drawing; it is two lines now.
- The playback report showed "Library summer hours" with a full week of plays although it was uploaded on 24 Dec, and a
  plays total far too low for 12 screens. Items added on 24 Dec now show only that afternoon, the totals were recomputed
  from the loop length and the screens' hours, and each card's note says why its numbers differ.
- The layouts page left a large empty area under the four-row table; a "How a layout works" card fills it with the three
  facts an occasional user needs. "Open editor" moved to the panel's foot so the long title no longer pushed it to a
  second line.
- The Screens table claimed 64 screens but listed 14 and stopped part-way into a group; Library is now open and the
  other seven buildings are collapsed groups with their status summary and a "Show N screens" button.

**Round 3** (final checks):
- People were shown with departments ("Jess Nguyen, Library"), which the product does not have; every person is now
  shown with their role ("Jess Nguyen, Editor").
- A full-height sidebar painted with a gradient made axe unsure of four labels' contrast; the sidebar column is now a plain
  stretched column, leaving only the badge over artwork as interface text axe cannot decide.
- Last full run on the final files: 0 violations, 53 of 53 pairs, no sideways scroll, no remote requests, no broken
  links; screenshots and `a11y.json` are from that run.

**Round 4** (lane review, with the three sectors side by side):
- Screens: each row's thumbnail showed poster artwork, which next to a status reads as a live picture of the screen (the product has none), and the portrait "Level 1 lift lobby" showed a landscape picture. Each row now shows the screen's canvas as an outline drawn to its ratio, so portrait, landscape and the 3840 × 1080 café wall differ at a glance.
- Layouts: the zone number "1" covered the first letter of the O-Week headline. The zone numbers moved to each zone's top-right corner.
- The "All campuses" filter on Screens is a new control (the product filters by status and tags) and is now listed under structural changes.
- The three dashboards at thumbnail size with the wordmark hidden (`../dashboards-thumbnail.png`): education reads at once as the deep jacaranda band, warm paper and the grid of building tiles. Nothing changed for recognisability.
- Final full check: 0 violations, 53 of 53 pairs, no sideways scroll, no broken links; 174 undecided, all poster text except the measured count badge.
