# Wayfinding: the touch kiosk (design note for phase 4, step 4.1)

Status: **PROPOSED**, 23 December 2026. Board card CMS-118. This is step 4.1 of `docs/wayfinding-plan.md` (section 9, phase 4), written from its section 6.9. Steps 4.2 to 4.8 are built from this note once Michael has decided its open points (section 16). It is a document: no code, migration or test came with it, and nothing in it was tried on a device or in a browser. Written by Fable 5.2 from the plan, the code at `origin/main` `cb8d3716`, the device image's notes and the tender packs on file. Section 19 says what was read and what was not.

**Chapters finished** (for a session that continues this note from the branch): 0 to 3. Still to write: 4 to 19.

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
