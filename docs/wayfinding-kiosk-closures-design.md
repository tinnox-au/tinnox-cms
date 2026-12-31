# Wayfinding: screens and kiosks learn of closures (design note, CMS-168)

Status: **ACCEPTED by Michael on 30 December 2026** ("Accept all"), as DEC-62 (`docs/decisions-2026-11.md`). Of the build steps in section 12, 0 to 6 are built and 7 and 8 are not. Board card CMS-168. It works out option (c) of `docs/wayfinding-plan.md` section 14.42.

**Sections 1 and 2 are for the owner. The rest is for the builder.**

## 1. For the owner: what this does

**Today.** Staff close a lift in the portal. A phone that opens the map is led round it. A touch kiosk is not told, and goes on sending people to the closed lift.

**After this work.** About once a minute, each screen that shows a map asks our server what is closed on it. A kiosk then leads people round the lift about a minute after the closure starts. Nobody has to push anything.

| Situation | What a visitor sees on the kiosk |
|---|---|
| Something is closed | Routes go round it, with "Some paths are closed for now. Follow the signs." |
| No way is left | "There is no route to this place from here. Some paths are closed for now. Ask staff for help." |
| A path closes while somebody reads a route over it | A new route, with "This route has changed. A path on it was closed." |
| The way to the nearest defibrillator is closed, and another is now quicker to reach | The nearest one's name and level, that the way to it is closed, and the route to another one (Q9) |
| The kiosk has no network, or no answer for 2 minutes | Routes round what was closed at the last answer, with "This screen may not know which paths are closed. Follow the signs." |
| The kiosk's map is not the published one: a newer one was not pushed yet, or the map was withdrawn or deleted | The same line, until the screen gets new content. A route may lead to a closed place |

**The sign stays.** A kiosk without a connection cannot learn of a new closure. Only a sign at the closed place stops people then.

**What it needs.** One new address on our server for paired screens, and one player release. No database migration, no new database right, no new device image, no change to what a push contains.

**Touch stays off at customer sites** until this release is on the kiosk, the kiosk remembers closures over its nightly restart (Q4), its speed on the device is measured and good enough, and the plan's other conditions are met.

## 2. Michael's answers

**Accepted by Michael, 30 December 2026.** The directing session asked "Accept all eight recommendations for the kiosk closure check?" and he answered "Accept all". So the column "Recommended" is what holds. What he was shown, in plain words:

1. A closure reaches every screen with a map without a push. After a publish those screens say that they may not know about closed paths, until they are pushed (Q1, with Q5 and Q6 of the first draft).
2. Our server decides start and end (Q2).
3. No answer: the kiosk keeps giving routes, and warns after 2 minutes, at once without a network (Q3).
4. Closures are remembered over an offline restart, and this is ready before touch at a customer site (Q4).
5. The way to the nearest defibrillator is closed: the kiosk says so, still shows where it is, and guides to the next (Q9).
6. Both limits are accepted, with a review by 30 March 2027 at the latest (Q7).
7. Deleting a map with closures stays allowed, after a warning that names the affected screens. A closure that has not started never starts (Q8).
8. "The session may measure speed on your test Raspberry Pi." (step 0)

**Two sentences changed, 30 December 2026.** The directing session asked "Change both kiosk sentences to "leads to another one" and "was closed"?" and he answered "Okay". So the kiosk says "This route leads to another one.", no longer "to the next one", and "A path on it was closed.", no longer "is closed". The first words can be untrue once a path has opened again.

**One more limit accepted, 30 December 2026**, with a review by 30 March 2027: many screens of two organisations that never stop asking can keep other kiosks from hearing of closures (RES-168, `docs/security/threat-model.md` section 32).

| | Question | Recommended | What it costs |
|---|---|---|---|
| Q1 | May closures change every screen with a map without a push, screens without touch too? The rule (DEC-33) is that only a push changes a screen. (7) | **Yes**, for routes, times, arrows, emergency places and the lines about closures. Nothing else | An Editor's closure reaches every such screen within about a minute. After every publish, even of a corrected name, these screens say that they may not know, until they are pushed. Screens in a browser take all this at their next reload, devices with the release |
| Q2 | Who decides whether a closure has started or ended? (5.3) | **Our server, at each answer** | Without a connection, a planned closure does not start, and one that ends stays closed: for a person who cannot use steps, perhaps no way at all |
| Q3 | What does a kiosk do without an answer? (5.2) | **Go on, and say so:** at once when the device has no network, otherwise after 2 minutes | A route may lead to a closed place, for up to 2 minutes without a warning |
| Q4 | Must a kiosk remember closures over a restart without a connection? Every kiosk page restarts at 03:30. (5.1) | **Yes, in the memory of the device's own program,** before touch at a customer site | One more build step. A power cut, or a restart of the device or of that program, still forgets them |
| Q7 | Do you accept two limits, with you as owner and a review at the pilot, by 30 March 2027 at the latest? (a) A copied screen credential tells what is closed now, and can keep the real kiosk from getting answers. (b) A path that a later publish hides is still named until its closure ends. Phones do that today, and nobody has accepted it yet. (4) | **Yes** | Your yes accepts (b) for phones too, for the first time |
| Q8 | Staff can delete a map while something on it is closed and a screen still shows it. Nobody can end that closure afterwards. (8) | **Allow it.** The dialog names the screens and counts the closures | Such a screen can avoid a lift that works again, for up to 180 days, until it gets other content. The other way, refusing while a screen has the map, leads staff to end a closure that is still true |
| Q9 | A closure makes another defibrillator or first aid point the nearest. What does the kiosk say? (6) | **That the way to the nearest is closed, where that one is, and the route to the next.** It never calls the next one "the nearest" | More words on the screen. They matter because a path closed for cleaning can often be walked: in one test the way grew from 30 m to 440 m. The phone page needs the same, as a card of its own; until then it calls the next one the nearest |

**Q2 to Q4 together:** a kiosk without a connection goes on leading people round what was closed when it last heard from us, learns nothing new, and says so.

## 3. The way

**The question.** `GET /player/closures`, sent by the player page with the screen's own credential. It names nothing: no map, no publication, no organisation.

**Who asks.** A player whose content, shown or being downloaded, holds a map.

**When.** At start; when new content with a map arrives; when the network comes back or the page is shown again; and otherwise every 60 seconds, give or take 20 %, drawn anew each time, so that kiosks that start together drift apart. A question without an answer after 10 seconds has failed. After a failure, or an answer that lacks the map on the glass, again after about 5 seconds, then at growing distances up to a minute. So 2 minutes without an answer are about three failures. One question at a time, and at least 5 seconds from the start of one to the start of the next: what comes up meanwhile makes it ask again after that. None of this depends on a visitor, so the questions say nothing about visitors.

**The answer.** One entry for each map version this screen was given:

```json
{
  "maps": [
    { "assetId": "<the map version's id>", "kept": true, "paths": ["path-12"], "connectors": ["lift-a"] }
  ]
}
```

- `assetId` is the id the manifest already gives for the map file. An answer is used for that version and never for another.
- `paths` and `connectors` name what is closed at this moment, from all closures of the map together, each once.
- `kept` is true only when this version is the published one of a live map and wayfinding is switched on. Staff can close only what is on the published version, so on any other a way can be closed on the ground without anybody being able to say so here. What is recorded as closed is sent all the same.
- A map with nothing closed is there with empty lists. A map that is missing means "no answer for this one", never "nothing is closed".

**What it does not hold:** the reason, the times, how many closures there are, who made them, any name or note, the map's own id, and closures that have not started.

**Which maps.** Those of three publications of this screen: the one last pushed to it, the one it last reported as downloaded, and the one it last reported as playing. Playing alone is not enough: it speaks for the main zone only, and is empty after a page start. "Downloaded" is what the player holds. While the main zone plays a video to its end, the screen still draws the publication before, which is the one reported as playing. The database ties all three to this same screen (`db/migrations/0001_schema.sql`, `display_delivery`).

**Size, and what "unchanged" costs.** The whole answer is sent each time, so unchanged costs the same as changed: under 150 bytes with nothing closed, 1 to 4 KB with five closures of ten references. The largest for one map version (50 closures of 200 references, the longest allowed) is about 670 KB. One push can hold up to 50 maps, so the answer has a ceiling of 1.5 MB: a map that no longer fits is left out, and only that one has no answer. A tag for "unchanged" (ETag) would save only bytes and adds a second kind of good answer to get right. It can come later without changing the answer.

**Not chosen.** In the heartbeat's reply: its form is fixed, so it would need a new version and a fallback. In the manifest or a push: decided against in 14.42.

**As built in step 5** (`apps/player-web/src/core/closures.ts`, player 0.15.0).

- The network's return, the page's return and other content make the player ask at once and begin the growing distances again. Two questions start at least 5 seconds apart, so a network that comes and goes costs at most 12 of the 20 questions a minute.
- Each map on the glass is told of a change at most once a second. So the half second without presses (section 6) ends however often answers and the network change, and the line changes by itself when an answer gets too old.
- The age of an answer is counted from just before its question.
- A map without touch keeps what it last became, so its next turn in a playlist works nothing out again.
- A kept map without touch now holds its whole network of paths, as a kiosk always did. Measured on a Mac: 0.6 MB for the invented centre, 4 MB for a map of 2,000 paths, 35 MB for one of 19,000 with two points each, and 55 MB for one near the format's limit of 100,000 points. Up to eight maps without touch are kept, and eight with it, so eight of the largest would hold about 440 MB. This was not measured on a device.

## 4. Security

| Point | How it is held |
|---|---|
| Who may ask | A paired screen's credential only, through the same check as every other device route |
| Which organisation | From the credential. The request has no field for it |
| Another organisation's map, or another screen's | Cannot be asked for. The read runs under row-level security and starts at this screen's own row. A screen that reports a publication of another screen is refused today, and stays refused |
| What leaves | Only references that were in the map's public part when the closure was made; the server refuses any other. A path hidden by a later publish is still named until its closure ends, as on phones today. 14.42 left that as a question of T24, and nobody has accepted it (Q7) |
| Rate and size | 20 questions a minute for each credential; the ceiling of section 3. A wrong credential falls under the existing limit of 30 failures in 10 minutes for each address |
| A stolen screen credential | It already gives the map file and the phone link. It would add what is closed now, also for a map this screen showed earlier, because the screen itself says what it shows. Where the map has a working QR code, anybody who scans it learns the same today, with the reason and the end. Where it has none, or the map is withdrawn, this is new. The thief can also use up the 20 questions a minute, or report another publication while the screen still draws an older one. The real kiosk then gets no answer, and after 2 minutes says that it may not know. Revoking the screen ends all of it. This goes into the register and into T8 and T29 |
| Revoked or unpaired | 401, on which the player already forgets its content and credential. What it knew of closures goes with them. An unpaired screen does not ask |
| Logs and audit | A read writes no audit row, like the manifest. The log line has the method and the path, which holds no id |
| A member's account taken over (T29) | New: closing everything, and "End all", now reach kiosks within a minute. The confirmation, the audit row and "End all" as the way back are as today. If the account also deletes the map, the way back is a push of other content. The same account can already push anything to a kiosk |

## 5. The three open points of 14.42

### 5.1 The last answer after a restart with no network

A kiosk page starts again every night at 03:30, after a fault, and after a power cut.

| Option | What a visitor sees after an offline restart | Cost |
|---|---|---|
| (a) Nothing is kept | Routes as if nothing were closed, with "This screen may not know which paths are closed. Follow the signs." | None |
| **(b) The supervisor, the program on the device that serves the page, keeps the last answer in its memory** | After the nightly restart or a fault of the page: routes round what was closed, with the same line | One address inside the device. Not for browser players |
| (c) The last answer is stored on the device | Routes round what was closed, always, with the same line | A new stored record. By our rule for stored data, probably two device releases |
| (d) No touch until the first answer | The map, the directory and the QR code. No routes, also none to a defibrillator | Breaks the promise that a kiosk works without a network |

**Recommended: (b), as its own step, and a condition for touch at a customer site.** To wait for the pilot to show such nights would not work: nothing reports them. The answer comes back with its age, counted by the supervisor's own timer, so a restart never makes it look fresh. The whole last answer is kept. It belongs to one pairing, and each entry in it to one map version. It goes at unpairing, revocation and reset. **It does not survive** a power cut, a restart of the whole device by the watchdog, or a restart of the supervisor itself (a fault, an update). Then (a) holds.

**As built in step 6.** After each good answer of the server the page leaves it with the supervisor (`PUT /local/closures/<registration>`), with the time since its question; a page that starts asks for it (`GET`), beside its first question to the server. A read that failed is made again after 5 seconds, four times at most, until the server has answered; nothing waits for it. An answer with nothing in it, or an address that is not there, is not asked for again. The page makes these calls one after the other, and no question and no start waits for one, whether it fails or never ends. What comes back is judged by the schema and the size of the server's own answer, and used only for the map versions it names. **It never counts as the server's word, and that alone keeps it from looking fresh, not its age:** the line shows until the server has answered. The supervisor holds one answer, of at most 1.5 MB as sent, in its memory (up to about 10 MB there, for the largest with the shortest references, measured on a Mac): in no file, log line, health answer or heartbeat. It takes and gives it only for the registration the device has now, and clears it before it writes any change of the registration, so a revocation the card cannot take clears it too. The page never leaves what it read back, only what the server said. **Two orders of events are held.** What is read back later than the server's first answer changes nothing the server has said, not its age either, also for a map the content has dropped since. And a write names the answer it takes the place of, by a number that each change raises, from a random one at each start of the supervisor: one that was held up, also over such a start, or comes from a page that is gone, is refused, so an older answer never takes the place of a newer one. The page then reads the number again before its next answer; one that was refused, failed or took too long is not sent again. (One page runs at a time: a second one of the same browser waits for the first one's lock.) (The age of an answer is short by the time its write was on its way. The page gives a write up after 5 seconds, but that is no limit: a supervisor that was held up can take it later. Nothing is decided by this age.) The whole answer takes the place of the one before it, as decided above: a map that the last answer left out is not remembered, though the page that had an earlier answer for it goes on using that. A supervisor of an older release has no such address: the page then works as before.

### 5.2 An old answer

| Option | What a visitor sees |
|---|---|
| Go on and say nothing | A route that may lead to a closed place, with no hint |
| **Go on and say so** | The same route, with "This screen may not know which paths are closed. Follow the signs." A phone with its own connection knows the closures, where the map's code still opens |
| Stop drawing routes | A kiosk that is of no use when the network fails, also for the way to a defibrillator |

**Recommended: go on and say so.** One rule, for routes and for the directory's times alike: **the line shows unless the device reports a network and the last answer for the map on the screen is at most 2 minutes old, says `kept`, and names nothing that this map lacks.** So it also shows for a map that is not the published one, and for a moment after a start or a push whose map has no answer yet. New content never waits for an answer. What was closed at the last answer stays closed until the next one.

One missed answer says nothing. The 2 minutes are one constant, raised only if the bench shows the line on a healthy network. They are counted on a timer that the device's clock cannot move, as the emergency message's time is. "The device reports no network" is what the phone page goes by (14.62). It misses a network with no internet behind it, which the 2 minutes catch.

### 5.3 A wrong clock

| Option | What a visitor sees |
|---|---|
| **The server decides at each answer** | A closure starts and ends about a minute late. While the kiosk is offline, nothing starts or ends. A wrong clock on the device changes nothing |
| The kiosk gets start and end times | Closures start and end offline too. The player corrects its clock by the server's time, so it is right while it runs. After an offline restart of the device it can be late by the time the device was off, and so are the starts and ends |
| The server says how long until each start and end, and the kiosk counts down | A planned start or end is kept offline, without a clock. An early "End now" or a new closure is not |

**Recommended: the server decides.** The database's clock then decides for phones and screens alike. The price: a closure that ends during an outage stays closed on the kiosk. For most people that is a longer way round. For a person who cannot use steps it can mean no way at all until the connection is back, with the line of 5.2 beside it. The countdown is the better of the other two, and a known pattern: emergency messages end by one. It helps only when a planned start or end falls inside an outage, and can be added later without changing the rest. This differs from 14.42, which let each closure end by its own time.

## 6. The visitor's side

**Two lines, never both.** "Some paths are closed for now. Follow the signs." stands when anything on the map is closed. "This screen may not know which paths are closed. Follow the signs." takes its place under the rule of 5.2. After a "no route" sentence, too, it stands in place of "Some paths are closed for now." Neither claims that a route is safe. On a route the line is never cut or left out: it takes its room from the steps, which have pages, and no button moves for it, but on a way to an emergency place on the lowest panels (below). Find shows no way and no time, and its rows are buttons, so it has no line; the line comes with the route.

**Where the sentences stand on a route** (as built in step 3). The line stands under the steps, on every page of them. "This route has changed. A path on it was closed." and what is said of the nearest defibrillator or first aid point stand in front of the first step, in bold, and turn with the pages. The sentence about steps stays over the buttons, as today. Where it says that there is no step-free route, "Ask staff for help." follows the line under the steps. Each page of the steps goes on where the one before it ended, though a sentence came or went since: no step is passed over, and a new sentence comes on the page that the visitor is reading. With nothing to say of closed paths, all stands where it stands today.

**Where the room is short** (as built in step 3; Michael accepted 3, "Show the way" and 15.6 inches upright as the smallest touch screen on 30 December 2026). On a way to an emergency place, the first page should hold all that is said of the closure and the whole first step. On every way, a page should hold two lines of steps. Where one of these fails, and something is said of closed paths, these give way one after the other until it holds, and stay away on the other pages of that route:

1. The button of a level, when the route stays on one level. The line with the time names that level, and the button leads nowhere else. A route over several levels keeps its buttons: they are the only way to the steps of the next level.
2. What "Avoid steps" would do: "Avoid steps goes to another defibrillator.", or the two times. It goes behind the last step, and is the button's description for a screen reader. Somebody who presses the button without having read it is told on the next screen: "This is another defibrillator, the nearest without steps."
3. "Done clears this route from the screen." goes behind the last step (below). The "Done" button stays on every page, and the screen still clears itself at most 80 seconds after the last touch at the default idle time, and 200 at the longest setting.
4. What the place is ("Defibrillator (AED)") goes from a way whose nearest is closed: the sentence about the nearest says it, on the first page. The time then stands beside the level.
5. The sentence that there is no step-free route goes in front of the first step.

**When "Done clears this route from the screen." moves** (Michael, 31 December 2026: "allow"). Under either of the two lines, so also while the screen may not know what is closed. That is: without a network; with no good answer for 2 minutes, which is no setting; after each restart, and with a new map, until the first answer; after every publish until the new map is pushed; and for a map that was withdrawn or deleted, or while wayfinding is switched off for the organisation. After a publish, a withdrawal, a deletion or the switching off, it lasts until somebody acts. A closure that names something this version of the map does not have counts as well, also after the push, until it ends. Where no route is left, the screen has the place's name and "Done" and never this sentence, as before this work. The code knows no size of screen and no kind of place, only the room that is left.

Measured in step 5, in Chromium on Linux with DejaVu Sans, on 14 screens and zones, with 336 ways of the demo shopping centre on each, half of them with long names, each under both lines. To an emergency place it moved on 15.6 to 24 inches, upright and in landscape, and in the smallest zones; where the screen may not know, also on 27 inches upright and 32 inches in landscape. To any other place it moved on 15.6 inches upright and in the smallest zones, and on 21.5 inches in landscape where the screen may not know and no step-free way was left. On 32 inches upright and on 43 and 55 inches it never moved. "Done" was on each of the 23,369 pages drawn, always in the same place.

**"Show the way".** While no step of the route has shown yet, the button to the next page says "Show the way", and "More steps" from the first page that has a step: a page with sentences alone reads as complete. On 15.6 inches upright that is page 1 of every way measured, and on 21.5 and 24 inches in landscape of most (section 14). It is the same button in the same place, so a keyboard stays on it, and a screen reader reads its words. Beside "Previous steps", when the sentences fill two pages, DejaVu Sans has no room for the longer words on the narrowest panels; there it says "More steps". Neither is ever cut.

"In an emergency, call 000.", "Done", "Back" and the line about closed paths stay in view on every page. The buttons under the name can move up when something gives way. That is when a new sentence comes on a way to an emergency place, and where the room is short also when only the line comes. Going on to the next page moves none of them. Going back to the first can, when a sentence that came on a later page, or had gone and is true again, has to stand there with the first step. After 2, 4 or 5, the later pages no longer say that the place is a defibrillator or a first aid point. A page that was read is cut again for the room there is when it is shown once more, so that no line is cut off. A page whose sentences have all gone counts no more. A sentence that came on a later page is said there and on the first page, and the pages between keep their steps. Going back, a page between can hold it too, and there it can stand behind a step and not in front of it. One that was read, went and is true again can stand on the first page only. So each press of "Previous steps" goes back to another page. One case is left: a sentence that came on the second page and filled it is what the first page shows too. On the screen without a visitor the map gives the height that the line takes, where the list beside a code would else be too low for a row.

**At rest.** When what is closed changes, the times, arrows and nearest emergency places are worked out again, and the directory is replaced inside the drawing already on the glass, with the layout worked out again, because a row can grow by a line ("No step-free route"). The playback loop, the play record and the heartbeat are not touched: otherwise their timing would tell the server that somebody stood there (B29.1). An answer that changes nothing draws nothing.

**During a visit.** When a new answer makes something on the screen untrue (the route, the time without steps, a "no route" sentence, or that the way to the nearest is closed), that is worked out again. If the way shown is still the same, only the time or the sentence beside it changes, and the level and page of the steps stay. If it is another way, it is drawn from its first step. "This route has changed. A path on it was closed." shows only when something on the way shown was closed, and goes at the next touch of a control. A better way that opens elsewhere waits for the visitor's next choice, also a nearer defibrillator or first aid point when the nearest was asked for: the place shown stays while its way is open and it can be reached. When the way to the nearest is open again, the kiosk no longer says that it is closed, and it does not call the place shown the nearest without steps. Nor does it where the nearest itself stays by a longer way while another is nearer now. The time on foot and the time avoiding steps are said together only where both are true of the place shown. The way that stays can be quicker than the one that kiosk and phone now offer: a place's door can go back to a longer path when that one opens. In one example the visitor keeps 50 m, and the next is given 170 m. The line "may not know" appears at once, or when the finger lifts. Letters typed, the list and its page stay.

**No lost touch.** While a finger is on the glass, the visit itself waits, not only its drawing: otherwise the press would act on a screen that the visitor does not see. It waits at most the 5 seconds after which a finger is forgotten today. "Done", the idle time and an emergency message do not wait. A press is dropped when its finger landed or lifted within half a second after such a change was drawn: the change can move a button (above), and somebody who has aimed at "Back" presses where it was. "Done" and "I am still here" are never dropped for it: they stay where they are and mean the same. Today only a visitor's own press starts such a time, 100 ms (I8), so this is new.

| Case | What happens |
|---|---|
| No way is left | "There is no route to this place from here. Some paths are closed for now." No line on the map. Then "Ask staff for help." There is no QR code on this screen, as today. A phone finds no way either, unless the kiosk's answer or map is old |
| Steps are allowed, and no step-free way is left | The walking route stays, with "No step-free route to this place from here. Some paths are closed for now. Ask staff for help." |
| The visitor avoids steps, and no step-free way is left | "Avoid steps" stays on and can be switched off. No line on the map, the same words. **The kiosk never changes to a way with steps by itself.** Today's screen cannot show this case, so it is built |
| The kiosk itself is cut off | Every place says that there is no route. The portal usually warns the member before saving. Its check starts at the places in the apps' present settings, which can differ from what a screen was pushed |
| The way to the nearest defibrillator or first aid point is closed, and another is quicker to reach now (Q9) | "Nearest" always means the nearest when nothing is closed. The kiosk says "The way to the nearest defibrillator is closed for now:" with its name and level, then "This route leads to another one." It is judged for the way shown: with "Avoid steps" on, "The step-free way to the nearest defibrillator is closed for now:", in place of today's sentence about another one. The same when it happens during a visit. A place chosen by name or from the list is never exchanged |
| No defibrillator can be reached, not even by steps | The button still works. It shows the name and level of the nearest, "There is no route to a defibrillator from here. Some paths are closed for now." and "In an emergency, call 000." Where the search stops at its limit of 120 places: "No route to a defibrillator was found.", as today. The same for first aid. Where only the search without steps stops there, the kiosk does not say that there is no step-free route: "No step-free route to a defibrillator was found." or "No step-free route to first aid was found." Where only the step-free ways are closed, the two rows about steps apply |
| The emergency places in the resting directory | In the order of the time it takes now. The nearest when nothing is closed always stays there. The list under Find keeps its order, by kind and name |
| The route's QR code | Unchanged, but for a way on foot that has no steps (below). The phone asks for itself, so its route can differ from the kiosk's by a minute or by a newer map. The codes of a withdrawn or deleted map open nothing, so the line never sends anybody to the code |
| Between visitors | "Done" and the idle time clear the visit. What is closed belongs to the screen and stays |
| A screen reader | The lines are ordinary text in reading order. Nothing is announced: the kiosk does not serve a visitor who cannot see it (K11) |

**On foot includes a way without steps.** Anybody can walk it. So once something on the map is closed, the way on foot is the quicker of the two that are open. Otherwise a visitor could be told that there is no way to a defibrillator, or be sent a long way round, while a ramp leads there. The route's code then asks the phone for the way without steps too, also for a way that stays on the glass: it asks for what a phone can find now. With nothing closed, all stays as today.

**A limit of that.** Some places have only a way without steps, because their door is on a path with steps that joins nothing and a path without steps passes near it. With nothing closed they have no way on foot, as today. So when the last closure ends during a visit, such a way ends too: the visitor sees "There is no route to this place from here." With "Avoid steps" on the way stays, but switching that off shows no route, and the visitor must go back and choose the place again. Such maps are rare, and the next visitor sees what today's screen says.

**The phone page needs the same for Q9.** It calls the next defibrillator "Nearest defibrillator" too when the way to the nearest is closed. That is a card of its own.

## 7. Screens without touch

They draw no route, but their directory gives each place a walking time, a step-free time and an arrow. A closure can make all three wrong. **Recommended: they ask too,** with the same question, the same answer and the same two lines. The portal can then say one thing about all screens.

## 8. Versions, and maps that are gone

| Case | What happens |
|---|---|
| The screen holds an older version of the map | What its map has under the closed references is closed, and the line "may not know" shows until the published version is pushed. So it shows after every publish, also one that only corrects a name. The portal offers the push after a publish, and lists the screens that were not yet given the new version |
| A reference the screen's map does not have | It closes nothing there. The same line shows |
| A reference used again for another path | The kiosk closes the path that has it now, as the phone does, and cannot tell. Before a push this can happen on any older map; on the published one only when a member accepted that closure at the publish, where the dialog tells them to end it (14.42) |
| A push between two answers | The player asks when the new content arrives, normally before it is shown. If there is no answer yet, the rule of 5.2 applies |
| The map is withdrawn, or wayfinding is switched off | The screen still shows the map until a push, so the answer goes on, with `kept` false: the line "may not know" shows, also when nothing is closed. Closures can be ended, and new ones cannot be added, as today |
| The map is deleted | The same, but nobody can end its closures any more. Decided (Q8): the deletion stays allowed, and the dialog says it with numbers (section 11). A closure that had not started at the deletion never starts: without that rule one could begin up to 180 days later and last 180 more. The other way, refusing the deletion while the content of a screen holds the map, leads staff to end a closure that is still true, just to be able to delete |
| An older player, a newer server | It never asks. Nothing changes |
| A newer player, an older server | No answer. Routes go on, with the line |
| An answer that cannot be read or worked out | Counts as no answer. It never counts as "nothing is closed" |

## 9. What it needs

| Thing | Needed? | In the plan? |
|---|---|---|
| Device route `GET /player/closures` | Yes | Yes, option (c) of 14.42 |
| An exception to DEC-33 | Yes, DEC-62, also for screens without touch | Named there as open (Q1) |
| Database migration, grant, `sec.*` function | No. The runtime role may already read all these tables | - |
| Manifest field, heartbeat field | No | - |
| Stored data on the device | No. The supervisor's memory and one address inside the device (step 6) | Open point of 14.42 (Q4) |
| Player release | One ordinary release, browser and device | Yes |
| Device image, browser policy, firewall | No change: same server, one more path | - |
| Portal: new sentences, and the names of all screens that have the map | Yes. The list of today names only screens with an older version, at most five, and counts the others | No (Q8) |
| Control matrix and threats | A new part of B28 for the route, and one for the supervisor's memory (step 6). The test of B29.1 also gets a closure that arrives during a visit. The texts of T8, T24 and T29 change. Two entries in the register of accepted limits (`docs/security/controls.json`) | No (Q7) |
| Protocol document | A section in `docs/player-protocol-v1.md` | - |

## 10. Load

**On the server.** Worked out from the code, not measured. No load test exists.

| Kiosks | Questions | Database round trips for them |
|---|---|---|
| 1 | 1 a minute | 5 to 6 a minute |
| 100 | 1.7 a second | about 10 a second |
| 1,000 | 17 a second | about 100 a second |

That is about 7 % more than the same screens cause today. At 1,000 screens today's own questions are the larger matter, with about 1,300 round trips a second.

**On the device.** After a change the page works the times out again and can do nothing else meanwhile. A kiosk keeps its prepared map and works out only the directory. A screen without touch kept none before step 5 and would have prepared its map anew, which is the last column; since step 5 it keeps it too (below). With something closed, the network is walked once on foot and once without steps, and the way to every place is read from those two walks. Measured on a Mac (M3 Pro, Node 23.10, other work running), **not in a browser**, with invented maps and ten paths closed:

| Map | One route | Kiosk: the directory | Without touch: the whole map |
|---|---|---|---|
| Shopping centre, 120 places | 0.1 ms | 2 to 4 ms | 6 to 7 ms |
| Campus, 1,920 paths | 0.3 ms | 8 to 11 ms | 39 to 57 ms |
| The largest allowed, 20,000 features | 0.5 to 13 ms | 21 to 87 ms | 345 to 470 ms |

The most closures allowed (50 of 200 paths each) took up to 175 ms on the largest map. Not in these figures: reading the map file.

**Emergency places cut off**, or far round a closed lift, were the slowest case: a search for each place walked most of the network each time. 240 that cannot be reached, on 18,784 paths, took about 3.5 seconds; 240 on the upper of two floors, with the near lift closed and one in the far corner, about 6 seconds. Read from the two walks they take 40 ms and 150 to 180 ms on a kiosk, and with both lifts closed 140 ms. The limit of 120 places for one question (section 6) stays: a way costs little, but the path at a place's door is looked for each time. The slowest is now a map with one path of very many points. 5,000 emergency places cut off beside one of 20,000 points took 0.3 to 0.8 seconds, 9,000 beside one of 60,000 points 2.0 to 2.4 seconds. The slowest allowed maps that were found are no upper limit: 400 beside one path of 98,000 points took 5.0 to 5.5 seconds, and 490 places whose own door paths are all closed, beside one path of 95,999 points, 14 to 17 seconds on a busy Mac. Only to make such maps ready took 6 to 11 seconds there, with or without this change. A map with 200 lifts through 30 levels took 10 to 13 seconds to make ready with nothing closed, as before too.

**On the test Pi 5**, once on 30 December 2026: the engine alone in Node 24.23, not in a browser, at the lowest priority while the player went on. The slowest of five runs, of all cases of a map (nothing closed, ten paths, the busiest lift, every emergency place cut off):

| Map | Made ready, as today | Kiosk: the directory | One press | Without touch: the whole map |
|---|---|---|---|---|
| Shopping centre, 120 places | 94 ms | 15 ms | 8 ms | 49 ms |
| Campus, 1,920 paths | 329 ms | 44 ms | 10 ms | 281 ms |
| Near the largest allowed, 19,320 paths on two floors | 2.2 s | 0.66 s | 59 ms | 2.1 s |

That is 3 to 4 times slower than the Mac. The slowest allowed maps above would then hold a kiosk for 20 seconds to a minute after each change.

By the first of the marks below, 300 ms, a map of the shopping centre's size can be prepared anew after a change, and one of the campus's size cannot: it takes longer than that. The size of the first site's map is not known. **So step 5 keeps the prepared map on screens without touch too**, unless that map turns out to be small. The video check of step 0, a screen without touch with a video in another zone while its map is prepared anew, is still to be done, in step 7.

**The marks.** For making the site's own map ready: 300 ms (proposed in `docs/wayfinding-step-3-5-run-sheet.md`, M1). Above it, the work moves off the page's main thread first, which is one more build step. For one route: above 300 ms the step-free route is worked out only when asked for, and above 2 seconds the work moves too (`docs/wayfinding-kiosk-design.md` section 14). The largest map allowed is over the first mark on the Mac already.

**What follows from the 329 ms.** A map of the campus's size is over the first mark on the Pi, with nothing closed at all. Moving the work off the main thread is needed only if the first site's map is that large; the shopping centre's 94 ms are well under the mark. Whoever does step 7 finds out: they measure the site's own map on the bench Pi before the device release. If there is no such map by then, it is measured as soon as it is published, before touch is switched on at the site (section 11). Over the mark, the extra build step comes first.

## 11. The portal, and touch at a site

The note beside a closure says today: "Screens and kiosks do not know about closures: they go on showing the map as it was last pushed. A touch kiosk can still send people this way, and the walking times on screens without touch may be wrong too." and then "Put a sign where the way is closed."

The first part becomes: "Screens with player version 0.15.0 or later usually follow a closure about a minute after it starts, and about a minute after it ends. A screen without a connection, with an older player or with an older map can still send people this way." The sentence about the sign stays word for word.

It names the version, so it is true whatever a site runs. It may change only once that release is published and installed on the first kiosk, with the release's true number.

**Sentences that must change before any screen asks** (step 4), because they would call something harmless that is not. They speak of a map with no published version, which a screen may still show:

- The end dialog: "No version of this map is published, so phones are not affected. A screen that still shows this map may send people this way again. End it only when the way can be used."
- The map's page: "No version of this map is published, so nothing is closed on phones now. A screen that still shows this map may go on leading people round what is closed." The rest of the sentence stays.
- Why nothing can be closed: "Nothing can be closed until a version is published. If a screen still shows this map, put a sign where the way is closed and give the screen other content."
- The delete dialog, when something is closed or will be: "2 closures are in force and 1 is to come. A screen may go on leading people round what is closed now, or still send people there, and nobody can change that after the deletion. Give these screens other content." and "These screens were given this map: Foyer, Level 2 lift." The list goes by what was pushed and what a player last said, which can differ from what a screen shows.

**As built in step 4.** Where the end dialog's accepted sentence would not be true, it says after "phones are not affected": of a closure that has not started, "It will not be closed: a screen that still shows this map goes on sending people this way."; where another closure stays, that nothing opens yet, or "the rest of this way". The dialog that ends all closures says the same of "all of these ways", and of closures that have all not started: "None of these will be closed", with the rest of that sentence. While the organisation's screens are on hold, the sentence about the hold comes directly before what these dialogs and the map's page say of a screen; the delete dialog says it once, above. The delete dialog says of closures that are only planned: "1 closure is to come, and will not start once the map is deleted. A screen may go on sending people that way, and nobody can change that after the deletion." The names come last, because they can push what follows them out of view, on a small phone with one screen already. It names every screen that was last given the map, and every screen that was given something else since and whose player last said that it still plays the map, or holds it to play in its working hours: what a player says that it has downloaded counts as well as what it plays. Such a screen is told "Give this screen other content." too, though other content already waits for it. It stays named after its player was unpaired, until a player reports for it again: a player that is offline goes on playing what it has. While the organisation is read-only, "This organisation is read-only, so these screens cannot be given other content now." takes the place of "Give these screens other content.", which nobody could do. Why nothing can be closed ends the same way then: "put a sign where the way is closed. This organisation is read-only, so the screen cannot be given other content now." The delete dialog takes no confirmation while it reads, and says so when it cannot read; the deletion stays allowed then. A read that never answers keeps the button waiting until the browser gives up; "Cancel" works. With no closure, or with no such screen, it says none of this. A tab that was opened before this step does not show the notice of screens with an older version until it is reloaded, because it does not know the new answer. Until step 8 the note beside a closure still says that screens and kiosks do not know about closures, on the same page as "A screen that still shows this map may go on leading people round what is closed."

**What a closure cuts off** (the dialog that closes something, and the publish dialog): every defibrillator, first aid point and assembly point comes first, with its level and what it is, and is never in "and N more"; five of the other places follow. The emergency places are in the order of their level's name and their own, the five others in that of the map file. A place that can still be reached from somewhere is in no list. Where no place at all is cut off, "Up to 3 places can no longer be reached from Foyer kiosk" counts such places and names none, an emergency place neither. Where one place is cut off, nothing says that others are lost from a single entrance. That is older than this step and stays open.

The publish dialog changes with the note, after the device release: it says that screens with that player version or later show "may not know" until they are pushed, and names them beside phones as still told of a closure that the new version lacks.

**Touch at a site.** This work removes one of the conditions. The others stay as decided in `docs/wayfinding-plan.md`, steps 4.5 to 4.8 and section 14.38. New are two: the speed on the Pi 5 is under the marks of section 10, and the supervisor keeps the last answer (5.1).

## 12. Build steps

Each is one pull request. Steps 1 to 3 change nothing on a screen, with one exception: where none of the 120 nearest defibrillators or first aid points has a step-free way and there are more, the screen says from step 3 that none was found, and no longer that there is none.

| Step | What | Tests |
|---|---|---|
| 0 | No product code. Measure on the bench Pi 5: the preparation and the directory for the invented shopping centre and for a map of the size of the first site, with nothing closed, with ten closures, and with every emergency place cut off. On the TINNOX test image, with one script file and invented maps, while the player goes on; Raspberry Pi OS is not needed for that. It decides whether the work must leave the main thread. A screen without touch, with a video in another zone while its map is prepared anew, waits for the device in step 7. The rule until then: if preparing a map of the first site's size takes well under 300 ms on the Pi, step 5 prepares it anew after a change; otherwise step 5 keeps the prepared map, as on the kiosk | - |
| 1 | The route, its contract, its protocol section and its registers, with the three test lists that no check completes: a malformed credential, the shared limit of failed credentials, prepared statements | Two organisations and two screens never see each other's closures; a report that names another screen's publication changes nothing; revoked credential; just before and after a start and an end; "End now". Which maps: a main zone with nothing due beside a zone with a map; a restart while a newer push fails; a push that never installs; one that installs while the main zone plays a video. `kept` for the published, an older, a withdrawn and a deleted map, and with wayfinding off; a planned closure of a deleted map never starts; rate and ceiling, where one map too many leaves the others in; the bytes hold no reason, name, member or map id |
| 2 | Closures as an input of the directory, the nearest places and the kiosk's visit; the ways are read from one walk of the network on foot and one without steps (section 10). The running kiosk gets one new call that takes the closed set, works out its directory and nearest places, and gives back the visit's next state. The resting state holds no closures. The rows of an open list and the map stay the same objects | With nothing closed, every result is as today, on random maps (new is only `unsure`, which no screen shows yet, where a search stopped at its limit); no route uses something closed; the search with everything cut off stays within a few times one search; each case of section 6, first the lost step-free way while "Avoid steps" is on, and a defibrillator chosen by name against one asked for as the nearest |
| 3 | The lines and sentences of section 6, and replacing the directory, on screens with and without touch. The drawing shows a line only when the player hands it a state; without one it draws as today, also in the portal's preview | They fit the smallest panel and the smallest layout zone; with no state everything is as today; a square zone where a closure makes a row grow; no redraw without a change; a closure that arrives under a finger, and a press within half a second after it, also where a button was; "Are you still there?" still comes at once; focus; accessibility scan |
| 4 | The portal's sentences of section 11 that must change before any screen asks, the screens' names in the delete dialog, and the emergency places first in the list of what a closure cuts off | The existing tests of these sentences; a map on no screen, on one and on many |
| 5 | The player asks and hands over the state. This raises the player's version: from its deploy, browser screens ask after their next reload. Steps 1 and 4 are deployed before it. Screens without touch keep the prepared map too, and work out only the directory (section 10). While a finger is on the glass, the whole call of `withClosures` waits, not only the state it gives: a kiosk that knows a closure already takes a state from before it as it is, with the closed way on the glass. The kiosk's driver sets no upper limit to the half second without presses (section 6): a notice that changed faster than that would hold them off for as long as it did, so step 5 must not let it. Also the untrue sentences in `docs/wayfinding-kiosk-design.md` and the release checklist | Timing and spread; no network, 401, 404, 429, 500, an unreadable answer; an answer without the map on the glass; `kept` true and then false within 2 minutes; a reference the map lacks; the 2 minutes when the device's clock jumps; new content while the question fails; an answer after an unpairing; the same requests with and without a visitor while a closure arrives |
| 6 | The supervisor keeps the last answer (5.1) | The page restarts offline, and the answer comes back with its true age; another pairing or another map version gets nothing; gone after an unpairing, a revocation and a reset; the supervisor itself restarts |
| 7 | Before the release, both on the bench Pi in Raspberry Pi OS: the video check of step 0, and the time to make the site's own map ready. Over 300 ms, the work leaves the page's main thread first, in a build step of its own (section 10). Then the device release, and the measurements on the image | On the bench: close, wait, route; pull the network cable; restart the page, then the device, without it |
| 8 | The portal's note beside a closure and the publish dialog's sentences, after step 7 | Their existing tests, also for an organisation on hold |

## 13. Left out of the first version

- Planned closures, times and reasons on the kiosk (5.3), and an answer that survives a power cut (5.1).
- Marking closed paths on the kiosk's map picture.
- A sign in the portal that a screen gets no answers. "Last reported" does not show it: a screen can report and still get none.

## 14. What was not checked

- Nothing ran on a touch panel, and on a Pi 5 only the engine (section 10). Step 3 ran in Chromium on a computer. The server's load is arithmetic.
- How a visitor gets on with many short pages. Step 3 measured it in Chromium on Linux with the device's own two fonts, on ways of the demo shopping centre to a defibrillator or first aid point whose nearest is closed: 36 where more such places were added and a path was really closed (31 on one level, 5 over two), and 40 with a closed nearest put in by hand (20 over two levels). The numbers here are for DejaVu Sans, which the device takes for these screens (`system-ui`). An earlier version of this section gave those of Liberation Sans, which is narrower and holds more. A first step takes four to six lines on 15.6 inches upright.
  - **On 15.6 inches upright and in the smallest layout zones the first page holds the sentence about the closure, and not the first step.** The button under it says "Show the way", and the first step begins on the second page. For 2 or 3 of the 36 ways the end of the sentence is on the second page, and the first step begins on the third. Where the screen may not know what is closed, the sentence ends on the second page for 6 to 10 of the 36 and for all 20 of the 40 over two levels, and the first step begins on the third for 5 of the 36 and those 20. A first step longer than its page goes on to the next. Today, with nothing closed, those panels show few of these first steps whole on their first page either (4 of the 36, and none of the 40).
  - **When the way closes during the visit, the first page of those panels holds only "This route has changed. A path on it was closed."** What is said of the nearest is on the second, and the first step begins on the third, or on the fourth for 2 to 5 of the 36 and, where the screen may not know, for those 20 of the 40. On 21.5 and 24 inches in landscape the first page holds as little on every way over two levels.
  - Where the way to the nearest is open and only the line about closed paths comes, the first page holds the whole first step of all 36 ways to the nearest itself (each on one level) on every panel; with "This screen may not know which paths are closed.", of 26 on 15.6 inches and in the smallest zones, and of all from 21.5 inches. A longer first step can lose its last line: on 15.6 inches (with an early form of this repair the independent review saw that in 31 of 84 other ways, and in 80 before it), and, on a way over two levels without an "Avoid steps" button, on panels up to 27 inches upright and 32 inches in landscape.
  - The first page holds both the sentence and the whole first step of every way on one level from 21.5 inches upright and from 32 inches in landscape. **On 21.5 and 24 inches in landscape it does so for few: 4 and 16 of 51.** There the first step is on the second page, and the button says "Show the way". A way over two levels has the level buttons as well: all hold both from 24 inches upright and 32 inches in landscape, and where the screen may not know, from 32 inches upright and 43 inches in landscape. When the way closes during the visit, "This route has changed. A path on it was closed." takes one or two lines more: then nearly all on one level hold it from 27 inches upright and 32 inches in landscape, and over two levels from 32 and 43.
  - The map, the name and the time are on every page.
- Two limits that step 3 found and did not remove. On 15.6 inches upright and in the smallest zones, a way over three levels or more can have its level buttons in two rows ("Ground", "Level 1", "Level 2"). To an emergency place there is then no room for a line of steps where nothing is closed; that is older than this work and has to be repaired by itself. With something closed there are one to three lines, and less than one where there is no step-free route, or no "Avoid steps" and the screen may not know what is closed. Then the second line of "This route has changed. A path on it was closed." can be out of sight, and every line of the steps can be cut in half, also on a way whose steps are whole with nothing closed (where the screen may not know, 12 of the 72 such ways that the independent review drew in DejaVu Sans). And in a zone of less than about 325 pixels on its shorter side, with a code and more places than are listed, the line can cut off the first row of the list or the last words in it.
- How often a healthy network misses answers for 2 minutes. The bench shows it in step 7.
- A computer that sleeps. The timer of the 2 minutes stands still meanwhile, so an old answer can count as fresh after it wakes, until the next answer or for up to about a minute. The page normally asks at once, because the page or the network comes back. A device does not sleep.
