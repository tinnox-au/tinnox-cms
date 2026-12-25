# Education: the campus

Prototype customer: **Wrenfield University**, an invented university (a web search found no organisation of that name). 96 screens in 9 buildings on 2 sites, Main campus and Riverside. It is Monday 22 February 2027, 8:47 am AEDT, the first morning of Orientation week. Signed in: Isla Whitford, Admin.

Open `sign-in.html` and press Sign in, or open `dashboard.html`. The pages are plain HTML and CSS. A small script that holds the data once wrote them, so that people, counts and times agree on every page; the script is not in this folder and nothing here needs it.

## Idea in three sentences

The portal is the campus: the buildings stand in a row under the title, each window is one screen, and a window that is dark, half lit or dashed shows where somebody has to go. The sidebar is a wayfinding sign, the building codes (A1, C4, D5) look the same on every page, and the day is drawn as a timetable, because people already read a campus by its buildings and its week. It is warm and belongs to one place, but it stays an office tool: flat architectural drawing, one violet, plain words, and a person and a time beside every change.

## Sector research

What universities write about their own signs and screens, and what it led to here.

| What the source says | What it led to |
|---|---|
| Many staff and students supply content, one team coordinates it, local content sits beside core content, and critical information can go to all screens at once. [Bond University, Digital Signage Procedure](https://bond.edu.au/system/files/filedepot/38/Digital%20Signage%20Procedure.pdf) (read in full) | A name and a time beside every file, playlist and waiting change. "Nothing changes on a screen until you push." The emergency message stands next to "Push to screens" on the dashboard and on Screens, as in the product. |
| Buildings are named by a letter and a number, and the campus is divided into precincts. [UNSW, Wayfinding Signage Standards, revision 10, 2026](https://www.unsw.edu.au/content/dam/pdfs/estate-management/general/2026-05-unsw-wayfinding-signage-standards-revision-10/2026-unsw-wayfinding-signage-standards-revision-10-chapter-g-1-sections-01-10.pdf) (read in part) | The code plate. It is the shortest name a building has, so it leads every row and tile. |
| Signs must work for somebody who is on campus for the first time. [University of Queensland, Signage and Wayfinding](https://coo.uq.edu.au/files/31560/14%20Wayfinding%20and%20Signage_R1.pdf) (read) | The wayfinding map opens the Apps page, with the step-free route drawn as clearly as the short one. |
| A slide should be understood in about five seconds and hold 30 words or fewer. [University of Victoria, content standards](https://www.uvic.ca/digitalsignage/home/contentstandards.php) (read) | Playlists are drawn to a scale of seconds, and previews are large enough to judge. The artwork keeps to one message for each slide. |
| Trust comes from design quality, openness and current, complete content. [Nielsen Norman Group, trustworthy design](https://nngroup.com/articles/trustworthy-design/) (read) | Honest sentences stay in view: what a window means, what a report cannot know, what a preview is not. |
| Complex tools should lose clutter without losing capability. [Nielsen Norman Group, complex applications](https://www.nngroup.com/articles/complex-application-design/) (read) | One drawing at the top of a page, then a dense list without decoration. |

Only the cover and overview were seen of the [University of Newcastle's Wayfinding and Signage Framework](https://www.newcastle.edu.au/__data/assets/pdf_file/0019/1148500/Wayfinding-and-Signage-Framework-V2-May-2026.pdf). Pages of Griffith, Edith Cowan, Macquarie and Adelaide universities refused to open, so only a search engine's summary was seen. Nothing here rests on those five. No buyer was interviewed.

## Directions considered

Sketches of all three are in `directions.png`.

| Direction | Critique | Result |
|---|---|---|
| **A. Student app.** A gradient banner that greets by first name, pastel cards, round shapes. | Friendly at first look. But the users are staff, not students, and the brief names "too friendly, not professional" as the fault to avoid. It says nothing about 96 screens in 9 buildings, and any study app looks like this. | Rejected |
| **B. Heritage.** Navy, gold and cream, a serif, the university's name across the top. | Looks established. But it is the look of every prospectus, it would suit a law firm as well, and it shows neither buildings nor events. It also comes close to the government direction, a register on paper. | Rejected |
| **C. The campus.** A wayfinding sign as the sidebar, a street of buildings with one window for each screen, a timetable of the day. | Shows what is different about education: many buildings, many small screens, a week full of events. Risks: the drawing can turn childish, each customer needs drawings, and a very large campus does not fit one row. | **Chosen** |

C won because the picture also carries the status: take the drawing away and information is lost, which is not true of A or B. To keep it from turning childish, the buildings are flat elevations with believable proportions and nothing has a face or a smile; colour is spent on the codes and on what is happening now, and the tables below stay plain.

## Palette

The page uses the portal's own token names. The sign and the campus have new ones.

| Token | Value | Use |
|---|---|---|
| `--bg`, `--surface` | `#ffffff` | Sheet, fields, buttons |
| `--surface-2`, `--surface-3` | `#f6f3fb`, `#ece6f7` | Selected row and free time in the week; events, initials, bar track |
| `--ink` | `#22163a` | Text; the window of a screen that needs attention |
| `--ink-2` | `#574a70` | Second line, labels |
| `--line`, `--line-strong` | `#ded6ea`, `#c0b3d6` | Row lines; hour and day lines |
| `--line-control` | `#7f7199` | Edges of fields, buttons and events (4.4:1 on white) |
| `--accent`, `--accent-hover`, `--link` | `#4f2d8f`, `#3d2173`, `#4f2d8f` | "Push to screens", pressed filter, links, half-lit window |
| `--focus` | `#1f5fd0` | Focus ring; the step-free route on the map |
| `--ok` | `#1d6b4a` | In sync, Ready |
| `--danger`, `--danger-bg` | `#b3261c`, `#fbe3df` | Error, Not reporting, Failed; the pin over a building; the line for now |
| `--tag-*` | eight hues | The dot beside a tag |
| `--sign`, `--sign-2`, `--sign-line` | `#47277f`, `#5a3798`, `#6c4aac` | Sidebar and the sign on the sign-in page; hover; lines on it |
| `--sign-ink`, `--sign-ink-2`, `--sign-focus` | `#ffffff`, `#dccff3`, `#ffd45c` | Text, second line and focus ring on the sign |
| `--sky` | `#dfeaf6` | Page head |
| `--hill`, `--hill-2`, `--lawn` | `#cddeea`, `#bfd6d6`, `#a9cdaf` | Hills behind the street; the green line that ends the page head |
| `--lit` | `#ffe9a3` | The window of a screen in sync; initials of the person signed in; step numbers |
| `--b-a1`, `--b-b3`, `--b-c4` | `#85611f`, `#585d6c`, `#9e4230` | Great Hall, Lecture theatres, Library |
| `--b-c7`, `--b-d5`, `--b-e2` | `#a83c70`, `#5b36a6`, `#1b6a83` | Arts, Student Centre, Science |
| `--b-e6`, `--b-f1`, `--b-g8` | `#94560d`, `#2b6e4b`, `#35569a` | Engineering, Sports Centre, Residences |
| `--on-b` | `#ffffff` | Text on a code plate |
| `--art-edge`, `--shade` | ink at 12% and 30% | Hairline round a picture; shadow of the screens on the library wall |

A building's colour is used for three things only: its plate, its event that is on now, and its week in the schedule list. The code always stands with it, so nobody has to tell nine colours apart.

**New tokens (23):** `--sign`, `--sign-2`, `--sign-line`, `--sign-ink`, `--sign-ink-2`, `--sign-focus`, `--sky`, `--hill`, `--hill-2`, `--lawn`, `--lit`, `--b-a1`, `--b-b3`, `--b-c4`, `--b-c7`, `--b-d5`, `--b-e2`, `--b-e6`, `--b-f1`, `--b-g8`, `--on-b`, `--art-edge`, `--shade`. `tokens.css` also gives a value to every colour, type, shape, space, depth and motion name of the portal, used here or not (`--warn`, for example, is set but not needed on these pages), so that it can replace the portal's file.

## Type

Two families, both variable and both under the SIL Open Font License 1.1, from `@fontsource-variable/besley` and `@fontsource-variable/figtree`. Files and licences are in `fonts/`.

- **Besley**, a sturdy slab serif, for titles, codes and large figures. It looks like a name set above a door, and its capitals and figures stay clear in white on a plate 22 px high.
- **Figtree**, a plain sans, for everything that is read or pressed.

| Role | Size and line | Family, weight |
|---|---|---|
| Page title | 30 / 36 px | Besley 640 |
| Title of the open object | 21 / 27 px | Besley 680 |
| Section title | 18 / 24 px | Besley 680 |
| Counter | 25 / 30 px | Besley 680 |
| Code plate | 13 / 22 px | Besley 700 |
| Text and table cells; names | 14.5 / 21 px | Figtree 450; 640 to 680 |
| Second line, table head | 12.5 to 13 px | Figtree 450 to 600 |
| Wordmark | 19 px, spaced 0.09 em | Figtree 800 |

Times and counts in tables use Figtree's tabular figures. Besley's tabular zero is drawn too thin at these weights, so its figures stay proportional. Text inside the artwork is turned into outlines, so the pictures need no font file.

## Accessibility results

From the last full run of `check.mjs opus-5-6 education` on the final files (`a11y.json`):

- **0 axe violations** on the nine pages at 1440 px and the dashboard at 390 px (WCAG 2.0 to 2.2, A and AA).
- **53 contrast pairs measured, 0 failing.** The lowest text pair is 5.3:1 (`--danger` on `--danger-bg`), the lowest edge 4.0:1 (`--line-control` on `--surface-2`). No sideways scroll, no remote or failed request, no broken link.
- **284 undecided**, all of one kind, colour contrast: schedules 67, apps 46, dashboard 44 and 35 at 390 px, reports 32, screens 31, playlists 18, sign-in 9, media 2. Axe does not measure text that stands over a drawing, a picture or a layered background.

The undecided ones were looked at by eye and then measured. Each page was photographed twice, once with its text invisible, and each piece of text was compared with the pixels really behind it: 1,381 pieces, with the help text on sign-in and the phone menu open. **None is below 4.5:1.** The lowest is 5.1:1, the "50 m" of the map's scale. Text inside the previews of posters was not measured, because it belongs to the customer's content.

The tool knows only the portal's token names, so the new ones were calculated apart: text on the sign 11.2:1, its second line 7.6:1 and 5.8:1 on hover, white on the nine plates 5.6:1 to 8.3:1, second line on the sky 6.5:1, red on the sky 5.3:1.

Also checked:

- **Width and size.** At 26 widths from 320 to 2560 px no page scrolls sideways, and every link, button and field is at least 24 by 24 px. From 320 to 1920 px, in steps of 30 px, no text runs over other text or a control and none is cut off.
- **Status is never colour alone.** Each state has its own word and icon. In the street it is a shape as well (lit, half lit, dark with a pin, dashed), and the same count stands in words under the building. The drawing itself is hidden from screen readers.
- **Order and names.** The accessibility tree of all nine pages was read from top to bottom. That found a skipped heading level, empty column names and "13 11 waiting"; it now says "13 screens, 11 waiting".
- **Keyboard.** Tab was walked on sign-in, dashboard and schedules: skip link, sign, page buttons, then content in reading order, with a visible ring at every stop.
- **Forced colours**, switched on in Chromium: buttons, current page, pressed filter, events, plates and status shapes stay visible (last block of `portal.css`).

**Could not be verified:** a real screen reader (Safari with VoiceOver may drop the word "list" where bullets are hidden), Safari and Firefox, a real phone, voice control, high contrast on a real Windows computer, and the keyboard path through menus and dialogs, which are not built here. Whether people read a half-lit window correctly without the key needs a test with users.

## Tokens only

A theme alone (new values for the existing names, plus two font files) gives violet ink on white instead of grey, a violet main button, tighter corners, Besley titles and Figtree text. It takes about **1 to 2 days** including the contrast tests. It is fresher than today and suits a university, but it would suit any other violet brand as well. Without the street, the plates and the timetable the idea is gone.

The style sheet takes every colour from a token. The building drawings, the map, the library's brick wall and the sign-in scene are artwork and carry their own colours. Everything that shows a state (lit, half lit, pin, dashed) uses tokens, so a theme changes the state in the drawing together with its word.

## Structural changes

"What it needs" comes from the contracts in `packages/contracts` and the portal's code; the days are a rough guess for one person, with tests. A **building** here is a screen tag, "C4 Library", and the two campuses are sites. Counts for each building therefore need no new API.

| Change | Why | Rough cost | What it needs |
|---|---|---|---|
| **Frame:** sidebar as a wayfinding sign, page head as sky that ends at the lawn | One place on every page; the head holds the picture, the sheet holds the work | M, 3 days | Portal shell and page header |
| **Buildings:** a code, a drawing and a colour for a screen tag | Codes are how a campus names places. Today a tag has a name and one of eight colours | M, 3 to 4 days | API: two new fields on a tag and a place to set them. Without it: the first word of the tag is the code, and every building gets a plain drawing |
| **Dashboard:** street of buildings, one window for each screen | Shows where to go, not only how many | L, 7 to 10 days | Portal only: the dashboard already loads every screen with its tags and status. The drawings are a fixed set, about 12 elevations, from which the customer picks (4 to 6 of the days). Needs a rule for more than about 12 buildings, and for a building with more screens than windows |
| **Dashboard:** the four counters are also the key to the windows | One legend less | S, 1 day | Portal only |
| **Dashboard:** "On campus today", events by building with the time now | "What is on in the Library at 3 pm?" is the daily question | M, 3 to 4 days | The schedule list has only the number of events: one call for each schedule, or a new field |
| **Dashboard:** changes waiting listed by content, not by screen | "What will change?" comes before "where?" | S, 1 day | Portal only: regroup the push plan |
| **Name of the person** beside a file, a playlist and a waiting change | Many people supply content, so it must be clear who changed it | M, 2 to 3 days | API: add it from the audit record |
| **Media:** pictures at their true proportions, portrait ones with their facts beside them | 34 of the 96 screens here stand upright, so many files are portrait | S, 2 days | Portal only |
| **Apps:** one campus map open, with both routes, the lift closure and the visitor's phone | Wayfinding is a strong feature hidden behind a link | M, 4 days | Portal: draw a published map small. The map picture is the customer's own |
| **Playlists:** the open one as a row of signs on a scale of seconds, small strips in the list | Shows what gets too much time | M, 3 to 4 days | One more call for the open playlist. The list has only the first four media, so the strips need a new field |
| **Playlists:** "Plays on 15 screens", through schedules and layouts too | Today's Screens column counts direct assignments only, so a playlist inside a schedule shows too few | M, 2 days | API: a new count |
| **Layouts:** the open one drawn on the wall where it hangs, once for each screen shape | A layout has no size of its own; this shows what per cent means | S, 2 days | Portal only: the list already has every zone and its playlist. The brick is artwork; the product would show a plain wall |
| **Schedules:** the open one as a week, with "Checked from the top" beside it | Explains which event wins when two overlap | M, 3 days | One more call for the open schedule |
| **Schedules:** a small week in every row | "5 events" says little | S, 1 to 2 days | The same new field as "On campus today" |
| **Screens:** the building strip as a filter | Buildings are how the work is divided | M, 3 days | Portal only when a building is a tag |
| **Screens:** tiles at true proportions, those that need attention first | The problem is on the first page of 7 | S, 2 days | Portal only |
| **Reports:** the seven items with the most time, drawn as signs whose posts are as long as the hours | One answer before the detail | M, 2 to 3 days | One more call, grouped by item |
| **Sign-in:** the morning campus behind the sign | First impression | S, 1 to 2 days | Fixed artwork, because the product does not know the organisation before sign-in |
| **Phone:** three short streets, problems first, the day as a list, a menu bar | Somebody who walks to a dark screen holds a phone | M, 2 to 3 days | Portal shell and dashboard |

Together about 47 to 58 days, after the design is settled. The frame, the buildings, the street and its key carry most of the effect: about 14 to 18 days.

## Review rounds

**Round 1, every page at 1440 px.**
- Dashboard: the line for "now" ran behind the events, names of buildings collided, and the hills ended in a hard edge on wide windows. Line moved to the front and labelled, names given room, hills made fluid.
- Sign-in: the sign floated in the air, the people looked like pins, the tree was a heavy lump. The sign now stands in grass, people have limbs and shadows, and the crown is made of leaves with light on them.
- Media: a long error ran out of its tile, a badge covered a name, a file name was cut. Text wraps, and the badge sits in a free corner.
- Apps: the route crossed the label "Main lawn", and one plate was hidden behind another. Labels moved.
- Playlists and schedules: the green line ran through words. Heights corrected; the event that is on now is filled instead of crossed by a line.
- Layouts: a ticker was cut in the middle of a word, and the page was 60 px too wide at 1280. Screens now share the width by their proportions.
- Artwork: posters named a building and hung in another one, and two lines were too close to real slogans. Rewritten, and each poster hangs only where it belongs.

**Round 2, details at double size, compared with the product's facts.**
- Untrue: a playlist's reach was typed by hand. Every count is now added up from one list of 96 screens, and a check compares the pages before they are written.
- Unclear: "Breakfa…" and "Find your roo…" in the timetable. Bars show whole words.
- Imprecise: the sign-in text suggested that TINNOX checks the password. It now says that this happens at the organisation's identity provider.
- Reports: "Last 7 days" ended yesterday, but the product's period ends today. Dates and hours calculated again.
- Untidy: a default playlist stood on an hour line, a smudge lay under an event, a file name took three lines. Corrected.
- Screens: the site was missing, and a heading level was skipped. Site, canvas and tag now stand on one line.

**Round 3, other windows, keyboard, contrast, screen reader order.**
- At 1920 px the week cut its posters in half: the timetable now grows, so posters are whole.
- In a low window the person's name covered the last links on the sign: the sign now scrolls by itself.
- Between 1100 and 1200 px three pages were up to 97 px too wide: the sidebar folds earlier.
- With the help text open, the sign-in scene stretched and the grass covered words: the scene stays still and the grass stays at the end of the page.
- Edges of the events were too pale (under 2:1 on white, now 4.4:1).
- With forced colours, buttons lost their edges and the search field its ring: a last block in the style sheet gives them back.

**Round 4, the finished pages once more, every 30 px of width.**
- Missing: Screens had no "Send emergency message", which the product shows there. Added.
- Between 980 and 1250 px the timetable on the dashboard cut the names of short events. Below 1380 px the lists now stand above it, so it gets the whole width.
- Below 840 px names in the week were cut. The days now keep their width and the week scrolls inside its own box.
- A long file name ran into the sentence under the playlist, two building names touched, and the subtitle of Screens ran into the drawing. All corrected.
