# Education: starting direction ("The campus noticeboard")

A starting point from the lane, to research and challenge. The sector's `DESIGN.md` records what
was kept and why.

## Buyer

Marketing and communications with the campus IT or audio-visual team, at a university or a TAFE.
Dozens of people in faculties, the library and the student guild each put up a notice a few
times a term and forget the tool in between. They ask: can an occasional user get a notice onto
the right building's screens without training, what is on where today, can visitors find a room,
can security reach every screen in an emergency. The feeling to earn: campus-minded and
welcoming, but credible to an IT director. Never childish: no mascots, no confetti, no emoji,
no candy gradients.

## Idea

The portal is organised the way a campus is: by building, and by what is on today. Sandstone
paper, eucalypt green, a slab serif for headings as on a campus sign, cards that carry the
posters themselves. The dashboard opens on today's schedule events laid along the day, then the
buildings, then the wayfinding closures. Plain guidance sits where an occasional user needs it
("Nothing changes on a screen until you press Push to screens").

Credible comes from the same honesty as elsewhere: status words exactly, last report times,
who changed what. Welcoming comes from warmth of colour and type, generous targets and pictures
of the content, not from jokes.

## The world (finish and keep consistent on all nine pages)

- Wrenfield University. Sites are campuses: City campus and Riverbend campus (Australia/Melbourne).
  Buildings are screen tags: Library, Student Hub, Science, Engineering, Health Sciences, Arts
  and Law, Business School, Sports Centre, Halls of Residence, Chancellery, Main Hall, Riverbend
  Learning Centre.
- Demo moment: Mon 22 Feb 2027 (orientation week), 8:50 am AEDT. Signed in: Ravi Menon, Admin.
- 86 screens, licences 86 of 100. Status, as each player last reported: in sync 74, standing by
  5, updating 2, waiting for player 1, not reporting 2, not paired 2. Counters: In sync 79,
  Updating or waiting 3, Needs attention 2, Not paired 2.
- People: 46. Owners 2, Admins 4, Editors 31, Viewers 9.
- Schedules hold weekly events only. Believable ones: "Orientation week, City campus" (default
  playlist "Welcome to Wrenfield"; Mon to Fri 08:00 to 10:00 "Find your way"; Mon, Wed 12:00 to
  14:00 "Clubs and societies"; Mon to Thu 17:00 to 20:00 "Tonight on campus"), "Library, term
  hours", "Sports Centre, daily". "Today" on the dashboard shows Monday's events from them.
- Wayfinding: maps visitors open on their phone from a printed code, and on a touch screen.
  Closures today: a lift (Library, level 2), stairs (Science, east stair), a path (Lawn walk
  between Student Hub and Main Hall).
- Emergency messages: none showing.
- Content: orientation welcome, clubs and societies fair, library late hours, shuttle bus
  timetable, careers expo, guild election, exam timetable released, lost on campus (scan for
  the map), sports centre classes, a public lecture.
- Artwork: posters a university really shows, in one invented house style (two or three colours,
  one headline face from the system fonts), landscape and portrait. A drawn QR code is fine. No
  photo of a person.

## Skeleton

- Light sidebar, about 248 px, a shade deeper than the page. Wordmark, then the organisation.
  Navigation rows about 44 px with icons in small rounded tiles; the current page is a deep
  green pill with white text.
- Page header on the page itself: the H1 in the slab serif; at the right the signed-in person,
  "Send emergency message" (quiet), and "Push to screens" as a rounded green button with the
  count.
- Dashboard: a deep green panel "Today on campus" with the date, the four counters and a day
  line (08:00 to 20:00) on which today's weekly events sit as blocks by schedule; then a grid of
  building cards (name, screens, a status line in words, a poster of the assigned content marked
  "Assigned"); beside it changes waiting, wayfinding closures and needs attention; then recent
  activity with people's initials; and a four-step strip "How publishing works" (add media, put
  it in a playlist, assign it to screens, push to screens) for occasional users.
- List pages: tiles first. Media as a poster grid (list toggle shown); Playlists as cards with a
  strip of their items; Layouts as cards with their zones drawn; Schedules with the week as a
  timetable beside the list; Screens grouped by building with the assigned poster and the status
  in words; Apps with the Wayfinding entry as the large card (a drawn campus map with a route
  and the closures) above the built-in apps. Keep the real columns as the facts on each card or
  in a table view.
- Sign-in: split. A drawn campus scene (buildings, trees, screens on walls) in the palette; a
  warm card with the heading, the sentence about the identity provider, the button and "Trouble
  signing in?".
- 390 px dashboard: the green panel first with counters 2 x 2 and today's events as a list by
  time; buildings as a two-column grid of small cards; then the lists.

## Palette and type to start from

Sandstone `#f6f1e6`, surface `#fffdf8`, inset `#f3ecdf`, control fill `#e9e0cf`; ink `#1d2a26`,
secondary `#55615b`; eucalypt green about `#1f5a45` for filled controls and the today panel,
links in the same green, darker on hover; a marigold `#e8a33d` highlight for events (never as
text on light); status green a clear step brighter than the brand green, amber, red. Besley for
headings and big numerals, Figtree for the interface at 15 px. Radius 12 to 16 px.

## Directions to sketch (three at least)

- A. The campus noticeboard (above).
- B. Collegiate formal: deep maroon or navy, serif throughout, ornament. Likely critique: stuffy,
  and close to imitating a real university's brand.
- C. Student app: bright gradients, pills everywhere, playful. Likely critique: childish, and it
  undermines the trust an IT director needs.
