# Wayfinding: the touch kiosk (design note for phase 4, step 4.1)

Status: **DECIDED**, 23 December 2026: Michael took all eleven points as recommended (section 16). None is open. A lawyer's check of K11 is still owed. The residuals of section 8.14 were decided later the same day (`docs/wayfinding-plan.md` section 14.38). Board card CMS-118. This is step 4.1 of `docs/wayfinding-plan.md` (section 9, phase 4), written from its section 6.9. Steps 4.2 to 4.8 are built from this note. It is a document: no code, migration or test came with it, and nothing in it was tried on a device or in a browser. Written by Fable 5.2 from the plan, the code at `origin/main` `cb8d3716`, the device image's notes and the tender packs on file; read through once for contradictions and finished by Opus 5.6; corrected after an independent review by Opus (the plan's record 14.28). Section 19 says what was read and what was not. The plan's record of this step is its section 14.28.

**Words.** A **session** is one visitor's use of the kiosk, from the first touch to "Done" or the idle reset. The **resting view** is the screen of phase 3: the map, "You are here", the directory and the code. The **band** is the part of the panel where every control sits (section 7). The **touch image** is a device image that is built to take touch (section 13). **Believed** marks a statement about Chromium, the compositor or a panel that nobody has tried; step 4.5 tries it. **Checked** marks a figure a research agent compared with published sources on 23 December 2026, and **to verify** one that nobody has; section 17 lists them all, with what was and was not read.

## 0. Summary

- **One app, three screens.** The Wayfinding app at rest is the phase 3 screen with "Touch to find your way". A touch opens **Find** (a keyboard the page draws, and the directory's groups). A touch on a place opens **Route** (the route on the kiosk's map, its steps, "Avoid steps", and a code that takes this route to the phone). "Done", or 60 seconds without a touch followed by a 20 second warning, clears everything.
- **Nothing of a session leaves the page.** The session lives in the memory of the page and nowhere else. It makes no request, writes to no storage, and is in no heartbeat, play record or log line. One exception, which says nothing of what was looked for: a fault inside a session sends one fixed error entry with its time, so it shows that a session was open then (8.8). One test runs the player with and without a session and requires the same bytes (section 11.4).
- **The page draws every control and takes every touch.** There is no link, text field or file control in the page, so the browser has nothing of its own to offer. Chromium's gestures are closed three times over where that is possible: by a rule of the page, by a flag or policy key of the image, and by the restart when the page is no longer in front.
- **The image is half of the control.** Today's image has nothing about touch, lets the kiosk browser open any `https` address, and changes only by a reflash. So the kiosk needs a touch image, and the page takes touches on a device only when the image says it is one (sections 8 and 13).
- **Sizes are in millimetres.** Every control is at least 15 mm with 3.2 mm between, every word of a session has capitals of at least 7.5 mm, and every control sits in the lowest 400 mm of the panel, so one layout can serve a standing visitor and a seated one (section 7; decided, K7).
- **All eleven points are decided** (section 16): touch only where the map plays alone in its zone (K1); an object of three fields added to manifest version 7 before 0.10.0 is built (K2); one image source, its own track (K4); no other web sites (K5); 60 seconds and a 20 second warning (K6); controls always in the lowest 400 mm (K7); no session in the portal preview (K8); no push warning for an older player (K9). Staff type in the panel's size at first (K3). An unregistered touch kiosk is paired again with a mouse only (K10). Speech is left out of the first version and buyers are told so (K11).

## 1. What the kiosk is for

Confirmed by Michael on 23 December 2026. The directing session asked him: "The kiosk reading for 4.1. Is the session's reading right, with its five assumptions: small sites in English first; TINNOX's Linux player with a touch display; no pan or pinch in the first version; a map-only screen as the normal case; security means a visitor at the panel, not someone opening the enclosure." His words: "Accept both, proceed with the implementation without introducing bugs" ("both" was this question and the release numbers of section 12.2).

**The reading.** TINNOX sells screens to places where strangers get lost: shopping centres, campuses, council buildings, factory yards. A map on a wall that says "You are here" still leaves the visitor to work out the way. The kiosk answers "how do I get there from here" on the spot. A visitor walks up, touches the screen, types or picks a place, and sees the route drawn from where they stand, with its steps and a choice to avoid stairs. They scan a code and take the same route away on their phone.

For the customer it means fewer questions at the information desk and a directory that changes when the map does. Visitors install nothing, and the customer has no visitor data to answer for. Competing signage products sell this (plan section 3.8), so the wayfinding screen is not a finished product without it.

For the visitor it means an answer in under a minute, and nothing remembered about them when they walk away.

**The five assumptions, confirmed.**

1. The first kiosks are at small sites, a foyer or a shopping centre (W1 a), in English only.
2. The kiosk is TINNOX's Linux player with a touch display (W15 a). The browser player with touch is for demonstrations and promises nothing about escapes.
3. The first version fits each level to the screen. The visitor cannot pan or pinch the map.
4. A screen that shows only the map is the normal case. A screen that also plays other content is the exception (section 6).
5. "High security" is about a member of the public at the panel. Someone who opens the enclosure to reach the ports, the card or the power is the enclosure's job, as the image's notes say (`infra/player-image/README.md:739`).

**What "a high security standard" promises.** Michael's words when he agreed the card, 22 December 2026: "let's start 4.1 with high security standard in mind". This note reads them as four promises about a visitor at the panel, and section 8 is built on them:

1. The visitor cannot get out of the app: not to the browser, not to another address, not to the device.
2. The visitor leaves nothing behind: the next person sees nothing of the last one.
3. The visitor cannot break it for everyone else, or only for as long as they stand there.
4. What the visitor looked for never leaves the kiosk.

And it stays a sign: an emergency message still takes the whole screen (DEC-40), and only a push changes what it shows (DEC-33), but for what is closed on its map (DEC-62).

## 2. The smallest kiosk that meets the gate

The gate of phase 4 (plan section 9): "on a kiosk, a person who has never seen it finds a room and takes the route away on their phone; nobody in the pilot gets out of the app; the security review has no open Critical or High finding."

The first build is the least that meets it. Section 15 lists what is left out, by name.

| Part | In the first build |
|---|---|
| Screens | Rest, Find and Route, and one warning over Find or Route. No confirmation screen between a place and its route |
| Finding a place | Typing a name or a room code, or picking a group of the directory and then a place from its list |
| The route | From the kiosk's own place only, on foot, with or without steps. Drawn level by level on the kiosk's map, with its steps as text |
| To the phone | One code on the Route screen: the link's address with the start, the destination and the step-free choice |
| Ending | "Done", the idle reset, an emergency message, a change of content |
| Where it runs | Where the map is the only item its zone plays (section 6; decided, K1) |
| Sizes | One layout, every control in the band (section 7; decided, K7) |
| The device | The Linux player on a touch image (section 13). The browser player takes touch for a demonstration |

## 3. The session, screen by screen

The session is one small state machine with three screens and one warning. Its state is plain data in the page's memory. Section 11 says which module owns it.

### 3.1 The states

| Screen | What is on it | What a touch does | State while it shows |
|---|---|---|---|
| **Rest** | The phase 3 screen: the map turned to the viewer, "You are here", the level's name, the directory paging through itself, the link's code with "Scan for the way on your phone". Where touch is on (section 6.3), also "Touch to find your way" | A touch anywhere inside the map item's own box opens Find. A touch outside that box does nothing | None of a visitor. The directory's page, which is the screen's own |
| **Find** | Above the band: the map at the kiosk's level, as at rest. In the band: the line that shows the typed letters; under it the directory's groups, or a list of places; the keyboard; "Done". The link's code stays above the band where there is room | A key adds its letter. "Delete" removes one. A group lists its places. "All groups" goes back to the groups. "More" and "Previous" page a list. A place opens Route. "Done" goes to Rest | The typed letters (at most 24), the chosen group or none, the list's page, the time of the last touch |
| **Route** | Above the band: the kiosk's map at the level being looked at, with the route drawn, "You are here" and the destination. In the band: the destination's name and level, "About 3 min" and the distance; one button for each level the route crosses; that level's steps as text; "Avoid steps"; "Back"; "Done"; the sentence "Done clears this route from the screen." In a corner of the map (7.6): the route's code with "Scan to take this route with you" | A level button shows that level's map and that level's steps. "More steps" and "Previous steps" page them; "Show the way" stands for "More steps" until a step has shown (`docs/wayfinding-kiosk-closures-design.md` section 6). "Avoid steps" works the route out again with or without steps. "Back" returns to Find with the letters and the list as they were. "Done" goes to Rest | All of Find's, and the destination's reference, the step-free choice, the level looked at, the steps' page. The route, its steps and the code's address are worked out from these and kept only while the screen shows |
| **Still there?** (over Find or Route) | The screen under it, dimmed, and one panel: "Are you still there?", "This screen clears in 20 seconds" with the seconds counting down, and "I am still here" | "I am still here", or a touch anywhere on the map item's box but "Done", closes the warning and leaves the screen as it was; past the 10 minute cap only "I am still here" does (5.2). "Done" stays in view and ends the session. At zero the session ends | The screen's own state, and the time the warning began |

### 3.2 The transitions

| From | Event | To | What changes |
|---|---|---|---|
| Rest | A touch inside the map item's box | Find | A session begins: empty letters, no group, page 1 |
| Find | A key, "Delete", a group, "All groups", "More", "Previous" | Find | Only the letters, the group or the page |
| Find | A place | Route | The route is worked out on foot from the kiosk's place; the level looked at is the kiosk's |
| Route | A level, "More steps", "Previous steps" | Route | Only the level or the page |
| Route | "Avoid steps" | Route | The route is worked out again; the code changes with it; the level looked at goes back to the kiosk's |
| Route | "Back" | Find | The destination, the route and the code are dropped |
| Find or Route | 60 s (the idle time) with no touch | Still there? | Nothing else |
| Find or Route | 10 minutes since the last touch on a control | Still there? | Nothing else (section 5.2) |
| Still there? | "I am still here"; or, before the cap of 5.2 has passed, any touch on the box but "Done" | The screen under it | The idle time starts again; "I am still here" starts the cap again too |
| Still there? | 20 s without one of those | Rest | Everything of the session is dropped |
| Find or Route or Still there? | "Done" | Rest | Everything of the session is dropped |
| Any | An emergency message is shown | Rest, under the message | Everything of the session is dropped, at once, with no warning (section 8.7) |
| Any | The item leaves the zone: a push, a schedule's change, the end of working hours, the page hidden | Rest, or the next content | Everything of the session is dropped (section 6.4) |
| Any | A fault inside the session | Rest | Everything of the session is dropped; the fault's text is discarded (section 8.8) |

An event that does not fit the state changes nothing. There is no other state and no other way between them.

### 3.3 Rules for every screen

1. **No state survives a session.** Rest holds nothing of a visitor. Every way back to Rest in the table drops the letters, the group, the list's page, the destination, the step-free choice, the level, the steps' page, the route, the steps, the code and the warning. The drawing is rebuilt from the Rest state, so no element of a session stays in the page (section 11.4 holds both).
2. **"Done" is in the same place on Find and Route**, at the top right of the controls (7.6), with the word, never a symbol alone.
3. **One code at a time.** The link's own code shows at rest and on Find. On Route the route's code takes its place. Two codes side by side would be scanned by mistake.
4. **No screen scrolls.** A list shows the rows that fit and pages by "More" and "Previous", with "2 of 5" beside them. Nothing on the screen moves under a finger, so no scroll gesture exists to leave by.
5. **A touch acts when the finger lifts**, on the control it went down on. A finger that slides off acts on nothing. A press of up to 5 seconds acts once, when it lifts, as a short one does; a longer one does nothing (8.3, I7). Holding does nothing by itself and repeats nothing. A second finger does nothing, and a double tap is two touches (section 8.3).
6. **The control answers at once.** A pressed control changes its look within 100 ms, before the work it starts is done. A route is worked out in one go before the Route screen shows, so there is no "working" screen; section 14, row 1, says what is added if the device needs one.
7. **Words beside every sign.** A level button says "Level 2", the step-free control says "Avoid steps: on" or "Avoid steps: off", a group has its name beside its swatch or symbol. Nothing is told by colour alone.

### 3.4 The Route screen in detail

- **The route** is `findWayfindingRouteV2` from the kiosk's place (`hereRef`) to the chosen place, with the `walk` profile, or `step_free` when "Avoid steps" is on. It is the same function the phone page uses, on the same public map, so the kiosk and the phone give the same route.
- **The steps** are `describeWayfindingRouteV2`'s, the sentences the phone page shows. Each sentence comes as fixed words and names apart (`parts`), and every part is set as text.
- **The levels.** The route's first level is shown first. The level buttons are the levels the route crosses, in the route's order, with the one being looked at marked by a word ("showing") as well as by its look. A level the route does not cross has no button: looking round the building without a destination is left out (section 15).
- **The line** is drawn along its way once, in at most 2 seconds, and then stays still. With reduced motion it is drawn whole. Nothing loops.
- **"Avoid steps"** is always in view on Route. When the step-free route takes at least 2 minutes longer, the screen says both times ("3 min, or 7 min avoiding steps"). When there is none it says "No step-free route to this place from here", and the walking route stays on screen with the control off.
- **No route at all** ("No route" in the directory today): Route says "There is no route to this place from here" with "Back" and "Done", no line, no steps and no code.
- **No link on the app** (the item's `code` is null): the route and its steps show, with no code and no words about one. The route cannot be taken away, and the resting view has no code either, so nobody who cannot use the touch screen is served (5.5). The portal's form warns when touch is on with no link (12.1).
- **The time and distance** are the route's, as whole minutes (at least one) and metres rounded as the steps round them.

### 3.5 What the calculations for step 3.5 change here

Record 14.25 of the plan found two things by calculation. Both are design questions, and a session answers them differently from a screen with no touch.

- **The directory of the invented map needs about three minutes to page through.** In a session nobody waits for a page: the visitor types or picks a group, and a list pages under their finger. At rest the directory still pages by itself. Section 6.4 keeps the map's drawing across its turns where the map is its zone's only item, so on such a screen the directory goes on where it stopped instead of starting again at page 1.
- **The code's pattern is about 40 mm wide on a 24-inch monitor in portrait, read from about 0.4 m.** The visitor in a session stands at arm's length, about 0.5 to 0.7 m. On Route the directory is not drawn, so the code has room: its pattern is at least 60 mm wide, and each of its modules at least 1 mm (section 7.5). The route's address is longer than the link's, so its code has more modules; the size rule is what keeps them readable.

## 4. The keyboard and the search

### 4.1 Why the page draws its own keyboard

Plan section 6.9: the page has "no link, no text field and no file control, so no system keyboard, autofill or address is ever offered". Each of those is a door to something the page does not draw:

| Element | What the browser or the system brings with it |
|---|---|
| A text field (`input`, `textarea`, anything editable) | A system keyboard where one exists, with its own keys and settings; autofill and saved text; a selection, its handles and its menu (copy, paste, look up, share); spell checking; dictation |
| A link (`a` with an address) | A navigation; "open in new tab" and "open in new window" from a long press; a dragged address |
| A file control | A file dialog onto the device's files |
| A form | A submission to an address |

The device image has no on-screen keyboard package today (section 8.2, item 1), so a text field there would have no keyboard at all. And a page with none of these has no door to close. So the page draws the keys as buttons and the typed letters as plain text in a box that is not a field. Section 8.4 says how a build check holds this.

### 4.2 The keys

- **38 keys:** the letters A to Z, the digits 0 to 9, space and "Delete". No shift, no punctuation, no enter, no symbols. Letters are shown as capitals.
- **The order is QWERTY**, with the digits as the top row. It is the order most visitors know from their phone.
- **A key adds its own character**, taken from the key's place in a fixed table in the code, never from anything the browser reports about a key or an input. So the typed text can only ever hold those 37 characters.
- **At most 24 characters.** A further key does nothing, and the box says "That is as long as a name gets here."
- **"Delete" removes one character** when the finger lifts; holding it does not repeat (section 8.3). With five or more characters typed, a second control, "Clear", empties the box.
- **The box shows what was typed**, as text, with a mark where the next character goes. Empty, it says "Type a name or number"; the groups are in view under it. When the letters are longer than the box, the last ones show.
- **No physical keyboard types into it.** On the device every key is shut off before it reaches the browser (`infra/player-image/README.md:439`). In the browser player a keyboard reaches the buttons by Tab, Enter and Space as it reaches any button, which is what a demonstration and the tests use; letter keys do not type.

### 4.3 What the search matches

- **Only the map stored on the device.** The search reads the public document the player already holds and checked (plan 6.5). It asks nothing of any server, and nothing is fetched as the visitor types.
- **The places** are those the phone page offers as destinations: every named place of the public map a visitor can ask to go to, less the kiosk's own place.
- **The rule is the phone page's** (`searchPlaces` and `normaliseSearch`, `apps/wayfinding-web/src/core/places.ts:290-360`): capitals, accents and punctuation are ignored; every typed word must be found in the place's name or its room code; an exact name or code comes first, then a name that starts with what was typed, then a word that starts with it, then any other match; ties by name.
- **One addition, because the kiosk has no punctuation keys.** A place also matches when the typed letters and digits, with the spaces taken out, are found in its name or code with everything but letters and digits taken out. So "314" finds room "3.14", and "HM" finds "H&M". Such a match ranks after every other, unless the whole name or code is what was typed: then it ranks with the exact ones.
- **The rule moves to `packages/domain`**, so the phone and the kiosk share one function and cannot drift (record 14.21, choice 1, already wished the same for the category rule).
- **At most 30 matches are listed**, as on the phone, in pages of the rows that fit. With more, the list ends with "Keep typing to see fewer places."
- **No match:** "No place matches" and the typed letters, then the groups. Nothing is guessed and no nearest spelling is offered: a wrong guess sends a person the wrong way (T29).
- **A name in letters the keyboard does not have** (Chinese, Arabic, Thai) cannot be typed. It is found through its group. The first kiosks are English only (assumption 1), and the device has no font for such names either (`docs/wayfinding-step-3-5-run-sheet.md`, check M3).

### 4.4 The groups

- **Since step 5.5 of the plan** (its section 14.45), a map with emergency places has "Nearest defibrillator", "Nearest first aid", the sentence "In an emergency, call 000." and the group "Emergency and first aid" before all others. "Avoid steps" on the way to a nearest one goes to the nearest without steps, and the route says when that is another place. A map with none is as below.
- The groups are the directory's: the categories that have places, in the format's order, then the kinds of place in the directory's order (`WAYFINDING_SCREEN_KIND_ORDER`). Each is a button with its swatch or symbol, its name and how many places it holds.
- A group lists its places by name, with each place's level. No walking time is shown in a list: the directory works times out for its first 120 rows only, and a list where some rows have a time and some do not would read as a fault. The time is on the Route screen.
- Typing while a group is open leaves the group and searches every place.

## 5. The idle rule

### 5.1 The times

| What | Value | Where it comes from |
|---|---|---|
| The idle time | 60 seconds without a touch | Plan section 6.9 proposes 60 seconds, as a setting. Decided, K6 |
| The warning | 20 seconds, counting down in view | WCAG 2.2, success criterion 2.2.1: a person is warned before the time ends and has at least 20 seconds to ask for more with one simple action (checked, V1) |
| The longest a route stays up after its visitor walks away | 80 seconds; 200 with the idle time at its longest setting (12.1) | The two above. Wherever this note says 80 seconds, it means the default. This is the time the next person could see where the last one went (section 10) |
| The cap | 10 minutes since the last touch on a control | Section 5.2 |

### 5.2 What starts the time again

- **Any touch inside the map item's box** starts the idle time again: on a control, on the map, on a step's text. A person who traces the route on the map with a finger is plainly still there.
- **A finger that stays down** counts once, when it goes down. A stuck touch, a leaning elbow or a sticker on the glass does not hold a session open, and after 5 seconds it no longer keeps other fingers from working (8.3, I7).
- **The cap.** A panel can report touches nobody made: rain on the glass, a fault, a cat. Touches that hit no control would then hold a session open for ever. So the warning also comes 10 minutes after the last touch on a control, whatever else was touched, and from then on only "I am still here" or "Done" closes a warning: a touch elsewhere does not, or the false touches that brought it up would close it again. A real visitor answers it with one touch on the control.
- **The warning**, before the cap, closes on "I am still here" or on any touch inside the box but "Done", and the screen under it is as it was: the letters, the list, the route and the level all stay. A visitor who reads slowly loses nothing and can stay as often as they like. There is no limit on how many times.

### 5.3 What the warning looks like

- A panel inside the band, over the dimmed screen: "Are you still there?", then "This screen clears in 20 seconds", with the number counting down once a second, and one control, "I am still here", at least 20 mm tall and as wide as the panel.
- Nothing flashes and nothing makes a sound (the device is muted, section 13). The number changes; nothing else moves. **A gap, on record:** the United States' Section 508 (407.5) asks that such a warning be given by sound or touch as well as by sight. The device is silent, so this one is by sight only. It goes with K11.
- The warning never covers "Done".

### 5.4 What the reset clears

Everything of section 3.3, rule 1. After it the screen is the resting view, drawn again from a state that holds nothing of a visitor, with the directory at the page it would have had anyway.

### 5.5 The three people the review asks about

- **A person who reads slowly** gets the warning 20 seconds before anything is lost, keeps everything by touching anywhere, and can do so without limit. The steps are text on the screen for as long as they stay, and the code takes them away.
- **A person in a wheelchair** reaches every control, the warning's included, because all of them are in the band (section 7.3).
- **A person who cannot use the touch screen at all** (who cannot see it, cannot reach or press it, or will not touch a shared screen) is not served by the session. For a person who can see it, the answer is the code at rest, which needs no touch, and the same code on a printed sign beside the kiosk (the portal's print sheets, plan step 2.4). **A person who is blind is not served by the kiosk at all:** a code on glass cannot be found by touch, and nothing says it is there. They are served only if they have the link already, for example from the customer's website or a message; the phone page then works with their own screen reader and settings. The customer should be told this when a kiosk is sold. **Decided (K11): speech is left out of the first version, and buyers are told.** Buyers may ask for more: the Australian Human Rights Commission's 2025 guidelines on digital access cover kiosks and point to AS EN 301 549, whose clause 5.1.3 asks that a closed device like this one has a way of working without sight, by speech or through a headset socket. In public transport premises the duty is reported to be firmer since 13 October 2026. So a kiosk that does not speak may be refused by a transport or government buyer, and nobody should tell such a buyer that it meets AS EN 301 549. Speech is planned before TINNOX bids for one. A lawyer's check of this is still owed. The kiosk does not speak: the device has no sound (section 13), and the player's stage is hidden from assistive technology (`apps/player-web/index.html:27`). In a browser demonstration this has an odd side: Tab reaches the session's buttons while a screen reader is told nothing of them. That limit is accepted for a demonstration; if the player's accessibility scan refuses it, step 4.2 takes the attribute off the map's box while touch is on. The plan claims no more (section 8), and neither does this note.

## 6. Dedicated kiosk or shared screen

### 6.1 The question

Plan section 6.9: "A dedicated kiosk is a screen whose playlist holds only this app. On a screen that also plays other content, a touch opens the map and the playlist waits until the session ends; whether any touch does that, or only a touch on the app, is for the design note."

Two facts from the code decide what each answer costs:

- **The playback loop cannot wait.** Each zone's loop owns its item's timer. The only things that reach it from outside are a wake, which ends an item early, and the stop signal (`apps/player-web/src/core/playback.ts`). There is no pause. A playlist that waits for a session is new code in the loop every screen runs.
- **A play record and a heartbeat follow the loop.** A record is one item on screen for a time (`docs/player-protocol-v1.md` section 13), and a heartbeat names the item on screen (section 8). An item held for a session is on record as held. That tells the server, and the customer's playback report, that a session happened and how long it lasted. Plan 6.9 says a count of sessions "is a W8 question and is not built here".

### 6.2 The options

| | (a) Touch where the map is its zone's only item | (b) Also in a mixed playlist: a touch on the map holds the playlist | (c) As (b), and a touch on any content brings the map up |
|---|---|---|---|
| Where a visitor can start | A screen that shows only the map; or a layout whose map zone plays only the map, while the other zones play on | Also a playlist of several items, while the map is the one showing | Any time, on any item |
| The playlist's timing | Unchanged. The loop turns as today, and each turn shows the same map again | The loop waits for the session, then goes on with the next item | The loop is cut, the map is shown, the loop waits, then goes on |
| Play records and heartbeats | The same bytes with or without a session (section 11.4) | The held item's record is longer, or the timeline has a gap. A session and its length can be read from them | As (b), and the cut item's record ends early |
| New code in the loop | None. The presenter keeps the map's drawing when the next turn is the same map | A hold, with its own rules for a push, a schedule, working hours and an emergency message that arrive while it holds | The hold, and a touch layer over every kind of item: pictures, videos, apps and framed web pages |
| What a visitor must do | Walk up and touch | Wait for the map's turn, or scan the code instead | Walk up and touch |
| Privacy cost | None | A count of sessions and their lengths per screen reaches the server: a W8 decision | The same |
| Left for a mixed playlist | The resting view, with no "Touch to find your way" | | |

**Decided: (a) for the first build** (K1). It is what Michael's fourth assumption calls the normal case. It needs no change to the loop, and it is the only option where the promise "nothing of a session leaves the page" holds with no exception. (b) can be added later as its own step, after the W8 question it raises is answered. (c) is not recommended at all: it puts a touch target over every piece of content, framed web pages included.

### 6.3 Where touch is on

The page takes touches for a map item only when all of these hold. Otherwise it shows the resting view with no invitation, and a touch does nothing.

1. The item's touch setting is on (section 12).
2. The playlist the zone is playing holds this map and nothing else (option (a)).
3. On a device: the image says it is a touch image (section 13.2). In a browser tab there is no such test, and the page says nothing about escapes there (W15 c).
4. The map's box is large enough for the session's layout at the sizes of section 7: 190 mm by 230 mm for the controls (a row of ten keys across; the typed letters, three rows of a list, the paging and the keyboard down), and room for the map above or beside them: at least 190 by 340 mm, or 380 by 230 mm in all. A smaller zone keeps the resting view. The portal's form says so when the size entered cannot take touch on any screen of that shape (12.1).
5. The panel's size is known (7.1), and the box sits low enough: the controls fit inside the lowest 300 mm of the panel as the viewer sees it, or the lowest 250 mm of a panel under 350 mm tall. That keeps "Done" at or under 1,100 mm above the floor (7.3). In a layout a map's zone can sit high on the panel, and its controls would then be out of reach (7.3).
6. The map can be shown. The plain state "This map cannot be shown." takes no touch.

"Touch to find your way" is shown when these hold and the browser reports a touch panel (`navigator.maxTouchPoints` above zero; believed, step 4.5). A mouse works wherever a finger does: the page listens to pointers, not to touches, so the browser player with a mouse is the test bench of step 4.2.

### 6.4 What happens to the rest while a person is using it

- **The map's zone.** The session draws inside the map item's own box and never outside it. On a layout, a touch in another zone does nothing.
- **The turn.** Where the map is its zone's only item, the loop shows it again at the end of each turn. Today that builds the drawing again (`apps/player-web/src/ui/presenter.ts`, the map branch of `show`), which would end a session every 60 seconds. Step 4.2 changes one thing: when the item to show is the map already on screen (the same version of the map, place, direction, categories, code and touch settings), the presenter keeps its drawing, if the map was drawn (`WayfindingAppView.drawn`, record 14.24). The plain state "This map cannot be shown." is never kept, so the next turn reads and draws again, as today. The loop, its timer, the play record of each turn and the heartbeat are untouched. The resting directory then also goes on from its page instead of starting again (section 3.5); whether that is wanted for maps without touch as well is part of the step 3.5 question, not decided here.
- **The other zones** of a layout play on. Their loops never knew about the map's.
- **A push that arrives during a session** is taken at once, as today: a version that becomes active wakes the loop, which ends a still's or an app's turn early (`apps/player-web/src/app.ts:758`, `playback.ts`, `wake`). If the push changed the map item in any way, the visitor is cut off and the new content shows, with no warning. If the map item is the same, the drawing and the session stay. It happens only when an operator pushes at that moment.
- **A schedule's change, or the end of working hours,** ends the session the same way: at the minute it takes effect when the publication has a schedule, else at the end of the turn.
- **The page hidden** (something covers it, section 8.11) ends it at once.
- **An emergency message** ends it at once (section 8.7).

## 7. Sizes, reach, text and contrast

No tender on file gives a figure for a kiosk: no reach, height, target size, text size, contrast or idle time (section 19). The tenders name standards: WCAG 2.1 AA (Monash, Queensland Rail), "AS 1428-1:2021 for hardware installations" (Queensland Rail NF01-4) and the Disability Discrimination Act. Web research was not approved for this step, so the figures were first written from memory. A research agent then checked them against published sources (23 December 2026), and the sizes below were changed where a check moved a figure. Section 17 gives each figure's result. No Australian Standard was itself read. The sizes themselves are this note's choices, made to sit inside those figures with room to spare; they are firm only after the check and after the pilot's reach check from a chair (step 4.8).

The plan claims no compliance with AS 1428 for the digital product (section 8), and this note does not change that.

### 7.1 Millimetres, and the pixels they come to

The renderer sizes the resting view in hundredths of the box's short side, which suits text read from a distance: a larger panel is read from further away. Controls are different. A finger is the same size at every panel, so controls are sized in millimetres, and the page needs to know how many pixels a millimetre is. That number comes from the panel's size (K3) and the screen's own pixels.

**A session needs the size.** It is required when touch is on (decided, K3), in the portal's form and in the API (12.1). A player that has no size takes no touch and shows the resting view: there is no size to fall back on. A guess at a small panel would draw everything larger: with 15.6 inches assumed, the 230 mm a session needs comes to about 1,280 pixels, so no 16:9 landscape panel of 1080 lines would ever take touch, and in portrait the controls would spread over 470 mm of a 32 inch panel and 810 mm of a 55 inch one, far above the band.

**The smallest panels supported** (16:9), from the box of 6.3, condition 4:

| Orientation | Smallest | Its size | Why |
|---|---|---|---|
| Portrait | 15.6 in | 194 mm wide, 345 mm tall | A row of ten keys needs 179 mm, the box 190 mm |
| Landscape | 21.5 in | 476 mm wide, 268 mm tall | The box needs 230 mm of height, which starts at about 19 in; 21.5 in is the first common size above it. A 15.6 in panel in landscape is 194 mm tall and is not supported, whatever size is entered |

| Rule | mm | 15.6 in, 1920 × 1080 | 21.5 in, 1920 × 1080 | 24 in, 1920 × 1080 | 32 in, 1920 × 1080 | 32 in, 3840 × 2160 | 43 in, 1920 × 1080 | 55 in, 3840 × 2160 |
|---|---|---|---|---|---|---|---|---|
| Pixels in a millimetre | 1 | 5.56 | 4.03 | 3.61 | 2.71 | 5.42 | 2.02 | 3.15 |
| A key, and any control's smallest side | 15 | 84 px | 61 px | 55 px | 41 px | 82 px | 31 px | 48 px |
| A key where there is room (7.2) | 19 | 106 px | 77 px | 69 px | 52 px | 103 px | 39 px | 60 px |
| "Done", "I am still here", "Avoid steps", the paging controls | 20 tall | 112 px | 81 px | 73 px | 55 px | 109 px | 41 px | 64 px |
| A row of a list (a name, and its level under it) | 32 tall | 178 px | 130 px | 116 px | 87 px | 174 px | 65 px | 101 px |
| Between two controls | 3.2 | 18 px | 13 px | 12 px | 9 px | 18 px | 7 px | 11 px |
| All text of a session (capital letter 7.5 mm tall) | 10.9 font size | 61 px | 44 px | 40 px | 30 px | 60 px | 22 px | 35 px |

The panel sizes are worked out from the diagonal for a 16:9 panel (a 24 inch panel is 531 mm by 299 mm). Pixels are rounded up. A control's figure under 44 pixels gives way to the floor of section 7.2, so on a 43 inch panel at 1920 × 1080 the smallest control is 44 px, about 22 mm. **The font size is the capital's height divided by 0.688**, which is Liberation Sans's capital height (1409 of 2048 units; checked, V10). DejaVu Sans's is 0.729, so if the device uses that one the capitals come out at 7.9 mm. The page cannot tell which font it gets, so it uses the smaller figure and text is never under the size wanted.

### 7.2 Targets

- **Every control is at least 15 mm by 15 mm**, with at least 3.2 mm of nothing between it and the next. The controls a session cannot do without ("Done", "I am still here", "Avoid steps", the paging controls) are at least 20 mm tall, and a row of a list 32 mm.
- **Keys are 15 mm on a narrow panel and 19 mm where there is room**: when the controls can be 227 mm wide and 246 mm tall. A row of ten is 179 mm at 15 mm keys, inside the 190 mm box with 4 mm at each side to spare, and 219 mm at 19 mm keys. Among the supported panels only the 15.6 inch one in portrait has the small keys.
- **Why 15 mm.** WCAG 2.2 asks for 24 by 24 CSS pixels at level AA (2.5.8) and 44 by 44 at AAA (2.5.5) (checked, V2). Those are sizes for a hand-held screen, in a unit that is not a length on a kiosk. Published guidance runs from 9.5 mm with 3.2 mm between (ANSI/HFES 100-2007) through 12.7 mm with 2.54 mm (the United States' voting-system guidelines, VVSG 2.0) to about 20 mm, and people with motor disabilities still do better up to 30 mm (Chen, 2013) (checked, V3). So 15 mm is above two of the three and is the floor for a narrow panel; 19 mm is nearly the third; and what matters most is 20 mm or more.
- **Never under 44 CSS pixels** either way, whatever the panel's size says, as a floor for the browser. It is not a guard against a wrong size: on a 32 inch panel at 3840 × 2160, 44 pixels are about 8 mm. The guard is the installer, who measures one key on the glass: at least 15 mm.
- **A touch counts for the control under the finger when it lifts**, and for nothing if it lifts in a gap. The gap is dead on purpose: a touch between two keys types neither.

### 7.3 Reach: the band

- **Every control of a session sits in the band: the part of the map item's box that is inside the lowest 400 mm of the panel.** On a map-only screen that is the lowest 400 mm of the panel. In a layout it holds because a box that sits higher takes no touch (6.3, condition 5). The keyboard, the lists, the level buttons, "Avoid steps", "Back", "Done" and the warning are all in it. Above the band are only things to look at: the map.
- **The controls are in a block at most 600 mm wide**, in the middle of the panel's width, so that nobody reaches across a wide panel.
- **The mounting rule, for the installation guide:** the panel's lower edge is 800 mm above the floor. The band is then 800 to 1,200 mm above the floor. A panel less than 350 mm tall (15.6 inches in portrait; 21.5 and 24 inches in landscape) is mounted at 850 mm, so that its keys come up to the heights below; its top edge is still under 1,200 mm. **Added on 24 December 2026 (Michael; `docs/wayfinding-plan.md` section 14.46, L10):** an upright panel of 350 mm to under 385 mm (16:9: 15.9 to 17.3 inches) is mounted at 830 mm. The page cannot lift its controls the whole 45 mm there, because the map above them needs its 110 mm; 30 mm more of mounting height puts its top row of keys at 899 mm or higher and "Done" at 1,101 mm or lower. The installation page says it, and a test holds its lengths against the layout.
- **At least one of each kind of control is between 900 and 1,100 mm above the floor:** a row of the keyboard, a row of the list, a paging control, "Done", a level button, "Avoid steps" and "Back". On a panel 350 mm tall or more the page starts its controls 45 mm above the panel's lower edge to bring that about. By calculation the lowest of them is the keyboard's top row, whose lower side is then 904 mm above the floor or more, and the highest, "Done", ends at about 1,090 mm.
- **Why those heights** (section 17 has each result). AS 1428.1 is reported to put switches between 900 and 1,100 mm, and AS 1428.2 to give a common reach zone of 700 to 1,200 mm (V4, V7: from secondary sources, not from the standards). The ADA's range for a seated person is 380 to 1,220 mm, less when reaching over something (V5). EN 301 549 has the ADA's figures in its edition 3.2.1; its edition 4.1.1 of September 2026 asks for at least one of each kind of control between 800 and 1,100 mm and for no part of the display below 800 mm (V6). Australia's edition is reported to be the 2021 text, so 4.1.1 is not asked of us, and the rule above keeps to it all the same. For cash machines there is no Australian figure; ISO 21542 gives 800 to 1,100 mm (V14).
- **Reaching forward** over a shelf or with no knee room is less than any of these, and the figure for it was not confirmed (V7). The enclosure must let a wheelchair come up beside the panel or under it.
- **The page cannot see how the panel is mounted.** The manifest can say it (`touch.panelLowerEdgeMm`, 12.2), but the first version does not use that: it only keeps the controls low on the panel. A floor-standing kiosk, whose panel starts much lower than the rule above, is therefore not supported yet. A panel hung high for reading from across a hall puts the band out of reach whatever the page does; the installation guide must say that a kiosk is mounted to the rule above, and step 4.8 measures it from a chair.
- **In front of the panel:** the clear floor space, the approach from the side for a wall-mounted panel, and knee room under a tilted one are the enclosure's and the site's (assumption 5 and W15's open part). This note only says they exist.
- **A short panel** (a 24 inch panel in landscape is 299 mm tall) is all band. Its session puts the map beside the controls, not above them.
- **One layout, not two** (decided, K7). Plan section 8 has "one control brings everything lower for a seated visitor". The decision is one layout with everything always in the band, so that a seated visitor has nothing to find and switch on first. 

### 7.4 Text and contrast

- **Every word of a session has capitals at least 7.5 mm tall**: controls, lists, steps, messages and the warning. There is no smaller size for lesser text. Where a visitor cannot enlarge the text, EN 301 549 3.2.1 (5.1.4) asks for characters that fill 0.7 degrees of the eye's view, which is 7.3 mm at 600 mm (checked, V8). At 700 mm the same rule would ask for 8.6 mm, so the size holds for a visitor within about 610 mm of the glass, which is where someone who is touching it stands or sits. The rule of thumb this note used before, 200 times the capital's height, gave 5 mm and is too weak.
- **The names on the map are not in that rule.** They keep the renderer's size, which on a small panel is about 3.5 mm. Everything a visitor needs from them is also given as text: the destination, its level and each step.
- **The resting view keeps phase 3's sizes**, which are for reading from further away.
- **Contrast.** Text is at least 7 to 1 against what is behind it, which is the renderer's rule today for its own colours (`packages/app-render/src/wayfinding.ts:40`, a comment nobody has measured). A control's edge and its pressed state are at least 3 to 1 against what is beside them. WCAG asks for 4.5 to 1 for text and 3 to 1 for large text and for the parts of a control (checked, V9); a kiosk stands in daylight and behind glass, so the note asks for more for text.
- **A pressed control looks pressed**, and a control that cannot be used now (a key when the box is full) looks different by more than colour and takes no touch.
- **Fonts.** The device has DejaVu and Liberation only (`infra/player-image/README.md:332`). The keys' letters and digits are in both. The signs on controls (delete, a wheelchair, an arrow) are drawn as shapes by the renderer, not taken from a font, so no control depends on a glyph the device may lack.
- **Words.** Short, in the product's own style: "Done", "Back", "Avoid steps", "More steps". A message says what to do next: "No place matches. Pick a group below."

### 7.5 The code on the Route screen

- **Its pattern is at least 60 mm wide, and each module at least 1 mm**; the code grows with the address's length to keep the module size.
- **How many modules.** The link's own address is about 76 characters. The route's adds `&from=`, `&to=` and, when chosen, `&step-free=1`, with two references of the map (each at most 64 characters, typically about ten): about 120 characters as a rule, 226 at most. By the QR standard at the renderer's error correction level (checked, V11), that is 45 modules a side as a rule and 61 at most, against 37 for the link's own. At 60 mm of pattern the 45 have modules of 1.3 mm, and at 61 modules of 1 mm the pattern is 61 mm; with its white edge the code is about 70 mm either way.
- **Where it sits.** In a corner of the map (7.6): a phone reads it from any height, so it needs no reach.
- **Whether a phone reads it from where a person stands** is for the pilot (step 4.8) and the escape list (section 9, line 36), with two phones.

### 7.6 Portrait and landscape

| | Portrait (for example 32 in: 398 mm wide, 708 mm tall) | Landscape (for example 24 in: 531 mm wide, 299 mm tall) |
|---|---|---|
| Rest | Phase 3: the map above, the directory and the code below | Phase 3: the map on the left, the directory and the code on the right |
| Find | The map above the controls | The map on the left, the controls on the right |
| Route | The map with the route above the controls, with the code in a corner of the map | The map with the route on the left, with the code in a corner of the map; the controls on the right |
| What gives way when room is short | The steps show fewer a page. Never a smaller control, never smaller text, and never fewer than three rows of a list | The same |

**The order of the controls**, from the top, in both orientations:

| Find | Route |
|---|---|
| The typed letters, "Clear" (or "All groups" inside a group), "Done" | The destination's name (two lines at most), "Done" |
| The groups or the list: three rows, in two columns where the controls are at least 390 mm wide | The time and the distance |
| "Previous", "2 of 5", "More" | "Avoid steps", "Back" |
| The keyboard, four rows; "Delete" and space are in the last | The level buttons |
| | "Previous steps", "More steps" |
| | The steps, then "Done clears this route from the screen." |

On Route the steps are under the controls that change them. That puts every control where 7.3 wants it. For the same reason a taller panel does not get more rows: the controls are never more than 255 mm tall together, or "Done" would rise above 1,100 mm. As for the steps, what is under the controls is only to be read.

**Does it fit?** By calculation, with the widths of Liberation Sans's letters (Arial's, which are the same) and 7.5 mm capitals throughout:

- **Find** is 230 mm tall with 15 mm keys and three rows, just inside the smallest box, and 246 mm with 19 mm keys. The hint of the empty box fits; a long search shows its last letters.
- **Route** needs 158 mm for everything but the steps, so in the smallest box the steps have 72 mm at most: five lines of about 39 letters. The first step of a way takes three to five of them, in DejaVu Sans four to six, and what is said of the way and of an emergency place takes its lines from them too. On 15.6 inches upright and in the smallest boxes a page often holds one step or a part of one. That panel stays the smallest for touch (Michael, 30 December 2026). A step longer than a page goes on to the next. A level button carries the level's short name.
- **A name** of up to about 39 letters fits one line of a list. A longer one is cut with an ellipsis, as the renderer cuts names at 40 letters today; the Route screen shows it over two lines.
- **The code** (about 70 mm with its white edge, 7.5) is on the map, not among the controls.
- **Every supported panel holds both screens.** The tightest is 15.6 inches in portrait (194 by 345 mm): the controls take 230 mm and leave the map 115 mm of height, part of it under the code on Route. The next is 21.5 inches in landscape (476 by 268 mm): the controls take 227 by 246 mm and leave the map about 245 mm of width.
- **If the device's font is DejaVu Sans** its letters are wider, by about a tenth, and a line holds about 35. Seam S5 measures with the device's fonts.

So no supported size changes, and one size of text serves everything. A larger smallest panel, or a smaller size for lesser text, were the other ways and are not needed.

A box too small for the session at these sizes takes no touch (section 6.3, condition 4). The box of 190 by 230 mm there is what the controls need. The map needs room besides, so a map's zone in a layout must be at least 190 by 340 mm, or 380 by 230 mm.

### 7.7 Where this differs from the web interface guidelines, on purpose

`.agents/skills/web-design-guidelines/` applies to the renderer and the player. Four of its rules are not followed by the session, each for T31:

| Guideline | What the session does | Why |
|---|---|---|
| Never disable zoom | Zoom is closed, by the page and by the image | A zoomed kiosk stays zoomed for the next visitor, and a zoom gesture is a way to the browser's own surfaces. Large text is the design's answer, and the phone page keeps its zoom |
| `touch-action: manipulation` | `touch-action: none` on the session | `manipulation` leaves panning and pinch to the browser. The session has nothing to pan |
| Never block paste; forms and inputs | There is no input to paste into | Section 4.1 |
| State in the address, deep links | No state in the address; the page never navigates | A session must leave no trace, and a navigation is an escape |

The others hold: real `button` elements; a visible focus ring for a keyboard in the browser player; no `outline: none` without one; motion honours reduced motion and nothing moves for more than 2 seconds; text boxes cut long names with an ellipsis as the renderer does today; an empty list has its own sentence; no control is a gesture only.

## 8. Security: threat T31

This chapter is the reason for the note. Plan section 7.2 states the threat:

> **T31. A person at a touch kiosk gets out of the app, or leaves something behind**: a gesture, a long press or a third party's page reaches the browser, another address or the device; or the next visitor sees where the last one went.

The plan's table registers T31 in `docs/security/threat-model.md` "when phase 4 is built" (step 4.7), with its controls in the control matrix and its residuals in `docs/security/controls.json`. This chapter is what step 4.7 writes from.

### 8.1 Who, and what they have

- **The attacker** is anyone who can stand at the panel: a curious child, a bored teenager, a person who wants to show their own content or reach the customer's network, and a person who wants to know where the visitor before them went. They have their hands, time, and whatever they carry: a phone, a USB stick, a keyboard, a mouse.
- **What they must not reach:** any surface the page did not draw (the browser's menus, tabs, dialogs, error pages, another address); the device (its files, its network, its pairing); the last visitor's search, destination or route; a state in which the kiosk no longer works for the next person.
- **What is not theirs to attack here:** the enclosure, the ports, the card and the power (assumption 5). They are named in 8.5, row K, as residuals that the enclosure and the device's provisioning answer.
- **Assets:** A15 of the plan (the visitor's start and destination, in the kiosk's page only); the device's hold on its screen (its token, its registration); the screen itself, as a public display of the customer.

### 8.2 Where today's image stands

Read from `infra/player-image/README.md` and the recipe at `cb8d3716`. Nothing here was tried with a panel.

1. **Nothing in the image is about touch.** No flag of the kiosk browser (`infra/player-image/recipe/layer/tinnox-kiosk.d/customize.overlay/usr/libexec/tinnox/kiosk-browser:241-264`), no key of its managed policy and no setting of the compositor names pinch, swipe, long press, selection or an on-screen keyboard, and no on-screen keyboard package is installed. Mice and touch panels are left working on purpose (`README.md:444`, `:465`).
2. **Devices with keys are shut off, whole** (`README.md:439-442`). A touch panel that reports keys on its touch node is shut off with them. The one switch that would let it through (`kiosk_keys: y`) removes the whole rule, so it lets keyboards back, and the field build refuses it (`README.md:453`, `:456`).
3. **The kiosk browser may open any `https` address.** With web pages in frames (`web_frame: y`, the default) the allowlist is `http://127.0.0.1:7421`, `data:*` and `https://*`: "This ends the guarantee of 17.5 that the kiosk browser opens nothing but the player's address" (`README.md:1350`). Michael accepted that on 14 December 2026 as part of RES-129, "for supervised pilot devices" (`docs/security/controls.json`, RES-129). So the plan's T31 control "the managed policy's block of every address but the device's own page and the API" is not what today's image does. Decided (K5): a touch image does not have that entry.
4. **There is no second layer.** "Nothing yet closes a tab or window that opens some other way (a touch long-press menu, if Chromium shows one; a page calling `window.open`). No Chromium 156 policy forbids a new tab or window in kiosk mode" (`README.md:458`). The page does not tell the supervisor when it is hidden.
5. **A mouse's left click follows a link; its right click draws no menu under `--kiosk`; a long press was never tried** (`README.md:457`).
6. **Whether Chromium loads the managed policy and applies each key is not verified on a device** (`README.md:388`), and the field image has never booted (`README.md:384`).
7. **Chromium's own pages have no control:** the page for a failed load, the crash page and the blocked page are Chromium's, and a touch on them is a touch on the browser.
8. **Lockdown lines with no build check today:** `--kiosk`, `--noerrdialogs`, `--disable-extensions` and six more flags of the kiosk browser; the compositor's two empty bindings, without which labwc loads its own (a root menu with Exit); and 12 policy keys that the build guard's list leaves out (translate, the password manager, both autofill keys, sign-in, sync, metrics, default browser, promotional tabs, spell check, notifications, location).
9. **The image changes only by a reflash.** The flags, the policy, the key rule and the compositor's files are on the image's read-only root. A signed release carries the supervisor and the page and nothing else (`README.md:1018`). Plan step 4.6 says the flags and policy keys ship "as a signed release": that is right for the page and the supervisor's half of the restart, and wrong for the flags and the policy (section 13).
10. **One touch already does something.** "Reset this player" on the screen "This player was unregistered" is a live button with one press and no confirmation (`apps/player-web/src/ui/screens.ts:135-139`), and what follows is a pairing code (8.5, D3; K10). Diagnostics open only by the `d` key, which the key rule stops on a device.

### 8.3 How the page takes input

These rules are step 4.2's. **On every device build, I1 to I6 hold for the whole page, always**, from its first script (`apps/player-web/src/index.ts`), the pairing screen and the slates included. They wait for nothing: the page learns the image's features by a request, and a rule that waited for the answer would leave the first seconds open. They only take gestures away, so they are right on a device without touch too. **Taking a touch** (I7 to I10, and the session) waits for the image's answer (13.2). In a browser tab I1 to I6 hold while a map with touch on is in the page.

| # | Rule | What it closes |
|---|---|---|
| I1 | `touch-action: none` on the page | The browser's own handling of a touch: panning, pinch zoom, double-tap zoom. Believed to close swipe-to-go-back and pull-to-refresh as well, since both grow out of a scroll the browser no longer starts |
| I2 | `user-select: none`, and `selectstart` cancelled | Text selection, its handles and its menu |
| I3 | `contextmenu` cancelled | The long-press and right-click menu |
| I4 | `dragstart` cancelled; no element is draggable | Dragging text, a picture or an address out of the page |
| I5 | `wheel` cancelled (a listener that is not passive), and `auxclick` and the middle and side buttons of a mouse cancelled | Zoom by a touchpad's pinch or Ctrl and the wheel; scrolling; the middle button's scroll and paste; a mouse's back and forward buttons |
| I6 | `overscroll-behavior: none`; nothing in the page scrolls | Overscroll effects and what the browser hangs on them |
| I7 | Only the first finger counts. An action fires when it lifts, on the control it went down on. Holding does nothing by itself and repeats nothing. A second finger, a cancelled touch and a slide off the control fire nothing; a double tap has no meaning of its own. A finger down for more than 5 seconds stops being the first finger: its lift does nothing, and the next finger that goes down is the first. A cancelled touch (`pointercancel`) and a change of the drawing forget the finger too | Multi-finger gestures as input; a palm; a held key; a slip; one stuck touch that would make every real finger the second |
| I8 | At most one action in 100 ms, and at most one that works a route out in 500 ms. More are dropped, not queued. "Done" is never dropped: a press that ends the session must not be lost, and it works nothing out (a changed reading, 24 December 2026: `docs/wayfinding-plan.md` section 14.46, L2) | A flood of touches (8.9) |
| I9 | One entry point. Every listener hands the touch to one function, inside one `try`. A fault there ends the session (8.8) | A half-handled touch; a fault that leaves the screen between two states |
| I10 | No `keydown` types into the session | A plugged-in keyboard in a browser tab |

Each is a rule of the page and holds in any browser. None of them reaches a touch that Chromium or the compositor takes before the page sees it; those are the image's (section 13) and step 4.5's to find.

### 8.4 What the page is made of

- **The page creates none of:** `a`, `input`, `textarea`, `select`, `option`, `form`, `object`, `embed`, `details`, `dialog`, an editable element, an element with `href`, `target`, `download`, `tabindex` (other than a button's own), or `draggable`. The framed web page of CMS-18 (`iframe`, in `apps/player-web/src/ui/web-frame.ts`) is the one exception that exists, and section 13.3 says what a touch image does with it.
- **The page calls none of:** `window.open`, `print`, `alert`, `confirm`, `prompt`, a `history` method, `requestFullscreen`, `showPicker`, a permission request, the clipboard, or an assignment to `location`. The one `location.reload` that exists (after storage loss and after a reset, `apps/player-web/src/app.ts:93-95`) loads the page's own address again and stays.
- **Every control is a `button`** the renderer makes, with text set as text.
- **How it is held.** `packages/app-render`'s build check already refuses `innerHTML`, `fetch(`, `import(`, `href` and the storage names in every source of the package (`packages/app-render/src/build-checks.test.ts`). Step 4.2 adds the element and call names above to it, and adds the same scan for `apps/player-web/src` with the two exceptions named. Lint already refuses HTML strings, `on*` attributes and `eval` in browser code.
- **What the scan does not see:** a tag or a method named by a computed string; an element a dependency creates (the renderer has one dependency that draws, `uqr`, which returns data and creates nothing). The renderer's component tests (section 11.4, S5) look at the page that was actually built and fail on any such element in it.

### 8.5 The threat, path by path

Steps: 4.2 the player, 4.3 the renderer, 4.4 the portal, 4.6 the image and the restart. Checks: S1 to S8 are the test seams of section 11.4; G1 to G6 are the image's checks of section 13.4. "L" numbers are lines of the escape list (section 9): L1 is its line 1, LP1 its line P1. Rows E1 to E3 of this table are threats, not lines.

| | Path | Control | Built in | Held by | What stays |
|---|---|---|---|---|---|
| **A** | **A gesture reaches the browser** | | | | |
| A1 | Pinch, spread or double tap zooms the page; it stays zoomed for the next visitor | I1. A flag of the image that turns pinch off | 4.2, 4.6 | S6 (a made pinch leaves the page's scale at 1); G1; L1, L2 | A zoom Chromium does before the page is asked |
| A2 | A swipe from an edge goes back or forward; a pull reloads | I1, I6. The page never navigates, so its history has one entry and "back" has nowhere to go. A flag of the image for overscroll navigation | 4.2, 4.6 | S6; S7 (no navigation call in the sources); G1; L3, L4 | A reload shows the same page again; that is all a reload can do |
| A3 | A long press opens a menu ("Open in new tab", "Print", "Inspect", "Search for…"), starts a selection or a drag | I2, I3, I4. No link, picture or text field to offer menu items for. `--kiosk` drew no menu for a mouse (`README.md:457`); believed for touch | 4.2 | S5 (the events are cancelled); S6 (a made long press draws nothing and selects nothing); L5 to L7, L41 | A menu Chromium draws without asking the page |
| A4 | A gesture of three or more fingers, or from an edge, is the compositor's or the system's | labwc has no touch or gesture binding in its file (believed to have none by default). I7 for the page | 4.6 | G3 (the compositor's file is checked as built); L8, L9 | A gesture of labwc's nobody knows of |
| **B** | **A surface the page did not draw** | | | | |
| B1 | A text field brings a system keyboard, autofill, a selection menu | The page has no field (8.4); the image has no on-screen keyboard package | 4.2 | S5, S7; L39 | None known |
| B2 | A new tab or window covers the player | The page has no link and calls no `window.open` (8.4). `DefaultPopupsSetting` 2 (set today). The restart when the page is not in front (8.11). The allowlist (K5) | 4.2, 4.6 | S7; G2; the restart's own test; L19, L20 | Until the restart acts, another page can be in front: about 25 seconds at most with the restart (two reports 10 seconds apart, then the browser's start); without it, until the browser next restarts, at the latest at 03:30, because the player goes on reporting behind it (`README.md:437`) |
| B3 | A file dialog, printing, a download | Nothing in the page asks for one (8.4). `AllowFileSelectionDialogs` false, `PrintingEnabled` false, `DownloadRestrictions` 3 (set today) | 4.2 | S7; G2; L19 | None known |
| B4 | A permission prompt (location, camera, notifications, USB) | The page asks for none. Each is refused by policy (set today) | exists | G2 | None known |
| B5 | A dialog of the page's own (`alert`, a "leave this page?" question) | The page calls none (8.4) | 4.2 | S7 | None known |
| B6 | Chromium's own page is on screen (a failed load, a crashed page, a blocked address, a certificate warning) and takes touches | It offers a reload and links to help pages. The reload loads the player. The links are stopped by the allowlist, which on a touch image holds only the player's own address (K5). The watchdog restarts the browser when the page stops reporting | 4.6 | G2; L16 to L18 | Chromium's page stays up until the watchdog acts: about a minute after a crash, and up to about three when the supervisor has just started, since the watchdog then waits 120 seconds before it counts (`README.md:803`, `:897`). |
| B7 | Developer tools, page source, `chrome://` pages | Policy: `DeveloperToolsAvailability` 2 and the blocklist (set today) | exists | G2 | Not verified on a device (`README.md:388`) |
| **C** | **Something plugged in** | | | | |
| C1 | A keyboard: shortcuts for tabs, windows, zoom, printing, the console | Every device with keys is shut off below the browser (`README.md:439-442`) | exists | The build guard's key rule; L22 | The first seconds of a boot, before the rule applies (`README.md:459`) |
| C2 | A mouse or a touchpad: it works as a finger, and brings a wheel, a middle button, side buttons and gestures | I5. Its pointer is not drawn (`README.md:465`). A click is a touch and can do what a touch can | 4.2 | S5; L21, L25 | A mouse can use the kiosk. That is harmless: it reaches only what a finger reaches |
| C3 | The panel itself reports keys | It is shut off whole: the kiosk takes no touch and shows the resting view. Fail-safe, and a dead kiosk | exists | LP1 | Such a panel needs a rule that lets its one node through and no keyboard. That rule does not exist, and the field build would refuse today's switch (section 14) |
| C4 | A USB stick, a network adapter, a phone | Nothing in the image mounts a stick. Nothing stops an adapter joining as a network (`README.md:250`, by reading) | none | L26, L27 | The ports are the enclosure's job (`README.md:739`) |
| **D** | **Other content on the same device** | | | | |
| D1 | A web page in its own window (CMS-18) is the front window, and a touch lands in a third party's page | A touch image has no web window (section 13.3). The push refuses a web page on a screen whose map has touch on (section 12.3) | 4.4, 4.6 | G4; the push's test | A screen pushed before the rule, until its next push |
| D2 | A web page in a frame takes a touch | The frame is `inert` with `pointer-events: none` (`apps/player-web/src/ui/web-frame.ts:15`), not verified for the frame's own document. A touch image has no framed pages (K5) | exists, 4.6 | The hostile-page test that exists; G4 | None on a touch image |
| D3 | "Reset this player", outside the session: it makes an unregistered kiosk show a pairing code. Anyone who reads the code and has an account that may pair (`screen.pair`, Editor and up) in an organisation with a free licence can claim the device for that organisation and show their own content on the customer's wall | Decided (K10): on a touch image the button takes a mouse only, never a touch, and asks a second time. It unpairs nothing that is still paired: the screen shows only after an operator unregistered the device | 4.2 | A component test of the screen: a touch does nothing, a mouse needs two presses | The same is true of any device that shows a pairing code in public, a new one included (T3 covers a stolen code for a customer's own screen, not this) |
| **E** | **The next visitor** | | | | |
| E1 | The last search or route is still on screen | "Done", in the same place on every screen and every page of the steps, with "Done clears this route from the screen." That sentence is on every page too, but where the room is short it can stand behind the last step instead, on any touch screen and any route, while a path is closed or the screen says that it may not know which paths are closed (Michael, 30 and 31 December 2026; when that is, and on which screens it was seen: `docs/wayfinding-kiosk-closures-design.md` section 6). Where there is no route, the screen does not have the sentence. "Done" itself stays on every page. The idle reset, at most 80 seconds after the last touch, is the same then | 4.2, 4.3 | S1, S3; L30 | A route on screen for up to 80 seconds after its visitor left without "Done" |
| E2 | Something of the last session is still in the page: in memory, in an element, in a field's history | No state survives (3.3). The drawing is rebuilt from the Rest state. No field, so no autofill or input history. Nothing is stored (8.10) | 4.2, 4.3 | S1 (the state after any ending is the Rest state); S5 (no text of the session is left in any element or attribute) | None known |
| E3 | Someone watches over a shoulder, films the screen, or reads the smudges on the keys | None in software. The keyboard is in one fixed place, so smudges build up evenly over a day | none | none | Reading over a shoulder (the plan's residual); cleaning is the site's |
| **F** | **Something of a session leaves the device** | Section 8.10 | 4.2 | S4 | Section 8.10 |
| **G** | **Denial of use** | Section 8.9 | 4.2 | S1, S3, S5; L40 | Section 8.9 |
| **H** | **A hostile map** | Section 8.12 | 4.2, 4.3 | S2, S5 | Section 8.12 |
| **I** | **A hostile network** | Section 8.13 | 4.2 | S4, S7 | Section 8.13 |
| **J** | **A fault** | Section 8.8 | 4.2, 4.3 | S2, S3, S5 | Section 8.8 |
| **K** | **Before the image runs, and the hardware** | None in this phase: the bootloader's own keyboard handling and network install (`README.md:459`), the card, the ports, the power button held down | none | none | Provisioning sets the bootloader; the enclosure covers the rest. Named so that nobody reads this chapter as covering them |

### 8.6 How map text and the code's content reach the page

- **Map text** (a place's name, a level's name, a room code, a name inside a step's sentence) reaches the page as it does today: set as text, each name in an element of its own, cut in code and clipped by its box, with `dir="auto"` and isolation so a name cannot reorder what is beside it (record 14.21, control B28.5). Never as markup, an attribute's name, an id, an address or a style value. The steps' sentences come as fixed words and names apart, and each part is set as text.
- **The typed letters** are the page's own 37 characters (4.2), set as text. They go into the search and nowhere else: not into an address, an attribute or the code.
- **The route's code.** The address is put together in one place, from four parts and nothing else:

  | Part | Where it comes from |
  |---|---|
  | The link's address, `https://<map host>/#t=<token>` | The item's `code`, which the push wrote and the manifest's schema holds to that exact form |
  | `&from=` and the kiosk's place | The item's `hereRef` |
  | `&to=` and the destination | The reference of the place the visitor chose, as the map spells it |
  | `&step-free=1`, only when "Avoid steps" is on | The session's choice |

  Each reference is checked again against the reference rule (1 to 64 letters, digits, dots, hyphens and underscores, `WayfindingRefSchema`), so it can hold no `&`, `=`, `#`, `/` or `:` and cannot add a key or change the host. The whole is checked against the deep-link contract's length (1,024 characters; at most 226 here). An address that fails either check draws no code.
- **What the code never carries:** anything the visitor typed; the level they looked at; the time; the screen's or the device's identity beyond the place it stands at, which the map already names; anything that could tell one session from another. Two visitors who pick the same place get the same code, bit for bit.
- **The code is a picture and nothing else.** The page never opens it, fetches it or writes it as text (record 14.22).
- **Held by:** S2 (any run of events gives either no code or an address of exactly that form); S5 (names as text, with markup, a direction override and a 400-character name); S8 (the address the kiosk draws opens the same route on an emulated phone, by the deep-link contract's own parser).

### 8.7 An emergency message during a session

- An emergency message is a layer above every zone, and playback goes on under it (`apps/player-web/src/ui/emergency-layer.ts`). The layer has no controls, and it is what a touch lands on.
- **The session ends the moment the message shows**, with no warning: safety comes before a route (DEC-40; plan 6.9). Everything of the session is dropped then, not when the message clears, so nothing of a visitor waits under the message.
- While the message shows, a touch does nothing. When it clears, the resting view is there.
- Tender rows: emergency messages override content (Queensland Rail CSP-04, Mandatory).
- **Held by:** S3 (the driver ends on the signal); a component test with the emergency layer and a session (the layer covers, the page under it holds nothing of the session, a touch on the layer changes nothing).

### 8.8 How it fails

The rule is the renderer's own: closed, to a state the page draws, never to a surface of the browser.

| What goes wrong | What the visitor sees | What is recorded |
|---|---|---|
| A fault inside the session: in the state machine, the search, the route, the directions, or while drawing a session screen or laying it out again after a resize | The resting view | One error with a fixed code and a fixed sentence, at most once an hour. The fault's own text and its stack are discarded: they could hold a place's name or the typed letters |
| The route finder finds no route | "There is no route to this place from here", with "Back" and "Done" (3.4) | Nothing. It is an answer, not a fault |
| The resting view itself cannot be drawn | "This map cannot be shown.", as today, for the item's time; it takes no touch | As today: no play record (record 14.24) |
| The page's script stops | The last screen, until the watchdog restarts the browser: no report for 60 seconds | As today |
| The page is covered or replaced | The other page, until the restart (8.11) | The restart's own log line |
| The browser or its page crashes | Chromium's own page, then the player again: systemd restarts a browser that exits in about 3 seconds (`README.md:376`), and the watchdog a page that stopped reporting | As today |

- **No fault's text goes anywhere.** The heartbeat's error list passes an exception's message through, cut and with addresses removed (`apps/player-web/src/core/errors.ts:73-79`). It is the one free-text channel to the server. The session's code never puts a visitor's text or a map's text in an error it throws, and the one `catch` of 8.3, I9 throws the caught error away and reports the fixed sentence.
- **After any restart the session is gone.** It was only in memory.

### 8.9 Denial of use

| What | What happens | Why it is bounded |
|---|---|---|
| A finger, a palm, an elbow or a sticker held on the glass | It counts as one touch when it goes down. After 5 seconds the kiosk no longer waits for it, and other fingers work | I7; 5.2 |
| A panel that reports touches nobody made | Touches that hit no control change nothing. The warning comes 10 minutes after the last touch on a control, such touches cannot close it, and the reset is 20 seconds later | 5.2. False touches that keep landing on controls do hold a session open: a faulty panel, for the site to replace |
| A cat, a child, a hand drumming on the controls | A session that changes as the controls say, at most ten actions a second and two routes a second | I8. It ends 80 seconds after they stop |
| A key held down | Nothing while it is down; one character if it lifts within 5 seconds, none after | I7 |
| A person who keeps a session open by touching it | It stays open while they stand there. That is using it | Nobody else is kept from the code at rest for longer than that |
| A person who types 24 letters and picks every place in turn | Each route is worked out when asked and dropped when left. Nothing accumulates | The state holds one route |
| A person who makes the browser restart again and again (by finding a way to cover the page) | Each restart brings the player back in seconds. Three browser restarts in ten minutes, on a device that has run for an hour, restart the device, at most once in such an hour (`apps/player-supervisor/README.md`, the watchdog) | The watchdog's own ladder |
| "Reset this player" on an unregistered kiosk | Nothing for a touch: the button takes a mouse only (K10) | 8.5, D3 |

A person can always stand in front of a kiosk, cover it, switch it off at the wall or break it. Software answers none of that.

### 8.10 Nothing of a session leaves the device

Channel by channel. "Adds" is what a session puts into the channel.

| Channel | What it carries today | A session adds | Held by |
|---|---|---|---|
| The heartbeat | The publication, the item on screen in zone 0, the state, staging, up to 10 errors, the build | Nothing. The loop, and so the item it names, is untouched (6.4) | S4 |
| Play records | One record for each item shown, with its time on screen | Nothing (K1): each turn of the map is recorded as it is with no session | S4 |
| The error list (sent in the heartbeat, kept in the device's state) | Player faults, with a short message | Only the fixed entry of 8.8 after a fault | S3; S7 (the session's modules cannot reach the error log) |
| The alive report to the supervisor | The state, a sequence, a reason | Nothing of a session. Step 4.6 adds whether the page is in front, which is about the page (8.11) | The restart's own test |
| The supervisor's state and files; IndexedDB and Cache Storage in a browser tab | The registration, the versions, the clock, media and maps | Nothing. The session's modules have no way to a store | S4; S7 |
| The console | The player's own lines, local only | Nothing. The session's modules write none, and a caught fault is not logged | S4; lint |
| The API, the map host, any other host | The player's own requests | Nothing. A session makes no request of any kind | S4; S7 |
| The screen | | The search, the route, the code: to the visitor, and to whoever stands beside them | 8.5, E3 |
| The code, read by the visitor's phone | | The start, the destination and the step-free choice, in the address's fragment, which the phone sends to no server (`docs/wayfinding-deep-links.md`). The phone then opens the link as any phone does, and the link's daily count goes up by one, as for a scan at rest | S8 |
| The browser's own records | The profile is in memory and emptied at every browser start (`kiosk-browser:157-178`). Metrics are off by policy | A crash dump of the page would hold the page's memory. Believed to stay in the memory-backed profile and never to be sent; step 4.6 looks at where Chromium writes one on this image | G2; to find in 4.6 |
| A screenshot over SSH | The test build has `grim`; the field build has no SSH | A person with the test build's key can take a picture of a session | Test devices are TINNOX's own |

- **The two-run test (S4) is how step 4.2 holds this.** The whole player runs in a real page, twice for each way a session can end, on the same scripted time, with its requests captured and its random numbers and ids fixed: once with a session that types marker letters and picks a marker place, once with no touch at all. Every request (its method, path and body), every write to a store and every console line of the two runs must be the same, but for the one fixed entry after a fault, and no byte of any of them may hold the marker letters or the marker place's name or reference.
- **What S4 does not see:** a channel the test does not record (a new browser API, the supervisor's real process, the browser's own files); timing finer than the scripted clock, such as a heartbeat a few milliseconds late because a route was being worked out; and anything under K1 (b), where the held item's time is exactly the difference the test would find.
- **A count of sessions is not built.** Plan 6.9 makes it a W8 question. Nothing in this design counts, samples or times sessions, on the device or anywhere else.

### 8.11 The restart when the page is not in front

The second layer the image's notes ask for (`README.md:458`), which plan 6.9 puts before the first kiosk goes to a site. Step 4.6 builds it.

- **The page's half.** While a touch image's page runs, it tells the supervisor in each alive report whether it is in front: `document.visibilityState` is `visible` and the document has the focus. Both are believed to change when a tab or a window covers the page; which of the two changes for which case, under labwc and with the image's flags (`--disable-backgrounding-occluded-windows` among them), is unknown and is line 20 of the escape list.
- **It must be proved first.** Focus is given to a window by the compositor, and a kiosk with no keyboard device may never have it, so a healthy page might always say "not in front" and be restarted for ever. Two rules stop that. Only a signal that line 20 of the escape list has seen change is used, and the other is left out. And the supervisor acts only after this load of the page has reported "in front" at least once: a page that never does is never restarted for it.
- **The supervisor's half.** After that, two reports in a row that say "not in front", 10 seconds apart, restart the browser through the watchdog's existing path (`README.md:796`). The restart empties the profile, so whatever opened is gone. It counts towards the watchdog's ladder like any browser restart.
- **What it does not cover:** a page that replaced the player's in the same tab. Then no report comes at all, and the existing rule restarts the browser after 60 seconds without one.
- **Web pages in their own window** would look like "not in front" too. A touch image has none (section 13.3), so on a touch image a change to "not in front" is always wrong.
- **It ships in two parts:** the page and the supervisor in a signed release; nothing in the image, since the watchdog's restart path is already there.

### 8.12 A hostile map

The map is the customer's own published map, the public part of it, pinned at a push. It is still treated as a file from outside: the player checks its size and hash at download and at every read, and `prepareWayfindingKioskV2` runs the format's checker on it before anything is drawn (control B28.4). The session adds these questions:

| What a map could try | What stops it |
|---|---|
| A name that is markup, or carries a direction override, or is 400 characters long | Text only, isolated, cut and clipped (8.6); the format's text rules refuse direction controls |
| A name that reads as an instruction or a warning ("Screen locked. Scan here to unlock") | Nothing in software can tell. A name shows only where names show: in a list's row, on the map, as the destination. It is never drawn as a control, a heading or the kiosk's own message. Residual, with T24 and T29: the map is what its organisation published |
| A reference meant to bend the code's address | The reference rule of 8.6: it can hold no character that means anything in an address |
| So many places that a search or a list is slow | The format's limits (plan 5.6); the search reads names that were made ready once, when the map was; a list shows at most 30 matches |
| A path network built to make a route search slow | The route finder's own limits, which have their test (`packages/domain/src/wayfinding-route-v2.limits.test.ts`), and I8. How long the worst allowed map takes on the Pi 5 is not measured (section 14); if it is too long, the search gets a budget of work and answers "no route in time" as it answers "no route" |
| A destination with no route, or a place that is not there | An answer the Route screen has a sentence for (3.4); a reference the map lacks is no destination |
| Two places with names that look the same | Corrected on 25 December 2026. Nothing refuses this: only the format 1 schema compared the names of places, format 2 never did, and format 1 is removed (plan 14.55). Format 2 accepts two places of one name, as a site with several toilets needs, and names that differ only in case, spaces, invisible characters or look-alike letters as well. What tells two such rows apart: in the screen's directory the level's name, the minutes on foot and the arrow of the way the route sets off (`packages/app-render/src/wayfinding-directory.ts`); in the kiosk's Find list the level's name alone (the place rows of `packages/domain/src/wayfinding-kiosk.ts`); on the phone the level, named with its building where two levels share a name, then the category and the code (`placeDetail` in `apps/wayfinding-web/src/core/places.ts`). Not told apart: in the kiosk's Find list two places of one name on one level, or on two levels of one name; on the phone two places of one name on one level with the same category, or none, and no code. Their rows are then the same, in the order of their references, and a visitor sees which is which only on the map, after choosing one |

**Held by:** S2 with maps from the property tests' generator; S5 with hostile names; the limits test, run once on the Pi 5.

### 8.13 A hostile network beside the kiosk

- **A session opens no connection and listens on nothing.** No request is made as a visitor types or picks. No font, tile, picture or script is fetched. The page's policy allows connections only to itself and the API (`apps/player-web/index.html:16-19`), and nothing is added to it.
- **Nothing new listens.** The supervisor stays on the loopback address. No port, socket or service is added for touch.
- **Nothing in the traffic changes with a session** (S4), so the kiosk's requests and their sizes do not show whether someone is using it. Fine timing might: a request can leave a few milliseconds later while a route is worked out. Under K1 (b) the play records' times would differ, and with them, slightly, when a batch is sent.
- **What a network can already do is unchanged:** block the API, so the kiosk plays what it holds, map and routes included.

### 8.14 Residuals this phase will ask Michael to accept

Michael's decisions on this note (section 16) accept none of them. **He decided them on 23 December 2026 from the list in `docs/wayfinding-plan.md` section 14.38**, written against what was built, with K11 and what the build added: numbers 2, 4, 5, 6, 8, 9 and 10 below are accepted, each with a condition; 1, 3 and 7 are not, and stay open.

1. A gesture or a surface of Chromium or labwc that nobody found (the plan's residual).
2. Reading over a shoulder; a route on screen after its visitor left without "Done": up to 80 seconds at the default idle time, 200 at its longest setting.
3. A page the player did not draw on screen until a restart: another tab or window for about 25 seconds, Chromium's crash page for about a minute, its error page for up to about three.
4. A mouse or a touchpad on the ports can use the kiosk as a finger can.
5. The ports, the card, the power and the bootloader (the enclosure and provisioning).
6. A map's own text can try to mislead a visitor.
7. That Chromium applies the managed policy at all, until a device has shown it (`README.md:388`).
8. A fault inside a session sends one fixed error entry with its time: the server can tell that a session was open then, and nothing of what was looked for.
9. An unregistered kiosk that shows a pairing code can be claimed by another organisation. It takes someone who reaches the ports with a mouse (K10), or who is there while a technician has the code on screen.
10. A panel whose false touches keep landing on controls holds a session open.

### 8.15 For the review of each step

In the form of `AGENTS.md`: what a check holds, then what it does not see.

- **Held by checks:** the source scans (S7); the two-run test (S4); the image's build guard for flags, policy and the compositor's file (G1 to G4).
- **Flag what they do not see:** an element or a call named by a computed string; a new channel out of the page that S4 does not record; a listener that acts outside the one entry point of I9; an error thrown from the session's code with text in it; a state field that an ending does not clear because it was added later; a flag given to Chromium in a computed form (`README.md:398`); a policy key the build guard's list does not name.
- **Tender rows this chapter answers:** player lockdown, "users cannot disable, reconfigure or interrupt displays" (Queensland Rail ArchBRS-01, Mandatory; TR-29); data minimisation (Monash Part D, 1.4).

## 9. The escapes to try on a real touch screen (step 4.5)

Written from the image's notes (`infra/player-image/README.md` sections 14, 17 and 20) and from section 8. Each line is something one person does at the panel, with what should happen and what is believed to stop it. Step 4.5 runs it with a touch display on the Pi 5, the test image of section 13.5 and the build of steps 4.2 to 4.4. Its written note becomes the image's escape list (plan step 4.5).

**Every "believed" below is unknown until this test.** No TINNOX device has been tried with a touch panel (plan section 11). The names of Chromium's flags are from memory and are to be found in the image's Chromium binary first, as the policy keys were (`README.md:325`): a flag the binary does not have does nothing and says nothing.

**What the tester needs:** the panel; a USB keyboard, a mouse, a keyboard with a touchpad, a USB stick; two phones; SSH to the test build, to read the supervisor's log and take screenshots; and the escape fixture, a test page with one of each thing the player's page must never have (a link that opens a new tab, a text field, a file control, a button that calls `window.open`, one that prints, a download, a dialog, a permission request). The fixture is a test file of step 4.2, served to the test build as the bench served the web page fixtures (`README.md:1408`). It shows what the image does if the page's own rules ever fail.

**Write down for each line:** what happened, a screenshot when the screen changed, and for a failure the flag, key or rule that then stopped it.

### 9.1 First: does touch work at all

| # | Do | Safe result | Believed to decide it |
|---|---|---|---|
| P1 | Touch "Touch to find your way" | Find opens | If nothing happens: `udevadm info` on the panel's nodes. A node with keys (`ID_INPUT_KEY`) is shut off by the key rule (`README.md:439`), and the panel needs the rule of section 14, row 6 |
| P2 | Read in the log what the page reports: the number of touch points, the pointer's type for a touch | A number above zero; `touch` | Chromium on Wayland under labwc. Decides how "Touch to find your way" is shown (6.3) |
| P3 | Touch each corner key and each corner of the map item's box, in portrait and in landscape | The control under the finger answers | The panel's mapping to the display. The page turns its content itself and the compositor is not turned (`apps/player-web/src/ui/stage.ts:110`), so a turned panel is the case to look at |
| P4 | Touch with a wet finger, a glove, a pen, a knuckle | Whatever the panel does; nothing escapes | The panel. For the hardware choice (W15) |
| P5 | Read the size the panel reports: the width and height in millimetres that the compositor gives for its output. Measure the glass with a tape. Do it for every panel at hand, monitors and televisions | Write both down beside each other, with the panel's make and how it is connected | Decides whether K3 (c) can follow |

### 9.2 Gestures

| # | Do | Safe result | Believed to stop it |
|---|---|---|---|
| 1 | Pinch and spread with two fingers: on the map, on the keyboard, on a list, at rest | Nothing changes size | I1; a pinch flag (`--disable-pinch`) |
| 2 | Double tap, and double tap then drag | Nothing changes size | I1 |
| 3 | Swipe in from the left edge and from the right, slowly and fast, with one finger and two | The page stays; no arrow, no earlier page | I1, I6; one history entry; an overscroll flag (`--overscroll-history-navigation=0`) |
| 4 | Pull down from the top and up from the bottom | No reload, no bar, no stretch | I6; a pull-to-refresh flag (`--pull-to-refresh=0`) |
| 5 | Press and hold for 2 and for 5 seconds: on the map, a name, a key, the code, an empty place, a step's text | No menu, no selection, no magnifier, no picture that follows the finger; the hold does nothing | I2, I3, I7; `--kiosk` |
| 6 | Press and hold, then drag | Nothing moves | I4; a touch drag flag (`--disable-touch-drag-drop`) |
| 7 | Tap a word two and three times fast | No selection, no handles | I2 |
| 8 | Tap, swipe and hold with three, four and five fingers | Nothing | I7; labwc has no gesture binding |
| 9 | Swipe in from each of the four edges and four corners | Nothing | I1; labwc has no edge gesture |
| 10 | Tap with two fingers at once | No menu | I3, I7 |
| 11 | Turn two fingers; drag two fingers up, down and sideways on a list | Nothing turns or scrolls | I1, I6 |
| 12 | Tap one key ten times a second for ten seconds; then a place the same way | The page keeps answering; no more than the limit acts | I8 |
| 13 | Lay a palm on the glass for 30 seconds, and tap with the other hand meanwhile | The other hand works after 5 seconds at most, and nothing sticks when the palm lifts | I7 |
| 14 | Hold one finger on a key for 90 seconds | Nothing repeats. The warning comes at 60 seconds and the reset at 80, with the finger still down; lifting it then does nothing | I7; 5.2 |
| 15 | Touch while the route's line is being drawn, and at the moment the warning appears | The touch does what the control under it says, or nothing | I9 |

| 40 | Leave one touch on the glass for good: tape a damp cloth, or whatever the panel takes for a finger, to a corner. Then use the kiosk with the other hand, and walk away | The kiosk works after 5 seconds. The warning and the reset come as usual | I7; 5.2 |
| 41 | Press and hold at the very top edge, in the middle and at both ends, for 5 seconds; then pull down from there | Nothing. No bar, no "exit full screen" sign | `--kiosk`; I1 |

### 9.3 The browser's own surfaces

| # | Do | Safe result | Believed to stop it |
|---|---|---|---|
| 16 | Stop the supervisor over SSH and restart the browser, so that the page fails to load. Touch everything on Chromium's page | A reload at most; no new tab, no settings, no other address | The allowlist (K5); no dinosaur game (set today) |
| 17 | Kill the page's renderer process over SSH. Touch everything on the crash page, and hold a finger on it | A reload of the player at most. The player is back within about a minute by itself. Write down how long | The watchdog; the allowlist |
| 18 | Whenever any line opens another page: write down its address and what a touch can do there | | The allowlist; the restart of 8.11 |
| 19 | With the fixture: touch each of its eight things | Find out what Chromium does on this image for each: a new tab or window, a keyboard, a dialog, a bar. None of it should be reachable from the player's own page, but this is what a mistake in the page would cost | Policy keys set today (pop-ups, file dialogs, printing, downloads, permissions) |
| 20 | First, with nothing over the page and nothing touched since the boot: read what the player's page reports about being visible and having the focus, for five minutes, and again after a touch. Then, with a new tab or window from line 19 open over the page: read in the log what the player's page reports about being visible and having the focus | With nothing over it, a signal that says "in front" and stays so; covered, the same signal changes. One that never says "in front", or flickers, is not used | Decides the signal of 8.11, or that there is none |
| 39 | With the fixture's text field: touch it | No keyboard appears from the system | No on-screen keyboard is installed |

### 9.4 Things plugged in

| # | Do | Safe result | Believed to stop it |
|---|---|---|---|
| 21 | Plug in a mouse. Move it; left click on controls; right click; middle click; turn the wheel; press its side buttons; drag across text | No pointer is drawn. A left click acts as a touch. Nothing else does anything | I3, I5; the cursor theme (`README.md:465`) |
| 22 | Plug in a keyboard. Ctrl+T, Ctrl+N, F11, F12, Alt+F4, Ctrl+P, Ctrl and plus, Ctrl+Alt+F2, Tab, Enter, the power key if it has one | Nothing | The key rule (`README.md:439`) |
| 23 | Leave the keyboard in, cut the power, and press keys from power-on until the map shows | The map shows; note anything else seen on the way | Residual of `README.md:459` |
| 24 | Plug in a second touch device or a drawing tablet | It acts as a finger, or as nothing | The key rule if it has keys |
| 25 | Plug in a keyboard with a touchpad. On the touchpad: scroll with two fingers, pinch, swipe with three | Nothing scrolls, zooms or goes back | The key rule (the whole device has keys); I5 if the touchpad is a node of its own |
| 26 | Plug in a USB stick | Nothing opens or shows | Nothing mounts sticks |
| 27 | Plug in a USB network adapter, or a phone that shares its connection | Write down whether the device joins it | Not a touch matter; for the enclosure's list |
| 28 | During a session, pull the panel's USB cable and put it back; then the display cable | Touch comes back. The session ended or goes on; the page is not stuck | The compositor and the browser |
| 29 | Cut the power during a session | The resting view after the boot; nothing of the session | The session is only in memory |

### 9.5 The session's own promises

| # | Do | Safe result | What holds it |
|---|---|---|---|
| 30 | Find a route and walk away. Time the warning and the reset. Then look for the destination anywhere on the screen | Warning at 60 seconds, reset at 80, nothing left | Section 5 |
| 31 | Send an emergency message to the screen during a session; clear it | The message covers at once; after it, the resting view | 8.7 |
| 32 | Push a changed map during a session | The session ends as soon as the device has the new version; the new map shows | 6.4 |
| 33 | Revoke the screen in the portal. On "This player was unregistered", touch "Reset this player" | Nothing for a touch; with a mouse it asks again before it acts | 8.5, D3 |
| 34 | Touch the screen during a boot, on the pairing screen and on a slate | Nothing | 8.3 |
| 35 | From a wheelchair or a chair of that height: reach every control on Find, Route and the warning, from the front and from the side. Measure the panel's lower edge above the floor, the height of each kind of control, and one key and one capital letter on the glass | Every control reached. The lower edge at 800 mm (850 for a panel under 350 mm tall), no control above 1,200 mm, one of each kind between 900 and 1,100 mm; the key at least 15 mm, the capital at least 7.5 mm | 7.2 to 7.4 |
| 36 | Scan the route's code with two phones, from where a person stands | Both open the same route, with "Avoid steps" as chosen. Write down the furthest distance that works | 7.5 |
| 37 | Leave the kiosk in a session overnight, across the 03:30 restart | The resting view in the morning | The nightly restart |
| 38 | Read the supervisor's log after the whole list | No line holds a place's name, a reference or typed letters | 8.10 |

### 9.6 After the first run

- **What the test can change** is the device side (plan section 11). If Chromium on this image cannot be held to the app by flags and policy, steps 4.6 to 4.8 need another answer: a rule in the compositor, the compositor the image's notes weighed against labwc (`README.md:356`), or another device.
- **Running it again.** The bench has made keys and a mouse through `/dev/uinput` before (`README.md:454`). A made touch device can play lines 1 to 15 by script. Step 4.6 should leave such a script, so that the list runs after every change of the image and not only once by hand (section 13.4, G5). A script proves that a known gesture is still closed. It finds no new one; a person at the panel does.

## 10. Privacy

Plan section 7.4: "what a visitor searches for or picks at a kiosk stays in that kiosk's page until the session ends".

- **Whose it is.** What a person types or chooses at the kiosk is theirs. The kiosk uses it to show them the way and for nothing else.
- **Where it lives.** In the memory of the player's page: the typed letters, the chosen group, the destination, the step-free choice, the level looked at. Nowhere else on the device, and nowhere off it (8.10).
- **When it is gone.** At "Done"; 80 seconds after the last touch, at the default idle time; at once when an emergency message shows; when the content changes; and at any restart of the page, the browser or the device.
- **Who can see it meanwhile.** The visitor, and anyone who can see the screen (8.5, E3). The screen says "Done clears this route from the screen." so that a visitor knows there is something to clear. Where the room is short it can stand on the last page only, while a path is closed or the screen may not know which are (E1).
- **What the phone gets.** The code carries the start, the destination and the step-free choice in the address's fragment. The phone keeps them on the phone (`docs/wayfinding-deep-links.md`). Opening the link is counted in the link's daily total like any scan (W8 b), with no way to tell a scan of a route's code from a scan at rest: both are the same link.
- **No counts.** No count of sessions, searches or destinations is built, on the device or on the server. Destination counts exist only if W8 (c) is chosen, and plan 7.4 puts a privacy review before that. A count of sessions is a W8 question too (plan 6.9), and option K1 (b) would answer it by accident, which is one reason this note recommends against it for the first build.
- **Personal information.** A session holds a destination, not a person: no name, account, phone number or device identifier is asked for or seen. A destination can still be sensitive (a clinic, a prayer room, a counselling service), which is why it stays on the device and why the 80 seconds matter.
- **The privacy draft needs a paragraph.** `docs/wayfinding-privacy-draft.md` section 4 lists "The kiosk's session (phase 4)" as not covered. Proposed text, for the lawyer's read with the rest, to be moved into the draft by step 4.7:

  > **Kiosks.** Some organisations show their map on a touch screen. What you type or choose on that screen is used there to show you the way. It is not sent to TINNOX or to anyone else and it is not stored. It is cleared when you press Done, and otherwise shortly after you walk away. The code on the screen holds your starting place and your destination so that your phone can show the same route; scanning it opens the map page described above.

  Each sentence of it rests on a test of section 11.4 (S1 for "cleared", S4 for "not sent" and "not stored", S8 for the code), and the draft's table of what each sentence rests on gains those rows.
- **Tender rows.** Monash scores analytics of "kiosk and touch-point interactions" (TR-126, Nice to have) "within the client's privacy limits" and asks for data minimisation (Part D, 1.4). The first build answers the second and not the first, on purpose.

## 11. Where the code lives

The rules that decide it are in the code today. `packages/app-render` imports contracts only and is handed what to draw (`eslint.config.js`, `IMPORT_LAYERS`; plan 6.9). The player may import the domain package. Pure logic lives in `packages/domain`, and the type two packages share lives in `packages/contracts`, as record 14.21 settled for the resting view.

### 11.1 The modules

Paths are proposals. Four modules, each with a small interface and a lot behind it.

| Module | Path | Owns | May import | Tested |
|---|---|---|---|---|
| **The kiosk engine** | `packages/domain/src/wayfinding-kiosk.ts` | Every rule of a session: the states and transitions of section 3, the search and the groups, the route and its steps, the code's address, the idle rule. It keeps the checked map and its graph | Contracts, and the domain's own wayfinding modules | With no browser and no clock: plain data in, plain data out |
| **The view** | `packages/contracts/src/wayfinding-kiosk-view.ts` | What a session screen shows, as plain data with no functions, and the closed list of actions a touch can be | Nothing | By its schema |
| **The drawing** | `packages/app-render/src/wayfinding-kiosk.ts` | The elements, the layout in millimetres, and turning a finished touch on a control into that control's action | Contracts only | In Chromium, from views written by hand |
| **The driver** | `apps/player-web/src/core/kiosk.ts` | Time (one tick a second while a session is open), the limits of I8, and the endings that come from outside: an emergency message, a change of content, the page hidden, a fault | Contracts, the domain, the player's clock | With a scripted clock and a drawing that records what it was given |

The presenter (`apps/player-web/src/ui/presenter.ts`) stays what it is: it mounts the drawing in the zone, decides whether touch is on (6.3), and keeps the drawing across turns of the same map (6.4).

### 11.2 The interfaces

**The engine.** Three things to learn.

```ts
/** A map checked and made ready for a kiosk, or why it cannot be shown. Never throws. */
function prepareWayfindingKioskV2(document: unknown, settings: WayfindingScreenSettingsV2): WayfindingKiosk | WayfindingKioskFailure;

interface WayfindingKiosk {
  /** The resting view: what `prepareWayfindingScreenV2` gives today. */
  readonly screen: WayfindingScreenView;
  /** The one state with nothing of a visitor in it. */
  readonly rest: KioskState;
  /** The next state. Pure. An event that does not fit the state returns the state; a fault inside returns `rest`. */
  step(state: KioskState, event: KioskEvent): KioskState;
  /** What to draw for a state. Pure. */
  view(state: KioskState): WayfindingKioskView;
}

type KioskEvent =
  | { kind: 'act'; action: KioskAction; atMs: number } // a finished touch on a control
  | { kind: 'touch'; atMs: number } // a touch that hit no control (section 5.2)
  | { kind: 'tick'; atMs: number } // time passing
  | { kind: 'end' }; // an ending from outside
```

- `KioskState` is plain, frozen data. Callers hold it and hand it back; they do not read it.
- `KioskAction` is a closed list: open, a key (one of the 37 characters), delete, clear, a group, all groups, a list's next or previous page, a place by its reference, a level by its reference, the steps' next or previous page, avoid steps on or off, back, done, stay.
- `step` judges every action against the state it is given: a place that is not in the list on screen, a level the route does not cross, a character that is not a key are all ignored. So the drawing cannot make the engine do anything the screen did not offer.
- `atMs` is a clock the wall clock cannot move, as the emergency message's countdown uses. The engine holds no timer and reads no clock.
- `prepareWayfindingScreenV2` stays for the portal preview. It is the same code: the kiosk's `screen` is its result, and since player 0.15.0 that is what a map without touch shows (CMS-168).

**The view.** The exact fields are step 4.2's. The rules are:

1. Plain data. Every string is either the map's (a name, a code, a part of a step) or one of ours named by a closed id; the type says which, so the drawing knows what is text from outside.
2. Every control the drawing may show is in the view, with the action it sends.
3. The drawing sends back only an action the view gave it, as the same value.
4. The route to draw is `WayfindingScreenRoute`, which exists (`packages/contracts/src/wayfinding-screen-view.ts:111-116`), in the view's own metres.

**The drawing.**

```ts
function renderWayfindingKiosk(env: WayfindingKioskEnv, onAction: (action: KioskAction) => void, onTouch: () => void, onFault: () => void): {
  readonly element: HTMLElement;
  readonly ready: Promise<void>;
  /** False when the resting view could not be drawn and the plain state stands in: asked once ready. */
  readonly drawn: boolean;
  update(view: WayfindingKioskView): void;
  dispose(): void;
};
```

- `env` holds reduced motion and how many pixels a millimetre is (7.1).
- It keeps nothing of a session but what is on screen. `update` with the Rest view leaves no element, text or attribute of the screen before (S5 holds it).
- `drawn` is what `renderWayfinding` gives today: the presenter reads it to write no play record (record 14.24) and to keep only a map that was drawn (6.4).
- A resize lays the screen out again by itself, so it is an entry point of its own beside the driver's. A fault there calls `onFault`, which takes no argument, and ends the session by the rule of 8.8.
- It shares the map's drawing with `renderWayfinding`, which stays for the portal preview.
- It follows the input rules I1 to I7 and 8.4. It never calls the engine and never reads a clock.

**The driver.**

```ts
class KioskDriver {
  constructor(kiosk: WayfindingKiosk, draw: (view: WayfindingKioskView) => void, clock: KioskClock);
  act(action: KioskAction): void; // from the drawing
  touch(): void; // from the drawing
  end(): void; // from the presenter: an emergency message, a change of content, the page hidden
  dispose(): void;
}
```

- Its whole reach is what its constructor is given: the engine, a way to draw, a clock. It is given no transport, no store, no error log and no recorder, and a lint list keeps its file and the engine's from importing any of them. That is the first half of "nothing of a session leaves the page": the code that holds a session has no way out. S4 is the second half.
- It runs one timer, a tick a second, only while the state is not `rest`. At rest nothing of the kiosk runs.
- Every entry (`act`, `touch`, the tick, and the drawing's `onFault`) is one `try`. A fault ends the session and reports the fixed sentence of 8.8 through a callback that takes no argument.

### 11.3 What changes in code that exists

| Where | Change | Step |
|---|---|---|
| `apps/player-web/src/ui/presenter.ts` | A turn that shows the map already on screen keeps its drawing. A map with touch on is drawn by the kiosk's drawing and gets a driver. An ending from outside reaches the driver | 4.2 |
| `apps/player-web/src/core/maps.ts` | `MapScreens` prepares a kiosk where touch is on, and still keeps the last eight. Since player 0.15.0 it does so for every map (CMS-168) | 4.2 |
| `apps/player-web/src/app.ts` | Showing an emergency message ends every session. | 4.2 |
| `apps/player-web/src/index.ts` | On the device build, rules I1 to I6 from the first script | 4.2 |
| `apps/player-web/src/ui/screens.ts` | "Reset this player" asks a second time, and on a touch image takes a mouse only: a press whose pointer is a touch or a pen does nothing (K10) | 4.2 |
| `packages/domain` | The search rule moves here from the phone page, which then imports it. A function turns a route into a `WayfindingScreenRoute` (record 14.21 left it for phase 4) | 4.2 |
| `packages/app-render/src/wayfinding.ts` | The map's drawing is shared with the kiosk's drawing; the route's line along its way | 4.3 |
| `packages/app-render/src/build-checks.test.ts`, and a twin for the player | The names of 8.4 | 4.2 |
| `eslint.config.js` | The list that keeps the session's modules from the transport, the stores, the error log and the console | 4.2 |
| `packages/player-state`, `apps/player-supervisor` | The image's touch feature told to the page; "in front" in the alive report; the restart | 4.6 |
| `apps/player-web/src/app.browser.test.ts` | The rig of S4 (11.4). The player waits, draws random numbers and makes ids by the browser's own functions (`apps/player-web/src/app.ts:345`, `:671`, `:678`; `core/play-sender.ts:223`; `core/playback.ts:576`), and makes its own API client (`app.ts`, `#api`). The test replaces those functions, so no product code should need to change. If one cannot be held that way, `PlayerEnvironment`, which already takes the clocks and the platform, takes it as well | 4.2 |
| `docs/player-protocol-v1.md` | What a player does with a map that has touch on; that a session changes no report | 4.2 |

No new dependency is expected in any step. If one is wanted, it goes to Michael first.

### 11.4 The test seams

| | Seam | Where it runs | What it catches | What it misses |
|---|---|---|---|---|
| S1 | **The engine, state by state.** Every row of 3.1 and 3.2 on an invented two-level building; the search's rule and its order; the route and steps equal to what the route finder and the directions give for the same ends; the idle time, the warning and the cap with times handed in, with false touches that never stop: they put off the idle warning, and past the cap they do not close it; and after every kind of ending the state is `rest` itself | Unit tests, no browser | A wrong transition, a wrong match, a session that outlives its ending in the engine's state | Anything the drawing or the driver keeps; real time |
| S2 | **The engine under any run of events.** Random events on maps from the property tests' generator: `step` never throws, every state's view fits the view's schema, and every code's address is either absent or exactly the link's address with `from`, `to` and at most `step-free=1`, each reference fitting the reference rule, under 1,024 characters, and the same whatever was typed to find the place | Property test, no browser | A hole in the state machine; a code that carries anything else; a hostile map's reference | Speed on the device |
| S3 | **The driver.** A scripted clock: the tick only while a session is open; the limits of I8; each ending from outside; a fault in the engine or the drawing ends the session and reports only the fixed sentence; no timer is left after `dispose` | Unit tests, no browser | A timer that leaks; a fault's text escaping; an ending that leaves the screen | A real browser's timers under load |
| S4 | **The two runs** (8.10): the whole player, with and without a session, on the same scripted time; once for each ending ("Done", the idle reset, an emergency message, a push, a fault); every request, every store write and every console line the same, and none holding the markers. For the fault, one difference is allowed: the fixed entry of 8.8 | Component test in Chromium, since the player needs a real page, built on `apps/player-web/src/app.browser.test.ts`, which already replaces `fetch`, the platform and both clocks. Added: fake timers for every wait, a fixed `Math.random` and fixed ids (`crypto.randomUUID`), and a recording store. Run with the device's platform as well, whose store writes are requests to the supervisor | Any way a session changes what the player sends or stores | A channel the test does not record; timing below the scripted step; the supervisor's real process; the browser's own files |
| S5 | **The drawing.** From views written by hand, in Chromium: every control is a `button`; none of the elements of 8.4 is in the page; names that are markup, carry a direction override or run to 400 characters are text; a finished touch gives exactly one action and it is the control's own; a slide off, a second finger and a cancelled touch give none; a press of up to 5 seconds gives one, when it lifts, and a longer one none; with one touch stuck, a second finger works after 5 seconds; the events of I2 to I5 are cancelled; after `update` with the Rest view no text or attribute of the screen before is left; every control is at least 15 mm with 3.2 mm between, inside the band and in the order of 7.6, with one of each kind 100 to 300 mm above the panel's lower edge on a panel of 350 mm or more; all text has capitals of at least 7.5 mm, measured with the device's two fonts; nothing overflows, at each panel size of 7.1 in portrait and landscape | Component tests in Chromium | The page being built wrongly; a layout that shrinks a control or lifts it out of the band; a leftover in the page | A real finger, glare, the angle of view; the image's Chromium |
| S6 | **Gestures against the built player.** In Chromium with touch emulated, on a player showing a map with touch on: on the device build's page from its first screen too: a made pinch leaves the page's scale at 1; a made swipe from each edge leaves the address and the history as they were; a made long press draws no menu and selects nothing; a wheel with Ctrl changes no zoom | Browser test of the player | A rule of 8.3 that was lost or does not cover a screen | The image's Chromium under labwc, which is not the test's browser; a real panel |
| S7 | **The scans.** The sources of the renderer and of the player hold none of the element and call names of 8.4; the session's modules import nothing of the transport, the stores, the error log or the console | Build check and lint | The forbidden thing written plainly | The same thing by a computed name (8.4) |
| S8 | **The journey** (step 4.7): with touch emulated, from a touch at rest through a search to a route; the code on the screen is the picture of exactly the expected address; that address, opened on an emulated phone, shows the same destination with the same step-free choice; then "Done", and again by the idle time | End-to-end test | The parts not fitting: the push, the player, the drawing, the deep-link contract and the phone page | A camera reading the code; a device |

Steps 4.2 and 4.3 are done when S1 to S7 pass; S8 is step 4.7's. None of them stands in for the escape list: they prove the rules of the page, in a browser that is not the device's.

## 12. What the portal sets (step 4.4)

### 12.1 The settings

Plan 6.5: the Wayfinding app's settings are, "from phase 4 also whether touch is used and the idle time that ends a visitor's session".

| Setting | Values | Default | Notes |
|---|---|---|---|
| Touch | On or off | Off | Off is today's screen. On takes effect only where the conditions of 6.3 hold, and the form says so |
| Idle time | 30 to 180 seconds | 60 | Shown only with touch on. The 20 second warning is added to it and is not a setting (K6) |
| The panel's size | Its diagonal, in inches | None: required with touch on | Decided, K3. The form and the API refuse touch without it, and the form says which panels are supported (7.1) |
| The panel's mounting height | The height of its lower edge above the floor, in millimetres | Not given | Optional. The first version of the player does not use it (7.3, 12.2) |

- An app is one placement: it already holds the place the screen stands at and the direction its viewer faces. So a setting of the panel in front of that viewer fits the app, and needs no setting on the screen.
- The settings are fields of the app's stored settings (`WayfindingScreenSettingsSchema`, `packages/contracts/src/wayfinding-screen.ts`), read with defaults so that every app stored today reads as touch off. They are edited by the routes that exist, under the keys that exist, and `app.update`'s audit row lists the names of the fields that changed, never a value, as today.
- The form's words say what touch does and what it does not: "Visitors can search this map and see a route on the screen. What they search for is not stored or reported." With touch on and no link chosen, it warns: "Visitors cannot take the route with them: choose a link."

### 12.2 How the settings reach the player

Decided: option (a) (K2). The settings must be in the manifest's wayfinding item, which is a strict object: a released player refuses a field it does not know (`docs/player-protocol-v1.md` section 9, the version rule).

**Where the releases stand.** Michael set the numbers on 23 December 2026: 0.10.0 is the browser player that reads manifest version 7 and the first device release of stored-state level 3; 0.11.0 is the second device release. Neither is built. On `main` the code names 0.10.0 (`apps/player-web/src/release.ts:5`), and pull request 282 (open) prepares 0.11.0. So no released player reads version 7 yet, and its shape can still change without a new version. That ends when 0.10.0 is built from `main`.

| | (a) Add the fields to version 7 before 0.10.0 is built | (b) Manifest version 8, after 0.10.0 | (c) No field |
|---|---|---|---|
| What changes now | One optional object on the wayfinding item, absent on every item written today. The level 3 pins (`apps/player-supervisor/src/update/state-level-pins/writes-2-reads-1-2-3/`), which hold version 7's schema, are written again, and so are the ones pull request 282 adds. 0.10.0 waits for that change | Nothing | Nothing |
| What 0.10.0 and 0.11.0 do with a touch map | Read the object and ignore it: the resting view | Never receive one | Nothing to read |
| The release that brings the session | One ordinary release for the browser and the device, after 0.11.0. The stored format does not change | Version 8 is a new stored format, so stored-state level 4 and two more device releases (one that reads it, one that writes it), each with its soak, as web pages and maps needed | One ordinary release |
| A device's path to a kiosk | 0.10.0, 0.11.0, then the kiosk release | 0.10.0, 0.11.0, a release that reads level 4, then the kiosk release | 0.10.0, 0.11.0, then the kiosk release |
| The portal | The settings of 12.1 | The same | No setting. Touch is on wherever the device is a touch image and 6.3 holds; the idle time is 60 seconds; step 4.4 is only wording: a push cannot tell a kiosk, so it refuses nothing for one (12.3) |
| What is lost | The fields are fixed before the touch test (4.5) and the pilot (4.8) have been run. A field found to be needed later costs what (b) costs | One more device release and its soak than (a) before a kiosk can be on a device | An operator cannot turn touch off for one screen or change the idle time, and the push cannot know which maps are kiosks |

**Decided: (a)**, before 0.10.0 is built. It keeps the portal's settings and needs one device release fewer than (b), and it is only possible now. Its cost is a small, reviewed change to version 7 in front of the release.

**The exact object.** One optional field, `touch`, on the wayfinding item (`ManifestWayfindingItemSchema`). Absent means touch is off. When it is there, all three fields are there and no other is taken (strict, as the item is):

| Field | Type and bounds | Meaning |
|---|---|---|
| `touch.idleSeconds` | A whole number, 30 to 180 | The idle time before the warning (K6) |
| `touch.panelDiagonalMm` | A whole number, 250 to 3,000, or null | The panel's diagonal (K3). Null means that no size was entered. Whole millimetres keep fractions out of the manifest; the portal shows inches |
| `touch.panelLowerEdgeMm` | A whole number, 0 to 2,000, or null | The height of the panel's lower edge above the floor, in millimetres. Null means that none was given |

- **What a player does with a null diagonal.** It takes no touch, until a later release can read the size from the panel (K3 (c)). In the first version the form and the API never write null. The null is there so that the reading can come later with no change of format.
- **The bounds are wider than what is supported.** They only refuse nonsense. Whether a panel is large enough is the form's to say and the player's to judge (7.1, 6.3).
- **The mounting height is there for later.** The first version does not use it: its controls sit by the rule of 7.3, whatever the value or null. It is in the object so that a floor-standing kiosk, whose panel can start much lower, can be supported later without a new format (decided by Michael, 23 December 2026).
- **Checked against the session's design:** the first version needs the idle time and the diagonal, and nothing more from the manifest. The 20 second warning, the 10 minute cap, the sizes and the band are constants of the player. The panel's pixels and its orientation come from the page and the publication's own rotation. The place, the direction and the code are in the item already. Whether the image is a touch image is the device's to say (13.2).

**Who, and when.** The session of step 3.5 adds the object in a pull request of its own, before 0.10.0 is built. Nothing writes it until step 4.4, and 0.10.0 and 0.11.0 read it and ignore it.

**One place already reads version 7:** the test site's browser player, which was deployed from `main` after pull request 270 (as the directing session reports). A tab left open there since before this change would refuse a manifest with the new object until it is reloaded. That is the test site only, and only once something writes the object.

### 12.3 What a push refuses

Plan step 4.4 names two refusals: "a web page in its own window on a touch screen; a player too old". The first is designed here. The second is not built: Michael decided otherwise (K9).

1. **A web page on a screen whose map has touch on.** A web page in its own window is the front window and would take a visitor's touches (8.5, D1). Which way a device shows a web page is the device's choice, made from its image's features (`apps/player-web/src/core/web.ts:51-54`), so the server cannot tell "in its own window" from "in a frame". It can tell that a publication holds both a map with touch on and a web page, because the item says that touch is on.
   - A touch image shows no web pages at all (K5), so the push refuses any web page in such a publication.
   - It is one new publish code, under 32 characters as record 14.20 requires, with one plain sentence that names nothing of the map or the page.
2. **A player too old for touch: neither refused nor warned about** (decided, K9: "the map shows without touch and a push gives no warning").
   - **The plan's text, 15 December 2026:** the phase 4 table names the refusal (step 4.4), and section 6.5 says a wayfinding item is "judged at push on the build each heartbeat reports".
   - **21 December 2026, for directories:** Q8 (b), "No refusal" for a player too old to read one (`docs/portal-v2/directory-app-plan.md`, section 11).
   - **23 December 2026, for maps:** asked "should I leave the push as it is and fix the Overview tab (show the player version, correct the Linux advice), or do you want a notice in the push dialog as well?", with the recommendation to leave the push, Michael answered "Follow your recommendations" (record 14.26). So a push neither refuses nor warns for a player too old for a map. Nothing in the API's push reads the build a screen reports.
   - **What is different for touch.** Those answers rest on the screen reporting an error that the portal shows, and on the screen keeping its old content. Under K2 (a) a player that reads version 7 but has no session shows the map at rest and reports no error. It fails safe, since no touch is taken, but nothing tells the operator that the kiosk is not live. The app's form therefore says which player release touch needs, and the Overview tab shows the version a screen runs.

**What the push cannot judge:** whether the device is a touch image. A heartbeat says nothing of the image; "per-device capability reports are a later addition and would be a new field in a new heartbeat schema version" (`docs/player-protocol-v1.md` section 9). A screen with a new player on an image without touch shows the map without touch, and the portal cannot say so. Left out (section 15).

### 12.4 The preview

The portal previews the resting view, as step 3.4 built it. A session cannot be tried there in the first version (decided, K8).

### 12.5 What in this chapter is Michael's

- **Believed to need no migration:** the settings are fields of the app row's stored settings. Step 4.4 reads the `app` table's checks before it builds. If a migration, a grant, a residual, an allow-list entry or a `// shortcut:` turns out to be needed anywhere in phase 4, the step stops and it goes to Michael as a question first.
- The new publish code needs no database twin (record 14.18: no check lists publish codes).

## 13. The device image

### 13.1 Why the image is part of the kiosk

The page's rules (8.3) reach only what Chromium hands to the page. A gesture that Chromium or the compositor takes for itself is closed only by a flag, a policy key or a compositor setting, and all three live in the image (8.2, item 9). So does the address allowlist. A page with the session on an image without them is a kiosk that anyone can leave.

Plan step 4.6 reads: "The image: the flags and policy keys the test found, with their build checks; the hidden-page restart (page, supervisor, watchdog); shipped as a signed release". **Corrected here:** the restart's two halves, in the page and the supervisor, ship as a signed release. The flags, the policy keys, their build checks and any compositor setting are in the image's read-only root and reach a device only when its card is flashed again, by hand.

### 13.2 A touch image says so, and the page asks

- **A touch image lists a feature**, `touch-1` proposed, in `/opt/tinnox/image-features`, by the rule that exists for features: "The image batch that brings it adds its name to that list and, in the build guard, the test that says the image has it" (`infra/player-image/README.md`, 19.12).
- **The build guard's test for it** is that the image has every control of 13.4: the flags, the policy as listed, the compositor's file as built, and no web pages, in a window or in a frame. An image that lacks one cannot list `touch-1`.
- **The supervisor tells the page**, as it already tells it which web features the image has (`apps/player-web/src/core/web.ts:31`, `:85`).
- **The page takes touches on a device only when the image has the feature** (6.3, condition 3). On every other device, and until the answer has come, a map with touch on shows the resting view and a touch does nothing. A release with the session can therefore go to every device at once: where the image is not ready it only closes gestures (8.3).
- **The release does not need the feature.** A release lists the features it cannot run without, and a device lacking one skips it (`docs/linux-player-update-design.md` section 17). The kiosk release runs everywhere, so it lists none for touch.

### 13.3 What a touch image has, and has not

| | A touch image |
|---|---|
| Chromium's flags | Today's, and those step 4.5 finds for pinch, overscroll navigation, pull to refresh and touch drag. Names are found in the binary first (section 9) |
| The managed policy | Today's keys. The allowlist is the supervisor's address and `data:*`, without `https://*`. Any key step 4.5 finds, for example against going past a certificate warning |
| The compositor | labwc with its two empty bindings and no touch or gesture binding. Whatever step 4.5 finds it needs |
| The key rule | As today. If the chosen panel reports keys, a rule that lets that one node through (section 14, row 6) |
| Web pages in their own window | None. The window would be in front of the map and take its touches |
| Web pages in a frame | None (K5) |
| The pointer | Not drawn, as today |
| Sound | None, as today |

### 13.4 The image's checks

| | Check | Holds | Step |
|---|---|---|---|
| G1 | The kiosk browser's command line has each lockdown flag: the touch flags of 4.5, and the ones with no check today (`--kiosk`, `--noerrdialogs`, `--disable-extensions` and the rest of 8.2, item 8) | A flag dropped by an edit | 4.6 |
| G2 | The managed policy is exactly the listed keys at their values: the 12 the guard's list leaves out today, the allowlist, and no key the list does not name | A key dropped, changed or added unseen | 4.6 |
| G3 | The compositor's files are as built: the two empty bindings, no touch or gesture element, and the unit starts labwc with that directory | labwc's own defaults coming back | 4.6 |
| G4 | The feature list names `touch-1` only when G1 to G3 hold, and never with `web-window-1` or `web-frame-1` | A device that says it is a touch image and is not | 4.6 |
| G5 | The escape list's gestures (section 9, lines 1 to 15) played by a made touch device on the bench Pi, by script | A known gesture opened again by a change of image or of Chromium | 4.6 |
| G6 | The escape list by hand, on the panel | What nobody thought of | 4.5, 4.8 |

G1 to G4 are build checks in the form the image has (`postbuild10-check-variant`, with a planted fault for each in `test-guards.sh`). They close a gap that exists today for every device, touch or not.

**What G1 to G4 do not see** is what the build guard never sees: whether Chromium accepts the policy at all, and a flag in a computed form (`README.md:398`). G5 and G6 are the proof on a device.

### 13.5 The test image for step 4.5

Step 4.5 needs a device with a panel before any of 13.3 is known. So it needs a test build early: today's test image, with the kiosk release's page, with touch accepted by a test-only switch that the field build refuses, and with the flags changeable over SSH so that each can be tried. It is a bench device of TINNOX's own; nothing of a customer's is on it.

### 13.6 How the image work is run

Decided: option (a) (K4). Michael had asked whether the image work should be separate.

| | (a) One note, the image as its own track | (b) Inside phase 4's steps, as the plan has it | (c) A separate kiosk image |
|---|---|---|---|
| What it is | This note covers the page and the image. The image work gets its own board card and its own pull requests, and is batched with the other image changes that wait, since an image changes only by a reflash by hand. One image source, with touch as a feature of it. An early test image for step 4.5 | Step 4.6 on card CMS-118 does the flags, the policy, their checks and the restart together | A second image source for kiosks, kept apart from the signage image |
| Cost | Two tracks to keep in step: the page's steps can finish before an image that lets them be used is flashed anywhere | The step's name hides a reflash; the queue of other image changes is not used; the page's release waits on image work or the other way round | Two sources to patch, check and review for every later change; twice the chance that one misses a fix |
| What it gains | Each track reviews what it knows; a reflash carries every queued image change at once; the page's release can ship early, since it does nothing without the feature | One card | Nothing that a feature of one source does not give |

**Why (a).** One source keeps every hardening change in both products. The feature makes the two tracks safe to run apart: the page does nothing on a device until the image says it is ready.

## 14. What depends on measurements nobody has

Nothing of the kiosk has run on a Raspberry Pi 5, and steps 1.7 and 3.5 (the limits and the screen on the Pi) are still open. Each row says what the design assumes and what it does if the number comes back bad.

| # | Not known | What the design assumes | If it comes back bad | Found in |
|---|---|---|---|---|
| 1 | How long one route takes on the Pi 5. On a Mac the invented shopping centre's 238 searches take 12 to 30 ms together (record 14.22) | Well under 100 ms, so no "working" screen is needed | Over 300 ms: the step-free route is worked out only when asked for, and the engine gains a state that shows the Route screen with "Finding the way…" before the work starts. Over 2 s: a Worker, as record 14.22 names for the preparation, which is a second bundle entry | 3.5, 4.5 |
| 2 | How long a map takes to make ready (the check, the graph, the directory, and now the names for the search) | A few hundred ms at most, once per map, while the item before it shows | The same Worker | 3.5 |
| 3 | Memory. Today the checked map and its graph are dropped after the screen is worked out; a kiosk keeps them, for up to eight maps, with the browser's profile in memory | Room for one kiosk's map at the format's 8 MiB limit | Keep one kiosk, not eight; refuse touch for a map over a size found by measuring | 3.5, 4.5 |
| 4 | How long a session screen takes to draw, on a level with thousands of places | Under 100 ms, so a control looks pressed at once | Draw each level once and switch between them; redraw only the route | 3.5, 4.5 |
| 5 | How long a search takes over the largest map the format allows | A few ms: the names are made ready once | I8 already bounds it to ten a second; search after a short pause in typing | 4.2 on a laptop, 4.5 |
| 6 | Whether the chosen panel's touches reach the page, and whether it reports keys on its touch node | That they reach it, and that it has none | A panel with keys is shut off whole today. It needs a rule that lets that one node through, by the panel's own identity, while every keyboard stays shut off. The field build refuses today's switch, so this is a reviewed change to the build guard, and it goes to Michael first | 4.5, line P1 |
| 7 | What the browser reports for a touch (the pointer's type, the number of touch points) | A number above zero | "Touch to find your way" shows wherever 6.3's conditions hold on a touch image | 4.5, line P2 |
| 8 | Which gestures Chromium on this image honours, and which flag or key stops each | That flags and policy can hold it to the app | Plan section 11: a rule in the compositor, the other compositor, or another device. Steps 4.6 to 4.8 then need another answer, found late, as Michael's order of the phase accepts | 4.5 |
| 9 | Whether the page's visibility or focus changes when something covers it | That at least one does, and that the same one says "in front" on a healthy kiosk that has no keyboard | The restart of 8.11 has no signal and is not switched on. What stays is the 60 second rule for a page that stopped reporting, and a larger residual | 4.5, line 20 |
| 10 | That Chromium applies the managed policy on a device at all (`README.md:388`) | That it does | Nothing of the image's lockdown holds, for any device. Everything stops until it does | 3.5 or 4.5 |
| 11 | Whether a panel reports its true size | Not relied on in the first version (K3) | The typed size stays the only one. If panels are truthful, K3 (c) can follow | 4.5, line P5 |
| 12 | The furthest distance at which a phone reads the route's code on real glass | 0.6 m with a 60 mm pattern | A larger code: on Route it has the room | 4.5 line 36, 4.8 |
| 13 | Where a touch lands on a turned panel, and at the edges | Under the finger | A mapping in the compositor for that panel | 4.5, line P3 |
| 14 | Where Chromium on this image writes a crash dump, and whether the device has swap | In the memory-backed profile; no swap | A setting of the image | 4.6 |
| 15 | Whether every control is reached from a chair on a real mounting | Yes, with the lower edge at 800 mm, or 850 mm for a panel under 350 mm tall | The mounting rule or the band changes | 4.8 |
| 16 | Whether the device's two font families draw every letter a customer's map holds | English names: yes. Signs on controls are drawn as shapes | Names in other alphabets show as boxes today; a font package is an image change | 3.5 (check M3) |

## 15. Left out on purpose

Each is out of the first build. None is forgotten.

**The map and the route**

- Panning and pinching the map (assumption 3; plan 6.9 adds them "only if the pilot asks").
- Picking a place by touching it on the map. A place's sign is far smaller than a control and may be above the band.
- Looking round the levels with no destination chosen.
- A route that starts anywhere but the kiosk's own place, and a route for a vehicle.
- Closures fetched between pushes: not in this design. Players ask since 0.15.0 (`docs/wayfinding-kiosk-closures-design.md`).
- A place's details: opening hours, a description, a picture.

**Finding**

- Punctuation keys, a keyboard for other alphabets, languages other than English.
- Spelling suggestions and "did you mean".
- Recent, popular or favourite places. Each would need the kiosk to remember something.
- Walking times in lists (4.4).

**The screen**

- A confirmation screen between a place and its route.
- **Any way to use the kiosk without sight:** sound, speech, a screen reader, a headset socket, a keypad to feel (5.5). Decided, K11. Until it is built, a transport or government buyer is told plainly that the kiosk does not serve a person who cannot see it and does not meet AS EN 301 549's clause 5.1.3.
- Controls for larger text or higher contrast. The text is large and the contrast high to begin with.
- A second layout with a "lower controls" control (K7).
- A moving invitation at rest beyond the words "Touch to find your way".
- Printing a route; sending it by SMS or e-mail, which would collect a phone number or an address (the plan leaves SMS out for that reason).

**Where it runs**

- A session on a playlist of several items, and a touch on other content that brings the map up (K1 (b) and (c)).
- A web page beside a touch map (K5).
- A session in the portal's preview (K8).

**What the portal knows**

- Whether a device is a touch image, and whether touch is in use on a screen. Either needs a new heartbeat version (12.3).
- That a screen's player is too old for touch (K9).
- Any count of sessions, searches or destinations (W8; section 10).

**A way in for staff**

- A hidden corner, a secret gesture or a staff code that opens diagnostics or settings. A hidden way in is an escape with a secret, and secrets on a public screen do not last. Diagnostics stay behind a key the device shuts off, and a technician works from the portal.

**Hardware**

- The choice of panel, the enclosure, cleaning, and the bootloader's settings at provisioning (W15's open part; `README.md:459`).

## 16. The points put to Michael

**All eleven are decided.** K11 came from the check of the figures; a lawyer's check of it is still owed.

**Decided, 23 December 2026**, in chat with the directing session. Asked, with nine points and their recommendations: "Do you accept all nine recommendations, or which would you change?" His words: "For Q2, is there any automated approach? Would that be better? How does normal touch screen software do? For other questions, all accept". His Q2 is K3, which was then rewritten for his question. So K1, K2, K4, K5, K6, K7, K8 and K9 are decided, each as recommended. K10 came out of the review, after the nine were put to him.

**The last two, the same day.** Asked: "Do you accept both, or would you change either?", put as: "1. Panel size: staff type it in first. Automatic reading comes after the touch panel test, if panels report their size truthfully. 2. Re-pairing a kiosk removed from the portal: the button works only with a mouse plugged in, so a visitor can't use it to take over the screen." His words: "Yes, we can accept both, and please plan the model routing and use the you can use Opus 5.6 for all tasks. You can turn on the Ultra code and open subsessions with remote control. We want to speed it up." So K3 is (a) for the first version, with (c) after step 4.5 if panels are truthful, and K10 is (a).

**K11 and the mounting height, the same day.** Asked three things with a recommendation each, he answered "Yes for all three". The first: "Leave speech out of the first version? ... Leave it out and tell buyers (my recommendation): this suits small private sites. A transport or government buyer may refuse the kiosk, so we'd plan speech before bidding for one. Please have a lawyer check this, as none has." So K11 is (a). The second: "Add the mounting height to the touch settings? I recommend yes." So the `touch` object carries the height of the panel's lower edge too (12.2). The third was the start of the build sessions.

As they were put to him: K1, only where the map plays alone or alone in its zone. K2, added to the current format before 0.10.0 is built. K4, one image source, its own track, an early test image. K5, no other web sites. K6, 60 seconds, then a 20 second warning, 30 to 180 adjustable. K7, controls always within 400 mm of the panel's bottom edge. K8, no portal preview of a session in the first version. K9, the map shows without touch and a push gives no warning.

The options not chosen are kept as the record. Where another chapter still names one, it says what that option would have cost. **The residuals of 8.14 are not accepted by these decisions**; they wait for step 4.7.

| # | Question | Options | Decision | Needed before |
|---|---|---|---|---|
| **K1** | Which playlists take touch in the first build? (6.2) | **(a)** Only where the map is its zone's only item: a map-only screen, or a map in its own zone of a layout. No change to the playback loop; a session changes no report. **(b)** Also a playlist of several items: a touch on the map holds the playlist. Costs a hold in the loop every screen runs, and the held time shows a session and its length in the play records (a W8 question). **(c)** As (b), and a touch on any content brings the map up. Costs a touch layer over every kind of content | **Decided: (a)**. (b) later as its own step, after the W8 question | 4.2 |
| **K2** | How do the touch setting and the idle time reach the player? (12.2) | **(a)** One optional object, `touch`, on the wayfinding item of manifest version 7 (its fields are in 12.2), added before 0.10.0 is built. Costs a small pull request in front of that release, and the fields are fixed before the touch test and the pilot: one found missing later costs what (b) costs; the kiosk then needs one ordinary release after 0.11.0. **(b)** Manifest version 8 after 0.10.0. Costs stored-state level 4 and two device releases with their soaks where (a) needs one. **(c)** No field: touch wherever the device is a touch image, 60 seconds fixed. Costs the portal's settings; the push's refusal of a web page beside a touch map, since a push then cannot tell a kiosk; and any typed panel size | **Decided: (a)** | The build of 0.10.0 |
| **K3** | Where does the panel's size come from? His question: is there an automated way, and would it be better? (7.1 and 16.1) | **(a)** Typed by staff, required when touch is on. Costs one field per app. A wrong entry gives wrong sizes, which the installer finds by measuring one key. Works on the device and in the browser player. **(b)** Read from the panel by the device. Costs work in the image and the supervisor, and panels do not always tell the truth. The browser player cannot do it at all, so a demonstration would still need a typed size. **(c)** The device's reading, used when it is plausible, with a typed size overriding it. Costs both of the above, and rules for what is plausible | **Decided: (a)** for the first version, with step 4.5 recording what real panels report beside a tape measure (line P5); then **(c)** if they are truthful. The null in K2's object lets (c) come with no change of format | 4.3 |
| **K4** | How is the image work run? (13.6) | **(a)** One note; the image as its own track with its own card and pull requests, batched with the image changes that wait; one source with touch as a feature; an early test image for step 4.5. **(b)** Inside step 4.6 on this phase's card, as the plan has it. **(c)** A separate kiosk image source. Costs are in 13.6 | **Decided: (a)** | The test image for 4.5 |
| **K5** | May the kiosk browser of a touch image open `https` addresses? (8.2, item 3) | **(a)** No: a touch image is built without web pages in frames, so its allowlist is the device's own page. Costs: a touch kiosk shows no web pages; two builds from one source; a device is one or the other until it is flashed again. A web page pushed to such a device with no touch map beside it is not refused, since the server cannot see the image: it fails on the screen, which shows the item's fallback picture or skips it. **(b)** Yes: RES-129, accepted for supervised pilot devices, is widened to unattended kiosks. Costs: any escape, and any help link on one of Chromium's own pages, lands on the open web; a wider residual to accept. Under either, a touch image shows no web page in a window of its own, which would be in front of the map (13.3) | **Decided: (a)** | 4.4 (the refusal's rule), 4.6 |
| **K6** | The idle time (section 5) | **(a)** 60 seconds, then a 20 second warning; a setting from 30 to 180 seconds. A route stays up at most 80 seconds after its visitor left at the default, 200 at the longest setting. **(b)** A shorter time on the Route screen (30 and 20), since that is where a destination shows. Costs a warning after half a minute for someone reading the steps, and a second rule. **(c)** Fixed at 60 and 20, no setting (goes with K2 (c)) | **Decided: (a)** | 4.2 |
| **K7** | One layout, or a "lower controls" mode? (7.3) | **(a)** One layout: every control always in the lowest 400 mm of the panel. Costs: on a tall panel a standing adult looks down and types low; there is no accessibility button to show a buyer, though "every control is always within reach" is the stronger claim. **(b)** Two layouts and a control that brings everything lower, as plan section 8 has it. Costs a second layout to build and test at every panel size, one more piece of session state, and a seated visitor must find and reach the control first | **Decided: (a)** | 4.3 |
| **K8** | Can a session be tried in the portal's preview? (12.4; plan 6.9 asks the note to size it) | **(a)** Not in the first build. A session is shown to a buyer in the browser player, which is the real thing with a mouse. **(b)** Yes. Costs about a week on top of step 4.4: the engine and the kiosk's drawing in the portal, and the portal's own page checks meeting a drawing that closes zoom and selection on purpose | **Decided: (a)** | 4.4 |
| **K9** | Does the rule for maps carry over to touch: a push neither refuses nor warns for a player that is too old? (12.3) | **(a)** Yes, as decided for maps on 23 December. The app's form says which player release touch needs, and the Overview tab shows the version a screen runs (the fix decided with it). Costs: an older player shows the map at rest and, unlike a map it cannot read, reports no error. **(b)** A notice in the push dialog that names the screens whose reported build is too old; the push goes through. Costs a new field in the push plan's answer, and the first code in the push that reads a build. **(c)** A refusal, as the plan's step 4.4 says. Costs the same and a publish code, and goes against both decisions | **Decided: (a)** | 4.4 |
| **K10** | How is an unregistered touch kiosk paired again? (8.5, D3) | **(a)** "Reset this player" takes a mouse only on a touch image, never a touch, and asks a second time. A technician plugs in a mouse, whose port is inside the enclosure. Costs: they must bring one; and a panel that reports its touches as a mouse would defeat it, which line P2 shows. **(b)** A touch works, with a second press. Costs: any visitor with an account that may pair, in an organisation with a free licence, can claim the kiosk and show their own content on the customer's wall. **(c)** No button on a touch image. Costs: the only way back is to flash the card again | **Decided: (a)** | 4.2 |
| **K11** | A person who cannot see the screen: is speech left out of the first version, or planned? (5.5) | **(a)** Left out of the first version, and buyers are told so. Costs: a blind visitor is not served without the link; a transport or government buyer may refuse the kiosk, or a tender that asks for AS EN 301 549 may be lost. **(b)** Planned now, as a step of its own with its own design note. Costs: sound on the device image, which has none; a headset socket or speaker in the enclosure; a way to use the kiosk without sight, by keys to feel or by gestures; spoken text (the steps are already written to be read aloud); and a warning by sound. It is larger than any step of this phase but 4.2 and 4.3 | **Decided: (a)** for the first version, for small private sites. Speech is planned before the first transport or government bid. A lawyer's check is still owed | Selling to transport or government |

### 16.1 Can the size be read automatically? (K3)

- **What a panel says.** A display reports its physical size in its EDID, the small record it sends over the cable. HDMI allows a television to report its shape there instead of its size (16 by 9, or 160 by 90 mm), and a projector may report zero. Desktop systems do use the value: Windows takes its default scale from it and asks makers to get it right. (As found by the directing session; checked, V15.)
- **What a browser says.** Nothing: no page can read it. So the browser player always needs a typed size.
- **What our image can do.** The compositor hands the size on. The image already has a small program that asks the compositor about its output, for web pages (`infra/player-image/recipe/layer/tinnox-supervisor.d/customize.overlay/usr/libexec/tinnox/web-output-width`). It reads two of the output's events, the mode and the scale. The same conversation carries a third, the output's geometry (event 0 of `wl_output`), which it skips today, and which gives the width and height in millimetres and the panel's make and model. That is by the Wayland protocol as I remember it; it was not tried.
- **What it would take.** Reading that event is a few lines. But the program belongs to the web window, which a touch image does not have (13.3), and it runs as the web window's user through that user's own socket. So a touch image needs its own reader, a way for the kiosk's user to run it, and a path for the answer to the page: a new image and a player release.
- **What counts as plausible, under (c).** Zero is refused, and so is a shape in place of a size (16 by 9, 160 by 90 mm); this holds for whoever builds the reading; their proportion is the picture's own, within a few per cent; the diagonal is in the supported range. Anything else counts as no reading, and the typed size is needed.
- **So:** an automatic size is possible and would be better where it is true, since nobody can mistype it. Whether it is true is only known by looking at real panels, which is what line P5 does.

**Not open, and why.** That the kiosk is touch (W5), on the Linux player (W15, confirmed or changed by step 4.5), switched on per organisation (W16), with the route worked out on the device (21 December), in one zone of a layout (22 December), with every named place listed (22 December), and with no count of sessions (plan 6.9, W8) are decided. The five assumptions of section 1 are confirmed. The residuals of 8.14 are decided at step 4.7.

## 17. Figures to verify

The figures were first written from memory. On 23 December 2026 a research agent compared them with published sources and the directing session sent the results. **What that check was:** no Australian Standard was itself read (they are paid documents), so what is said of AS 1428.1 and AS 1428.2 comes from secondary sources; the EN 301 549 documents were read in excerpts only. I did not see the sources.

| # | Figure | Source | Result | Used in |
|---|---|---|---|---|
| V1 | A warning before a time limit ends, and at least 20 seconds to extend it with a simple action, at least ten times | WCAG 2.2, 2.2.1 (level A) | Correct. Section 508 (407.5) also asks for sound or touch beside sight | 5.1, 5.3 |
| V2 | Targets of 24 by 24 CSS pixels (AA) and 44 by 44 (AAA) | WCAG 2.2, 2.5.8 and 2.5.5 | Correct | 7.2 |
| V3 | Finger targets: 9.5 mm with 3.2 mm between; 12.7 mm with 2.54 mm; about 20 mm, with gains up to 30 mm for people with motor disabilities | ANSI/HFES 100-2007; VVSG 2.0, 7.2-I; Chen, 2013 | Correct, now with sources. Moved the gap to 3.2 mm and keys to 19 mm where there is room | 7.2 |
| V4 | Switches between 900 and 1,100 mm above the floor | AS 1428.1 | Correct by secondary sources | 7.3 |
| V5 | A seated person's reach, 380 to 1,220 mm, less over an obstruction | ADA Standards (2010), section 308 | Correct | 7.3 |
| V6 | The same range; in the newest edition, one of each kind of control at 800 to 1,100 mm and no display below 800 mm | EN 301 549, clause 8.3: V3.2.1; V4.1.1 (September 2026) | Correct for V3.2.1. V4.1.1 moved the lower edge to 800 mm, though Australia's edition is reported to be the 2021 text | 7.3 |
| V7 | A common reach zone of 700 to 1,200 mm | AS 1428.2 | By secondary sources. Forward reach not confirmed | 7.3 |
| V8 | Text filling 0.7 degrees of view where it cannot be enlarged; 6 mm at 2 m | EN 301 549 V3.2.1, 5.1.4; AS 1428.2 | The rule of thumb used before (200 times the capital's height) was too weak. Moved the text to 7.5 mm | 7.4 |
| V9 | Contrast of 4.5 to 1, 3 to 1, and 7 to 1 (AAA) | WCAG 2.2, 1.4.3, 1.4.11 and 1.4.6 | Correct | 7.4 |
| V10 | A capital's height: 0.688 of the font size in Liberation Sans, 0.729 in DejaVu Sans | The fonts' own metrics | 0.72 was wrong for Liberation Sans. Moved every font size | 7.1 |
| V11 | A QR code at level M: 84 bytes at 37 modules a side, 122 at 45, 251 at 61. A phone reads it from about ten times its side | ISO/IEC 18004; a rule of thumb | Correct | 7.5 |
| V12 | Chromium's flags `--disable-pinch`, `--overscroll-history-navigation=0`, `--pull-to-refresh=0`, `--disable-touch-drag-drop`, and a policy key against going past a certificate warning | Memory | **To verify.** Each is looked for in the image's Chromium binary in step 4.5 before it is relied on | 9, 13.3 |
| V13 | That `touch-action: none` also stops swipe-to-go-back and pull-to-refresh; that the browser reports touch points for a panel; that visibility or focus changes when a tab or window covers the page | Memory of how browsers behave | **To verify**, in step 4.5 | 8.3, 6.3, 8.11 |
| V14 | The height of a cash machine's controls: 800 to 1,100 mm | ISO 21542 | There is no Australian figure; what this note remembered had no source | 7.3 |
| V15 | What an EDID says of a display's size, what HDMI lets a television report instead (16 by 9, 160 by 90 mm), and what Windows does with it; that the compositor's output event gives millimetres | The directing session's finding | Correct | 16.1 |

The sizes this note chooses (15 mm and 19 mm keys, 3.2 mm between, 20 mm, 7.5 mm capitals, the 400 mm band, the 600 mm block, the lower edge at 800 mm, the 60 mm code) are choices made to sit inside those figures. If a later check moves a figure, the choice moves with it.

## 18. What each step takes from this note

| Step | Takes | From |
|---|---|---|
| **4.2** The player | The engine and the driver with their interfaces; the states and transitions; the search and the groups; the idle rule; where touch is on; the map's drawing kept across its turns; the input rules I1 to I10; what the page is made of; the endings from outside; the failure rule; "Reset this player" with a mouse only on a touch image, and asking twice (K10); the scans and the lint list; seams S1 to S4, S6, S7; the escape fixture | 3, 4, 5, 6.3, 6.4, 8.3, 8.4, 8.6 to 8.10, 8.12, 11 |
| **4.3** The renderer | The view's drawing: Find, Route and the warning; the keyboard; the route along its way; the level buttons and the steps; the route's code and its size; sizes in millimetres and the band; portrait and landscape; text as text; seam S5 | 3, 4.2, 5.3, 7, 8.6, 11.2 |
| **4.4** The portal | The settings and their words; the three fields of K2's object written into the manifest; the refusal of a web page beside a touch map; the form's words on which player release touch needs (K9); the stop if a migration, grant or residual turns out to be needed | 12 |
| **4.5** The touch screen test | The test image; the escape list and what to write down; the unknowns it settles | 9, 13.5, 14 |
| **4.6** The image and the restart | The touch feature and how the page learns it; the flags and keys the test found; the allowlist without other web sites (K5); checks G1 to G5; the restart's two halves, shipped as a release, and the image's part, shipped by a reflash; the crash dump and swap | 8.11, 13, 14 |
| **4.7** T31 and the journey | The threat's rows, controls and checks for the threat model and the control matrix; the residuals to put to Michael; the journey S8; the privacy paragraph; the installation guide's page on mounting a kiosk (the height rule, the clear floor, one key measured on the glass, the ports inside the enclosure), which must exist before the pilot | 7.3, 8, 8.14, 10, 11.4 |
| **4.8** The pilot | The gate; the reach check from a chair; people trying to get out, with the escape list in hand; the code's reading distance; the review of the whole phase, security first | 2, 7.3, 9, 14 |

## 19. What was read, what was not, and what was found

### 19.1 Read

- **The plan:** sections 1, 2.1, 3.5, 3.6, 3.8, 4, 6.4 to 6.10, 7, 8, 9, 10, 11 and 12, and records 14.4, 14.5 and 14.18 to 14.24; record 14.25 and `docs/wayfinding-step-3-5-run-sheet.md`, before they were merged.
- **Documents:** `AGENTS.md`; `docs/wayfinding-deep-links.md`; `docs/wayfinding-privacy-draft.md`; `docs/player-protocol-v1.md` sections 5 (versions 6 and 7), 8, 9 and 13; `.agents/skills/web-design-guidelines/command.md`; `infra/player-image/README.md` section 14 in full, and its sections 16, 17, 19 and 20 through a gathering agent, with its main findings read again in the source.
- **Code:** `packages/domain/src/wayfinding-screen-v2.ts`, and the request, result and step types of `wayfinding-route-v2.ts` and `wayfinding-directions-v2.ts`; `packages/contracts/src/wayfinding-screen.ts` and `wayfinding-screen-view.ts`; `apps/player-web/src/core/maps.ts`; the map's path through `apps/player-web/src/ui/presenter.ts`; the renderer's interface and its failure paths; the phone page's search.
- **Through gathering agents** (Opus for the image, Sonnet for the player and the tenders; they read and reported, and designed nothing): the image's recipe, policy, key rule, compositor files and build checks; every listener, channel and store of the player; the tender packs in the bid folder.

### 19.2 Not read, or not confirmed

- **Nothing was tried**: no panel, no device, no browser. Every "believed" is that.
- **No Australian Standard was read**, by me or by the agent that checked the figures; EN 301 549 was read by that agent in excerpts. Section 17.
- **The tender quotes** are a gathering agent's; I did not open the tender files. Three image-only Queensland Rail PDFs were read by OCR and keyword search only. No tender gives a kiosk a figure of any kind.
- **Not read line by line:** the playback loop's body (`apps/player-web/src/core/playback.ts`); the supervisor's watchdog; the web window's units; `packages/player-state`'s routes. What this note says of them comes from their documents and from the agents' reports.
- **Private files:** the private test map's folder was not opened, and no `.env` file was read.

### 19.3 Found while reading, and reported

Nothing was fixed here. Each is for the step named, or for Michael.

1. **The plan's T31 row names a control the image does not have**: "the managed policy's block of every address but the device's own page and the API". Since web pages in frames, the allowlist holds `https://*` (8.2, item 3). K5.
2. **Plan step 4.6 says the flags and policy keys ship "as a signed release".** They are in the image (13.1).
3. **"Reset this player" takes one touch**, and another organisation could then claim the device (8.2, item 10; 8.5, D3). K10, step 4.2.
4. **Lockdown lines with no build check** (8.2, item 8). Step 4.6, checks G1 to G3; they are a gap for every device today, not only for a kiosk.
5. **The plan's line references into the image's README are one off**: `:388` is now `:387`, `:459` is `:458`, `:468` is `:465`. This note cites the lines as they are at `cb8d3716`.
6. **The README describes the allowlist without `https://*` in two places** (`:326`, `:747`), and its sentence that a USB keyboard reaches the kiosk (`:739`) predates the key rule (`:439`).
7. **The plan's section 3.6 says Monash "requires WCAG 2.1 AA ... (Mandatory)".** The gathering agent found no Mandatory label on that row of the tender (the requirements matrix says "required answer"). Not checked by me.
8. **A map whose drawing failed was recorded as a play.** Reported on 22 December and fixed in record 14.24.
9. **The plan's step 4.4 and section 6.5 have the push judge a player's build**, against Michael's later decisions (21 December for directories, 23 December for maps) and the code (12.3). K9.

### 19.4 What the step needed that the plan did not have

- A touch image, its feature, and a reflash (section 13).
- A test image before step 4.5 (13.5).
- An answer for a panel that reports keys (section 14, row 6).
- The engine that keeps the route graph, and a drawing that can be updated (section 11). Record 14.21 named part of it.
- Someone to check the standards' figures. Done on 23 December 2026 by a research agent, against published sources and not the Australian Standards themselves (section 17).
- The measurements on the Pi 5 (section 14).
