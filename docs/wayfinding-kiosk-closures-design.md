# Wayfinding: screens and kiosks learn of closures (design note, CMS-168)

Status: **PROPOSED**, 30 December 2026. Nothing in it is decided and nothing is built. Board card CMS-168. It works out option (c) of `docs/wayfinding-plan.md` section 14.42.

**Michael: sections 1 and 2 are enough to decide. The rest is for the builder.**

## 1. For the owner: what this does

**Today.** Staff close a lift in the portal. A phone that opens the map is led round it. A touch kiosk is not told, and goes on sending people to the closed lift.

**After this work.** About once a minute, each screen that shows a map asks our server what is closed on it. A kiosk then leads people round the lift about a minute after the closure starts. Nobody has to push anything.

| Situation | What a visitor sees on the kiosk |
|---|---|
| Nothing is closed | As today |
| Something is closed | Routes go round it, with the line "Some paths are closed for now. Follow the signs." |
| No way is left | "There is no route to this place from here. Some paths are closed for now." |
| A path on the route closes while somebody reads it | A new route, with "This route has changed. A path on it is closed." |
| The nearest defibrillator cannot be reached | Its name and level all the same, with "There is no route to a defibrillator from here. Some paths are closed for now." and "In an emergency, call 000." |
| No answer from our server for 5 minutes | Routes as before, round what was closed at the last answer, with "This screen may not know which paths are closed. Follow the signs." |
| The kiosk still has an older map on which the closed place cannot be found, or a map that staff withdrew or deleted | The same line, for as long as that map stays on the screen. A route may lead to the closed place |
| The kiosk restarted without a connection | The same line, but **it has forgotten every closure and may send people to a closed lift** until the connection is back (question Q4) |

**The sign stays.** A kiosk without a connection cannot learn of a new closure. Only a sign at the closed place stops people then, and the portal goes on asking for one.

**What it needs.** One new address on our server that only paired screens can use, and one player release. If the device turns out too slow for large maps, one more build step (section 10). No database migration, no new database right, no new device image, no change to what a push contains.

**Touch stays off at real sites** until this release is on the kiosk, its speed on the device has been measured and is good enough, and the other conditions of the plan are met (section 11).

## 2. Questions for Michael

| | Question | Recommended | What a yes costs |
|---|---|---|---|
| Q1 | May closures change routes and walking times on a screen without a push? The rule (DEC-33, still marked as proposed) is that only a push changes a screen. Emergency messages, the sound setting and the holding screen after a licence has ended already work without one. | **Yes**, for routes, times, arrows, which defibrillator and first aid point is the nearest, the order of the emergency places in the list, and the lines about closures. Nothing else | An Editor's closure reaches every screen of that map within a minute, not only phones |
| Q2 | Who decides whether a closure has started or ended? (5.3) | **Our server, at each answer.** The kiosk's own clock is never used | While a kiosk is offline, a planned closure does not start there, so it may send people into it. One that ends stays closed there: a longer way for most people, and perhaps no way at all for a person who cannot use steps |
| Q3 | What does a kiosk do without an answer for a while? (5.2) | **Go on, and say so,** after 5 minutes | Some routes may lead to a closed place. For the first 5 minutes the kiosk says nothing, then the line warns. A shorter time warns sooner, and shows the line more often on a weak network |
| Q4 | Must a kiosk remember closures over a restart without a connection? Every kiosk page restarts at 03:30. (5.1) | **Not in the first version** | If the network is down overnight, a kiosk that knew of a closed lift offers it again from 03:30. A small addition can prevent most of this later |
| Q5 | Do screens without touch ask too? (7) | **Yes.** Otherwise their times and arrows can lead to the closed way | One small question a minute for each screen with a map |
| Q6 | May this add one address for paired screens and one player release? (9) | **Yes** | A release to install on the devices |
| Q7 | Do you accept two limits, with you as owner and a review at the pilot, by 30 March 2027 at the latest? A copied screen credential also tells what is closed now. A path that a later publish hides is still named to screens until its closure ends, as phones are told today. (4) | **Yes** | Two entries in the register of accepted limits, one new control, and new text in the threats T8, T24 and T29 |
| Q8 | Staff can delete a map while something on it is closed and a screen still shows it. Nobody can end that closure afterwards. Is it enough that the screen goes on leading people round it, says that it may not know, and that the delete dialog tells staff to give the screen other content? (8) | **Yes** | Such a screen can avoid a lift that works again, for up to 180 days, until it gets other content. The other choice, refusing the deletion, would push staff to end a closure that is still true |

## 3. The way

**The question.** `GET /player/closures`, sent by the player page with the screen's own credential. It names nothing: no map, no publication, no organisation.

**Who asks.** A player whose content, shown or being downloaded, holds a map.

**When.** At start; when new content with a map arrives; when the network comes back or the page is shown again; and otherwise every 60 seconds, give or take 20 %, drawn anew each time, so that kiosks that start together drift apart. After a failure, again after about 5 seconds, then at growing distances up to a minute. One question at a time: what comes up meanwhile makes it ask again when the running one ends. None of this depends on a visitor, so the questions say nothing about visitors.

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
- `kept` is false when staff can no longer record a closure on this map: it is withdrawn or deleted, or wayfinding is switched off. What is still closed is sent as before.
- A map with nothing closed is there with empty lists. A map that is missing means "no answer for this one", never "nothing is closed".

**What it does not hold:** the reason, the times, how many closures there are, who made them, any name or note, the map's own id, and closures that have not started.

**Which maps.** The server looks up what was last pushed to this screen and what the screen last reported that it shows. It needs both: while new content downloads, the screen still draws the old map. The database holds both to publications of this same screen (`db/migrations/0001_schema.sql`, `display_delivery`).

**Size, and what "unchanged" costs.** The whole answer is sent each time, so unchanged costs the same as changed: under 150 bytes with nothing closed, 1 to 4 KB with five closures of ten references. The largest for one map version (50 closures of 200 references, the longest allowed) is about 670 KB. The server refuses to build an answer above 1.5 MB, and the screen then says that it may not know. A tag for "unchanged" (ETag) would save only bytes and adds a second kind of good answer to get right. It can come later without changing the answer.

**Not chosen.** In the heartbeat's reply: its form is fixed, so it would need a new version and a fallback. In the manifest or a push: decided against in 14.42.

## 4. Security

| Point | How it is held |
|---|---|
| Who may ask | A paired screen's credential only, through the same check as every other device route |
| Which organisation | From the credential. The request has no field for it |
| Another organisation's map, or another screen's | Cannot be asked for. The read runs under row-level security and starts at this screen's own row. A screen that reports a publication of another screen is refused today, and stays refused |
| What leaves | Only references that were in the map's public part when the closure was made; the server refuses any other. A path hidden by a later publish is still named until its closure ends, as phones are told today. 14.42 left this point open (Q7) |
| Rate and size | 20 questions a minute for each credential; the ceiling of section 3. A wrong credential falls under the existing limit of 30 failures in 10 minutes for each address |
| A stolen screen credential | It already gives the map file and the phone link. It would add what is closed now, also for a map this screen showed earlier, because the screen itself says what it shows. Where the map has a working QR code, anybody who scans it learns the same today, with the reason and the end. Where it has none, or the map is withdrawn, this is new. Revoking the screen ends it |
| Revoked or unpaired | 401, on which the player already forgets its content and credential. What it knew of closures goes with them. An unpaired screen does not ask |
| Logs and audit | A read writes no audit row, like the manifest. The log line has the method and the path, which holds no id |
| A member's account taken over (T29) | New: closing everything, and "End all", now reach kiosks within a minute. The confirmation, the audit row and "End all" as the way back are as today. If the account also deletes the map, the way back is a push of other content; the same account can already push anything to a kiosk |

## 5. The three open points of 14.42

### 5.1 The last answer after a restart with no network

A kiosk page starts again every night at 03:30, after a fault, and after a power cut.

| Option | What a visitor sees after an offline restart | Cost |
|---|---|---|
| **(a) Nothing is kept** | Routes as if nothing were closed, with "This screen may not know which paths are closed. Follow the signs." | None |
| (b) The supervisor, the program on the device that serves the page, keeps the last answer in its memory | After the nightly restart or a fault: routes round what was closed. After a power cut: as (a) | One address inside the device, erased at unpairing. Same release. Not for browser players |
| (c) The last answer is stored on the device | Routes round what was closed, always, with the same line | A new stored record. By our rule for stored data, probably two device releases |
| (d) No touch until the first answer | The map, the directory and the QR code. No routes, also none to a defibrillator | Breaks the promise that a kiosk works without a network |

**Recommended: (a)**, because the others help only when the network is down across a restart, and each adds something that can go wrong. If the pilot shows such nights, (b) comes first and changes nothing else here.

### 5.2 An old answer

| Option | What a visitor sees |
|---|---|
| Go on and say nothing | A route that may lead to a closed place, with no hint |
| **Go on and say so** | The same route, with "This screen may not know which paths are closed. Follow the signs." The map's QR code opens the phone page, which has its own connection and knows the closures |
| Stop drawing routes | A kiosk that is of no use when the network fails, also for the way to a defibrillator |

**Recommended: go on and say so.** One rule, for routes and for the directory's times alike: **the line shows unless, within the last 5 minutes, the kiosk has had an answer for the map on the screen that says its closures are kept.** So it also covers a map whose closures staff can no longer record, and a start or a push whose map has no answer yet, where it can stand for a moment. New content never waits for an answer. What was closed at the last answer stays closed until the next one.

One missed answer is ordinary and says nothing, which is why the limit is 5 minutes. They are counted on a timer that the device's clock cannot move, as the emergency message's time is. That timer stands still while a computer sleeps; the device never sleeps. The phone page also goes on and says so (14.62).

### 5.3 A wrong clock

| Option | What a visitor sees |
|---|---|
| **The server decides at each answer** | A closure starts and ends about a minute late. While the kiosk is offline, nothing starts or ends. A wrong clock on the device changes nothing |
| The kiosk gets start and end times | Closures start and end offline too, but wrongly when the kiosk's clock is wrong, as it can be after an offline restart |
| The server says how long until each start and end, and the kiosk counts down | A planned start or end is kept offline, without a clock. An early "End now" or a new closure is not |

**Recommended: the server decides.** The database's clock then decides for phones and screens alike. The price: a closure that ends during an outage stays closed on the kiosk. For most people that is a longer way round. For a person who cannot use steps it can mean no way at all until the connection is back, with the line of 5.2 beside it. The countdown helps only when a planned start or end falls inside an outage, and needs more in the answer. It can be added later. This differs from 14.42, which let each closure end by its own time.

## 6. The visitor's side

**Two lines, never both.** "Some paths are closed for now. Follow the signs." stands when anything on the map is closed. "This screen may not know which paths are closed. Follow the signs." takes its place under the rule of 5.2, and whenever something closed is not on the screen's map. After a "no route" sentence, too, it stands in place of "Some paths are closed for now." Neither claims that a route is safe. The line is never cut or left out: it takes its room from the steps or the list, which have pages, and no button moves for it.

**At rest.** When what is closed changes, the times, arrows and nearest emergency places are worked out again, and the directory is replaced inside the drawing already on the glass, with the layout worked out again, because a row can grow by a line ("No step-free route"). The playback loop, the play record and the heartbeat are not touched: otherwise their timing would tell the server that somebody stood there (B29.1). An answer that changes nothing draws nothing.

**During a visit.** When a new answer makes something on the screen untrue (the route, the time without steps, or a "no route" sentence), that is worked out again. If the way shown is still the same, only the time or the sentence beside it changes, and the level and page of the steps stay. If it is another way, it is drawn from its first step. "This route has changed. A path on it is closed." shows only when something on the way shown was closed, and goes at the next touch of a control. A better way that opens elsewhere waits for the visitor's next choice. The line "may not know" appears at once. Letters typed, the list and its page stay.

**No lost touch.** The drawing waits while a finger is on the glass, at most the 5 seconds after which a finger is forgotten today.

| Case | What happens |
|---|---|
| No way is left | "There is no route to this place from here. Some paths are closed for now." No line on the map and no QR code for the route, as today. The map's own QR code is on the resting screen |
| Steps are allowed, and no step-free way is left | The walking route stays, with "No step-free route to this place from here. Some paths are closed for now." |
| The visitor avoids steps, and no step-free way is left | "Avoid steps" stays on and can be switched off. No line on the map, the same words. **The kiosk never changes to a way with steps by itself.** Today's screen cannot show this case, so it is built |
| The kiosk itself is cut off | Every place says that there is no route. The portal already warns the member before saving, because its check starts at the places where screens stand |
| Nearest defibrillator or first aid | Worked out with what is closed, each time that changes. If the way to a place asked for as the nearest closes during the visit, the kiosk asks again which is nearest. If that is another place, it says "The way has changed. This is now the nearest defibrillator." (or "first aid point"). A place chosen by name or from the list is never exchanged |
| No defibrillator can be reached | The button still works. It shows the one that is nearest when nothing is closed, with its name and level, and says "There is no route to a defibrillator from here. Some paths are closed for now." and "In an emergency, call 000." Today the button only says that there is no route, and names no place. The same for first aid |
| The route's QR code | Unchanged. The phone asks for itself, so its route can differ from the kiosk's by a minute or by a newer map |
| Between visitors | "Done" and the idle time clear the visit. What is closed belongs to the screen and stays |
| A screen reader | The lines are ordinary text in reading order. Nothing is announced: the kiosk does not serve a visitor who cannot see it (K11) |

## 7. Screens without touch

They draw no route, but their directory gives each place a walking time, a step-free time and an arrow. A closure can make all three wrong. **Recommended: they ask too,** with the same question, the same answer and the same two lines. The portal can then say one thing about all screens.

## 8. Versions, and maps that are gone

| Case | What happens |
|---|---|
| The screen holds an older version of the map | What its map has under the closed references is closed. The portal already lists screens that show an older version |
| A reference the screen's map does not have | It closes nothing there, and the line "may not know" shows until the newer map is pushed |
| A reference used again for another path | The kiosk closes the path that has it now, as the phone does, and cannot tell. Before a push this can happen on any older map; on the published one only when a member accepted that closure at the publish, where the dialog tells them to end it (14.42) |
| A push between two answers | The player asks when the new content arrives, normally before it is shown. If there is no answer yet, the rule of 5.2 applies |
| The map is withdrawn, or wayfinding is switched off | The screen still shows the map until a push, so the answer goes on, with `kept` false: the line "may not know" shows, also when nothing is closed. Closures can be ended, and new ones cannot be added, as today |
| The map is deleted | The same, but nobody can end its closures any more. Today that affects nobody; with this work it steers a screen that still shows the map, until the closure ends or the screen gets other content. Recommended (Q8): the delete dialog says so. Refusing the deletion instead would lead staff to end a closure that is still true, just to be able to delete |
| An older player, a newer server | It never asks. Nothing changes |
| A newer player, an older server | No answer. Routes go on, with the line |
| An answer that cannot be read or worked out | Counts as no answer. It never counts as "nothing is closed" |

## 9. What it needs

| Thing | Needed? | In the plan? |
|---|---|---|
| Device route `GET /player/closures` | Yes | As option (c) of 14.42, not yet agreed (Q6) |
| An exception to DEC-33 | Yes, recorded as a new decision | Named there as open (Q1) |
| Database migration, grant, `sec.*` function | No. The runtime role may already read all these tables | - |
| Manifest field, heartbeat field | No | - |
| Stored data on the device | No, with Q4 as recommended | Open point of 14.42 |
| Player release | One ordinary release, browser and device | Yes (Q6) |
| Device image, browser policy, firewall | No change: same server, one more path | - |
| New sentences in the portal (section 11) | Yes; the one in the delete dialog is Q8 | No |
| Control matrix and threats | A new part of B28 for the route. The test of B29.1 also gets a closure that arrives during a visit. The texts of T8, T24 and T29 change. Two entries in the register of accepted limits (`docs/security/controls.json`) | No (Q7) |
| Protocol document | A section in `docs/player-protocol-v1.md` | - |

## 10. Load

**On the server.** Worked out from the code, not measured. No load test exists.

| Kiosks | Questions | Database round trips for them |
|---|---|---|
| 1 | 1 a minute | 5 to 6 a minute |
| 100 | 1.7 a second | about 10 a second |
| 1,000 | 17 a second | about 100 a second |

That is about 7 % more than the same screens cause today. At 1,000 screens today's own questions are the larger matter, with about 1,300 round trips a second.

**On the device.** After a change the page works the times out again and can do nothing else meanwhile. A kiosk keeps its prepared map and works out only the directory. A screen without touch keeps none and prepares its map anew. Measured on a Mac (M3 Pro, Node), **not on a Pi 5 and not in a browser**, with invented maps:

| Map | One route | Kiosk: the directory | Without touch: the whole map |
|---|---|---|---|
| Shopping centre, 120 places | 0.1 ms | 7 ms | 15 ms |
| Campus, 1,920 paths | 0.3 ms | 21 ms | 63 ms |
| The largest allowed, 20,000 features | 0.5 to 13 ms | 70 to 150 ms; 350 ms with the most closures allowed | 620 to 720 ms |

The last column is with nothing closed; the most closures allowed add about 200 ms at the largest map. Not in these figures: emergency places that cannot be reached, which take many searches, and reading the map file. There is no measured factor between this Mac and a Pi 5. Were it five times slower, the shopping centre would take 35 to 75 ms, and the largest map up to about 4.6 seconds with the most closures, once for each change.

**The marks.** For making the site's own map ready: 300 ms (proposed in `docs/wayfinding-step-3-5-run-sheet.md`, M1). Above it, the work moves off the page's main thread first, which is one more build step. For one route: above 300 ms the step-free route is worked out only when asked for, and above 2 seconds the work moves too (`docs/wayfinding-kiosk-design.md` section 14). The largest map allowed is over the first mark on the Mac already.

## 11. The portal, and touch at a site

The note beside a closure says today: "Screens and kiosks do not know about closures: they go on showing the map as it was last pushed. A touch kiosk can still send people this way, and the walking times on screens without touch may be wrong too." and then "Put a sign where the way is closed."

The first part becomes: "Screens with player version 0.15.0 or later usually follow a closure about a minute after it starts, and about a minute after it ends. A screen without a connection, with an older player or with an older map can still send people this way." The sentence about the sign stays word for word.

It names the version, so it is true whatever a site runs. It may change only once that release is published and installed on the first kiosk, with the release's true number.

**Sentences that must change before any screen asks** (step 4), because they would call something harmless that is not. They speak of a map with no published version, which a screen may still show:

- The end dialog: "No version of this map is published, so phones are not affected. A screen that still shows this map may send people this way again. End it only when the way can be used."
- The map's page: "No version of this map is published, so nothing is closed on phones now. A screen that still shows this map may go on leading people round what is closed." The rest of the sentence stays.
- Why nothing can be closed: "Nothing can be closed until a version is published. If a screen still shows this map, put a sign where the way is closed and give the screen other content."
- The delete dialog, when something is closed: "A screen that still shows this map may go on leading people round what is closed, and nobody can end that after the deletion. Give that screen other content."

The publish dialog gets "phones and screens" where it names who is still told of a closure that the new version lacks.

**Touch at a site.** This work removes one of the conditions. The others stay as decided in `docs/wayfinding-plan.md`, steps 4.5 to 4.8 and section 14.38. New is that the speed on the Pi 5 must be under the marks of section 10.

## 12. Build steps

Each is one pull request. Steps 1 to 3 change nothing on a screen.

| Step | What | Tests |
|---|---|---|
| 0 | No product code. Measure on the bench Pi 5: the preparation and the directory for the invented shopping centre and for a map of the size of the first site, with nothing closed, with ten closures, and with every emergency place cut off. In Raspberry Pi OS, as M1 describes, because the TINNOX image cannot show it. It decides whether the work must leave the main thread | - |
| 1 | The route, its contract, its protocol section and its registers, with the three test lists that no check completes: a malformed credential, the shared limit of failed credentials, prepared statements | Two organisations and two screens never see each other's closures; a report that names another screen's publication changes nothing; revoked credential; just before and after a start and an end; "End now"; both publications during a push; map withdrawn, deleted or switched off; rate and ceiling; the bytes hold no reason, name, member or map id |
| 2 | Closures as an input of the directory, the nearest places and the kiosk's visit. The running kiosk gets one new call that takes the closed set, works out its directory and nearest places, and gives back the visit's next state. The resting state holds no closures. The rows of an open list and the map stay the same objects | With nothing closed, every result is as today, on random maps; no route uses something closed; each case of section 6, first the lost step-free way while "Avoid steps" is on, and a defibrillator chosen by name against one asked for as the nearest |
| 3 | The lines and sentences of section 6, and replacing the directory, on screens with and without touch. The drawing shows a line only when the player hands it a state; without one it draws as today, also in the portal's preview | They fit the smallest panel and the smallest layout zone; with no state everything is as today; a square zone where a closure makes a row grow; no redraw without a change; a finger that is down; "Are you still there?" still comes at once; focus; accessibility scan |
| 4 | The portal's sentences of section 11 that must change before any screen asks | The existing tests of these sentences |
| 5 | The player asks and hands over the state. This raises the player's version: from its deploy, browser screens ask after their next reload. Steps 1 and 4 are deployed before it. Also the untrue sentences in `docs/wayfinding-kiosk-design.md` and the release checklist | Timing and spread; offline, 401, 404, 429, 500, an unreadable answer; `kept` false; a reference the map lacks; the 5 minutes when the device's clock jumps; new content while the question fails; an answer after an unpairing; restart; the same requests with and without a visitor while a closure arrives |
| 6 | The device release, and the measurements on the image | On the bench: close, wait, route; pull the network cable; restart without it |
| 7 | The portal's note beside a closure, after step 6 | The existing tests of the note, also for an organisation on hold |

## 13. Left out of the first version

- Planned closures, times and reasons on the kiosk (5.3), and keeping the last answer (5.1).
- Marking closed paths on the kiosk's map picture.
- A sign in the portal that a screen gets no answers. "Last reported" does not show it: a screen can report and still get none.

## 14. What was not checked

- Nothing ran on a Pi 5, on a touch panel or in a browser. The server's load is arithmetic.
- Whether the line, which can take two rows of text, leaves enough room for the steps on the smallest allowed panel and in the smallest layout zone. Step 3 finds out; if not, the words or the smallest size come back to Michael.
- How long the nearest search takes when many emergency places are cut off.
