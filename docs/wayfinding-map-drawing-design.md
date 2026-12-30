# Drawing rooms and walking paths in Edit places

**CMS-216 and CMS-224 · Proposed 28 December 2026 · Accepted by Michael 30 December 2026 (DEC-63)**

Michael said "Accept all" to the seven recommendations in [Michael's answers](#michaels-answers). Where an older sentence here says something else, the answers hold. Three points are [still open](#open-points).

## One page for the owner

Give a member two tools on a floor they already have. **Draw room** marks out the space. **Draw path** tells visitors where they can walk. A shop also needs a **place** so someone can find it by name. A corridor can have a shape and a path without having a place.

Start with a small floor. Line up a plan on the computer, draw three shop rectangles and mark their doors. Draw a line along the corridor. Join each door to that line. Try the journey from the entrance, back again and without steps. Someone who uses only a keyboard can do the same job by choosing ends from a list and entering distances in metres.

**The most important check is where the line ends.** Remove the last four metres to a shop and a route might still appear to work. It could now end at a wall. Show the old and new arrival points even if the checker reports no problem. Ask someone who knows the building to walk the changed routes.

Keep new drawings hidden until the member chooses who sees them. A room can have a private name of its own. Show exactly which outlines and names would go public. Ask separately before bringing a hidden room back with a place.

Save the work together as one draft. If a colleague got there first, keep both sets of work and ask about clashes. Before publishing, an Admin or Owner checks the visitors’ view, safe passage, access without steps and any temporary closures. Plan a separate update for screens. Keep signs up where a way is closed.

**Order.** First let members inspect rooms and check what would go public. Then make the server refuse what must never be published unseen, before any walk can be changed. Let them draw rectangles and other outlines, both released together. Let them try routes before changing paths. Add lifts and stairs last. Leave drawing emergency places, making a floor from scratch and automatic tracing for separate work.

[Michael's answers](#michaels-answers) · [What the server refuses](#what-the-server-refuses) · [Build order and tests](#build-order-and-tests) · [First handoff](#step-1-handoff)

## Michael's answers

30 December 2026, "Accept all".

1. **TINNOX prepares every floor.** For each new customer, floor and building: the outer walls in the right place and size, the entrance with a short walk, lifts and stairs, defibrillators, first aid points and assembly points. The customer's staff then draw the shops and walks. There is no empty page: the editor cannot make a floor, and it cannot add lifts, stairs or emergency places. It needs a price, a delivery time and a written TINNOX procedure for preparing a map before drawing is offered to a customer.
2. **Staff may change ordinary rooms and shops that TINNOX drew.** Visitors see it only after an Admin or Owner publishes, and the earlier map can be put back. TINNOX always works from the customer's latest map, exported from the portal: a file made from an older copy would wipe the customer's changes.
3. **Shops that cut across each other are refused. One that lies fully inside another is allowed,** such as a cafe in a department store.
4. **Splitting a corridor that is closed now:** the editor warns, and that change waits as a draft until the closure ends. Other changes can still be published. An Admin can still choose to reopen the corridor.
5. **The record of a publish stays as it is:** who, when, and the confirmed sentence. The screen also asks whether someone walked the changed routes, but does not store the answer.
6. **Staff may mark a walk as free of steps.** It is never marked automatically. Before publishing, an Admin or Owner confirms each newly marked walk.
7. **Publishing names each defibrillator, first aid point and assembly point whose way changes,** and asks for a separate confirmation. If one loses every way on foot, publishing is refused until the way is redrawn or that place is hidden on purpose.

Told to Michael, with no answer needed: the box tool and the free-shape tool are released together, because boxes alone do not fit a building that stands at an angle. A hidden room still comes back with its place ("Yes, show both", 25 December), but the editor first shows the room's name and asks. Every walk in a map that TINNOX prepares gets an ID, and the import says how many lack one.

### Open points

Each has a careful form that is built unless Michael says otherwise.

| Point | Built unless he says otherwise | The other way |
| --- | --- | --- |
| A. An emergency place keeps a way on foot but loses its last way without steps. Answer 7 refuses only when every way on foot is gone. | **Named in a sentence of its own and confirmed, not refused.** When a lift is taken out for good, the map would be true. Refusing would make staff hide a defibrillator from everybody. | Refuse, as for a way on foot. |
| B. An emergency place comes to visitors with no way on foot: on a first publish, or when a place is shown for the first time. It loses nothing, so answer 7 does not speak of it. | **Refused.** One that visitors already see without a way is named and confirmed, so that an old map is not stuck. | Named and confirmed only. |
| C. The first publish of a map. Nearly every walk is marked free of steps (135 of 136 in the invented centre), and all are new. | **One tick for each floor, with every walk listed.** Later publishes ask for one tick for each newly marked walk. | One tick for each walk, always. |

---

## One invented floor

The proposed example starts with a checked Ground floor, 36 m wide and 20 m deep. It has one public entrance at (−17, −3) and a short public, two-way, step-free walk to (−14, −3). Pairs give metres east and north of the centre. Negative numbers mean west or south. There are no other paths or closures.

1. Open **Edit places**, choose Ground and add a made-up plan if useful. Match two known points, or set width, turn and offsets. Check a measured wall. Hide the picture to check the drawing on its own.
2. Choose **Draw room → Rectangle → Corridor**. Enter opposite corners (−17, −7) and (17, 1). Leave the name empty. Choose **Public** and **Apply**.
3. Repeat with **Shop**. Draw from north 1 to 8 each time. Use east −12 to −4 for Finch, −4 to 4 for Kite, and 4 to 12 for Plum. Type each public shop label deliberately. The shops share walls. They open south into the corridor.
4. Choose **Draw path → Use existing end** at (−14, −3). End at (14, −3). Choose **Both ways**, **Public** and, after checking the floor, **Step-free**. Finish. The corridor now carries a route.
5. Choose **Join here** on that line at (−8, −3). Accept the two pieces. Draw from their common end to Finch’s door at (−8, 1). Give this short path the same settings. Repeat at east 0 and 8. Each join and its new branch apply together.
6. Use **Add a place** for each shop. Put the points just inside the doors at north 1.2 and east −8, 0 and 8. Choose Shop, type the names, make the places public and check that each arrival is about 0.2 m away at its own door.
7. **Try route** from Entrance to Plum. Expect about 25 m east, then 4 m north along the paths. Reverse it. Try Walking and Step-free for all three shops. Check the eight paths (five along the hall and three to doors), four places and four areas in **Visitors’ view**. Save one draft. At the publish, confirm by name each walk newly marked step-free. Follow the [publication checks](#before-publishing), publish and try the same journey from a fresh visitor link.

```text
             Finch       Kite        Plum
               |           |           |       doors at north 1
               |           |           |
Entrance---+---+-----------+-----------+---end  walk at north -3
         start of extension
```

The plus signs are shared ends. The vertical lines are walks to the doors. The corridor walls are omitted. Distances come from the numbers above. This is a proposed acceptance test, **not verified** on a running editor.

## What the proposal builds on

All file and line references below use [main at 4fea934dd042f7984d0bd9175676f050478fef0e](https://github.com/tinnox-au/tinnox-cms/commit/4fea934dd042f7984d0bd9175676f050478fef0e) unless marked **408**, which is [PR 408](https://github.com/tinnox-au/tinnox-cms/pull/408) at [2721dfaafb96974306c0c157b692a9c174875427](https://github.com/tinnox-au/tinnox-cms/commit/2721dfaafb96974306c0c157b692a9c174875427). It was merged on 28 December 2026. Main has moved since, so look a function up by its name. On 30 December main also had removing a place, adding places from a list, a longer list of lost emergency places at the publish, and a page that waits while a lost save is read (records 14.74, 14.76 and 14.77 of the plan).

- The [plan](wayfinding-plan.md) keeps both a managed service and customer editing. Under W3 a customer imports a prepared file. W4 reserves publishing to Admin and Owner. The plan puts place editing in phase 5 and path editing over a picture in phase 6. This note proposes slices of that work. (`docs/wayfinding-plan.md:37-43,172-175,516-529`, `STATUS.md:1221-1225,1254-1258`).
- **Starting point.** The page opens an existing version with `map.write`. Without one it offers nothing to edit. Format 2 needs at least one public level, one public place and one public path. So every customer starts from a file that TINNOX prepared. No tool in the repository makes one for a real site. Although the plan lists IMDF, the portal still refuses it (`IMDF_NOT_YET`, `apps/portal/src/features/wayfinding/WayfindingPlacesPage.tsx:27-55,104-120`, `packages/contracts/src/wayfinding-v2.ts:503-513,527-544`, `packages/domain/src/wayfinding-check-v2.ts:3380-3389`, `docs/wayfinding-plan.md:247-254`, `apps/portal/src/lib/wayfinding.ts:844-846`).
- **An exception to “only from a file”.** There is no direct drawing edit. Existing areas can already change name or visibility when a place changes. Record 14.53 replaces the open question in 14.43. Records 14.65 and 14.76 add places, initially hidden, without bringing back rooms. Record 14.74 removes them, and the room follows as when the place is hidden. Keep both behaviours subject to the proposed [privacy review](#room-names-and-privacy) (`docs/wayfinding-plan.md:1813-1825,2259-2274,2545-2558`, `packages/contracts/src/wayfinding-place-edits.ts:14-63`, `apps/portal/src/lib/wayfindingPlaces.ts:265-285`).
- **The picture stays local.** One PNG or JPEG per level, at most 20,000,000 bytes and 8,192 pixels a side. Match points at least 8 CSS pixels apart on each view. Keep the picture out of versions, undo, uploads, logs and visitors’ views. Expect to load it again after leaving or reloading (`docs/wayfinding-plan.md:2669-2682`, `apps/portal/src/features/wayfinding/useFloorPlan.tsx:27-75,130-174,176-244,326-383`).

## Rooms and shops

An area is a polygon with its own reference, level, kind, optional label, audience and optional category. A place is a separate point. Neither stores an owner, a door link or how it was made (`packages/contracts/src/wayfinding-v2.ts:249-270,323-340,353-385`). Allow zero, one or many places inside. List them and any that will move in or out. Never move, add or delete a place as a side effect of changing an outline.

- **First release.** Offer Room, Shop, Corridor, Lobby and Toilet. A rectangle uses two opposite corners. Moving one holds the opposite corner fixed and keeps the sides horizontal and vertical. Reject zero width or height. On reopening, recognise this shape from its four corners in either order. The picture always has north at the top, so a rectangle only fits a building whose walls run north to south and east to west.
- **Free outline.** Click corners in sequence, then **Finish**. Join back to the first point exactly once. Allow moving, inserting after and removing a numbered corner. A rectangle can become a free outline. Use this tool for a wall at an angle, and for every shop of a building that stands at an angle. It is released together with the rectangle. Keep the original shape visible until Apply.
- **While drawing.** Require three distinct non-collinear corners after rounding. Refuse repeated corners, self-touching, crossed or doubled-back walls and zero area. Check entire edges and interior against the floor including its cut-outs. A wall on the boundary is fine. Say “Wall 2 leaves Ground. Move either end inside.” These are additional editor checks. The map checks ring length and closure but does not certify usable rooms (`packages/contracts/src/wayfinding-v2.ts:249-270`, `packages/domain/src/wayfinding-check-v2.ts:553-603,3208-3326`).
- **Overlap.** Allow a shared wall or corner. Between two shops, rooms or toilets on the same level, refuse a new outline that cuts across another, or that has the same outline. Allow one that lies fully inside another, a shared stretch of wall included. Before Apply, say which place a tap on each part opens, and show where both names sit: the large shop's name can land on the small one, and a tap in the cafe never opens the store. Phones and screens already give a place the smallest shape it stands in, and a tap on the phone the smallest shape under the finger. Offer **Use this corner** to copy an exact point. Warn for overlap with shared spaces like a lobby. Outline both and show any ambiguous shop label or door. Check hidden shapes in the editor too. The checker has no rule on outlines that overlap, so a file can hold any. Leave existing overlaps alone until the outline in question changes. A food court drawn as Other stays file work. Drawn as a lobby, its stalls only warn. Never trim a neighbour automatically.
- **Imported areas.** Apply the same rules after any save. Let members rename, hide, show or remove any of the five supported kinds with a single simple ring, and reshape them when the matching tool ships. Keep the reference, kind, level and category on update. Before a removal, list what visitors lose: the shape, its name on the map and the tap. Say which places stay, in search and on routes. Offer **Hide** first. Leave shapes with holes, malformed outlines, stairs, lifts, escalators, buildings, yards, parking and Other available for inspection and file maintenance. Preserve all their data. Direct drawing limits do not remove the existing place-following rule (`packages/contracts/src/wayfinding-v2.ts:134-149`, `packages/domain/src/wayfinding-rooms.ts:205-222`).

### What an outline can change

The phone can put a shop label in the smallest matching area or a nearby one and take a tap inside it to a place. When two places share one tap target, the first wins. Screen labels have their own shape lookup (`apps/wayfinding-web/src/core/geometry.ts:189-225`, `apps/wayfinding-web/src/ui/map-view.ts:242-291,808-815`, `packages/app-render/src/wayfinding-shapes.ts:131-136,173-189`). Check both views after moving walls. A label match is insufficient evidence of ownership.

The instruction for setting off considers a shop's shape (record 14.68): it looks at visible non-shared rooms on that level. It counts a point within 5 cm of a wall as inside, prefers matching names, can fall back to a unique name and also considers same-name outlines whose bounds come within 25 m of departure. A shop round a corner could be on both sides. Its outer outline can rule out that landmark. The next candidate is tried. With none, the earlier words and map prompt remain. A skipped name may become available later in the journey. It cannot add a walk through the shop (`packages/domain/src/wayfinding-outlines.ts:31-36,98-130,135-195`, `packages/domain/src/wayfinding-directions-v2.ts:141,1367-1373,1798-1869,2134`, `docs/wayfinding-plan.md:2673-2688`, **408**). Rebuild the public graph and directions after an area edit too. Compare the words of the whole journey as well as the route.

## Room names and privacy

**A hidden area contributes no data to a visitor response.** The public projection removes whole hidden features, drops hidden connector stops and omits connectors left with fewer than two public stops. It keeps the properties of a public area, including its name even when no label is drawn (`packages/domain/src/wayfinding-public.ts:13-35,92-152,171-185`). Treat every public field as readable.

1. Start an area hidden and unnamed. A blank label stores `null` (`packages/contracts/src/wayfinding-v2.ts:244-247,327-338`, `packages/contracts/src/wayfinding.ts:103-114`). Keep **Room name** and **Who sees this room** separate from the place fields. Never copy private labels into place suggestions, paths, references, messages for visitors, image descriptions or analytics. Show private names only in the authorised editor and review. Render names as text.
2. Preserve 14.53. Hiding a place can hide its room unless shared or occupied by another public place. A public rename follows a matching old name. Following by name alone needs an unambiguous place and public area on the level. Showing a saved place again can show a containing hidden room, even a differently named one. It never brings back a shared area or a room found by name alone. A different room name matching a place still hidden on any floor keeps that room hidden, unless it follows the renamed place’s old name. Adding a place alone never shows a room (`packages/domain/src/wayfinding-rooms.ts:12-19,205-222,293-351`, `docs/wayfinding-plan.md:2265-2274`).
3. **A stop before “show both”.** That the room comes back is decided (25 December). New is that the editor asks first. Until now room names came from TINNOX's file. With the drawing tools staff type them. A hidden room called “Key cupboard” contains the hidden place “Collection”. Showing Collection proposes both. Interrupt before Apply with “Visitors would also see the room ‘Key cupboard’ on Ground.” Require an explicit **Show both with this room name**, **Clear room name and show both** or **Cancel showing**. Never preselect consent. Require the same deliberate name review for directly showing or renaming a public room. If the member cancels, leave both hidden. Bind acceptance to that room, label, place, outline and revision. A member who wants only the place can show both and hide the room again in the same draft.
4. Check public text against hidden room names across levels in the private review, including public places, area and way names, codes and references. Use the existing name comparison for spaces, case and invisible characters (`packages/contracts/src/wayfinding.ts:52-71`). Flag matches in either direction, including when hiding just the room leaves a public shop of the same name. Require removal or explicit review as independent public wording. Never insert the private explanation into the public preview. Identical independently entered text, deliberate retyping and previously published copies cannot be prevented by filtering a feature.
5. Build **Visitors’ view** solely from `deriveWayfindingPublicMap`, check that document and build its own graph. Give only that result to search, drawing, labels, routes, spoken text and screen previews. The portal preview’s `part` is public but its `map` contains the whole document. Even distance calculations can differ with the centre (`apps/portal/src/lib/wayfinding.ts:563-595`, `packages/domain/src/wayfinding-checked.ts:181-193`). Keep caches separate by version, revision and audience. Clear them on undo, change of version, loss of access or failed read.
6. Repeat the public comparison at publication, including file imports, place lists and bringing an old version back. The API rechecks and derives the public document (`apps/api/src/wayfinding-documents.ts:126-160,170-193`). That omission of hidden data is the server guarantee. Extra prompts protect portal users. They do not bind a different API client that submits public data.

**Proof to require.** Vary a unique hidden name, reference and shape while keeping the public part fixed. Expect identical public bytes, labels, search, directions (including the absence of a cue), accessibility text, QR targets and screen data. Test both “Key cupboard” choices and cancellation, similar names on another floor, many occupants, a shared corridor, add versus show, imported versions, undo and a colleague’s save. Search the actual public payload for the private test strings, even on a surface that never draws a room name.

## Walking paths

**Ends join. Bends only change direction.** Each path is an ordered `LineString` with at least two points. The graph identifies a junction by level and identical end coordinates. Only a connector changes levels. Access settings determine who can use each path (`packages/contracts/src/wayfinding-v2.ts:400-421`, `packages/domain/src/wayfinding-graph-v2.ts:26-47,291-306`).

| Proposed action | Result |
| --- | --- |
| Draw | Choose the level. Start at a new point or existing end. Add bends in order. Finish at another point. Show length, direction and the named or numbered endpoints. Reject a segment outside the floor or through a cut-out. Flag any line through a shop wall or hidden space for a physical door check. |
| Join ends | Offer same-level candidates near the pointer. Name the path, end and gap in metres. Ask when several fit. **Use end** copies both stored numbers exactly. Never connect by rounding two nearby points independently or by silently dragging a neighbour. |
| Join in the middle | Choose a segment and distance along it, or project the click onto it. Preview the point and both lengths. Reuse a bend there or round the new point once. Split the old line at that point, copying it to both ends and to the branch. Preserve order, bends and every flag on each half. Near an existing end offer that end instead of a tiny piece. |
| Cross | Ask “Can people turn here?” For yes, split both lines into four ends at one point in one change. For no, reroute or use separate levels with real connections. Until that tool ships, end at a split, then start the far side there. Never guess a bridge or draw a crossing that looks connected. |
| Change | Insert, move or remove a bend. Move a free end or join it to another. For a junction, list every affected line and move **all** incident ends together. Lock it if any line is read-only or a connector stop would be left behind. Offer Cancel. Never silently detach, merge or straighten the other lines. |
| Delete | Show the ends that would be left, affected doors, routes and closures. Remove only the selected line after confirmation. Keep adjacent pieces distinct. Refuse to strand a connector stop. Offer Hide for a private walk and **Closure** for temporary works. |

Propose indoor `walk` paths only. Give each new one a reference, optional name, `max_height_m` of `null`, hidden audience, two-way travel (`oneway=no`) and `step_free=false`. **Only a member's own tick makes a walk step-free.** No tool sets it from another walk, from a lift or from the plan. The two halves of a split keep the mark, since they lie on the ground it was given for. A walk whose line is changed loses it, and the editor says so and asks again. Require a direction review. **One way** means first to last (`all`). Draw arrows. **Reverse** swaps the ends and reverses the order of the bends. Confirm the arrow by the two end names. Offer **Hidden (staff only)** for a restricted passage. It vanishes from public routing. Do not offer a staff route or assume that editing rights permit physical access.

Apply these changes to referenced imported walks too. The format lets a path have no reference (its ID). No map of a customer is known to have such walks, and TINNOX gives every walk one. The import window says how many lack one. Such a walk cannot be closed either. Show its level and ends, allow a new line to use its exact end, but require a checked replacement file giving it a stable reference before changing or splitting it. Keep vehicle, mixed-use and outdoor paths read-only. Their directions and clearances have different meanings. These choices use the existing fields (`packages/contracts/src/wayfinding-v2.ts:126-132,201-214,388-431`, `packages/domain/src/wayfinding-route-v2.ts:354-371`). Staff sign-in is separate work (`docs/wayfinding-plan.md:200,416`).

### Getting to the right door

A place attaches to the nearest point along a path on its level. A path end within 1 cm of that arrival counts as the junction. A profile barred from the nearest path can use a permitted one at most 3 m **farther** from the place. Otherwise it has no route. One-way travel can also prevent the trip back (`packages/domain/src/wayfinding-route-v2.ts:80-94,354-371,587-625,631-668`, `packages/domain/src/wayfinding-checked.ts:37-45`).

Show the projected arrival, gap and path next to each place. **Connect door** selects a corridor path, splits if needed and draws the short walk to a chosen threshold. Show the actual result from the route finder. If another line wins, offer to adjust the walk or move the place explicitly. Never store a guessed link. Check all affected places, including unchanged ones, on both maps and by profile.

**Try route.** Pick two public places, Walking or Step-free and either normal service or closures in force. Offer **Swap ends**. Let members simulate a closure by selecting a referenced line or connector in a list. Label it **Trial only**. Never create a real closure from this control. Compare the same request before and after, including the path and gap to each door, distance, time, turns and every change of floor. Show “No step-free way back from Plum” separately from “Could not run the check”. Never substitute Walking silently.

Use `buildWayfindingGraphV2` on each checked public document. Pass place references, profile and closed references to `findWayfindingRouteV2`. Use the returned arrival point and `offPathM` for the door and gap. For a successful route call `describeWayfindingRouteV2` with the matching graph. Render its steps as text. Keep each graph with its own version even if both have the same paths (`packages/domain/src/wayfinding-graph-v2.ts:268-279`, `packages/domain/src/wayfinding-route-v2.ts:129-155,196-234,931-953`, `packages/domain/src/wayfinding-directions-v2.ts:2420-2445`).

**A revealing test.** In the trial, simulate closing Plum’s branch. The hall is 4.2 m from the place, 4 m farther than its door. Expect no permitted substitute. Clear the simulation and remove the branch instead. The hall itself becomes nearest and 4.2 m is below the indoor warning. Say “Plum’s route now ends in the hall, 4.2 m from the shop. Check the last stretch.” Show any change of side or path even at the same distance (`packages/domain/src/wayfinding-check-v2.ts:126-131,2393-2403`).

### Lifts and stairs later

Initially show existing stops, allow routes over them and protect their ends. Later choose **Join levels**, Lift or Stairs, a name and audience. For each served floor choose one existing end, or split first. List the distinct levels lowest first, each paired with its exact point. Require at least two. Show both directions or explicitly Up or Down. Keep the ordered stops when changing direction. Check step-free passage to, into and out of a lift. Never mark stairs step-free. Test the return journey, a missed stop and a closed lift. Reassign or remove stops together and show losses before deleting the connector. A lift symbol or place alone connects nothing.

This uses the existing `MultiPoint`, `levels` and `both/forward/backward` directions. Step-free routing excludes stairs and escalators regardless of a flag. Public stops need public path ends (`packages/contracts/src/wayfinding-v2.ts:216-242,433-491,630-656`, `packages/domain/src/wayfinding-route-v2.ts:106-109,391-397`, `packages/domain/src/wayfinding-check-v2.ts:2300-2375,3391-3408`). Leave ramps, escalators, travelators and entrances between buildings to file maintenance. They need their own direction and vehicle checks.

## Using the controls

Keep one active tool. Select, Add a place, Match picture, Draw room, Draw path and Edit points must never interpret the same press. Show the tool, floor, audience and unfinished point count. Give **Finish**, **Back one point**, **Cancel** and **Apply** distinct buttons. Ask before losing unfinished work on a level or version change. Finishing a line never submits the page.

- **Mouse or pen.** Click for each point. Drag only a selected handle. Show a temporary line and distances, commit the move on release. Keep panning on background drag. A press next to several shapes opens a named chooser. Offer the same controls in the list.
- **Touch.** A tap selects, a second deliberate action places or edits. Drag only the selected handle, with a magnified offset view so the finger does not cover the point. Leave page scrolling and browser zoom available elsewhere. Use targets at least 44 CSS pixels square, with separate buttons to zoom, fit and centre on a selection. Cancelled touch, extra finger or lost capture discards the drag. Suppress the click after drag or scroll.
- **Keyboard alone.** Choose Level if there is more than one. Tab to a searchable, paged list of rooms, paths, places or stops. Enter opens the selected row. Use ordinary labelled fields, buttons and selects. Space operates toggles. To draw Finch, choose Rectangle, fill East and North twice with the two opposite corners, Tab to Finish, then review and Apply. For a free outline or path use **Add point** for each pair. Arrow keys in a metre field change it by 0.1 m. Offer ±0.5 m buttons. Accept signed decimals and show units and origin. Provide pan arrows, zoom, Fit floor and Centre on selection. Allow choosing any listed point without zooming or using the picture.
- **Joining without sight or a pointer.** Choose **Use end**, then level, line and Start or End from the list with coordinates. For the first branch choose the extension, segment 1, **Split at distance**, 6 m from its start. Read back (−8, −3). Enter (−8, 1) and finish. Offer the same list for intersections, corners and connector stops. Select a numbered point to insert, move or remove it. Use buttons to reverse, delete, undo, compare, select a conflict resolution, try a route, save and confirm publication. Provide text directions and distance changes beside the drawing.
- **Adding the three places by keyboard.** Select Entrance each time. Choose **Add a place**, then **Put it at “Entrance”**. Name the shop. Under **Position**, use East 9 for Finch, 17 for Kite or 25 for Plum. Use North 4.2 for each. These are offsets from the entrance, unlike the corner coordinates above. The existing button sets the starting position. The fields measure from there (`apps/portal/src/features/wayfinding/PlaceEditorCards.tsx:149-191`, `apps/portal/src/features/wayfinding/PlaceFields.tsx:228-245`).
- **Feedback.** Escape cancels the current gesture, then the unfinished tool. Return focus to its launcher or the surviving row after deletion. Tab order follows the task. Keep a visible focus ring. Announce joins and check results once in a polite live region. Link issues to a focusable row and field, focus the first error on submission and keep typed values. Distinguish old, new, hidden and one-way with text, line styles and arrows in both themes.

Keep the SVG as a picture with all operations available outside it. Reuse the map conversion, with positive north drawn upwards. Freeze the coordinate frame for the edit. Store longitude then latitude. Label the two origins. A drawing uses the map centre. The picture uses **Right** and **Down** from the level centre and turns clockwise (`apps/portal/src/features/wayfinding/PlacePicture.tsx:108-145,220-256,308-318,348-380`, `apps/portal/src/features/wayfinding/useFloorPlan.tsx:69-75,95-133`, `packages/domain/src/wayfinding-place-edits.ts:422-447`, `docs/wayfinding-plan.md:1815`).

## From a gesture to a draft

Today a place edit sets one field or adds a whole place. The portal folds later fields into an add. The domain applies a list, follows rooms and checks the result. The page overlays edited place rows on the opened picture (`packages/contracts/src/wayfinding-place-edits.ts:14-63`, `apps/portal/src/lib/wayfindingPlaces.ts:329-366,539-584`, `packages/domain/src/wayfinding-place-edits.ts:207-225,269-346,349-408`, `apps/portal/src/features/wayfinding/PlaceEditor.tsx:147-159,537-548`).

**A floor with its first new path.** Today `newPlaceStart` reads the opened document. Without a path on that level the keyboard button disappears. The add and move checks also start from the opened version (`apps/portal/src/features/wayfinding/PlaceEditor.tsx:284-313`, `apps/portal/src/lib/wayfindingPlaces.ts:294-319,539-584`, `apps/portal/src/features/wayfinding/PlaceEditorCards.tsx:174-192`). Feed the same pending geometry to the picture, starting-point chooser, `positionRefusal` and `checkDraft`. Allow a member to start on a newly drawn walk before saving. Where a path crosses the floor but none of its vertices lies inside, offer **Type a position** with East and North from the map centre.

### Proposed edit record

Keep an ordered list in this tab, with base version and count. A group has an action, a local id, dependencies and a list of changes. Record layer and reference, expected old value and requested new value. Store coordinates, never pixels, clicks, array indexes or the background. Validate the closed set of actions and their values on every replay. Preserve unrelated properties and order.

| Action | What one undo covers |
| --- | --- |
| Place field, add or remove | Keep the existing place edit and its before value. Fold edits to an unsaved place into the add. Recompute its room effects. |
| Add area, path or connector | New full feature, expecting absence. Keep the same generated reference across retries. |
| Name, audience, access, reverse, corners, bends or stops | Changed field or complete ordered geometry before and after. Treat direction and point order as one unit, likewise levels and stops. Store a whole shape once per applied gesture. |
| Join, split, connect door or move junction | A single group with the parent removal, child additions, branch and any affected replacements as applicable. Include a place move only if requested. |
| Remove | Exact original feature and expected absence afterwards. Never delete a place. Cancelling an unsaved addition removes that addition and offers to undo dependent work. |

Use `area-`, `path-` or `connector-` plus a fresh random UUID. Compare by layer and case-insensitive reference in a Map. Copy level spelling exactly. Never recycle a reference or generate one from a label. Keep it on reshaping the same way. On split retire the parent and give **both** halves new references. A closure cannot quietly appear to cover both by keeping one old id. Show the old and new names in the private change list. Format 2 uses 1–64 ASCII letters and digits, dots, hyphens and underscores, starting with a letter or digit. Only a path may lack a reference (`packages/contracts/src/wayfinding-v2.ts:69,101-124,400-421`, `apps/portal/src/lib/wayfindingPlaces.ts:265-285`).

1. Replay on an immutable base. Assemble final places first. Compute `wayfindingRoomsFollowing` **once with identical base areas on both sides**, as its contract requires (`packages/domain/src/wayfinding-rooms.ts:205-226`). Show the proposed effects. Then combine explicit area edits, lines and stops. If a room would follow a place and also change occupants, be removed or get a conflicting edit, show both effects. Require a choice or cancellation. For example, hiding a shop while widening it around a public cash machine must pause. Offer to undo the resize or leave the shared room public after reviewing its name. Never let a later write undo a hide silently. Recheck final containment, exposure and names. Do not run following a second time on new rooms.
2. Extract the place validation and transformation before its final checker call. Keep the place-only and spreadsheet entry points. Check the complete candidate once through `checkWayfindingMapV2`. A new path may make a place legal in the same draft. Preserve structured map faults even for untouched places. Draw pending geometry in the picture. Mark an invalid proposal as such and clear any old successful route.
3. **Undo** omits a group and replays. If the next branch uses a split, offer “Undo this split and the two changes that use it?” or Cancel. Keep unrelated work. Support Undo all. A single drag gives one change. Returning to base clears it. Protect unfinished inputs on navigation. Clear permissions to act if access changes.
4. **Save as draft** waits for the current revision, reviews and byte check. Freeze it during the request. Send the entire checked document to `POST /api/wayfinding/maps/:id/versions?versionsSeen=N`. Send no drawing operations. Success creates one version. No autosave per wall. Keep the import audit with map and version ids, size, checker version and warning count. No room text in audit details (`apps/portal/src/features/wayfinding/PlaceEditor.tsx:162-225,337-377`, `apps/portal/src/api/endpoints.ts:718-726`, `packages/contracts/src/routes.ts:190-191`, `apps/api/src/routes/wayfinding.ts:200-289,556-623`).

### A colleague saved first

The import compares the count under lock. A stale save creates no version. Its refusal is audited. The page offers the newest version and has a separate reread after an uncertain answer (`docs/wayfinding-plan.md:1806-1811`, `apps/portal/src/features/wayfinding/PlaceEditor.tsx:162-179,295-366,431-443`, `apps/api/src/routes/wayfinding.ts:167-195,243-258`).

- On `409 stale` (somebody saved during this member's work) keep the list. Open the newest checked document **with** its count, apps and links. Refresh closures. Show the changes since the chosen base. Never silently take a newer count or overwrite a newer draft from an older starting version.
- Compare base, theirs and mine by reference. If theirs equals base for this field, offer replay. If theirs equals mine, mark satisfied. Keep their independent work. For instance their opening-hours change survives my new rectangle. If both moved Finch’s wall, show both outlines. Offer **Keep theirs**, **Reapply mine** after review, or **Redraw**. Keep the local work available until resolved.
- Treat an altered split parent, changed incident ends, missing floor, newly attached stop, reused id or delete versus change as a conflict for the **whole group**. Do not guess by shape or name. Refuse forced replay on a different or missing object. Keep dependent groups pending. Recompute following, invalidate confirmations, check again and ask for another explicit save. Repeat on a second race.
- After a lost answer reread the newest version. Settle an exact normalised match once. Otherwise compare effects including removals and child ids as above. Never resend blindly. Busy, full, read-only, offline or a failed check keeps edits in the tab with a specific reason and Retry where useful. Warn that closing the tab loses unsaved work.

## Checks and words for the member

Check numbers, blank fields, shape, floor, budget and nearby joins as points are placed. On Finish or a pause in typing run the full checker. Keep an invalid gesture editable or revert a cancelled drag. Show **Checking…** and disable Save for incomplete, stale or failing results. Rerun on the exact snapshot before submission. Show server refusals beside the same fields. Never call a route safe because a check passed.

All codes and line numbers in the next two tables refer to `packages/domain/src/wayfinding-check-v2.ts:208-249` at the main commit above. Use the code to select the message. Include the real level, feature, position and travel mode where available. Mark **Whole map** or **Visitors’ map**. The zero-based index refers to the input layer even in the public pass. Use it only for that revision. The whole check runs first. A failure can mask a later public fault (`packages/domain/src/wayfinding-check-v2.ts:267-301,437-452,3359-3417`).

**Distances today.** The checker treats separate ends within 0.5 m indoors or 2 m outdoors as a fault. Offer to join within those limits. The near-dead-end distances are 2 and 10 m. Places get a warning beyond 5 and 20 m and fail beyond 15 and 50 m respectively. A public path must be as close as the nearest within 1 mm. Use these constants from the checker. The pointer target can be larger on screen. Only an accepted exact join connects the lines (`packages/domain/src/wayfinding-check-v2.ts:101-170,1133-1137,2219-2234,2393-2478`, `packages/domain/src/wayfinding-checked.ts:30-45`).

### Faults block saving

Room drawing can break a ring or a document limit. A path change can break a join or move the nearest door for an untouched place. Deleting the last path fails the document rules. Hiding the last public path can leave nothing public. A connector need not change to lose its landing. Treat a site-size fault as a backstop. Drawing strictly inside an existing checked floor cannot enlarge its bounds (`packages/contracts/src/wayfinding-v2.ts:503-513`, `packages/domain/src/wayfinding-check-v2.ts:672-721,2300-2375,3380-3389`).

| Fault and lines | Proposed message or action |
| --- | --- |
| `not_a_document` 506–548 | Show the actual field problem. “Keep at least one path.” “Choose a floor that still exists.” “Only hidden drawings can go here.” “Shorten this name.” Give remaining capacity for limits and identify duplicate references. |
| `path_too_short` 553–586 | “These points become one when saved. Move the end farther away.” |
| `ring_too_few_points` 588–603 | “This room lost a corner. Add a third different corner.” |
| `site_too_large` 676–721 | “The map now spans more than 20 km. Check this point and the units.” |
| `path_is_loop` 1104–1136 | “This line ends where it starts. Draw the loop in two or more parts.” |
| `unsnapped_ends` 1075–1090, 2219–2234 | “These ends nearly meet. Use the same end or move them apart.” Lengthen a very short piece. Matching rounded displays can hide different digits. |
| `unsplit_junction` 2235–2246 | “An end meets the middle of a line. Split the line here and join the ends.” Applies to its own line too. |
| `shared_interior_vertex` 2247–2250 | “These bends meet or nearly meet. Split both here to turn, or separate them.” |
| `overlapping_paths` 2251–2257 | “This stretch is drawn twice. Split where the paths part and keep one copy.” |
| `duplicate_path` 2258–2268 | “These look like the same walk. Remove one or trace the real gap.” Includes paths within 0.5 m for over 2 m and close alternatives with common ends. |
| `path_doubles_back` 2269–2271 | “This line goes back over itself. Remove the return bends.” |
| `paths_cross` 2272–2275 | “People cannot turn at this crossing yet. Split and join both lines or check their floors.” |
| `path_crosses_itself` 2276–2284 | “This walk crosses or touches itself. Redraw it as separate walks.” |
| `too_crowded_to_check` 3282–3293, 3321–3325 | “Too many lines crowd this spot to check safely. Remove extra copies or simplify the bends.” |
| `connector_off_path_end` 2300–2375 | “This stop lost its path end. Choose the exact end again. Visitors need a public end.” |
| `place_far_from_path` 2435–2448 | “No walk is close enough on this floor. Restore the approach or check where the place stands.” Show the limit. |
| `place_door_hidden` 2463–2478 | “The nearest way to this public place is hidden. Draw the public approach, move the place to its public door or hide the place.” |
| `nothing_public` 3380–3389 | “Keep at least one floor, one place and one path public.” |
| `more_faults_not_listed` 538–548, 3229–3244 | “There are more problems. Fix these first and check again.” |

### Warnings allow a draft

| Warning and lines | Proposed message or action |
| --- | --- |
| `paths_nearly_touch` 3295–3303 | “A bend passes close to another walk. Can people turn here? Split and join if they can.” |
| `dead_end_near_path` 3305–3311 | “This path stops just short. Extend and join it if the passage continues.” |
| `network_in_pieces` 2947–2986 | “These walks are cut off from the rest. Check missing joins and lifts.” |
| `connector_step_free_unusual` 2988–3020 | “Check this access setting.” For stairs or an escalator, “This cannot carry a step-free route.” For a lift or ramp, “Can a wheelchair use it?” |
| `connector_points_apart` 3023–3041 | “The lift stops are over 10 m apart sideways. Check the plans line up.” |
| `connector_not_published` 3043–3052 | “Visitors see fewer than two stops. This connection will disappear.” |
| `low_clearance` 3057–3075 | “The vehicle clearance looks low. Check the height in the source file.” |
| `level_ordinals_skip` 3079–3099 | “A floor number is missing. Check the floor order in the source file.” |
| `place_off_path` 2455–2462 | “The walk ends short of this place. Check the gap and the door.” Give metres. |
| `sensitive_name_public` 3103–3158 | “This public name sounds private. Check who should see it.” |
| `hidden_place_room_public` 3161–3193 | “This room still shows the hidden place’s name. Hide it or change the label.” |
| `profile_has_no_paths` 2659–2667, 2717–2727 | “There is no usable path for this way of travelling. Check access settings.” |
| `place_unreachable` 2866–2939 | Say which way fails, for whom and where. “You can walk to Plum but cannot walk back.” “Check arrows, steps and joins.” |
| `more_warnings_not_listed` 402–424 | “More warnings remain. Check again after fixing these.” |

Show existing warnings separately from new ones. Vehicle clearance and floor order come from the file. Connector warnings may predate editing. The sensitive-name check skips shop, food and café kinds (`packages/domain/src/wayfinding-check-v2.ts:3121-3122,3141-3149`). The room warning checks one hidden place per name and floor. It cannot protect the converse case of a hidden room. Reachability compares places with the largest mutually connected group. Compare the actual sets reached, arrival only and departure only, even if counts stay equal. Run real routes for chosen pairs (`packages/domain/src/wayfinding-check-v2.ts:288-301,2643-2668,2900-2929,3161-3193`).

## Before publishing

An Editor or above may save. Only an Admin or Owner may publish. Today the portal compares public features, counts new paths and connectors and shows losses of step-free status. A completed read can include a failed comparison (`packages/contracts/src/session.ts:19-23`, `apps/api/src/auth/permissions.ts:356-370`, `apps/portal/src/lib/wayfinding.ts:261-286,340-368`, `apps/portal/src/features/wayfinding/PublishMapDialog.tsx:205-235,259-310`).

Propose a review for **every** version, including one imported by hand. Compare to what visitors see now, even when starting from a different draft. On a first publish show everything. If a required document, app, link or closure list cannot be read, ask the member to retry before confirming. Show unknown route impacts honestly. Clear ticks when the comparison changes, on a fresh read or on a conflict.

1. **“I checked what visitors will see.”** Compare old and new outlines on each floor and list new, renamed, removed and newly visible rooms, paths and stops, including unnamed ones. Read the labels, hidden-name warnings, missing doors, places left behind and changed directions. Check the public view with the plan switched off.
2. **“Has someone who knows this site walked the changed ways?”** The answer is not stored (answer 5). Check both directions from entrances, sign and kiosk starts. Confirm doors are open to visitors, no wall, locked gate or staff shortcut intervenes, arrows match signs, and stairs and lift landings are on the correct floors. Check the whole step-free journey for steps, kerbs, width and usable lifts. Inspect the last few metres. If unsure, keep the draft. A route preview cannot establish physical access.
3. **“I reviewed the closures and the screens that still need updating.”** Read each affected closure, test approaches with it applied, arrange signs and a screen push. For a safe change that really reopens a way, explicitly accept each affected closure separately. Never assume a new path inherits one.
4. Keep the recorded confirmation verbatim. **“This map shows only what visitors should see, and its routes are safe to follow.”** Only this existing confirmation (`public_and_safe_1`) is recorded as such. The other questions are asked on the screen and leave no trace: afterwards nobody can show that they were even displayed. The sentence now also covers routes the customer drew, not only ones TINNOX traced and walked. We can show who published and when, not that anyone walked. Recording more would need contract and database work (`apps/portal/src/lib/wayfinding.ts:76-81`, `packages/contracts/src/wayfinding-map.ts:50-56`, `apps/api/src/routes/wayfinding.ts:688-731`).

### What the server refuses

Answers 6 and 7 must hold for every publish: a draft from the editor, a file TINNOX sent, an earlier version again, and a client that is not our portal. So the publish route decides them too, as it does for closures today. The portal shows the list first and works it out with the same shared function.

**The comparison.** The version's public part against the public part visitors see now. While the map is withdrawn: against the one published last, so that withdrawing first is no way round. The id of that version and the time of its last publish are read before the check and compared again under the lock; if they differ, the answer is `stale`. On a first publish everything is new, and so it is when today's checker no longer passes the published version. This is an input of its own: the closure rule goes on comparing with nothing while nothing is published. Closures play no part here: they end, and the map stays.

**What counts as moved.** More than 2 cm. That is only the rounding of a stored position, so any real change of a line counts. A map has at most 50 versions, so small steps nobody is asked about add up to 1 m at most.

**A walk newly free of steps** (answer 6). A public walk that people on foot may use, marked step-free, whose line does not lie on walks of the same level that visitors on foot already have as step-free. So a split, a new name or a new ID asks nothing. A hidden walk made public, a new line under an old ID and a mark just set are asked. The same promise is made by whatever joins walks: a lift, ramp, travelator or door is asked about when a step-free route may take it and visitors do not already have it as step-free with the same kind, levels, points and direction.

**An emergency place that is named** (answer 7). A defibrillator, first aid point or assembly point that visitors see on either map is named when one of these holds:

- it is new to visitors, goes, gets another use, or itself moves or changes its floor
- a way to it comes or goes, or its line moves, or it takes another kind of lift or stairs. Asked from every public place that is on both maps, on foot and without steps
- no public place is on both maps, or a public entrance or gate is on only one of them. A file with new IDs must not silence the question
- it has no way on foot
- the map is too large to compare every way. A counted limit, reached well before the time limit, decides that. Every emergency place is then named, with “We could not check whether its way changed”

Each line also says from how many public places there is no way to it, on foot and without steps. One-way walks can cut people inside off from an assembly point that an entrance still reaches.

**No way on foot.** No public entrance or gate has a way on foot to the place. On a map that shows no entrance: the largest group of places that reach one another on foot has none. Another emergency place never counts as a start. This is one walk of the network and is always worked out, on the largest map too. If it cannot be finished, nothing is published.

| The publish | Answer of the server |
| --- | --- |
| Something newly step-free is not among what the member confirmed | 409. Nothing is published. The answer names the first 50 and gives the total |
| An emergency place that must be named is not among those confirmed | 409, the same |
| An emergency place would have no way on foot, and visitors do not already see it as an emergency place without one | 409, whatever was confirmed: “Draw the way again, or hide this place.” |
| It has a way on foot and no longer one without steps | Named with that sentence, and confirmed ([open point A](#open-points)) |
| It has no way on foot and got another use, but visitors still see it | 409, as above: only hiding it takes it away on purpose |
| It is hidden on purpose | Allowed once confirmed by name |
| The map could not be checked in time | 503, as today. Never published unchecked |

**What this needs.** No new route, no database change, no map format change, no grant, no dependency, no residual risk and nothing new kept about a publish that succeeds. It does need four things, all in the existing publish route:

- One optional field in the request, beside `closuresSeen` and `reopensClosures`. `confirms` holds the references of walks, of connectors and of emergency places, each in a list of its own, and the number of walks without a reference. It is not stored.
- Three new words for `reason` in the audit row of a refused publish (`step_free_unconfirmed`, `emergency_unconfirmed`, `emergency_no_way`). Every attempt at publishing writes a row (D3), and the reason is an existing field.
- A higher size limit for this one request. The first publish of the largest map can name 20,000 walks, about 1.4 MB, and the general limit is 256 KB.
- The document visitors have now is read and checked at every publish, not only when something is closed. In the invented centre (120 public places) all ways to its two emergency places, on foot and without steps, took about 30 ms on a Mac with today's `wayfindingWaysFromV2`. On a map of 9,660 places it would take minutes, hence the counted limit. The step that builds it measures the largest map against the 20 seconds a check may take.

An old browser tab knows nothing of `confirms`. Its publish is refused only when there is something to confirm, and the message says to load the page again.

**What only the portal asks.** The room name before “show both”, outlines that cut across each other or leave the floor, the look at the visitors' view, and whether someone walked the routes. The server does not refuse these, so a file or another client can pass them.

**Emergency places are not drawn here.** No creation tool, special door shortcut, evacuation route or emergency symbol editing. The current add rule excludes AED, first aid and assembly point. Changing the kind of a saved place still allows them. The plan records this gap. From step 2b a publish names such a place as new, with its way, and refuses it with none (`packages/contracts/src/wayfinding-place-edits.ts:32-54`, `docs/wayfinding-plan.md:2553-2560`).

## What changes for people using the map

- **Draft and history.** Saving leaves visitors and earlier documents alone. History compares counts by reference, or level and line for a path with no reference. Publishing an earlier version again rechecks it, requires the expected current version and last publication time and refuses different public bytes. Recheck links, privacy and closures again. Nothing recalls old downloads (`docs/wayfinding-plan.md:1806-1811,1819`, `packages/domain/src/wayfinding-difference.ts:8-17,46-68`, `packages/contracts/src/wayfinding-operator.ts:133-156`, `apps/api/src/wayfinding-publish.ts:146-215`).
- **Links and phone.** Opening a live link reads the current public map and closures in force. A route link carries places and choices, without a saved line. Removing a room leaves the place searchable. Removing a path can change the route or leave none. A missing destination is ignored. An invalid chosen start can fall back to the link start. Publication blocks losing an active link’s stored starting place. Keep it public or replace or revoke the link first (`apps/api/src/routes/map.ts:167-212`, `apps/wayfinding-web/src/core/deep-link.ts:6-42`, `apps/api/src/wayfinding-publish.ts:225-262`). A phone already open can expire known closures. Reopen for a new map or new closure (`apps/wayfinding-web/src/app.ts:73-75,504-516,688-700`).
- **Screens and kiosks.** A push pins the public asset and checks the app’s “You are here” place and optional link. Publication alone leaves old rooms, times and walks on the device. Fix an unavailable start or link before pushing. Verify on the device. “Given” a version is no proof it is displayed (`apps/api/src/wayfinding-app-records.ts:7-21,51-70`, `apps/portal/src/features/wayfinding/MapScreensNotice.tsx:17-26`).
- **Closures on screens.** Since DEC-62 (30 December 2026) screens are to ask about once a minute what is closed. The server part is on main, and no player release asks yet. Until one does, a screen shows no closures even after a push. After it, a screen with an older map closes what its map has under that ID, and says that it may not know until it is pushed. The QR journey uses the phone’s current map when opened. Signs at the closed place stay necessary (`docs/wayfinding-kiosk-closures-design.md`, `packages/domain/src/wayfinding-screen-v2.ts:292-294,346-379`, `packages/domain/src/wayfinding-kiosk.ts:171-188,357-370`, `docs/wayfinding-plan.md:521,1779-1790`).

### A closed walk that gets split

Suppose the stretch past Kite is closed until Friday. Two new pieces have new references. Neither is closed. A phone ignores unknown references. An old reference that was once public can still be sent with a closure after removal or hiding. Never put names in new references (`packages/domain/src/wayfinding-route-v2.ts:780-796`, `docs/wayfinding-plan.md:1751-1760`).

- The existing comparison uses the reference, level, point count and coordinates within 0.000001° per axis, allowing a reversed path. Connector levels and points stay in order. It ignores labels and access flags. Show reversals, access changes and new bypasses independently (`packages/domain/src/wayfinding-same-ways.ts:10-58`).
- Show closures now and to come when drawing and publishing. Mark unchanged, missing, altered and returning ways, including a closure that would apply again after rollback. Send `closuresSeen` and accepted `reopensClosures`. An unseen or unaccepted change gets a conflict under lock. Refresh and review again (`apps/portal/src/lib/wayfindingClosures.ts:291-345`, `apps/portal/src/features/wayfinding/PublishMapDialog.tsx:338-346`, `apps/api/src/wayfinding-publish.ts:264-311`).
- **For Kite** (answer 4). The moment a member starts a change that loses a closure in force or to come (a split, a new line, hiding or removing the walk), say: “This walk is closed until Friday. Publishing this change would open it again for visitors.” Publish it only when the passage is safe and the closure has expired or genuinely ended. A closure lasts up to 180 days and may start up to 180 days ahead. It is a warning, not a lock: an Admin can still accept that closure by name and publish, and phones, and kiosks after their next push, then lead people that way.
- **Other work meanwhile.** A draft holds the whole map, so the split must not ride along with other changes. Offer **Save the other changes first**: that saves a version without the split, which can be published. The split is then saved as a draft of its own. While it waits, the editor says so when it opens on that draft, and other work starts from “What visitors see now”, as the editor offers today. Once something else is published, the waiting draft is out of date: publishing it would take away what was published since. The publish dialog warns of any draft older than what visitors see, and the split is drawn again on the newest map. Do not end a real restriction to pass a check or publish first and race to close the pieces. Moving a closure onto the new pieces automatically stays out. It would need a server change, and screens that still hold the older map would need the old ID in the same closure, which today's rule forbids.
- Keep the plan’s warning when all current and scheduled closures together would cut off a place. Check both ways from entrances and gates, include link and screen starts, and say when the effect is unknown. This is advisory (`apps/portal/src/lib/wayfindingClosures.ts:362-381`, `packages/domain/src/wayfinding-closure-effect.ts:11-25,49-59`, `docs/wayfinding-plan.md:1752`).

## Limits and speed

| Existing ceiling | Proposed response |
| --- | --- |
| Format 2 totals 20,000 features and 100,000 coordinates across six layers, 30 levels, 200 connectors. 20 km longest side, at most 3° longitude span and 85° absolute latitude. Seven decimals (`packages/contracts/src/wayfinding-v2.ts:51-88,527-573,576-628`, `packages/contracts/src/wayfinding.ts:16-40`). | Show remaining capacity before Apply. Count a rectangle as one feature and five points including closure. Splitting inside a straight segment costs one extra feature and two extra points before adding the branch. Check the proposed group as a whole. Allow reductions at the limit. |
| 8 MiB (8,388,608 bytes) raw and normalised. Names up to 120 characters under the contract’s length rule (`packages/contracts/src/wayfinding-v2.ts:56-63,244-248,864-867`, `packages/contracts/src/limits.ts:142`, `packages/contracts/src/wayfinding.ts:79-114`, `apps/api/src/routes/wayfinding.ts:564-580`, `apps/api/src/wayfinding-documents.ts:140-160,179-185`). | Measure UTF-8 JSON for the actual request, normalised result and public document. Offer to remove unnecessary bends. Never round away a shared end or drop features to fit. |
| 50 versions per map, 500 per organisation. Ten imports per client address per minute per API process (`packages/contracts/src/wayfinding-operator.ts:58-68`, `apps/portal/src/features/wayfinding/VersionLimitNotice.tsx:4-28`). | Keep the warning at 40 versions. At 50 disable saving and explain why before editing. Batch work. Distinguish an organisation limit from a temporary rate limit. |
| 50 parse issues by default, 100 listings per checker kind, 50 faults returned on import. 60 million proximity work units per pass. API checks get 20 seconds and 768 MB heap, two concurrent per process, one per organisation (`packages/contracts/src/wayfinding-v2.ts:715-725`, `packages/domain/src/wayfinding-check-v2.ts:188-198,402-424`, `packages/contracts/src/wayfinding-operator.ts:101-102`, `apps/api/src/wayfinding-documents.ts:126-135`, `apps/api/src/wayfinding-check.ts:32-39`). | Show partial lists and timeouts honestly. Retry failed checks without losing work. Never bypass the checker. Dense input can fail below the size ceiling. |

**Browser budget.** Draw only the current level. Cache static lines and use one moving overlay. Index endpoints, segments and room bounds by level and grid cell. Use exact geometry on nearby candidates. Bound long segments, dense cells and polygon intersection work. Fall back to a paged list for picking. If a required shape test cannot finish, stop Apply and explain how to simplify. Page long lists and point tables. Keep only changed features in undo history and share unchanged coordinates between revisions. Avoid a DOM element for every vertex. Retain the existing batched drawing and 200-place label threshold (`apps/portal/src/features/wayfinding/PlacePicture.tsx:29-37,138-174,375-382`).

Use a browser worker for the full pass after 300 ms idle or on Finish. Send the base once and then edit groups. Keep only the newest queued revision. Discard stale replies, terminate a stuck job and release old graphs, pictures and workers. A checked map loses its private proof on cloning (`packages/domain/src/wayfinding-checked.ts:12-27`). Keep it inside the worker for routes. Return plain findings and geometry. On explicit Save, recheck the frozen candidate in the submitting context for the typed upload (`apps/portal/src/api/endpoints.ts:718-726`). Measure that pause separately.

Use `wayfindingDoorsV2` and bounded reach checks. Request full directions on demand. Avoid every possible pair. The door search caps measured points at 60 million and retained hits at one million. Closure impact has its own 60 million budget (`packages/domain/src/wayfinding-route-v2.ts:1272-1299`, `packages/domain/src/wayfinding-closure-effect.ts:49-59`). A missing answer means **Could not check**, never “No one affected”.

**Proposed targets, not verified.** On an agreed office laptop, aim for 95 in 100 drag frames within 32 ms, key feedback within 100 ms and a normal full-size grid check within 2 s after the pause. Record device, browser, cold and warm timings, peak memory, save pause and cancellation. Test a thin grid, one very long outline, many floors, dense failures, hidden features and repeated undo at the limits and one beyond. Repeat with a maximum picture. One decoded 8,192 square image at four bytes per pixel alone costs 256 MiB. Release inactive decoded previews, offer a smaller local view or remove the picture if memory is tight. Never reduce saved coordinates.

## Build order and tests

Each row is one usable pull request with tests and independent review. Small means up to two days, medium up to a week, large longer (`docs/wayfinding-plan.md:437-441`). **For every row, no new API route, no database change, no map format change and no player release.** Only step 2b changes what the server accepts ([What the server refuses](#what-the-server-refuses)). Edit records stay in the portal and shared libraries. A screen still needs a content push. Shipping different directions code on an installed player is separate from drawing.

File key for the tables below. New names are proposed. Include adjacent tests for every changed module and the package exports for new shared modules.

- **P** = `apps/portal/src/features/wayfinding/`
- **L** = `apps/portal/src/lib/`
- **D** = `packages/domain/src/`
- **C** = `packages/contracts/src/`

**Outside** means safe to assign with invented fixtures, source access only and internal review. **Inside** keeps responsibility for permissions, public data, saving, geometry that affects routes and safety with TINNOX. Where **UI only** is marked, an outside team can deliver the controls against fixed examples. TINNOX supplies and tests the rules and integrates them.

| Step and customer gain | Size · needs · team | Main files | Acceptance test for this step |
| --- | --- | --- | --- |
| 1. Find and inspect an existing area | Small · none · Outside | P `PlaceEditor.tsx`, `AreaInspector.tsx`, `PlacePicture.tsx`, `places.css` | Use the handoff below. No dirty state or extra request. |
| 2. See the exact public changes before publishing a file or draft | Medium · 1 · Inside | L `wayfinding.ts`, P `PublishMapDialog.tsx`, `PublishEffects.tsx`, `PublishClosures.tsx` | Compare first publish, removal, moved wall, reversed line, access gain and loss, stale reads and rollback. Check prompts reset. Warn of a draft older than what visitors see. The import window counts the walks without an ID. |
| 2b. No step-free claim and no lost way to a defibrillator goes public unseen | Large · 2 · Inside | D `wayfinding-publish-review.ts` (new), C `wayfinding-operator.ts`, `audit.ts`, `apps/api/src/` `wayfinding-publish.ts`, `wayfinding-documents.ts`, `wayfinding-check.ts` and its worker, `routes/wayfinding.ts`, P `PublishMapDialog.tsx`, the threat model and control matrix | Every row of the table under “What the server refuses”, sent to the route without the portal. A split asks nothing, a moved line does. Withdraw and publish again, also while a colleague publishes and withdraws. An earlier version again. A file with new IDs. A defibrillator moved across its corridor or given another use. A door newly step-free. A walk without an ID. The largest map within the time limit. Both answers agree on random maps. |
| 3. Catch a private room returning with a place | Small · 2 · Inside | P `RoomsNotice.tsx`, `PlaceEditor.tsx`, `PlaceListDialog.tsx`, L `wayfindingPlaces.ts` | Show both or cancel. Test the private strings above, shared rooms and duplicate names. Keep spreadsheet behaviour. |
| 4. Keep working while the map is checked | Medium · 1 · Inside | L `wayfindingDrawing.worker.ts`, `wayfindingPlaces.ts`, P `MapFindings.tsx`, `PlaceEditor.tsx` | Match the checker’s full code lists. Force slow, stale and failed jobs, compare worker and direct results, hold Save. |
| 5. Change an existing room’s name or visibility, also one TINNOX drew | Medium · 3, 4 · Inside | C and D `wayfinding-drawing-edits.ts`, D `wayfinding-place-edits.ts`, L `wayfindingPlaces.ts`, P `AreaInspector.tsx` | Test show with name cleared, group undo, simultaneous hide and rename, stale and lost saves. Reopen the draft. Check that file-only advice is replaced for supported rooms (`apps/portal/src/lib/wayfindingPlaces.ts:619-629`). |
| 6. Draw and resize rectangles | Medium · 5 · UI only | P `AreaTools.tsx`, `PlacePicture.tsx`, `useFloorPlan.tsx`, D `wayfinding-drawing-geometry.ts` | Draw the four example areas by keyboard and touch. Test a shared wall, a shop that cuts across another, a cafe inside a store with its tap and name shown, zero area, cut-out and cancelled drag. No picture sent. **No release between this step and 7.** TINNOX supplies the rule for the tap and the names as shared code: today the phone's is in `apps/wayfinding-web`, which the portal may not import. |
| 7. Trace and adjust a free outline | Medium · 6 · UI only | P `AreaTools.tsx`, `PointList.tsx`, D `wayfinding-drawing-geometry.ts` | Insert and remove corners on an L. Refuse a bow tie. Draw a shop in a building that stands at an angle. Preserve holes read-only. Check label, tap and departure cue. |
| 8. Remove an obsolete area | Small · 5 · Inside | P `AreaInspector.tsx`, D `wayfinding-drawing-edits.ts` | Delete an imported shop, keep its place and walk, undo, publish and bring back the earlier version. |
| 9. Try routes on an existing or edited map | Medium · 2, 4 · Inside | P `RouteTrial.tsx`, L `wayfindingDrawing.worker.ts`, `wayfindingClosures.ts`, D `wayfinding-route-v2.test.ts` | Compare to phone results both ways. Test no route, step-free detour, unknown impact, a changed departure and no hidden cues. Check that trial closures send nothing. |
| 10. Change a referenced walk’s name, direction, audience and step-free access | Medium · 2b, 5, 9 · Inside | P `PathTools.tsx`, C and D `wayfinding-drawing-edits.ts`, L `wayfindingPlaces.ts` | Reverse a one-way walk twice. Check arrival only, departure only, hidden door, vehicle paths unchanged and a closure race. Nothing but the member’s tick makes a walk step-free, and the publish asks for each. |
| 11. Draw a walk between ends or to a new door | Medium · 7, 10 · UI only | P `PathTools.tsx`, `PlaceEditor.tsx`, `PlacePicture.tsx`, `PlaceEditorCards.tsx`, L `wayfindingPlaces.ts`, D `wayfinding-drawing-geometry.ts` | Check exact joins, same point on two floors, unreferenced ends and near misses. Add the first path and place on a second floor by keyboard in one save. |
| 12. Split a walk and connect a branch | Medium · 11 · Inside | D `wayfinding-drawing-edits.ts`, `wayfinding-drawing-geometry.ts`, P `PathTools.tsx`, L `wayfindingClosures.ts` | Complete the example with step 6. Check inherited arrows, fresh references, closure loss, conflicting split, one undo and capacity at the limit. Split a closed walk: the warning comes at once, and the other changes are saved and published without it. The waiting draft is then called out of date. |
| 13. Reshape or remove a walk | Medium · 12 · Inside | P `PathTools.tsx`, D `wayfinding-drawing-edits.ts`, L `wayfindingPlaces.ts` | Compare removing and closing Plum’s approach. Protect a stop and the last public walk. Test a stranded untouched place. Remove the only way to a defibrillator: the editor says it, and the publish is refused until the way is back or the place is hidden. |
| 14. Join a crossing and move a shared junction | Medium · 13 · Inside | D `wayfinding-drawing-geometry.ts`, `wayfinding-drawing-edits.ts`, P `PathTools.tsx` | Make four ends identical. Move them together. Reject a locked neighbour. Undo all four with one action. |
| 15. Connect existing levels by lift or stairs | Medium · 14 · Inside | P `ConnectorTools.tsx`, C and D `wayfinding-drawing-edits.ts`, L `wayfindingClosures.ts` | Test ordered stops, hidden intermediate floors, wrong end, stairs excluded, lift outage, loss of return route and deletion. |

The first walking release goes through step 13. Drawing is offered to a customer only when the prepared floor has a price, a delivery time and a written procedure (answer 1). Steps 14 and 15 can follow independently of a rollout to one-floor sites. Stop after any row with the remaining actions absent. Keep the import option.

### Step 1 handoff

1. In `P PlaceEditor.tsx` add **Inspect rooms** below Level and above the picture. Use the already opened checked document and selected `levelRef` (`apps/portal/src/features/wayfinding/PlaceEditor.tsx:147-159,479-548`). No new route, fetch, edit, permission or draft field. Respect the page guard. Allow inspection when saving is unavailable.
2. Add `P AreaInspector.tsx`. Filter the opened version’s areas by exact level. Include all kinds and both audiences. In file order, page 50 at a time. Search by name or reference. Row buttons read “Finch, Shop, Ground, Hidden” plus the reference. Use “Unnamed” for null. Say “No rooms or areas on this level” or “No matches”. Include close and clear buttons. Label this **Saved outlines** so pending place changes are unambiguous.
3. Hold a single selected area reference in the editor, separate from place selection. Draw a non-interactive outline over the existing area path, including holes. Use `PlacePicture`’s conversion and view box (`apps/portal/src/features/wayfinding/PlacePicture.tsx:130-178,352-382`). Show kind, name, level, reference, audience and corner count as text. Skip each ring’s repeated endpoint in the count. No new map hit testing. Clear selection on level, version, filter or page change and when starting Add or Match. Let the picture report the start of matching to the editor. Leave picture alignment, pan, selected place and pending edits alone.
4. Extend `P PlaceEditor.test.tsx` using `serve` and `open` (`apps/portal/src/features/wayfinding/PlaceEditor.test.tsx:65-128,202-240`). Cover two levels, equal names, an unnamed hidden area, hostile text, a hole, 51 rows, no results and switching versions. Check Tab, Enter, Escape, restored focus, touch, light and dark contrast and accessibility scans. Verify unchanged request count and save payload. Run `npm run test:component -- apps/portal/src/features/wayfinding/PlaceEditor.test.tsx` (`package.json:40-41`). The step is usable when an Editor can identify a private outline entirely by keyboard without changing the map.

### Across steps and on site

Extend `tests/e2e/27-wayfinding-journey.spec.ts` with the invented floor from draft to published link, fresh phone view, pinned screen, push and rollback. Include two tabs, a refresh during confirmation, no write permission, a save still in flight, keyboard-only completion, simulated touch and accessibility scans. Generate maps in tests. Use no customer material.

**Not verified (unverified pending runtime).** No proposed interaction, timing, physical route or deployment is demonstrated by this note. On a real iPhone and a real Android phone check finger placement near neighbouring doors, scroll versus drag, pinch zoom, rotation, the on-screen keyboard covering fields, focus and speech with VoiceOver and TalkBack, image memory pressure and scanning a kiosk code into a fresh browser. Walk the journey with the phone, check signs, actual turns, step-free access and the final door. Separately check a physical kiosk at seated reach, offline and before and after a push. Emulation cannot establish these results.

## Work to leave out

Starting from an empty page is put off, not dropped: some campus tenders ask for no dependence on the vendor (TR-55 of the plan). It needs floor creation, scale, position and a place on the server for maps that cannot pass the checks yet.

Do not infer doors from walls or generate routes from the plan. A picture cannot tell whether a door is locked. Avoid shared-wall automation, automatic merging and live multi-user drawing. A silent geometry change can affect a neighbour’s entrance or a closure. Leave publishing a background picture, CAD conversion, indoor positioning, staff authentication and closures on screens (DEC-62) to their own work. None is needed to walk from Entrance to Plum.
