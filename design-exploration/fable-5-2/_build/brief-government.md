# Government: starting direction ("The public register")

A starting point from the lane, to research and challenge. The sector's `DESIGN.md` records what
was kept and why.

## Buyer

An ICT manager, a communications lead and an emergency management officer at a council or an
agency, with procurement scoring the answer. They ask: who did what and when, who is allowed to,
can a warning take over every screen at once and can I show afterwards that it did, can every
member of staff use it whatever their eyesight or device. The feeling to earn: sober, plain,
accountable. Nothing decorative, nothing that looks like a vendor's marketing.

Do not imitate any government's branding or design system: no crest, no coat of arms, not the
black bar with a coloured line, not the yellow focus highlight, not their typefaces.

## Idea

The portal reads like a well-kept official record. A plain masthead says whose system this is
and who is signed in with which role. Navigation is words, not pictures. Tables are ruled like a
register. Every figure says when it was true and in which time zone; every change names a person
and their role; a refusal is shown as plainly as a success. Emergency messaging is in plain view,
with the record of the last message: who sent it, to which screens, when it ended, how many
players reported showing it. Black and white first: colour is for links and for status, and a
status always has a shape and words as well.

Secure here means: nothing hidden, nothing overstated. "Last report 2 hours ago" is said as
plainly as "In sync".

## The world (finish and keep consistent on all nine pages)

- Tarrowmere Regional Council. All sites in Australia/Sydney.
- Demo moment: Wed 13 Jan 2027, 10:15 am AEDT. Signed in: Helen Marsh, Admin.
- Sites and screens (38, licences 38 of 50): Civic Centre 9, Customer Service Centre 4, Central
  Library 6, Northside Library 3, Aquatic and Leisure Centre 6, Works Depot 4, Visitor
  Information Centre 3, Eastbank Community Hall 3.
- Status, as each player last reported: in sync 31, standing by 2, updating 1, nothing pushed 1,
  not reporting 1, error 1, not paired 1. Counters: In sync 33, Updating or waiting 2, Needs
  attention 2, Not paired 1.
- People: 20. Owners 2 (Graham Liddell, Susan Trevally), Admins 3 (Helen Marsh, Daniel Okoye,
  Anh Pham), Editors 9, Viewers 6.
- Emergency messages: none showing now. The last one: severity Warning, heading "Extreme heat
  today", text "Libraries and the Aquatic and Leisure Centre are open as cool spaces until 8 pm.",
  all screens, sent by Helen Marsh on Sat 9 Jan 2027 at 11:20 am AEDT, ended 8:00 pm; 36 of 38
  players reported showing it, and the two that did not are named.
- Changes waiting: 3 screens. E-mail alerts: 4 addresses are told when a screen stops reporting.
- Recent activity comes from the audit log and includes results other than Succeeded: one
  Refused (a role refusal or a pairing code) and one Failed sign-in are believable.
- Screens: "Civic Centre, foyer", "Council Chamber, public gallery", "Central Library, entry",
  "Aquatic Centre, pool deck timetable" (portrait), "Works Depot, lunchroom". Tags: Public area,
  Staff area, Library, Leisure, Depot.
- Content: council notices a resident would recognise: rates instalment due, library opening
  hours, waste collection changes, council meeting tonight, pool timetable, "Have your say" on a
  draft plan, road works, heat and bushfire season advice, community hall bookings.
- Artwork: plain public-notice slides for an invented council (one calm colour pair, large type,
  no emblem). Landscape and portrait.

## Skeleton

- Masthead across the top, about 56 px, navy: the wordmark, the organisation's name, and at the
  right the signed-in person with their role and "Sign out".
- Side navigation: white, text only, 16 px, 44 px rows; the current page is bold with a thick
  navy bar at its left. Same sections, same order, Media's sub-items indented.
- Page header: a large H1, then one plain lead sentence (the count line), then a record line
  ("As each player last reported, 13 Jan 2027, 10:15 am AEDT"). Actions at the right: "Push to
  screens" filled navy with the count; "Send emergency message" outlined in the danger colour.
- Tables: a 2 px ink rule above the header row, 1 px rules between rows, no zebra, no cards, no
  rounded corners. Links always underlined. Times written in full with the zone where the time
  is a record.
- Status: a shape and words (filled circle with a tick, half circle, arrows, triangle, octagon,
  dashed circle, dash, hollow circle), the colour only as a third signal.
- Buttons: rectangular, 44 px; primary filled navy; secondary white with a 2 px navy border.
  Focus: a thick dark double ring (dark, then white), never by colour change alone.
- Dashboard as a register of sections, each under a 2 px rule: screen status (four figures in
  one ruled row); changes waiting to be pushed (a table: screen, what changed, by whom, when,
  and the sentence that nothing changes on a screen until someone presses Push to screens)
  beside emergency messages (none showing, and the record of the last one); needs attention;
  recent activity as an audit table (time, action, result, person and role, object); people and
  roles with the alert addresses.
- List pages: full-width ruled tables; filters as plain labelled controls; the selected item
  (a layout's zones, a schedule's week, a playlist's sequence) drawn as a record beside or under
  the table with its facts as a definition list.
- Sign-in: the masthead and one left-aligned column: heading, the sentence about the identity
  provider and the one-time code, the button, "Trouble signing in?", and a short ruled note that
  every sign-in attempt is recorded in the organisation's audit log.
- 390 px dashboard: the four figures as a ruled 2 x 2, then each section as stacked records
  (label above value), never a squeezed table.

## Palette and type to start from

White page; band fill `#f1f3f5`; control fill `#e3e7eb`; ink `#0b1620`, secondary `#3f4b57`;
navy `#10325c` for filled controls, masthead near `#10243e`; links `#0a4a9c`; focus in ink;
status green `#0d5c2e`, amber `#7a4300`, red `#a3180f`. Atkinson Hyperlegible Next, 16 px base,
headings at 700 (H1 about 32 px); Atkinson Hyperlegible Mono for times, sizes and IDs. Its
unambiguous letters and slashed zero are the point: say so in `DESIGN.md`, and make no claim of
certification.

## Directions to sketch (three at least)

- A. The public register (above).
- B. Service console: a navy sidebar application with cards. Likely critique: a recoloured
  commercial product, indistinct from the corporate sector.
- C. Plain form: no masthead, black and white, modelled on public-sector form pages. Likely
  critique: drifts into imitating a government design system, and too bare to show status at a
  glance.
