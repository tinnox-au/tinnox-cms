# Education: the campus noticeboard

Lane `fable-5-2`, sector `education`. The invented customer is Wrenfield University: two campuses,
12 buildings, 86 screens, 46 people. The demo moment is Monday 22 February 2027 (orientation
week), 8:50 am AEDT, signed in as Ravi Menon, Admin. The name was checked by web search and
matched no organisation.

The nine pages are plain HTML and CSS. They open from `file://` and need no build step.
`_build/education.mjs` only assembles them, so the shell and the one set of invented data are the
same on every page, and writes the posters in `art/`
(`node design-exploration/fable-5-2/_build/education.mjs`). No page carries a script.

## Idea in three sentences

The portal is organised the way a campus is, by building and by what is on today, so the dashboard opens on Monday’s weekly events laid along the day, then the buildings with the poster assigned to most of their screens, then the wayfinding closures and the screens that need a look. Sandstone paper, one eucalypt-green panel, a slab serif for headings and the university’s own posters as the pictures make it warm and plainly a campus tool, while the status words, the last-report times and the named changes stay exactly as honest as they are in the product. Plain guidance sits where an occasional user needs it: nothing changes on a screen until you press Push to screens, and four numbered steps say how publishing works.

## Sector research

What buyers and their staff expect, from pages I opened or whose search summaries I read. Every
link below answered when I requested it on 25 December 2026.

- **Many hands, one owner.** Universities run campus screens as a central service with many
  content managers in departments, the library and student groups. Texas A&M makes each
  designated content manager responsible for their own area and limits how long an item runs
  ([policies](https://marcomm.tamu.edu/digital-signage/policies/),
  [processes](https://marcomm.tamu.edu/digital-signage/processes/)). The University of Victoria
  trains new content managers before they start
  ([training](https://www.uvic.ca/digitalsignage/current-users/training/index.php)). Glasgow's
  central team offers training and set-up to local owners
  ([policy](https://www.gla.ac.uk/myglasgow/it/digitalsignage/policy/)). Colorado asks units to
  remove a person's access when they change role
  ([FAQ](https://www.colorado.edu/service/digital-signage/node/5)).
- **Posters queue for a place.** Adelaide's student hub screens take submissions through a form,
  need working days before an image appears, and show it for a limited time
  ([digital signage](https://www.adelaide.edu.au/student-hubs/digital-signage),
  [terms](https://www.adelaide.edu.au/student-hubs/digital-signage/terms-and-conditions)). The
  unit of work on a campus is the poster: an event, a deadline, an opening time.
- **Screens must carry an emergency message.** Texas A&M's screens are interrupted by emergency
  information and then return to their loop (policies, above). UBC's programme expects every
  sign to take emergency information ([programme](https://digitalsignage.ubc.ca/?p=465)).
  Charles Darwin University's emergency information goes out by SMS, e-mail and an app
  ([emergency information](https://www.cdu.edu.au/emergency/emergency-information)): on a
  campus, screens are one channel among several.
- **Finding the way, for everyone.** ADCET asks whether campus maps show accessible entrances,
  lifts and routes
  ([accessible campus](https://www.adcet.edu.au/disability-practitioner/your-role/accessible-campus)).
  Curtin's map can show wheelchair-accessible routes
  ([Curtin](https://www.curtin.edu.au/news/oasis-news/how-to-find-accessible-routes-on-campus/)),
  RMIT publishes mobility maps
  ([RMIT](https://www.rmit.edu.au/about/our-values/sustainability/sustainable-buildings/accessibility-on-campus))
  and UniSA access maps for each campus
  ([UniSA](https://www.unisa.edu.au/visit/disability-hub/facilities-and-access)). A lift that is
  out of service is news on a campus.
- **What tenders ask.** TINNOX's own reading of three tenders (internal,
  `TINNOX_Bid_Requirements_Report.md`, not in this repository) includes a TAFE and a university.
  They ask for roles (TR-06), an emergency override (TR-19), brand consistency (TR-12),
  wayfinding with accessible routes and temporary closures (TR-52, TR-53) and WCAG 2.1 AA (TR-98).
- **Plain words.** The Australian Government Style Manual's plain language guide (short
  sentences, active voice, headings that signpost) is the model for the guidance text
  ([quick guide](https://www.stylemanual.gov.au/style-manual-resources/quick-guides/quick-guide-plain-language)).

What I took from it:

1. Organise by **building** (a screen tag) and by **today**, because that is how a campus asks
   its questions: what is on in the Library, what is on at noon.
2. Make the **poster** the picture everywhere: media grid, building cards, playlist cards, layout
   zones, screen previews. Always labelled as assigned content, never as what a panel shows.
3. Put **wayfinding closures** on the dashboard and on the map. They are the campus version of
   "needs attention".
4. Write for the **occasional user**: one sentence about pushing where changes wait, four steps
   on the dashboard, a pointer to them in the sidebar on every page, and the roles in view.
5. Stay **credible to an IT director**: exact status words with a shape and a time, a table where
   a table is right (screens, apps, the playback report), no mascots, no gradients, no jokes.

## Directions considered

Three rough dashboards were sketched before building. The pictures are in `directions/`.

| Direction | What it was | Critique |
|---|---|---|
| **A. Campus noticeboard** (`directions/a-campus-noticeboard.png`) | Sandstone page, light sidebar with a green pill, one deep green "Today on campus" panel with counters and a day line, poster tiles by building, a slab serif for headings | Read as a campus at once and stayed calm. Weak points in the sketch: counters and day line competed, names were cut, three side cards did not fit one screen. |
| **B. Collegiate formal** (`directions/b-collegiate-formal.png`) | Parchment, maroon and gold, serif throughout, small capitals, double rules, centred headings, tables only | Reads as a degree certificate. Maroon and gold with heraldic rules comes close to imitating a real university's brand. Small capitals and centred headings slow scanning, and nothing in it says building or today. Stuffy, not welcoming. |
| **C. Student app** (`directions/c-student-app.png`) | White and pink, gradient panel and buttons, pills everywhere, a chunky rounded display face | Friendly in the wrong way: candy gradients and sticker-like status pills look childish and undermine the trust an IT director needs. White text fails contrast at the orange end of the gradient, and the gradients fight the posters, which are the real content. |

**A won**, because it is the only one that is organised by the buyer's own nouns and still looks
like a tool. From B it kept one thing: a ruled table where a table is right. From C it kept
generous targets and the idea of a panel that greets the day, in one flat colour.

What changed from the lane's starting direction while building:

- The four counters went **inside** the today panel beside the day line, not in a row of cards.
- "Changes waiting" became a **strip** under the panel that carries the push sentence, so the
  buildings and two side cards fit the first screen.
- A building card shows one line in words ("1 not reporting of 8"), not a list.
- The Screens page is a **table grouped by building**, not tiles: with 86 screens the status
  words and last-report times must line up to be read. Each row still carries its poster, drawn
  in the shape of its canvas.
- The posters use their own palette (plum, coral, wattle, cream), not the interface's green, so
  content and interface never blur.
- The shell turns into a top bar under 1100 px, not 900 px, so a tablet gets the full width.

## Palette

All colour in `styles.css` comes from `tokens.css`. The names are the portal's wherever one fits.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f6f1e6` | Page ground, sandstone |
| `--surface` | `#fffdf8` | Cards, fields, the sign-in card |
| `--surface-2` | `#f3ecdf` | Inset fills, hovered rows, group headers, today's column |
| `--surface-3` | `#e9e0cf` | Control fill: segmented track, count pills, poster backing |
| `--side-bg` (new) | `#efe8d9` | The sidebar and the top bar, a shade deeper than the page |
| `--ink` | `#1d2a26` | Text, the pressed chip, the strip's button |
| `--ink-2` | `#55615b` | Secondary text; 4.93:1 on `--surface-3`, its lowest pair |
| `--ink-3` | `#8a9089` | Disabled text only |
| `--line`, `--line-strong` | ink at 10% and 20% | Hairlines between rows; dividers that must show |
| `--line-control` | `#7c7566` | Field borders; 3.89:1 on `--surface-2`, its lowest pair |
| `--accent`, `--accent-hover`, `--on-accent` | `#1f5a45`, `#174636`, `#ffffff` | Eucalypt green: filled buttons, the current page, meter fills |
| `--link`, `--link-hover` | `#1b5a44`, `#123d2e` | Links, always underlined or with an arrow |
| `--nav-icon`, `--focus` | `#1f5a45` | Sidebar icons; the 2 px focus outline |
| `--today`, `--today-2` (new) | `#1b4a3b`, `#235847` | The "Today on campus" panel and its tracks; the sign-in scene |
| `--on-today`, `--on-today-2`, `--today-line` (new) | `#f8f1df`, `#bcd0c2`, cream at 16% | Text and rules on the panel |
| `--sun`, `--sun-bg`, `--on-sun` (new) | `#f0b041`, `#fbe9c4`, `#1d2a26` | Marigold: the "now" line, events on now, the changes strip. Never text on a light ground |
| `--ok`, `--ok-bg` | `#17703a`, `#e3f0e2` | In sync, Ready. A step brighter than the green of the interface, and always with a tick |
| `--warn`, `--warn-bg` | `#8a4b00`, `#f9ead0` | Not reporting, Waiting for player, Processing, Changes waiting, closures |
| `--danger`, `--danger-bg` | `#b3261e`, `#fbe5df` | Error, Failed, the emergency button's text |
| `--info` (new) | `#1f5fa8` | Updating, which the portal shows in its blue |
| `--neutral-bg` | `#ebe3d3` | Meter tracks |
| `--ev-1` to `--ev-4`, each with `-bg` (new) | green, amber, clay, violet tints | Event blocks of the week timetable, avatars |
| `--tag-*` | eight dots | Tag chips, as the portal's set, tuned to the warm ground |
| `--r-md`, `--r-lg`, `--r-xl` (new) | 12, 16, 22 px | Controls; cards; the today panel and the sign-in card |
| `--shadow-1` | 1 px warm shadow and a 5% ring | Cards sit on the sandstone; nothing floats |

New tokens, 19 in all: `--side-bg`, `--today`, `--today-2`, `--today-line`, `--on-today`,
`--on-today-2`, `--sun`, `--sun-bg`, `--on-sun`, `--info`, `--ev-1`, `--ev-1-bg`, `--ev-2`,
`--ev-2-bg`, `--ev-3`, `--ev-3-bg`, `--ev-4`, `--ev-4-bg`, `--r-xl`. Every portal token is
defined; some are defined for parity and not used by these nine pages (motion, stacking, the
space scale, `--glass`, `--scrim`, `--focus-ring`).

The posters in `art/` are the customer's content and carry literal colours: plum `#3b1d3a`, coral
`#e2583a`, wattle `#f2b441`, cream `#fbf3e0`, sage `#b9cdb6`. They are drawn by us, share one arch
motif and one headline face, and copy no real university.

## Type

- **Besley** (variable, SIL OFL 1.1) for the page title (30/36 at 600), card and section titles
  (19/26), building and playlist names, and the big numerals (38/40 at 500). A Clarendon-style
  slab, the voice of a campus sign: warm and institutional at once.
- **Figtree** (variable, SIL OFL 1.1) for the interface: 15/22 body, 14.5 and 13 px for rows and
  captions, 12.5 px at 700 for table headers. Tabular figures in counts, times and reports.
- Both come from `@fontsource-variable` packages; the `.woff2` files (Latin and Latin Extended)
  and both licence files are in `fonts/`. No font is fetched at run time.
- The posters use system faces (Avenir Next, Georgia) because an image cannot load a web font;
  on another system they fall back to Segoe UI or Arial.
- Sentence case throughout, "screen" for the object, dates as "19 Feb 2027", the 12 hour clock
  with am and pm, AEDT named where the time zone matters.

## Accessibility results

From `node design-exploration/tools/check.mjs fable-5-2 education`, last full run on the final
files (`a11y.json`):

- axe, WCAG 2.0 to 2.2 A and AA, on the nine pages at 1440 x 900 and the dashboard at 390 px:
  **0 violations, 0 undecided**, 400 rule passes over the ten captures.
- Token contrast: **53 pairs measured, 0 failing, 0 unmeasured.** The lowest text pair is
  `--ink-2` on `--surface-3` at 4.93:1; the lowest boundary pair is `--line-control` on
  `--surface-2` at 3.89:1.
- No sideways scroll, no remote request, no failed request, no broken link.

Checked by me beyond the tool:

- No sideways scroll on any of the nine pages at 390, 768, 1024, 1280 and 1920 px.
- Focus: a 2 px outline with a 2 px gap on every control, marigold inside the green panel. I
  looked at it on six kinds of control (sidebar link, counter, filled button, card link,
  segmented option, a row of the day line).
- Targets: every link and button measures at least 24 by 24 px, except the two screen names in
  "Needs attention", whose text box is 17 px tall and whose pointer area is extended to 24 px.
- Status is never colour alone: each status has a shape, the words and then the colour. The day
  line says "on now" in hidden text as well as in marigold; the phone list says it in a pill.
- Structure: one `main`, labelled `nav` (and the sign-in panel as the banner), a skip link, one
  `h1`, headings in order, real tables with `scope` and captions. The Screens page is one table
  per building under an `h2`.
- The map on the Apps page is one picture with a text alternative that says what it shows; its
  names are HTML over the picture, each on its own ground, so their contrast is measured.

Not verified:

- No listening pass with a screen reader, and the tab order was not walked on every page.
- 200% zoom, text-spacing overrides and forced-colours mode were not tried.
- The posters are pictures with words in them. On the dashboard each has a text alternative
  naming the assigned content; elsewhere the name stands beside the picture and the alternative
  is empty. The posters' own contrast is the customer's content and was not measured.
- The pages were seen only in the tool's Chromium on macOS.
- `http://localhost:5173/styleguide` did not answer, so the portal's components were studied
  from the reference captures and the design system document.

## Tokens only

What a theme alone would give the portal, with no component or page touched:

- The sandstone page, warm white cards, the deeper sidebar ground (if the sidebar read a token of
  its own), eucalypt green for filled controls, links and focus, the warm status and tag colours.
- Besley for `--font-head` and Figtree for `--font-body`: page and card titles and the big
  dashboard numerals would change voice at once.
- Radii of 12 and 16 px instead of pills and 20 px; the soft card shadow.

That gets perhaps a third of the feeling. A themed portal would still open on four counter cards
and lists, show grey placeholders where this design shows posters, and say nothing of buildings,
today or closures.

## Structural changes

| Change | Why | Rough cost |
|---|---|---|
| "Today on campus" panel: the four counters and a day line (6 am to 10 pm) of today's weekly events, by schedule in use, with a "now" line | The campus question is what is on today. A new arrangement of schedule events | M, 3 to 4 days |
| Buildings grid: per building tag, the screen count, the status exceptions in words, and the content assigned to most of its screens as a poster | Status counts by building tag; the poster makes a building recognisable | M, 3 days |
| Changes waiting as a strip with the push sentence and "Review and push" | Guidance where an occasional user needs it; frees the first screen | S, half a day |
| Wayfinding closures card on the dashboard | A closed lift is the campus's "needs attention" | S, 1 day |
| People and alerts card: people by role, the number of alert addresses | Many occasional users; who can do what stays in view | S, 1 day |
| "How publishing works" strip and a pointer to it in the sidebar | People who post a notice twice a term | S, 1 day |
| Sidebar: icons in tiles, the current page as a filled pill, the organisation at the top of the sidebar | Larger, friendlier targets; the header is left for the page's actions | S, 1 day |
| Status as a shape, words and colour everywhere (one icon per status word) | Never colour alone; reads at a glance in a long table | S, 1 day |
| Media: the poster grid first, cards with kind, details, tag and status | The poster is the unit of work | S, 1 day |
| Apps: the Wayfinding entry as a wide card with a small campus map, a route and the closures | Wayfinding is half of what a campus buys | M, 3 to 5 days (S if the map is a fixed drawing) |
| Playlists: the open playlist as a band with its sequence; cards with two posters and a count | The page shows what a playlist is before anyone opens one | M, 2 to 3 days |
| Layouts as cards with their zones drawn | A layout is a picture; a table row hides it | M, 2 to 3 days |
| Schedules: the list beside the open schedule's week as a timetable | Universities read timetables. The product plan defers a calendar view | M, 4 to 5 days |
| Screens: one table per building tag with a summary line, "needs attention first", previews in the shape of the canvas | 86 screens need a table; a campus thinks in buildings | M, 3 to 4 days |
| Playback report: a share-of-time bar per item, thumbnails beside names | The same figures, readable at a glance | S, half a day |
| Sign-in: a split page with a drawn campus and a list of what to have ready | Occasional users forget the one-time code | S, 1 day, plus the identity provider's theme |
| Focus as an outline, links that shorten themselves | A focus ring that no shadow or clipped card can hide | S, half a day |

## Review rounds

Each round was a full run of the check tool and a reading of all ten pictures at full size, with
crops at double size where detail mattered.

**Round 1** (first full build)

- Dashboard: the second row of building cards was cut by the fold, names were cut by a count
  pill, the "now" label sat on the axis, closures wrapped to three lines. Changes waiting became
  a strip, the caption line went into the picture's text alternative, the status line became
  "1 not reporting of 8", the "now" label moved under the chart. The first screen now ends at
  875 px with nothing cut.
- Media: the pager was cut by the fold and seven names were clipped by a menu on every card. The
  card was tightened and the menu removed; fifteen posters and the pager end at 893 px.
- Playlists: the second row of cards was cut. The open playlist became a split band (facts left,
  sequence right) and the cards one line of facts; two rows and the pager now fit.
- Layouts: posters were cropped mid-word and a clock overflowed its band. Crops now keep the
  left edge, the narrow zone has a portrait poster, the band clock is one line.
- Schedules: the "now" label covered an event's name. It moved to a key beside the time-zone
  line; the hours were made taller to fill the card.
- Screens: three rows of filters, names and report times wrapping, a portrait preview that was a
  yellow block. Columns got fixed widths, the unit moved into the "Canvas, px" header, and each
  building became its own table under a heading, which also removed the tool's one undecided
  item. Previews are drawn in the shape of the canvas, with a portrait poster and an LED ribbon.
- Reports: the settings band was 180 px tall and the second table was cut through its header.
  The band is one row; the fold falls on a row boundary.
- Apps: the plan's labels were drawn text that the check could not measure (nine undecided
  items). They are HTML over the drawing now, each on its own ground.
- Sign-in: the top of the picture was empty and words could not sit on it without failing the
  check. The wordmark and one line now stand above the picture as the page's banner; the path
  was redrawn.
- Phone: the wordmark was off its line, "All schedules" broke in two, times wrapped. The list of
  today's events puts the time and "On now" at the right.

**Round 2**

- Dashboard: a sliver of the next row showed at the fold; the right column was uneven further
  down. Spacing was corrected and a "People and alerts" card added.
- Screens: "City campus" wrapped to two lines and one name was shortened by an ellipsis. Widths
  were set again and two screens renamed.
- Reports: the download buttons broke the card's padding and the two tables' columns did not
  line up. Both tables now share fixed column widths.
- Focus: the ring was a shadow, so buttons with their own shadow hid it and shortened headings
  clipped it. It is an outline now, and a link carries its own ellipsis.
- Widths between a phone and a laptop scrolled sideways on five pages. Added in-between
  breakpoints; scrolling tables keep their hidden text inside.
- The emergency button's pink fill fought the palette. It is a quiet white button with red text.
- The schedule page used the 24 hour clock while the dashboard used am and pm. Now 12 hour
  everywhere.
- Two content names contained the word "online". Reworded, so the word is nowhere in the
  prototype.
- Text links under 24 px tall were enlarged without moving the layout.

**Round 3** (final reading, with all nine pages side by side at thumbnail size)

- The note under the buildings wrapped to a second line at the fold; shortened to one.
- A layout's band plays a playlist, so bands are named as playlists.
- Building chips on the Screens page are labelled "Building tags", and both pages say that the
  small pictures are assigned content, not pictures of screens.
- An unused new token was removed.

**Lane review** (the lane's coordinator read all ten pictures and this document)

- Schedules: the marigold "now" line ran through an event's name on Monday, and the time under
  a name broke before "am" or "pm". The line now lies behind the event blocks and stops where a
  block begins, with its dot on the time axis; a range is written "8 to 11 am", "12 to 2 pm",
  "5 to 9 pm" and never breaks.
- Dashboard: the day line showed 8 am to 8 pm and cut three events at the panel's edge with no
  sign. It now runs from 6 am to 10 pm, so every event of the day fits with its name readable,
  and its labels sit on their ticks with the day's end marked. Schedule names take two lines,
  and the number of screens is said once in the line above. The phone list tells the same nine
  events with the same times.
- Apps: the Wayfinding plan was a block diagram beside posters with more charm. It is redrawn
  as a small campus map in the hand of the sign-in scene: stone footprints of different shapes,
  a lawn, trees, paths that bend, the route going round the closed Lawn walk, the three closures
  of the dashboard and a key. The names are still text over the picture. It is no real campus.
- Screens: in a group's header the building name now sits on the same baseline as its facts
  (measured), and the two summaries end on the Tags column's right edge.
- The evening event of the open schedule runs to 9 pm, so the dashboard, the schedule and the
  poster agree.

What is still weakest: the Screens page is the plainest of the nine; the campus map is a
fixed drawing, and a real one would have to be made from a published map version; and on the
week timetable "now" is only a dot on the axis while an event is on.
