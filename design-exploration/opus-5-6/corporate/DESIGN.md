# Corporate: the estate, lit

Prototype customer: **Halden Reeve**, an invented engineering company (a web search found no organisation of that name). 84 screens at 7 sites, Tuesday 15 December 2026, 9:42 am AEDT. Signed in: Priya Raman, Owner.

Open `sign-in.html` and press Sign in, or open `dashboard.html`.

## Idea in three sentences

The portal is a dark stage with a light sheet under it: the stage shows the company's own screens lit, at their true proportions, and the sheet holds the lists and the words. The interface has no colour of its own, so the only colour anyone sees is the customer's brand, and a screen that has stopped reporting stands out because its light has gone. Someone who answers for seven sites sees in one look what is assigned everywhere, which three screens need a person, and who changed what this morning.

## Sector research

What corporate buyers expect of this kind of software, and what it led to here.

| What the source says | What it led to |
|---|---|
| Buyers put security first in North America and Europe, and integration first in Asia-Pacific. The final decision often sits with the C-suite or the CFO, and IT is a strong voice. [G2, 2024 Buyer Behavior Report](https://learn.g2.com/hubfs/2024-buyer-behavior-report.pdf) | The page has to look right to a CFO in ten seconds and stand up to an IT lead for ten minutes. So: a strong picture first, exact facts under it, no decoration. |
| Half of communicators are not satisfied with how well their channels reach all employees wherever they work. [Gallagher, Employee Communications Report 2025](https://www.ajg.com/employeeexperience/-/media/files/gallaghercomms/gcommssite/employee-communications-report-2025.pdf) (read in part) | The dock and the works stand beside head office on the dashboard, at the same size. |
| Corporate signage is bought for one consistent voice with central control and local relevance. [AVIXA Xchange](https://xchange.avixa.org/posts/transform-corporate-communications-with-digital-signage) | The wall shows brand consistency directly: a tile that is off-brand would be visible at once. |
| Buyers' checklists ask for roles, an audit trail, many sites and content that is easy to change. [Poppulo checklist](https://www.poppulo.com/digital-signage/blog/digital-signage-platform-checklist) (a vendor's page, so read with care) | Person and time stand beside every change; "Audit log" is one press away from the dashboard. |
| Trust comes from design quality, openness and current, complete content. [Nielsen Norman Group, trustworthy design](https://www.nngroup.com/articles/trustworthy-design/) | Honest sentences stay in view: what a status means, what a tile is not, what a report cannot know. |
| Complex tools should lose clutter without losing capability, and make the important item stand out. [Nielsen Norman Group, complex applications](https://www.nngroup.com/articles/complex-application-design/) | Lists stay dense (ten rows without scrolling). Amber appears only where a person has to act. |

"Uptime" is a common wish, but the product keeps no uptime history, so none is shown. The page uses what exists: status now, last report, and the recorded alert.

## Directions considered

Sketches of all three are in `directions.png`.

| Direction | Critique | Result |
|---|---|---|
| **A. Annual report.** Pale paper, one large figure, a ledger of sites with thin bars. | Elegant and calm. But it is passive: it reads like a result, not a tool, and it hides the one thing signage has that other software does not, the pictures. It is also close to the government direction. | Rejected |
| **B. Control room.** Black, a grid of equal cards, green, amber and red dots. | Shows many screens at once. But it looks like an alarm panel, most of it is green noise, and every monitoring product looks like this. Nothing in it belongs to the customer. | Rejected |
| **C. The estate, lit.** A dark stage with every screen as a lit tile at its true shape, a light sheet for reading. | Keeps B's overview and A's calm. The customer's brand becomes the interface's colour, so each customer's portal looks like their own. Risks: tiles are small, and the wall needs one good preview for each screen. | **Chosen** |

C won because it is the only one that could not be used for another kind of software, and because it turns "brand consistency" and "multi-site at a glance" into something you see, not something you read.

## Palette

The sheet uses the portal's own token names. The stage has new ones.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f3f5f4` | The sheet |
| `--surface` | `#ffffff` | Fields and buttons on the sheet |
| `--surface-2`, `--surface-3` | `#e9edeb`, `#dde3e1` | Row hover, icon tiles, bar track |
| `--ink` | `#151c1e` | Text |
| `--ink-2` | `#4b585a` | Second line, labels |
| `--ink-3` | `#7b888a` | Lines in maps, disabled icons; not for text |
| `--line`, `--line-strong` | `#d6dcda`, `#bcc6c3` | Row lines, table head and section lines |
| `--line-control` | `#76837f` | Edges of fields and buttons (3.6:1) |
| `--accent`, `--accent-hover` | `#151c1e`, `#2d393c` | Main button and pressed filter on the sheet: ink, not a hue |
| `--ok` | `#1d6650` | Icon of In sync, Standing by, Ready |
| `--warn` | `#875000` | Not reporting |
| `--danger` | `#ab2a1c` | Error, Failed |
| `--tag-*` | eight muted hues | The square beside a tag's name |
| `--stage` | `#14191b` | Sidebar and stage |
| `--stage-2`, `--stage-3` | `#1e2629`, `#2b3538` | Hover, current page, schedule events |
| `--stage-ink`, `--stage-ink-2` | `#f3f4f1`, `#a9b5b6` | Text on the stage |
| `--stage-line`, `--stage-line-control` | `#303b3e`, `#7d8d90` | Lines; edges of controls on the stage (5.1:1) |
| `--stage-accent` | `#f1ede4` | "Push to screens": warm white, the colour of a lit panel |
| `--stage-warn`, `--stage-danger` | `#f7bd57`, `#ff978a` | Not reporting and Error on the stage |
| `--route` | `#2b40e0` | The route on a wayfinding map |

**New tokens (15):** `--stage`, `--stage-2`, `--stage-3`, `--stage-line`, `--stage-line-control`, `--stage-ink`, `--stage-ink-2`, `--stage-accent`, `--stage-accent-hover`, `--stage-on-accent`, `--stage-focus`, `--stage-warn`, `--stage-danger`, `--route`, `--art-edge`. `tokens.css` also gives a value to every colour, type, shape, space, depth and motion name of the portal, used here or not, so that it can replace the portal's file.

The strong colours in the pictures (ultramarine, navy, mint, stone) belong to Halden Reeve's artwork, not to the theme.

## Type

One family: **Archivo** (variable weight and width, SIL Open Font License 1.1, from `@fontsource-variable/archivo`, file and licence in `fonts/`). It has a width axis, which does the work a second typeface would do: titles are set wide, text is set normal.

| Role | Size and line | Weight, width |
|---|---|---|
| Page title | 23 / 28 px | 560, 116% |
| Section title | 15 / 20 px (17 px on the stage) | 580, 108% |
| Counter | 40 / 40 px, tabular figures | 420, 100% |
| Text, table cells, names | 13.5 / 20 px; names at 560 | 400, 100% |
| Second line, table head | 12.5 px | 400 to 500, 100% |
| Wordmark | 17 px, spaced 0.05 em | 680, 125% |

Text inside the artwork is Instrument Sans (SIL Open Font License) turned into outlines, so the pictures need no font file.

## Accessibility results

From the last full run of `check.mjs opus-5-6 corporate` on the final files (`a11y.json`):

- **0 axe violations** on the nine pages at 1440 px and the dashboard at 390 px (WCAG 2.0 to 2.2, A and AA).
- **53 contrast pairs measured, 0 failing.** No sideways scroll, no remote or failed request, no broken link.
- **19 undecided**, all on `apps.html`: text inside the drawn floor map, which axe cannot measure over shapes. Checked by eye and by number: the labels are `--ink-2` on `--surface-2` (6.3:1), the closure label is white on `--warn` (6.6:1).

Measured separately, because the tool only knows the portal's token names: text on the stage 16.1:1, second line on the stage 8.4:1 and on its raised parts 6.0:1, amber 10.4:1, red 8.5:1, button edges 5.1:1, button text on warm white 15.2:1.

Also checked with a script from 320 to 1920 px in steps of 20 px: no page scrolls sideways (wide tables scroll inside their own box below 1100 px). Over the same range, in steps of 30 px, no text runs over other text or a control, leaves the page margin or is cut off. At seven of these widths every link, button and field was measured: all are at least 24 px high and wide. In a window only 600 px high every link of the sidebar can still be reached.

Status is never colour alone: each state has its own icon and word, and on the wall a not-reporting tile also loses its light and gains a frame. Each site's row of tiles is one image with a sentence, for example "Melbourne, Collins Street: 17 screens, 16 in sync, 1 not reporting".

With forced colours switched on in Chromium, buttons, the current page, the selected filter, the wall's states, the bars and the time line all stay visible (`portal.css`, last block). Tab order was walked on `screens.html` and `sign-in.html`: skip link first, then sidebar, page buttons, filters, list, with a 2 px ring at every stop.

**Could not be verified:** a real screen reader, voice control, high contrast mode on a real Windows computer, and the keyboard path through menus and dialogs, which are not built here. Eighty-four tiles named one by one would be too much to listen to; whether one sentence for each site is enough needs a test with a screen reader user.

## Tokens only

A theme alone (new values for the existing names, plus the font files) gives a quiet black-on-paper portal: ink instead of blue for the main button, cool paper, tighter corners, no shadows, Archivo. It takes about **1 to 2 days** including the contrast tests. It looks more expensive than today, but not like a product made for this sector: without the stage and the wall the idea is gone.

## Structural changes

"What it needs" comes from reading `packages/contracts` and the portal's dashboard code; the days are a rough guess for one person, with tests.

| Change | Why | Rough cost | What it needs |
| --- | --- | --- | --- |
| **Frame:** dark sidebar and stage as one shape, light sheet under it | Separates "what our screens show" from "what I work on" on every page | M, 4 to 5 days | Portal shell and page header |
| **Dashboard:** wall of all screens by site, at true proportions | The overview a multi-site company buys | L, 5 to 7 days | Portal only: the dashboard already loads every screen, its canvas, site, status and content; the playlist list has the first four media of each playlist. An app has no picture file, so its tile uses the portal's app preview. Needs a rule for more than about 300 screens |
| **Dashboard:** the four counters are also the key to the wall | One legend less; each swatch is the state's look | S, 1 day | Portal only |
| **Dashboard:** local time and exceptions beside each site | "Is Perth awake yet?" is a daily question; explains why its tiles are dim | S, 1 day | Portal only |
| **Dashboard:** changes waiting listed by content, not by screen | "What will change?" comes before "where?" | S, 1 day | Portal only: regroup the push plan |
| **Name of the person** beside a file and a waiting change | Accountability without opening the audit log | M, 2 to 3 days | API: files and playlists only store when they changed, not who; the audit log knows |
| **Media:** files of the last week, large, above the list | People come here to find what they just added | S, 2 days | Portal only |
| **Apps:** one wayfinding map open, with its closure and the visitor's phone view | Wayfinding is a strong feature hidden behind a link today | M, 4 days | Portal: draw a published map small |
| **Playlists:** one playlist open, each item as wide as its seconds; a column with its first items | Shows balance at a glance: what gets too much time | M, 3 days | Portal: one more call for the open playlist |
| **Layouts:** three layouts drawn with the first item of each zone, on the shape of a screen that uses them; the band's playlist named in the list | A layout is a picture, so show the picture | S, 2 days | Portal only: the list already has every zone and its playlist |
| **Schedules:** one schedule's week open, with today and the time now | Answers "what is on at 3 pm on Thursday" without opening an editor | M, 3 days | Portal: one more call for the open schedule |
| **Schedules:** playlists of the events named in the list | "5 events" says little | S, 1 day | API: the list has only the number of events |
| **Screens:** filter by site, one tick for each screen; previews at true proportions; "needs attention first" | Sites are how these companies are organised | M, 3 days | Portal only |
| **Reports:** the six items with the most time on screen, above the tables | One answer before the detail | S, 2 days | Portal: the report can already group by item |
| **Sign-in:** the lit wall beside the form | First impression | S, 1 to 2 days | The product does not know the organisation before sign-in, so it needs a fixed set of sector artwork; the demo uses Halden Reeve's |
| **Smaller windows:** the sidebar folds to a bar with the wordmark, the organisation and a menu | The organisation must stay in view when someone pushes from a phone | S, 1 day | Portal shell |

Together about 36 to 41 days, after the design is settled. The frame, the wall and the counters carry most of the effect: about 10 to 13 days.

## Review rounds

**Round 1, every page at 1440 px.**
- Dashboard: "Last report 14 Dec, 5:12 pm" broke onto two lines; there was no phone layout. Widened the column; designed the phone layout.
- Layouts: labels of the zones covered the artwork, and the portrait layout was too narrow for its text. Moved the labels beside the drawing as numbers, with a key below.
- Schedules: "Now" stood beside "10 am" and read as one label. Moved it to the foot of the line, with the time.
- Reports: two tables with almost the same numbers, and two full-width download buttons. Used a screen with another playlist, and put the downloads side by side with a sentence on what each file holds.
- Media: the error message ran to three lines. Widened the column.

**Round 2, every page at double size, compared with the portal's code.**
- Untrue: the layouts list had a pixel size (a layout has none, only a screen has) and schedule events had names (they have a playlist, days and times). Both corrected.
- Not consistent: a Perth reception showed "Welcome to Kent Street", a Sydney lift notice played in every office, and the numbers of screens were typed by hand and did not add up. Each of the 84 screens now has one assignment, and every count is added up from that list.
- Untidy: status words sat one pixel high; "Changes waiting" was off the line of its name; numbers ran into the dates beside them; standing-by ticks could hardly be seen; the title sat too close to the top edge. All corrected.
- Unclear: the large pictures on Media had no heading. Added "Added in the last week".

**Round 3, seven window widths, hit areas, thumbnail.**
- Links in lists were 15 to 20 px high: now at least 24 px.
- Four pages were 2 to 14 px taller than the window at 1440 x 900: trimmed.
- Below 1100 px most pages scrolled sideways: the sidebar now folds and tables scroll inside their own box.
- With forced colours, buttons lost their edge and the current page its mark: a last block in the style sheet gives them back.
- Two texts on the artwork were too close to safety slogans that real organisations use: rewritten.
- Side by side with the other two sectors at thumbnail size, wordmark hidden: recognised at once by the dark stage and the band of lit tiles.

**Round 4, the finished pages once more, widths between the usual ones, a low window.**
- Between 1100 and 1250 px three pages were up to 62 px too wide: the sidebar now folds from 1250 px, and the wall, the week and the tables use the room it leaves.
- In a window 600 px high the person's name covered "Reports": the sidebar now scrolls by itself.
- Near 1120 px the three drawn layouts touched each other, a name in the week was cut and Sydney's row of ticks left its box. All corrected.
- A check of every text, every 30 px of width, found more: at 320 px the filter "Failed" was cut off, near 780 px names under the playlist strip ran into each other, and near 1300 px zone numbers lay on the next drawing and "1 waiting for player" left the margin. All corrected.
