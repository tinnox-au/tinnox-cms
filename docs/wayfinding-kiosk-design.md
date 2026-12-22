# Wayfinding: the touch kiosk (design note for phase 4, step 4.1)

Status: **PROPOSED**, 23 December 2026. Board card CMS-118. This is step 4.1 of `docs/wayfinding-plan.md` (section 9, phase 4), written from its section 6.9. Steps 4.2 to 4.8 are built from this note once Michael has decided its open points (section 16). It is a document: no code, migration or test came with it, and nothing in it was tried on a device or in a browser. Written by Fable 5.2 from the plan, the code at `origin/main` `cb8d3716`, the device image's notes and the tender packs on file. Section 19 says what was read and what was not.

**Chapters finished** (for a session that continues this note from the branch): 0 to 7. Still to write: 8 to 19.

**Words.** A **session** is one visitor's use of the kiosk, from the first touch to "Done" or the idle reset. The **resting view** is the screen of phase 3: the map, "You are here", the directory and the code. The **band** is the part of the panel where every control sits (section 7). The **touch image** is a device image that is built to take touch (section 13). **Believed** marks a statement about Chromium, the compositor or a panel that nobody has tried; step 4.5 tries it. **To verify** marks a figure written from memory of a standard; section 17 lists them all.

## 0. Summary

- **One app, three screens.** The Wayfinding app at rest is the phase 3 screen with "Touch to find your way". A touch opens **Find** (a keyboard the page draws, and the directory's groups). A touch on a place opens **Route** (the route on the kiosk's map, its steps, "Avoid steps", and a code that takes this route to the phone). "Done", or 60 seconds without a touch followed by a 20 second warning, clears everything.
- **Nothing of a session leaves the page.** The session lives in the memory of the page and nowhere else. It makes no request, writes to no storage, and is in no heartbeat, play record, log line or error message. One test runs the player twice, once with a session and once without, and requires the two runs to send and store the same bytes (section 11.4).
- **The page draws every control and takes every touch.** There is no link, text field or file control in the page, so the browser has nothing of its own to offer. Chromium's gestures are closed three times over where that is possible: by a rule of the page, by a flag or policy key of the image, and by the restart when the page is no longer in front.
- **The image is half of the control.** Today's image has nothing about touch, lets the kiosk browser open any `https` address, and changes only by a reflash. So the kiosk needs a touch image, and the page takes touches on a device only when the image says it is one (sections 8 and 13).
- **Sizes are in millimetres.** Every control is at least 15 mm with 3 mm between, and sits in the lowest 400 mm of the panel, so one layout serves a standing visitor and a seated one (section 7).
- **Eight open points are Michael's** (section 16): which playlists take touch; how the settings reach the player; where the panel's size comes from; the image track; the address allowlist; the idle time; one layout or a "lower controls" mode; a session in the portal preview.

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

And it stays a sign: an emergency message still takes the whole screen (DEC-40), and only a push changes what it shows (DEC-33).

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
| Where it runs | Where the map is the only item its zone plays (section 6, open point K1) |
| Sizes | One layout, every control in the band (section 7, open point K7) |
| The device | The Linux player on a touch image (section 13). The browser player takes touch for a demonstration |

## 3. The session, screen by screen

The session is one small state machine with three screens and one warning. Its state is plain data in the page's memory. Section 11 says which module owns it.

### 3.1 The states

| Screen | What is on it | What a touch does | State while it shows |
|---|---|---|---|
| **Rest** | The phase 3 screen: the map turned to the viewer, "You are here", the level's name, the directory paging through itself, the link's code with "Scan for the way on your phone". Where touch is on (section 6.3), also "Touch to find your way" | A touch anywhere inside the map item's own box opens Find. A touch outside that box does nothing | None of a visitor. The directory's page, which is the screen's own |
| **Find** | Above the band: the map at the kiosk's level, as at rest. In the band: the line that shows the typed letters; under it the directory's groups, or a list of places; the keyboard; "Done". The link's code stays where there is room | A key adds its letter. "Delete" removes one. A group lists its places. "All groups" goes back to the groups. "More" and "Previous" page a list. A place opens Route. "Done" goes to Rest | The typed letters (at most 24), the chosen group or none, the list's page, the time of the last touch |
| **Route** | Above the band: the kiosk's map at the level being looked at, with the route drawn, "You are here" and the destination. In the band: the destination's name and level, "About 3 min" and the distance; one button for each level the route crosses; that level's steps as text; "Avoid steps"; the route's code with "Scan to take this route with you"; "Back"; "Done"; the sentence "Done clears this route from the screen." | A level button shows that level's map and that level's steps. "More steps" and "Previous steps" page them. "Avoid steps" works the route out again with or without steps. "Back" returns to Find with the letters and the list as they were. "Done" goes to Rest | All of Find's, and the destination's reference, the step-free choice, the level looked at, the steps' page. The route, its steps and the code's address are worked out from these and kept only while the screen shows |
| **Still there?** (over Find or Route) | The screen under it, dimmed, and one panel: "Are you still there?", "This screen clears in 20 seconds" with the seconds counting down, and "I am still here" | "I am still here", or a touch anywhere on the map item's box, closes the warning and leaves the screen as it was. At zero the session ends | The screen's own state, and the time the warning began |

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
| Still there? | "I am still here", or any touch on the box | The screen under it | The idle time starts again |
| Still there? | 20 s with no touch | Rest | Everything of the session is dropped |
| Find or Route or Still there? | "Done" (Find, Route) | Rest | Everything of the session is dropped |
| Any | An emergency message is shown | Rest, under the message | Everything of the session is dropped, at once, with no warning (section 8.7) |
| Any | The item leaves the zone: a push, a schedule's change, the end of working hours, the page hidden | Rest, or the next content | Everything of the session is dropped (section 6.4) |
| Any | A fault inside the session | Rest | Everything of the session is dropped; the fault's text is discarded (section 8.8) |

An event that does not fit the state changes nothing. There is no other state and no other way between them.

### 3.3 Rules for every screen

1. **No state survives a session.** Rest holds nothing of a visitor. Every way back to Rest in the table drops the letters, the group, the list's page, the destination, the step-free choice, the level, the steps' page, the route, the steps, the code and the warning. The drawing is rebuilt from the Rest state, so no element of a session stays in the page (section 11.4 holds both).
2. **"Done" is in the same place on Find and Route**, in a corner of the band, with the word, never a symbol alone.
3. **One code at a time.** The link's own code shows at rest and on Find. On Route the route's code takes its place. Two codes side by side would be scanned by mistake.
4. **No screen scrolls.** A list shows the rows that fit and pages by "More" and "Previous", with "2 of 5" beside them. Nothing on the screen moves under a finger, so no scroll gesture exists to leave by.
5. **A touch acts when the finger lifts**, on the control it went down on. A finger that slides off acts on nothing. Nothing acts on a held press, a second finger, or a double tap (section 8.3).
6. **The control answers at once.** A pressed control changes its look within 100 ms, before the work it starts is done. While a route is being worked out the Route screen opens with "Finding the way…" in the steps' place (section 14 says when that would ever be seen).
7. **Words beside every sign.** A level button says "Level 2", the step-free control says "Avoid steps: on" or "Avoid steps: off", a group has its name beside its swatch or symbol. Nothing is told by colour alone.

### 3.4 The Route screen in detail

- **The route** is `findWayfindingRouteV2` from the kiosk's place (`hereRef`) to the chosen place, with the `walk` profile, or `step_free` when "Avoid steps" is on. It is the same function the phone page uses, on the same public map, so the kiosk and the phone give the same route.
- **The steps** are `describeWayfindingRouteV2`'s, the sentences the phone page shows. Each sentence comes as fixed words and names apart (`parts`), and every part is set as text.
- **The levels.** The route's first level is shown first. The level buttons are the levels the route crosses, in the route's order, with the one being looked at marked by a word ("showing") as well as by its look. A level the route does not cross has no button: looking round the building without a destination is left out (section 15).
- **The line** is drawn along its way once, in at most 2 seconds, and then stays still. With reduced motion it is drawn whole. Nothing loops.
- **"Avoid steps"** is always in view on Route. When the step-free route takes at least 2 minutes longer, the screen says both times ("3 min, or 7 min avoiding steps"). When there is none it says "No step-free route to this place from here", and the walking route stays on screen with the control off.
- **No route at all** ("No route" in the directory today): Route says "There is no route to this place from here" with "Back" and "Done", no line, no steps and no code.
- **The time and distance** are the route's, as whole minutes (at least one) and metres rounded as the steps round them.

### 3.5 What the calculations for step 3.5 change here

Record 14.25 of the plan (pull request 279, open) found two things by calculation. Both are design questions, and a session answers them differently from a screen with no touch.

- **The directory of the invented map needs about three minutes to page through.** In a session nobody waits for a page: the visitor types or picks a group, and a list pages under their finger. At rest the directory still pages by itself. Section 6.2 keeps the map's drawing across its turns where the map is its zone's only item, so on such a screen the directory goes on where it stopped instead of starting again at page 1.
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

The device image has no on-screen keyboard package today (section 13), so a text field there would have no keyboard at all. And a page with none of these has no door to close. So the page draws the keys as buttons and the typed letters as plain text in a box that is not a field. Section 8.4 says how a build check holds this.

### 4.2 The keys

- **38 keys:** the letters A to Z, the digits 0 to 9, space and "Delete". No shift, no punctuation, no enter, no symbols. Letters are shown as capitals.
- **The order is QWERTY**, with the digits as the top row. It is the order most visitors know from their phone.
- **A key adds its own character**, taken from the key's place in a fixed table in the code, never from anything the browser reports about a key or an input. So the typed text can only ever hold those 37 characters.
- **At most 24 characters.** A further key does nothing, and the box says "That is as long as a name gets here."
- **"Delete" removes one character.** Holding it removes one: nothing repeats on a held press (section 8.3). With five or more characters typed, a second control, "Clear", empties the box.
- **The box shows what was typed**, as text, with a mark where the next character goes. Empty, it says "Type a name or a room number, or pick a group".
- **No physical keyboard types into it.** On the device every key is shut off before it reaches the browser (`infra/player-image/README.md:439`). In the browser player a keyboard reaches the buttons by Tab, Enter and Space as it reaches any button, which is what a demonstration and the tests use; letter keys do not type.

### 4.3 What the search matches

- **Only the map stored on the device.** The search reads the public document the player already holds and checked (plan 6.5). It asks nothing of any server, and nothing is fetched as the visitor types.
- **The places** are those the phone page offers as destinations: every named place of the public map a visitor can ask to go to, less the kiosk's own place.
- **The rule is the phone page's** (`searchPlaces` and `normaliseSearch`, `apps/wayfinding-web/src/core/places.ts:290-360`): capitals, accents and punctuation are ignored; every typed word must be found in the place's name or its room code; an exact name or code comes first, then a name that starts with what was typed, then a word that starts with it, then any other match; ties by name.
- **One addition, because the kiosk has no punctuation keys.** A place also matches when the typed letters and digits, with the spaces taken out, are found in its name or code with everything but letters and digits taken out. So "314" finds room "3.14", and "HM" finds "H&M".
- **The rule moves to `packages/domain`**, so the phone and the kiosk share one function and cannot drift (record 14.21, choice 1, already wished the same for the category rule).
- **At most 30 matches are listed**, as on the phone, in pages of the rows that fit. With more, the list ends with "Keep typing to see fewer places."
- **No match:** "No place matches" and the typed letters, then the groups. Nothing is guessed and no nearest spelling is offered: a wrong guess sends a person the wrong way (T29).
- **A name in letters the keyboard does not have** (Chinese, Arabic, Thai) cannot be typed. It is found through its group. The first kiosks are English only (assumption 1), and the device has no font for such names either (`docs/wayfinding-step-3-5-run-sheet.md`, check M3).

### 4.4 The groups

- The groups are the directory's: the categories that have places, in the format's order, then the kinds of place in the directory's order (`WAYFINDING_SCREEN_KIND_ORDER`). Each is a button with its swatch or symbol, its name and how many places it holds.
- A group lists its places by name, with each place's level. No walking time is shown in a list: the directory works times out for its first 120 rows only, and a list where some rows have a time and some do not would read as a fault. The time is on the Route screen.
- Typing while a group is open leaves the group and searches every place.

## 5. The idle rule

### 5.1 The times

| What | Value | Where it comes from |
|---|---|---|
| The idle time | 60 seconds without a touch | Plan section 6.9 proposes 60 seconds, as a setting. Open point K6 |
| The warning | 20 seconds, counting down in view | WCAG 2.2, success criterion 2.2.1: a person is warned before the time ends and has at least 20 seconds to ask for more with one simple action (to verify, V1) |
| The longest a route stays up after its visitor walks away | 80 seconds | The two above. This is the time the next person could see where the last one went (section 10) |
| The cap | 10 minutes since the last touch on a control | Section 5.2 |

### 5.2 What starts the time again

- **Any touch inside the map item's box** starts the idle time again: on a control, on the map, on a step's text. A person who traces the route on the map with a finger is plainly still there.
- **A finger that stays down** counts once, when it goes down. A stuck touch, a leaning elbow or a sticker on the glass does not hold a session open.
- **The cap.** A panel can report touches nobody made: rain on the glass, a fault, a cat. Touches that hit no control would then hold a session open for ever. So the warning also comes 10 minutes after the last touch on a control, whatever else was touched. A real visitor answers it with one touch.
- **The warning** closes on "I am still here" or on any touch inside the box, and the screen under it is as it was: the letters, the list, the route and the level all stay. A visitor who reads slowly loses nothing and can stay as often as they like. There is no limit on how many times.

### 5.3 What the warning looks like

- A panel inside the band, over the dimmed screen: "Are you still there?", then "This screen clears in 20 seconds", with the number counting down once a second, and one control, "I am still here", at least 20 mm tall and as wide as the panel.
- Nothing flashes and nothing makes a sound (the device is muted, section 13). The number changes; nothing else moves.
- The warning never covers "Done".

### 5.4 What the reset clears

Everything of section 3.3, rule 1. After it the screen is the resting view, drawn again from a state that holds nothing of a visitor, with the directory at the page it would have had anyway.

### 5.5 The three people the review asks about

- **A person who reads slowly** gets the warning 20 seconds before anything is lost, keeps everything by touching anywhere, and can do so without limit. The steps are text on the screen for as long as they stay, and the code takes them away.
- **A person in a wheelchair** reaches every control, the warning's included, because all of them are in the band (section 7.3).
- **A person who cannot use the touch screen at all** (who cannot see it, cannot reach or press it, or will not touch a shared screen) is not served by the session. For them the answer is the code at rest, which needs no touch, the same code on a printed sign beside the kiosk (the portal's print sheets, plan step 2.4), and the phone page, where their own screen reader and their own settings work. The kiosk does not speak: the device has no sound (section 13), and the player's stage is hidden from assistive technology (`apps/player-web/index.html:27`). The plan claims no more (section 8), and neither does this note.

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

**Recommendation: (a) for the first build.** It is what Michael's fourth assumption calls the normal case. It needs no change to the loop, and it is the only option where the promise "nothing of a session leaves the page" holds with no exception. (b) can be added later as its own step, after the W8 question it raises is answered. (c) is not recommended at all: it puts a touch target over every piece of content, framed web pages included. This is open point K1.

### 6.3 Where touch is on

The page takes touches for a map item only when all of these hold. Otherwise it shows the resting view with no invitation, and a touch does nothing.

1. The item's touch setting is on (section 12).
2. The playlist the zone is playing holds this map and nothing else (option (a)).
3. On a device: the image says it is a touch image (section 13.2). In a browser tab there is no such test, and the page says nothing about escapes there (W15 c).
4. The map's box is large enough for the session's layout at the sizes of section 7: at least 190 mm wide and 230 mm tall (a row of ten keys across; the typed letters, three rows of a list, the keyboard and "Done" down). A smaller zone keeps the resting view.
5. The map can be shown. The plain state "This map cannot be shown." takes no touch.

"Touch to find your way" is shown when these hold and the browser reports a touch panel (`navigator.maxTouchPoints` above zero; believed, step 4.5). A mouse works wherever a finger does: the page listens to pointers, not to touches, so the browser player with a mouse is the test bench of step 4.2.

### 6.4 What happens to the rest while a person is using it

- **The map's zone.** The session draws inside the map item's own box and never outside it. On a layout, a touch in another zone does nothing.
- **The turn.** Where the map is its zone's only item, the loop shows it again at the end of each turn. Today that builds the drawing again (`apps/player-web/src/ui/presenter.ts`, the map branch of `show`), which would end a session every 60 seconds. Step 4.2 changes one thing: when the item to show is the map already on screen (the same map file, place, direction, categories, code and touch settings), the presenter keeps its drawing. The loop, its timer, the play record of each turn and the heartbeat are untouched. The resting directory then also goes on from its page instead of starting again (section 3.5); whether that is wanted for maps without touch as well is part of the step 3.5 question, not decided here.
- **The other zones** of a layout play on. Their loops never knew about the map's.
- **A push that arrives during a session** is taken at the next turn, as today. If it changes the map item in any way, the next turn's item is no longer the one on screen: the session ends and the new content shows. A visitor loses a route this way, with no warning, only when an operator pushes at that moment.
- **A schedule's change, or the end of working hours,** ends the session the same way, at the turn where the map stops being the item.
- **An emergency message** ends it at once (section 8.7).

## 7. Sizes, reach, text and contrast

No tender on file gives a figure for a kiosk: no reach, height, target size, text size, contrast or idle time (section 19). The tenders name standards: WCAG 2.1 AA (Monash, Queensland Rail), "AS 1428-1:2021 for hardware installations" (Queensland Rail NF01-4) and the Disability Discrimination Act. Web research was not approved for this step, so every figure below that comes from a standard is from memory and marked **to verify**, with its number in section 17. The sizes themselves are this note's choices, made to sit inside those figures with room to spare; they are firm only after the check and after the pilot's reach check from a chair (step 4.8).

The plan claims no compliance with AS 1428 for the digital product (section 8), and this note does not change that.

### 7.1 Millimetres, and the pixels they come to

The renderer sizes the resting view in hundredths of the box's short side, which suits text read from a distance: a larger panel is read from further away. Controls are different. A finger is the same size at every panel, so controls are sized in millimetres, and the page needs to know how many pixels a millimetre is. That number comes from the panel's size (open point K3).

**When the size is not known, the page takes the panel for the smallest one supported** (15.6 inches is proposed), so that controls come out larger than meant and never smaller.

| Rule | mm | 24 in, 1920 × 1080 | 32 in, 1920 × 1080 | 32 in, 3840 × 2160 | 43 in, 1920 × 1080 | 55 in, 3840 × 2160 |
|---|---|---|---|---|---|---|
| Pixels in a millimetre | 1 | 3.61 | 2.71 | 5.42 | 2.02 | 3.15 |
| A control's smallest side | 15 | 55 px | 41 px | 82 px | 31 px | 48 px |
| "Done", "I am still here", a row of a list | 20 tall | 73 px | 55 px | 109 px | 41 px | 64 px |
| Between two controls | 3 | 11 px | 9 px | 17 px | 7 px | 10 px |
| Text of steps, lists and controls (capital letter 5 mm tall) | 6.9 font size | 26 px | 19 px | 38 px | 15 px | 22 px |
| Smallest text anywhere in a session (capital letter 4 mm tall) | 5.6 font size | 21 px | 16 px | 31 px | 12 px | 18 px |
| A key's letter (capital 6 mm tall) | 8.3 font size | 31 px | 23 px | 46 px | 17 px | 27 px |

The panel sizes are worked out from the diagonal for a 16:9 panel (a 24 inch panel is 531 mm by 299 mm). Pixels are rounded up. A capital letter is taken as 0.72 of the font size (to verify on the device's fonts, V10).

### 7.2 Targets

- **Every control is at least 15 mm by 15 mm**, with at least 3 mm of nothing between it and the next. The controls a session cannot do without ("Done", "I am still here", the rows of a list, "Avoid steps") are at least 20 mm tall.
- **Why 15 mm.** WCAG 2.2 asks for 24 by 24 CSS pixels at level AA (2.5.8) and 44 by 44 at AAA (2.5.5) (to verify, V2). Those are sizes for a hand-held screen, in a unit that is not a length on a kiosk. Figures remembered from kiosk and voting-machine guidance run from about 9 mm to about 20 mm (to verify, V3). 15 mm with 3 mm between is inside that range, and it lets a QWERTY row of ten keys fit in 177 mm, inside the 194 mm width of a 15.6 inch panel in portrait.
- **Never under 44 CSS pixels** either way, whatever the panel's size says, as a floor against a wrong size setting.
- **A touch counts for the control under the finger when it lifts**, and for nothing if it lifts in a gap. The gap is dead on purpose: a touch between two keys types neither.

### 7.3 Reach: the band

- **Every control of a session sits in the band: the lowest 400 mm of the panel.** The keyboard, the lists, the level buttons, "Avoid steps", "Back", "Done" and the warning are all in it. Above the band are only things to look at: the map, and on a short panel nothing.
- **The controls are in a block at most 600 mm wide**, in the middle of the panel's width, so that nobody reaches across a wide panel.
- **The mounting rule, for the installation guide:** the panel's lower edge is 750 to 800 mm above the floor. The band is then 750 to 1,200 mm above the floor.
- **Why those heights.** Figures remembered from the standards (all to verify, V4 to V7): AS 1428.1 puts controls such as switches between 900 and 1,100 mm above the floor; the reach ranges for a person seated in a wheelchair in the ADA Standards and in EN 301 549 run from about 380 mm to about 1,220 mm, less when reaching over something; AS 1428.2 has its own reach figures, which I do not remember well enough to state. A band from 750 to 1,200 mm is inside the remembered seated range and holds the 900 to 1,100 mm zone. It is also where a cash machine's keys are, which standing adults use daily.
- **The page cannot see how the panel is mounted.** It can only keep the controls low on the panel. A panel hung high for reading from across a hall puts the band out of reach whatever the page does; the installation guide must say that a kiosk is mounted to the rule above, and step 4.8 measures it from a chair.
- **In front of the panel:** the clear floor space, the approach from the side for a wall-mounted panel, and knee room under a tilted one are the enclosure's and the site's (assumption 5 and W15's open part). This note only says they exist.
- **A short panel** (a 24 inch panel in landscape is 299 mm tall) is all band. Its session puts the map beside the controls, not above them.
- **One layout or two** is open point K7. Plan section 8 has "one control brings everything lower for a seated visitor". This note recommends one layout with everything always in the band, so that a seated visitor has nothing to find and switch on first. Section 16 gives both options.

### 7.4 Text and contrast

- **Text in a session is read from arm's length**, 0.5 to 0.7 m. Its capital letters are at least 5 mm tall, and nothing is smaller than 4 mm. By the common rule of thumb that text is readable to 200 times the height of its capitals (to verify, V8; the step 3.5 run sheet uses the same rule), 5 mm reads to 1 m.
- **The resting view keeps phase 3's sizes**, which are for reading from further away.
- **Contrast.** Text is at least 7 to 1 against what is behind it, which is the renderer's rule today for its own colours (`packages/app-render/src/wayfinding.ts:40`, a comment nobody has measured). A control's edge and its pressed state are at least 3 to 1 against what is beside them. WCAG asks for 4.5 to 1 for text and 3 to 1 for large text and for the parts of a control (to verify, V9); a kiosk stands in daylight and behind glass, so the note asks for more for text.
- **A pressed control looks pressed**, and a control that cannot be used now (a key when the box is full) looks different by more than colour and takes no touch.
- **Fonts.** The device has DejaVu and Liberation only (`infra/player-image/README.md:332`). The keys' letters and digits are in both. The signs on controls (delete, a wheelchair, an arrow) are drawn as shapes by the renderer, not taken from a font, so no control depends on a glyph the device may lack.
- **Words.** Short, in the product's own style: "Done", "Back", "Avoid steps", "More steps". A message says what to do next: "No place matches. Pick a group below."

### 7.5 The code on the Route screen

- **Its pattern is at least 60 mm wide, and each module at least 1 mm**, when the panel's size is known; the code grows with the address's length to keep the module size.
- **How many modules.** The link's own address is about 76 characters. The route's adds `&from=`, `&to=` and, when chosen, `&step-free=1`, with two references of the map (each at most 64 characters, typically about ten): about 120 characters as a rule, 226 at most. From memory of the QR standard at the renderer's error correction level (to verify, V11), that is 45 modules a side as a rule and 61 at most, against 37 for the link's own. At 1 mm a module, with its white edge, the code is 53 to 69 mm.
- **Where it sits.** Beside the steps, above the band or at its top: a phone reads it from any height, so it needs no reach.
- **Whether a phone reads it from where a person stands** is for the pilot (step 4.8) and the escape list (section 9, line 36), with two phones.

### 7.6 Portrait and landscape

| | Portrait (for example 32 in: 398 mm wide, 708 mm tall) | Landscape (for example 24 in: 531 mm wide, 299 mm tall) |
|---|---|---|
| Rest | Phase 3: the map above, the directory and the code below | Phase 3: the map on the left, the directory and the code on the right |
| Find | The map above the band. In the band, from the top: the typed letters, the groups or the list, the keyboard, "Done" | The map on the left at reduced size. On the right, the whole height: the typed letters, the groups or the list, the keyboard, "Done" |
| Route | The map with the route above the band, with the code in a corner of it. In the band: the destination, the level buttons, the steps, "Avoid steps", "Back", "Done" | The map with the route on the left. On the right: the destination, the level buttons, the steps, the code, "Avoid steps", "Back", "Done" |
| What gives way when room is short | The list shows fewer rows a page; the steps show fewer a page. Never a smaller control | The same |

A box too small for the session at these sizes takes no touch (section 6.3, condition 4).

### 7.7 Where this differs from the web interface guidelines, on purpose

`.agents/skills/web-design-guidelines/` applies to the renderer and the player. Four of its rules are not followed by the session, each for T31:

| Guideline | What the session does | Why |
|---|---|---|
| Never disable zoom | Zoom is closed, by the page and by the image | A zoomed kiosk stays zoomed for the next visitor, and a zoom gesture is a way to the browser's own surfaces. Large text is the design's answer, and the phone page keeps its zoom |
| `touch-action: manipulation` | `touch-action: none` on the session | `manipulation` leaves panning and pinch to the browser. The session has nothing to pan |
| Never block paste; forms and inputs | There is no input to paste into | Section 4.1 |
| State in the address, deep links | No state in the address; the page never navigates | A session must leave no trace, and a navigation is an escape |

The others hold: real `button` elements; a visible focus ring for a keyboard in the browser player; no `outline: none` without one; motion honours reduced motion and nothing moves for more than 2 seconds; text boxes cut long names with an ellipsis as the renderer does today; an empty list has its own sentence; no control is a gesture only.
