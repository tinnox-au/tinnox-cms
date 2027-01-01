# Layout editor: a canvas for zones (implementation plan)

Date: 2026-12-21. Status: questions 1 to 6 are answered (section 11); slices 1 to 4 are built. Questions 7 and 8 are answered: zone names and edges in pixels were built after the slices (CMS-172), and the rest of question 7 stays deferred. Swapping two zones was built later (CMS-184; 4.4), and so were choosing media or apps for a zone (CMS-198; 4.19), the arrow keys on the canvas (CMS-201; 4.20), moving the zones that touched a typed edge (CMS-259; 4.6) and a preview as wide as its card (CMS-257; 4.1). The sections below describe the four slices as planned; question 7 records what it adds to them. A usability test on 2026-12-25 found what CMS-173 then changed: sections 4, 7 and 8 describe the editor with those changes, and three of them go past the first plan (the preview that stays in view, the undo keys, a second starting shape). Asked whether to start on the fixes, Michael answered "Yes fix all".

Scope: `apps/portal`, its tests and docs, and one word list the Viewer walk uses (`packages/domain/src/viewer-wording.ts`).

Read at worktree `claude/rea-repo-overview-fba4fc` (`2f30301a`). Nothing was run. A claim about what a browser, axe or a player does at run time says "unverified pending runtime". Section 10 lists each one.

Sources:
- the VNNOX study;
- the Yodeck observation (`docs/yodeck-ui-observation.md:89-102`);
- the area maps of this round.

Four critics reviewed a first version. Section 12 lists their points and what changed. Every code claim was read again in the source. The order of work follows the one recorded plan: numeric fields first, then drag (`docs/portal-v2/stage-b.md:2814`).

**Gates.** No slice starts before Michael answers open question 1. Slice 1 also needs answers to questions 4 and 5. See section 11.

---

## Choices made

Each choice, with its reason in a line or two.

1. **Edge fields (Left, Right, Top, Bottom), not x, y, width and height.** A tiling is a set of split lines, and one edge field is one line. Raising a band takes two edits, not three.
2. **The draft holds the text as typed.** That is today's pattern (`bandPercent`, `apps/portal/src/lib/layouts.ts:101-102`).
3. **The preset is worked out from the zones, not stored as a flag.** After each finished geometry edit, the Band height field shows only if the zones are exactly the preset (`bandPercentOf`, `lib/layouts.ts:51-65`).
4. **A typed overlap is shown, then refused at Save.** Refusing it while typing would flash an error on the way from "8" to "80".
5. **The picture takes no focus; what the arrow keys move lies over it** (since CMS-201; the first plan had no canvas keys). The frame stays `role="img"` (`apps/portal/src/features/displays/detail/CanvasFrame.tsx`). Each line between zones is a slider laid over it (4.20). The edge Steppers are still the form of every drag and of every arrow key.
6. **Handles sit only on edges inside the content area, never on its border.** Edges that touch move together. A tiling is resized by its split lines, and the frame clips no handle (`apps/portal/src/features/displays/detail/screenDetail.css:327`, `:338`).
7. **A zone's body moves only when it has room to move.** In a full tiling no zone can move, so there a drag of the body swaps the zone with the one it is dropped on (since CMS-184), and the handles resize.
8. **On touch, only handles drag.** A touch on a zone's body selects the zone, and the page still scrolls.
9. **Snapping is always on.** A dragged edge snaps to the canvas edge or another zone's edge within a small tolerance. Otherwise it snaps to whole per cent. A setting to turn it off is part of open question 3.
10. **Least size for a drag, a Split or a Fill.** It is 16 px on the chosen shape and on every screen that uses the layout, and never under 1 %.
11. **Split adds a zone. Remove gives the space to the zones that exactly cover one of its sides.** If no side is covered that way, Remove leaves a gap.
12. **One preset.** There is no Align, Distribute or Fill space. Fill width and Fill height are offered.
13. **Undo and Redo are buttons, and the usual keys outside a field** (since CMS-173): Ctrl or Cmd+Z, Shift with it, and Ctrl+Y. Fields keep the browser's own text undo. Both buttons come in slice 1 with Remove, so a removal can always be undone.
14. **Undo covers the zones and the band text, never the name or the description.** One drag is one step, recorded on release.
15. **The preview stays in view beside the fields** on a wide, tall enough window (since CMS-173). Elsewhere Details sits beside Preview, and Zones runs across the full width under them (`docs/portal-v2/design-system.md:214`).
16. **The held-save check finds pointer surfaces by their computed `touch-action: none`.** It does not rely on an attribute the author must remember to add.
17. **One playlist picture in each zone, no playback.** The first plan had no pictures. Michael asked for them on 2026-12-26 (CMS-183), so SH-36 is narrowed to what is still not built (4.14).
18. **This plan has no player test for gapped and inset layouts.** That is open question 5.
19. **Corrections found while checking.** Client question 12 is at `stage-b.md:2850`. The Stepper sets `inputMode` after the spread props, so a value passed in is lost (`apps/portal/src/ui/Stepper.tsx:81-83`). Slice 1 fixes that in one line.

---

## 1. Summary

- An editor sets each zone's **Left, Right, Top and Bottom edges** in per cent, to two decimals, with one Stepper each. These fields are the keyboard form of the whole editor.
- An editor gets **three or four zones** by splitting a zone in two. They can remove a zone and choose the **main zone**. **Undo** and **Redo** buttons take any of it back.
- On the preview, an editor **selects a zone and drags the edges between zones**. Edges that touch move together. They stop at neighbours and snap to them.
- **Fill width** and **Fill height** close a gap in one action.
- The editor names, in text, **every screen that uses the layout** on which a zone would be under 16 px.
- Saving does not change. It is one whole-document PUT that names `expectedUpdatedAt`, through `useDraftSave`. There is no migration, grant, contract, API or manifest change.
- The work comes in four slices. Slice 1 (fields, zone count, undo, and no canvas work) is useful on its own.

## 2. VNNOX and Yodeck: what we take, what we do better, what we skip

DEC-30 is decided by the client. It makes Yodeck's "interaction patterns (sections, list pages, editors, dialogs …)" the reference for the portal (`docs/decisions-2026-11.md:45`). No decision names VNNOX. So the table puts Yodeck's observed editor beside VNNOX. Where this plan differs from Yodeck, open question 3 asks how to settle it.

| Topic | VNNOX | Yodeck (observed) | Here | Why |
|---|---|---|---|---|
| Page | Three panes: layers, canvas, properties | Full-window canvas, a left rail of panels, a Layers panel (`yodeck-ui-observation.md:91-101`) | Today's editor page. Details sits beside Preview, and Zones runs under them. | A layout has 2 to 4 zones with one playlist each, so the Zones card is both the list and the properties. A full-window editor would be a new page pattern. **Differs from Yodeck.** |
| Canvas editing | Drag and resize, with x, y, w and h fields in px | A selection box with side handles (`:102`) | Handles on inner edges. Edge fields in per cent for every zone. | A layout stores no size (`packages/contracts/src/layout.ts:115-128`), so a px field is true for one shape only. |
| Overlap | Layers may overlap. A drag is clamped to the canvas. | Free elements, z-order in Layers (`:101`) | A drag stops at neighbours. Touching edges move together. | Overlap is refused (`packages/contracts/src/canvas.ts:46-52`; `layout.ts:50-58`). |
| Order | Layer order is the z-order; rows are dragged to reorder | Layers in z-order, with drag handles | One action: "Make main zone" | There is no z-order. Zone 0 speaks for the screen (`docs/player-protocol-v1.md:320-322`). |
| Fill | Fill horizontally, Fill vertically, Auto fit | Not observed | Fill width and Fill height, stopping at neighbours | The quickest way to close a gap |
| Align, distribute, multi-select | Yes | Not observed | Skipped | There are at most four zones, and the fields set any edge exactly. |
| Undo | Cmd+Z does nothing (`map/vnnox.md:15`) | Undo and Redo in the top bar (`:93`) | Undo and Redo buttons in the Preview card's header | The page header has little room at 320 px. **The place differs from Yodeck.** |
| Delete | Asks for confirmation | Not observed | No dialog. Undo brings the zone back. | Undo exists from slice 1. |
| Snapping | Guides | A "Snap to Grid" setting (`:100`) | Always on: to neighbours, otherwise to whole per cent | A gap of a few basis points shows as a black hairline (`player-protocol-v1.md:313`). **Differs from Yodeck: there is no setting.** |
| Zoom | (not judged) | Minus, percentage, plus (`:93`) | None (SH-36) | The frame fits its column. **Differs from Yodeck.** |
| Content on the canvas | Live content and a playback preview | Media, apps and text placed on the canvas (`:95-99`) | Outlines, labels and one thumbnail per zone (since CMS-183); no playback (SH-36, `apps/portal/src/features/layouts/LayoutPreview.tsx`) | Playback needs a read per zone. Content placed in a zone needs a contract change (Q7); since CMS-198 a zone's media and apps are chosen in the editor, and Save makes a playlist of them (4.19). |
| Shape | Asks for a resolution | A screen-type popover: Landscape, Portrait, Custom, aspect ratio (`:94`) | "Preview on": Landscape, Portrait or a real screen. By default, a screen that uses the layout. | A layout has no resolution, so nothing is stored. |
| Checks for each screen | In the publish dialog | Not observed | While editing, for the screens that use the layout | The displays are already loaded (`LayoutPreview.tsx:12`, `:38`), and each carries `assignedLayout` (`packages/contracts/src/display.ts:141`). |
| Styling and words | (not reused) | (not reused) | DEC-31: our own words and icons (`decisions-2026-11.md:46`) | No reuse |

## 3. Scope and non-goals

**In scope** (the portal only, inside today's contract):
- 2 to 4 zones (`packages/contracts/src/layout.ts:72`; `maxLayoutZones`, `packages/contracts/src/limits.ts:137`).
- Integer basis points. Offsets are 0 to 10000, extents 1 to 10000, and every zone lies inside the area (`layout.ts:19-22`, `:34-49`).
- No overlap, but touching is allowed (`canvas.ts:46-52`). Gaps are allowed by the contract and show black (`player-protocol-v1.md:313`). Whether the editor may make gaps is open question 5.
- One playlist per zone (`layout.ts:62-64`).
- One whole-document PUT with `expectedUpdatedAt` through `useDraftSave` (`apps/portal/src/features/layouts/LayoutEditor.tsx:121-147`).

**Non-goals of the four slices.** Each needs a migration, a contract or API change, or a new manifest version (question 7, whose answer has since added zone names):
- overlap, z-order, transparency, a background colour, a fit setting per zone, zone names;
- more than 4 zones, or one zone;
- a stored design resolution;
- a media item or an app placed straight into a zone (since CMS-198 the editor makes the playlist: 4.19);
- autosave. Every PUT writes a `layout.update` audit row, even when nothing changed (`apps/api/src/routes/layouts.ts:156-196`).

**Not planned, by choice.** Each of these is portal-only and is later work:
- zoom or a 1:1 view, and a taller frame;
- playback in zones (a picture per zone came with CMS-183, 4.14);
- align, distribute and Fill space;
- multi-select;
- more presets and a gallery (the create dialog offers eight starting shapes since CMS-202, `lib/startingShapes.ts`);
- adding a zone into a gap;
- handles on the canvas border;
- a setting that turns snapping off.

**Wording that is no longer true.**
- The empty state says a layout splits a screen "into a main zone and a band along the bottom" (`apps/portal/src/lib/guidance.ts:68-72`). Slice 1 changes it to "A layout splits a screen into two to four zones, each with its own playlist."
- The create dialog's description names no band since CMS-173: "You size the zones next, in the editor." A playlist with no items is marked "(no items)". What is filled in counts as unsaved work when a session ends.
- The list has a Zones column, the number of zones (CMS-257). Until then it had a Band column, which said "Custom" for every layout without a band. A picker shows "Band 15%" for the preset and "3 zones" for anything else (`layoutSummaryLabel`).

## 4. UX

### 4.1 Arrangement at each width

From 1100 px wide and 720 px tall, Details and Zones share the left of two equal columns, and the Preview card stays in view on the right, below the page header (CMS-173, after the usability test). The frame shrinks with the window's height, so the whole card shows. **Preview on** stands on the title's line, after Undo and Redo, and no longer on a line of its own, so a landscape screen fills the card's width in a window of 1512 × 746 px (CMS-257). In a lower window Details sits beside Preview, with Zones across the full width under them; under 1100 px there is one column. The DOM order and the tab order do not change.

- **Desktop (1100 px and up).** As above. Zones sit side by side in the auto-fit grid where the card has room, each at least 280 px wide (`apps/portal/src/features/layouts/layouts.css:102-107`).
- **Tablet (768 to 1099 px).** One column. Each control column stays at most 560 px wide (`apps/portal/src/features/fieldColumn.tablet.test.tsx:73-87`).
- **Phone (414 px and under).** One column.

**Edge fields.** In every zone, the four edge Steppers sit in a grid of at most two columns: Left with Right, then Top with Bottom. When two do not fit, they stack one per row.

One Stepper holding "33.33 %" is about 148 px wide with a mouse and about 163 px on touch. That comes from two 32 px buttons, or two 40 px buttons on touch, a number of 5 ch, the unit and the padding (`apps/portal/src/styles/controls.css:208-253`, `:290`, `:326-338`). They pair from 336 px inside a zone, with a mouse and with touch, and stack one per row below that.

This is an exception to "paired number fields stay side by side on a phone" (`design-system.md:217`). Slice 1 records it there. The 390 and 320 px no-scroll test (`tests/e2e/12-layouts-portal.spec.ts:367-384`) guards it.

### 4.2 The canvas and its shape

- The canvas is today's Preview: a `CanvasFrame` in the shape chosen in **Preview on** (`LayoutPreview.tsx:56-83`). The choices stay Landscape, Portrait and every screen of the organisation (`apps/portal/src/lib/apps.ts:317-329`).
- **Slice 1 lifts the shape choice and the displays read** out of `LayoutPreview` (`:37-41`) into `LayoutEditor`. `LayoutPreview` then gets them as props. Both the size lines and the least size (5.5) need the shape. No new read is added.
- **From slice 4, the default shape** is the first screen whose `assignedLayout.id` is this layout, otherwise Landscape. The choice is never saved. A Viewer may still change it (`tests/e2e/11-accessibility.spec.ts:453-457`).
- The frame keeps its 360 px maximum height (`screenDetail.css:297-299`), and takes less in a low window while the card stays in view.
- A zone's label is "Zone 2 · Ticker: Menu". Where that does not fit, the playlist's name goes, then the team's name, so no name is cut and the zone's own stays (`zoneLabelParts`; CMS-257). Under 80 px wide only the number shows, "Main" for the main zone. The whole label stays in the document and in the tooltip.
- Zones have a faint fill and, since CMS-183, a picture of their playlist (4.14). A part of the screen that no zone covers is said in the frame's description and, as a warning with an icon in a polite status, under the frame: "Part of the screen has no zone and stays black." While an edge is typed the status waits as "Too small" does. Two zones that overlap are both tinted. A zone under 80 px wide shows "Main", "2", "3" or "4".
- Under the frame a line gives the selected zone's edges, in the unit of the fields, and its pixel size, live during a drag, and says "Smallest size on {label}" at the least size ("Smallest size, 1 %" where no screen sets it), or names another zone that is at its least. It is not a live region: the announcer speaks on release.
- Each zone is drawn from the pixel rectangle a push gives it (`zoneSizes`, `lib/layouts.ts:331-346`), so it rounds as the player does.
- **From slice 1, the preview draws each zone whose edges read and leaves the others out.** Every zone keeps its index, so test ids and labels stay in step (`LayoutPreview.tsx:44-45`, `:85-86`). When no zone reads, the frame shows "No zone has edges that read yet." That replaces the band-height text at `:81`. In the preset, an unreadable band height does not blank the canvas, because the zones keep their last valid sizes (6.2, `withBand`).
- The frame stays a picture. Zones and handles inside it take no focus, and handles are `aria-hidden`. The sliders of the arrow keys lie over it, outside it (4.20).

### 4.3 Selection

- At most one zone is selected. Selection is page state and is never saved.
- For an editor, the main zone is selected when the page opens. A Viewer has no selection.
- A click or tap on a zone selects it. A mouse or pen press also selects it, and may start a move (4.4). Moving focus into a zone's fieldset selects that zone.
- The selected zone has a solid 2 px outline in the canvas ink `--tx-zone-ink` (`layouts.css:179`, `:202-206`) and shows its handles. The other zones keep the dashed outline (`:189`). The outline's style tells them apart, not colour alone.
- The selected zone's fieldset shows the word "Selected" after its legend, outside the legend. So the group's name stays "Main zone" or "Band" (`12-layouts-portal.spec.ts:174-176`).
- What is selected after an action:
  - after a Split, the new zone;
  - after a Remove, the first zone that took its space, otherwise the main zone;
  - after Make main zone, the moved zone (now first);
  - after Undo or Redo, the same index, clamped to the zone count.

### 4.4 Drag to move

- A move uses a **mouse or pen only**. It starts from a press on a zone that has room to move in some direction. Movement under 3 px is a click.
- In a full tiling, every side of every zone meets the border or a neighbour. Such a zone has no room. In the preset and after every Split, nothing moves. The cursor shows `move` when the zone has room and `grab` when it has none.
- The zone follows the pointer. Its edges snap (5.3). It is blocked at neighbours and at the border. It is never pushed and never drawn overlapping.
- A `pointercancel`, or a lost capture before release, puts the zone back where the drag began (6.4).
- On release, a polite live region says where the zone is, for example: "Zone 2: left 50 %, right 100 %, top 0 %, bottom 85 %."
- Text is not selected during a drag.
- **Swap** (CMS-184). A drag of a zone with no room swaps it with the zone it is released over: the two trade their edges, and each keeps its playlist, name and number, so the main zone stays the main zone in its new place. The set of boxes is unchanged, so a swap makes no overlap, gap or small zone that was not there.
  - While it is on, the zone dragged is dimmed in a thick dashed frame and the zone under the pointer is lit in a thick solid one, both over whatever the zone holds. The draft does not change before the release.
  - A zone with no room and under 24 px across is covered by its own handle while it is selected, so a press there resizes it. Drag the other zone onto it, or use the menu.
  - Where typing made two zones overlap, the point counts as the dragged zone's own while it is on it.
  - A release over the zone itself, over a gap or outside the frame does nothing, and so do a `pointercancel`, a lost capture and a read of the layout during the drag.
  - Messages about a playlist or a name stay with their zone; geometry messages are checked again, as after a Fill (4.17).
  - The same swap is in each zone's actions menu, "Swap with {zone}", one item for each other zone, also for a zone that has room to move. While an edge does not read the items are disabled with "Edges do not read".

### 4.5 Resize

- **Handles sit only on edges that are strictly inside the content area**, never at 0 or 10000 bp. A corner handle appears where both of its edges are inside. In the preset, the main zone has one handle (bottom), and so does the band (top).
- A corner has a 24 × 24 px hit box. An edge is grabbed along its whole length, 24 px across, clear of the corners shown; on a zone under 24 px across the edge that has room to move, the box lies outside the zone, so that a press on the zone moves it, and the mark stays on the edge; a neighbour under 24 px may lie under it, which a click selects. On a touch screen, where only handles drag, the box stays around the edge. Each has a 10 px mark in its middle. A press that moves nothing selects the zone under it. A box that would cross the content area's border is moved inside it. So the clipping frame and content box cut no handle (`screenDetail.css:327`, `:338`; `CanvasFrame.tsx:66-81`). `CanvasFrame` does not change.
- Handles sit in an overlay over the selected zone, not inside it, because a zone clips its content (`layouts.css:188`).
- **Small zones and strips:**
  - A zone under 48 px on screen across an axis shows at most one handle on that axis, on its top (or left) inner edge, and no corner handle; under 24 px it is the bottom (or right) one when the first has no room for its box, and a zone under 24 px both ways shows the corner of its two edges only.
  - A content area under 48 px across an axis, such as a long LED strip, gets no handle on that axis. The fields do that job (7.2).
- Where hit boxes overlap, a corner is on top of an edge, and an edge is on top of the body.
- **Edges that touch move together.** These edges move with the dragged one:
  - every zone edge on the same line whose span overlaps the dragged edge's span by more than 0 bp, gathered until nothing new joins;
  - any edge within the snap tolerance of the line at pointer-down. It moves onto the line, which closes a hairline gap left by typing.

  For an edge, spans that meet only at a point do not join, so a 2 × 2 grid can be made staggered. For a corner, an edge near the line (within the snap distance) that ends near the corner joins too, unless it would leave the border or a zone that stays, so both full lines move and no hole opens.
- Examples:
  - Dragging the band's top handle also moves the main zone's bottom.
  - In an L-shape (the main zone, a right panel, and a band under both), the band's top line carries three edges.
- A resize stops at a zone that is not on the line, at the border, and at the least size of every zone that moves (5.5).
- Mouse, pen and touch all drag handles. Handles carry `touch-action: none`, so a touch on a handle never scrolls the page.

### 4.6 Edge fields

- Each zone's fieldset (`apps/portal/src/features/layouts/LayoutZoneFields.tsx:43-67`) keeps its legend and its Playlist select. Under them come four Steppers: **Left (%)**, **Right (%)**, **Top (%)** and **Bottom (%)**. Their test ids are `layout-zone-{n}-left|right|top|bottom`.
- Edges are measured from the top left of the content area, 0 to 100.
- Values may have up to two decimals. One hundredth of a per cent is one basis point, so a typed value is saved exactly.
- Arrow Up and Down step 1 %; Page Up and Page Down step 10 % (`Stepper.tsx:50-53`). A value between whole per cents steps to the next whole one (`apps/portal/src/lib/stepper.ts:39-64`).
- The Steppers pass `inputMode="decimal"`, so a phone keyboard has a decimal point.
- Under the four fields, **one size line** is always visible, for example: "100 × 15 % · 1920 × 162 px on Landscape 1920 × 1080." Under it, each on a line of its own with a warning icon, come "Overlaps zone 2 · Opening hours." (on both zones, with the other zone's name) and "Too small on this shape.", when true, and then the button of the offer below. An editor's page keeps the room of all three, so nothing below moves. "Too small" waits until typing has paused for 700 ms or the field is left, and goes at once. This is the text form of the canvas marks, and a screen reader reaches it in the fieldset.
- The canvas follows each keystroke.
- A field changes only its own zone. It does not move touching edges: typing passes through values such as "8" on the way to "80".
- **The zones that touched a typed edge can then be moved with it** (CMS-259), by one button under the zone's size: "Move zones 2 and 3 with it".
  - It does what a drag of that edge from its old value to the typed one would do: the same joined edges (4.5) and the same limits (5.4, 5.5). It never snaps (4.13).
  - "Touched" means before the typing began, by the arrow keys' measure: on one line, or under half a pixel of the shape shown apart. Typing on in the same field, also in a later visit, goes on from there.
  - It is offered only when every edge lands exactly on the typed value. When a zone would go under its least size, or grow into one that stays, there are only the overlap and gap messages. There is none for an edge that was on the border, which has no handle either.
  - Like "Too small", it waits for a pause of 700 ms or for the field to be left, and goes at once.
  - It goes when it is used, with any other change of the zones, with Undo and Redo, after a save, and when another version is loaded. Of two edges typed one after the other only the later has an offer. While a save is on its way it is disabled.
- A field may hold text that does not read ("", "12.345"). The preview then leaves that zone out, and drags wait until every value reads; the hint under the frame says so.
- A field may make an overlap, or put Right left of Left. The size line and the canvas say so, and Save refuses it (4.17).
- The first keystroke in an edge field leaves the preset at once. The Band height field goes, and "Band" becomes "Zone 2". When focus leaves the field, the preset is worked out again (4.10).
- Under the Playlist select a polite status says when the chosen playlist has no items, because a push is then refused (`playlist_empty`). It shares its kept room with the band's hint. The zone name counts its characters ("26 of 40 characters.").

### 4.7 Fill

- From slice 3, the actions menu offers **Fill width** and **Fill height**.
- Fill width moves the left edge left and the right edge right, until each meets a neighbour or the border. Fill height does the same up and down.
- An item is disabled when it would change nothing, with the hint "No gap on either side" or "No gap above or below".
- There is no Fill space: Fill width then Fill height does the same.

### 4.8 The zone list, order and the main zone

- The Zones card lists the zones in position order, one fieldset each, as today (`LayoutEditor.tsx:423-441`).
- Order means one thing: **zone 0 is the main zone**. Its playlist sets the screen's status and the waiting and fault slates, and the whole canvas follows its publication (`player-protocol-v1.md:320-322`).
- The Zones card opens with what a zone is and, for an editor, that its actions menu splits it. The player-version note is last in the card, after a fact line that says: "The main zone speaks for the screen: the screen reports its status from it, and shows Waiting or a fault over the whole screen when it has nothing to play."
- **Make main zone** is in the actions of every zone but zone 0. It moves that zone to position 0, and the others keep their order.
- There is no drag to reorder.
- Zones are keyed by index (`LayoutEditor.tsx:426`). Index is also their only identity in the API and the database (`db/migrations/0011_stage_b_layouts.sql:46`). So every structural action (Split, Remove, Make main zone, Undo, Redo) clears all zone messages, and the selection moves with the zone.

### 4.9 Adding and removing zones

Each zone has an actions `IconButton` named "Actions for {zone label}", which opens a `Menu`. It is the first control of the zone's fieldset, drawn at the top right. A disabled item takes focus, so its hint is read; pressing it does nothing.

**Split into columns** and **Split into rows** halve the zone.
- The left or top half keeps the playlist. The new half goes last in the list with no playlist. Save then asks for one ("Choose a playlist.", `lib/layouts.ts:205`).
- The halves are exact: the first takes `floor(side / 2)` basis points, and the second takes the rest.
- At 4 zones, Split is disabled with the hint "Up to 4 zones". A `MenuItem` hint is short text at the end of the row (`apps/portal/src/ui/Menu.tsx:260-261`).
- When a half would be under the least size, Split is disabled with the hint "Too small on {label}". The label names the shape or screen that sets the limit (5.5).
- Focus moves to the new zone's Playlist select.

**Remove zone** is offered while there are more than 2 zones. It is a danger item after a separator, as the Menu pattern says (`design-system.md:163`).
- The removed zone's space goes to the zones that **exactly cover one of its sides**: their facing edges lie on that side's line, inside its span, and together they cover the span with no gap. The first such side is used, in the order left, top, right, bottom. All those zones grow across the removed area.
- With at most four zones, every full tiling is a guillotine tiling (a pinwheel needs five). So such a side always exists, and a full tiling stays full. For example:
  - removing the band of an L-shape grows the main zone and the right panel down;
  - removing a full-height main zone grows the two zones stacked beside it.
- If no side qualifies, the area becomes a gap, which shows black. Fill on a neighbour closes it.
- Removing the main zone makes the next zone the main zone, and the live region says so.
- There is no dialog. Undo, which ships in the same slice, brings the zone and its playlist back.

### 4.10 The preset

- The one preset is a main zone and a band along the bottom, 5 to 50 % (`lib/layouts.ts:29-44`). The create dialog makes it by default; its other starting shapes (`lib/startingShapes.ts`; CMS-173, CMS-202) are not presets, so the editor shows no Band height field for them. The one exception is two halves, one above the other: those zones are a band of 50 %, so the editor calls the bottom half "Band", and so does the create dialog, which takes the names of the zones from the same function (`zoneLabel`; CMS-257).
- **The preset is worked out from the zones.** This happens after a drag, at the end of a run of arrow keys (4.20), after a menu action, after the zones that touched a typed edge are moved with it (4.6), after Undo or Redo, and when focus leaves an edge field. `bandPercent` then becomes `String(bandPercentOf(boxes))`, or null when the zones are not the preset.
- It is never worked out while someone types in an edge field. The first edge keystroke sets `bandPercent` to null at once. So the Band height field never jumps in above the field being typed in.
- What follows:
  - A drag that snaps the band to a whole per cent keeps the Band height field.
  - Make main zone on the band ends the preset, because zone 1 is no longer the band.
  - A press that moves nothing changes nothing and records no step.
- The note "These zones were set outside this editor; their sizes are kept." (`LayoutEditor.tsx:403-409`) is no longer true, and it goes.
- SH-44 is narrowed once open question 1 is answered (8.6).

### 4.11 Keyboard map

| Keys | Where | Does |
|---|---|---|
| Tab, Shift+Tab | everywhere | Every control, in DOM order. On the canvas, one slider for each line between zones, and one for each way a zone with room can go (4.20). |
| Arrow keys; with Shift | the canvas, after a click on an edge or a zone, or on one of its sliders | Moves that edge or zone by 1 px of the shape shown; by 10 px (4.20) |
| Arrow Up, Arrow Down | an edge or band Stepper | ±1 % (`Stepper.tsx:50-51`) |
| Page Up, Page Down | the same | ±10 % (`Stepper.tsx:52-53`) |
| Enter, Space | Undo, Redo, a zone's actions button | Press |
| Arrows, Home, End, typeahead, Escape | a zone's actions menu | The existing menu pattern (`design-system.md:163`). Swap with another zone is here too. |
| Ctrl+Z, Cmd+Z | inside a text field or Stepper | The browser's own text undo for that field |
| Ctrl+Z or Cmd+Z; with Shift, or Ctrl+Y | outside a text field, with no menu or dialog open | Undo; Redo |

- One window key listener, while the editor is open, serves undo and redo only (`useUndoKeys`).
- A drag has no Escape cancel. One Undo reverts a drag.

### 4.12 Undo and redo

- Two `IconButton`s, **Undo** and **Redo**, sit in the Preview card's header (`CardHeader` `actions`, `apps/portal/src/ui/Card.tsx:27`). `Undo2` exists (`apps/portal/src/ui/icons.ts:55`); slice 1 adds `Redo2`.
- When there is no step to take, or a save is pending, they are soft-disabled with `aria-disabled` (`apps/portal/src/ui/IconButton.tsx:37-44`). So focus stays on a button even when it runs out of steps.
- History holds the zones and the band text only. The name and the description are never part of a step.
- One step is one of these:
  - one drag, recorded on release, and only if the boxes changed;
  - one run of arrow keys on the canvas: a held key, or presses close together, whichever way they go (4.20);
  - one visit to one field: every change in it until focus leaves. A press of a Stepper button that takes no focus (Safari) is a step of its own;
  - one action: Split, Remove, Make main zone, Fill, Swap (from the menu or by a drag), moving the zones that touched a typed edge (4.6; the typing before it is a step of its own), or a playlist choice.
- History keeps at most 100 steps, in memory only (no web storage, `eslint.config.js:59`, `:89`).
- **History belongs to the stored version.**
  - It is kept across the person's own save (`onSaved`, `LayoutEditor.tsx:130`).
  - It is emptied when a re-read or "Load the current version" brings in another version, that is, when `saved.updatedAt` changes for another reason. "Load the current version" empties it when the read has answered and the draft is dropped, also when the page already holds that version: the steps lead back to the draft that is given up. A read that fails, or a reload called off by typing, keeps the draft and its steps.
  - A re-read that finds the same version keeps it. `laterOf` returns a new object when `updatedAt` is equal (`apps/portal/src/hooks/useReread.ts:42-44`), so history is keyed on `updatedAt`, not on object identity.
- An Undo after a save makes the draft dirty. The next save names the version saved last (`apps/portal/src/hooks/useDraftSave.ts:365-378`), so `expectedUpdatedAt` still refuses a stale write.
- Undo and Redo do nothing while a drag is active, and neither does Save or any other edit: the drag writes the zones from its press.
- Each is announced, for example "Undone: band resized."
- A typed edge, a drag, Undo or Redo that ends or restores the band preset says so ("The band is now zone 2."), and so is a zone name that is full.
- A Viewer does not get them; they are not rendered.

### 4.13 Zoom and snapping

- **No zoom.** Pixel sizes are in the frame's description (`LayoutPreview.tsx:78-80`), under the frame, in each size line and in the warnings. SH-36 still records it.
- **Snapping** applies to pointer drags only, not to the arrow keys:
  - The tolerance on each axis is the smaller of 8 screen px and 2 % of that side (200 bp).
  - The targets are 0, 10000, and other zones' edges on that axis that are not moving with the line.
  - With no target in range, the line rounds to whole per cent (100 bp).
  - Typed values never snap.

### 4.14 Live preview

The canvas redraws from the draft on every edit.

Since CMS-183 a zone also shows the first thumbnail of its playlist, for editors and Viewers, from the playlists the page has already read (`previewMediaIds`, and its fit in `previewFit`), so there is no new read. There is still no playback and no 1:1 zoom (SH-36). Since CMS-256 the screen page draws an assigned layout the same way, on that screen's shape and with its Default fit: one component, `LayoutZone`, draws a zone in both, and the editor adds its marks and the pointer to it.

- **One picture, not the mosaic.** On real screenshots the seams of a mosaic looked like the edges of zones, and a thin band showed strips behind its label. One picture is also one or two media requests per zone instead of up to eight.
- **Fitted as the screen fits it (CMS-258).** The picture is whole with bars (Contain) or fills the zone with its edges cut (Cover), by the player's own rule: the item's fit, else the Default fit of the screen chosen in "Preview on", else Contain for a general shape, which is what a new screen starts with (`shownFit` in `lib/playlistPreview.ts`, which the playlist preview uses too). The bars are the panel's own dark. Before this it always filled the zone, while a new screen showed bars.
- What still differs from a screen: it is the playlist's first picture and stands still, whatever plays before it or after it; an app, a map or a web page is not drawn; and it is a small thumbnail, or the first frame of a video.
- It is decoration (`aria-hidden`): the frame's description is unchanged.
- It lies 3 px inside the zone, so the outline keeps the panel under it. The label and the short form have a backing in the panel's colour, or `Canvas` in a contrast theme.
- In a zone that is too small it is drawn at 40 %, so the hatch shows through. In zones that overlap it is hidden, because the upper picture would veil the label and the edge of the zone underneath.
- It takes no pointer events, and a drag neither remounts it nor asks for it again.
- A zone too thin for its label, a zone with no playlist, and a playlist with no media (empty, or only apps, maps or web pages) or that is not in the list show the plain outline. A thumbnail that does not load leaves the zone's own tint.

### 4.15 Checks for each screen

- The warning for the chosen shape stays (`LayoutPreview.tsx:108-119`). It is a polite live Banner in text, so a screen reader hears it. As built in slice 4, it moved from under the frame to the end of the Zones card, for the reason below: the preview now opens on a screen that uses the layout, so it can come and go while a Stepper is pressed.
- On the canvas, a zone under 16 px on the chosen shape gets a hatch. That is a visual extra only: a zone label is hidden in a zone under 15 px tall (`layouts.css:195-200`). The text is in the zone's size line (4.6).
- Slice 4 adds a warning Banner that names every screen that uses this layout and has a zone under 16 px. For example: "On Lobby · 192 × 96, the band is 192 × 5 px." The 16 px sentence follows, as today.
- It uses the displays already loaded, so there is no new read.
- As built, both warnings sit under every control of the Zones card, the chosen shape's first, so their coming and going moves no control above them, as the Band height field's does under the zones.
- A zone that becomes too small while an edge or the band height is typed is named after a 700 ms pause, or when the field is left.
- Saving is not blocked. That keeps the default of client question 12: a thin band blocks that screen only (`stage-b.md:2850`).

### 4.16 Viewer and read-only

- Read-only means no `content.write`, **or** a licence that is not active. As built, it was decided when the page opened; since 2026-12-24 a page that opened read-only becomes editable once it may be (`stage-c.md` section 7.3).
- When read-only:
  - every Stepper and select is disabled, so the Viewer walk skips them (`tests/e2e/support/viewer-walk.ts:116`);
  - there are no actions menus, no Undo or Redo, no selection, no handles and no pointer editing (none of them are rendered);
  - the canvas is the picture it is today;
  - a zone without a name shows no Zone name field;
  - the note "You can view this layout. Editors make changes." stays (`LayoutEditor.tsx:273`).
- **The Viewer walk is taught the new verbs.** Slice 1 adds "Split", "Undo", "Redo" and "Make" to `CONTROL_WORDS`, slice 3 adds "Fill", and CMS-184 adds "Swap" (`packages/domain/src/viewer-wording.ts:66`). "Remove" is already an instruction word (`:46`). The list is checked against control names only, so sentences are not affected. Then an enabled control with one of these names, shown to a Viewer, fails the e2e Viewer walk.
- Before each addition, search for enabled controls a Viewer sees whose names start with the word. The only "Undo" label in portal source today is in the styleguide (`apps/portal/src/features/styleguide/ActionSections.tsx:569`). The list's own test pins its contents (`scripts/lib/viewer-wording.test.ts:81`) and is updated too.
- The one sentence that tells an editor to drag is a `Guided` entry with no Viewer text (`lib/guidance.ts:13-34`).

### 4.17 Save, leave and stale

- These stay as they are:
  - Save in the header (`LayoutEditor.tsx:227-235`);
  - the leave guard (`guard: 'unsaved'`);
  - `WriteErrorNotice` with "Load the current version" on a 409 `stale` (`LayoutEditor.tsx:274-279`).
- Save first runs the checks of 5.7. Messages show under their fields and in the summary. The summary's links focus `layout-zone-{n}-left|right|top|bottom`.
- Server refusals go to fields (today they all go to the form line, `lib/layouts.ts:222-253`):
  - `zones.N.x` goes to Left, `zones.N.y` to Top, `zones.N.width` to Right, and `zones.N.height` to Bottom;
  - `zones.N` (an overlap) goes to Left. The page's own check, which runs first, puts an overlap at the later zone's edge that has least to move, among the edges that can clear the earlier zone;
  - `zones.N.playlistId` goes to the Playlist select, as today.
- **After a geometry edit** (a field, the offer of 4.6, a drag, Fill or Swap), the geometry checks run again. Every geometry message that is no longer true is dropped. An overlap's message stays at the field where it was shown while the zones overlap, whichever edge is then nearest.
  - Example: Save says zone 3 overlaps zone 2. The editor moves zone 2's Right edge so the two zones only touch. Zone 3's message and its summary line go.
- A save that fails scrolls its notice into view below the page header, and the focus stays on Save. When the session ends with unsaved work, the sign-in screen says that it is lost; keeping the draft across a sign-in is not built, because page data would then outlive the session.
- Structural edits and Undo or Redo clear all zone messages (4.8). Playlist messages behave as today.
- A drag never saves. One Save is one PUT and one audit row, unless media or apps were chosen for a zone: it then makes their playlists first (4.19).

### 4.18 The screens that use the layout

The Details card names up to three screens that use the layout, as links, with their push state when they are not up to date, then counts the rest with a link to Screens. With none, it says "Not assigned". The delete dialog says first which screens have the layout, and then not that it is removed for good. All of it comes from reads the page or the shell already makes.

Under those facts is "Push this layout" (CMS-255 as two buttons, CMS-268 as one), the playlist editor's button in the same component (`features/shared/AssignAndPush.tsx`, its save in `useAssignToScreens.ts`), with its words and its order of steps; the row menu of the list has it too (`features/shared/AssignToScreens.tsx`). It acts on the stored layout, so Undo does not take an assignment back, and it is held while the draft is unsaved. The reason, and that no screen has the layout or that the push state of its screens could not be read, stands under the button in room that is always kept for the longest one, so neither the first edit nor the push state moves anything below it as it comes. After an assignment the page counts the screens assigned and reads the screens again: the names, the zone warnings and an unchosen "Preview on" follow. Of the layout it takes only how many screens and schedules use it, so a version someone else saved meanwhile does not empty Undo; Save then refuses it as stale, as always. The picker stands outside the page's form, where Enter on a screen would save the layout.

### 4.19 Media or apps for a zone (CMS-198)

A zone's **Choose media or apps** button, under its Playlist select, opens a dialog with the playlist editor's own library (`LibraryCard`, `useLibrary`): the same search, filters, counts, limits, item lengths and switches. Each press adds one file or app, in the order they play; the foot counts them and names the last, which "Remove last" takes back; "Use in the main zone" closes the dialog. The zone then shows the new playlist's name with "New. Saving the layout makes this playlist.", and the preview, the notices about web pages, maps and videos, and Undo treat it as any other choice of a playlist. The layout's **Save** makes the playlist and then saves the layout.

A zone still holds one playlist, so the database, the API, the manifest and the player are as they were. What was decided, and why:

- **The playlist is made with the layout's Save, not at the choice.** Until Save nothing is sent, so leaving the page, Undo and "Load the current version" leave no playlist behind that nobody asked for. Both forms were drafted and compared. Made at the choice, the code is a little shorter and every request stands alone, but each abandoned or repeated choice leaves a playlist, and a file in it cannot be deleted until someone finds that playlist (`media_in_use`).
- **The price: a Save with new content is more than one request.** The layout is read, then for each zone with new content a playlist is created (POST), read (GET) and named and filled (PUT), and last comes the layout's own PUT. It is not one transaction: a playlist can exist while the layout was not saved. The zone then holds that playlist and the next Save sends only the layout. Each request writes its own audit row (`playlist.create`, `playlist.update`, `layout.update`). A Save with no new content is one PUT, as before.
- **A layout someone else saved meanwhile** is refused as before, and the read at the start sees it before any playlist is made. A save by someone else in the moment between that read and the layout's own PUT is still refused, and the playlists made stay.
- **A lost answer never makes a second playlist without a word.** Until it is filled, a playlist is called "Unfinished, from a layout (…)", with a mark of the page's own, so the next Save finds one whose POST was not answered. One whose PUT was not answered is known by its exact content. Until then the selects leave it out while the zone's own entry stands for it, and they never offer an unfinished one. A playlist that somebody else changed is left alone, and the page says so.
- **What can be left behind:** an empty playlist called "Unfinished, from a layout (…)", when a Save stops between the two requests and the person then gives up, or when an unanswered POST arrives later than the next Save looks for it. The name says what it is, and it can be deleted.
- **No stored playlist is ever changed.** Choosing for a zone that has a playlist gives the zone another one; the old one stays as it is for the screens, layouts and schedules that use it. Until Save the dialog opens again with what was chosen, and "Use" without a change changes nothing; after it, "Open playlist" leads to the playlist, and the dialog starts a new one.
- **The name** says the content first and then the layout: "sunrise.jpg and 2 more · Foyer", cut to the limit of a name, with " (2)" when a playlist has that name. A select cuts the end of a long name, so what tells two apart comes first. The zone is left out, because its label changes ("Make main zone").
- **Several items, no order or lengths.** One item only would make every zone of two pictures a trip to the playlist editor. Order by hand, lengths, transitions and random order stay there, one press away once the layout is saved.
- **A refusal of the content** (a file deleted since it was chosen, web pages switched off) shows at each zone that holds it, names the item, and keeps the choice.
- **One fit for all of it (CMS-258):** "Screen default", "Contain" or "Cover", the playlist editor's own words, over the library. It is given to every image, video and document when they are used, and the preview shows it at once. Apps, web pages and maps have no fit. A document has no "Screen default" either, so it is then whole, as when it is added to a playlist, and the hint says so. A fit for one item alone stays in the playlist editor.
- **The dialog keeps one height** and waits for the tags before showing files, so a file stays under the pointer as apps, web pages and Wayfinding apps arrive (CMS-308). Under "All", web pages wait for the apps, and Wayfinding apps for both, so a late list only adds cards at the end (CMS-317).
- A Viewer gets no button and no dialog. While a save is on its way the button does nothing.

The rules are in `lib/layoutFill.ts` and `useZoneFill.ts`, the markup in `LayoutZoneFill.tsx`.

### 4.20 The arrow keys on the canvas

Built with CMS-201, for an exact step that a drag cannot make and a per cent field cannot name.

**What they move.** The edge or zone aimed at, and only that. A thick bar on the edge, or a thick frame round the zone, shows it.

- A click on an edge or a corner aims at it: a corner is two edges, one for each axis.
- A click on a zone with room to move aims at the zone. In a full tiling no zone can move, so it aims at the zone's inner edges, on each axis the one nearer to the click.
- With the keyboard alone, Tab reaches a slider for each line between zones, once however many zones share it, and one for each axis a zone has room on. Focus on a slider aims at it and selects its zone. The sliders keep their order while the focus goes from one to the next, so Tab skips no line, and Shift+Tab goes back over the same ones.
- The aim goes when the focus leaves the canvas or a new press begins. So it does when Undo, Redo or a new read of the layout takes the zone away or puts the edge on the border, where no click could aim at it. A window that loses the focus gives it back with the same aim.

**How far.** One pixel of the content area of the shape in "Preview on"; ten with Shift. The limits are those of a drag (5.4, 5.5): joined edges move together, nothing overlaps, and a line stops at the border and at the least size. Nothing snaps. The new line is worked out from its pixel, never added up, so presses do not drift, and a press there and one back leave the layout as it was, unless a limit was in the way (`nudged`). Where a pixel is less than 1 bp a press moves 1 bp.

**When they are the browser's.** With nothing aimed at, with Alt, Ctrl or Command, and everywhere else on the page: they scroll, move in menus and work in number fields as before. While there is an aim all four are taken, also at a limit or on an axis with nothing to move, so that the page does not jump in the middle of a run. There is no window listener. Nothing is aimed at for a Viewer, while a save is on its way, or while an edge does not read.

**One run is one Undo step.** A held key, or presses close together on either axis, make one step. A run ends 700 ms after a key comes up (2 s after one goes down, for a key-up that never comes), when the focus leaves, at a new press or at another aim. At its end, and not before, the preset is worked out again (4.10), so the Band height field does not come and go under a held key. The notices that wait for typing to stop wait for a run too. A run that ends where it began leaves no step, as a drag does; the steps to redo are gone all the same.

**What is said.** A slider says its own value: at once for a separate press, and once at the key's release while it is held. The live region speaks at the end of a run, and only what no slider said: the zone's edges after a click, news of the band, and "The edge cannot go further." after a press at a limit. An arrow across an edge says nothing.

**Why sliders, and what was not done.**

- `role="separator"` is the pattern for a splitter, but NVDA does not switch to its focus mode for one, so its arrow keys would not reach the page. A slider's do.
- Nothing inside `role="img"` can take focus, because its parts do not reach assistive technology; and `role="application"` would take every key of a screen reader. So the sliders lie over the picture, in an `overlay` of `CanvasFrame`.
- A native `<input type="range">` also takes Home, End and the Page keys, and has one step for all of them.
- A listener on the window would have to guess when an arrow is meant for the page.
- A click in a full tiling could do nothing, since no zone can move; it would look broken in the layout most people have.
## 5. Geometry rules

### 5.1 Units

- The draft holds each edge as typed text. Everything else works in whole basis points (bp) of the content area. 10000 bp is the whole width or height (`LAYOUT_UNITS`, `layout.ts:16-17`), and 1 % is 100 bp.
- `unitsFromPercentText` reads the text with `parseStepperValue` (`lib/stepper.ts:17-22`). It accepts 0 to 100 with at most two decimals and returns a whole number of bp, or null.
- `percentText(bp)` is `String(bp / 100)`: 8500 gives "85", 3333 gives "33.33" and 50 gives "0.5". A test checks the round trip for every value from 0 to 10000.
- A box is `x = left`, `y = top`, `width = right − left`, `height = bottom − top`. It needs `right > left` and `bottom > top`. The contract's bounds then hold.

### 5.2 Canvas pixels to basis points

- At every pointer event, measure the content box with `getBoundingClientRect` on `layout-preview-content` (`CanvasFrame.tsx:72`). Call its size W by H CSS px.
- The offset is where the pointer is on the content box, as a part of W and H, less where it was at the press. So the edge stays under the pointer when the page scrolls, or the preview takes another size or shape, during a drag. The 3 px threshold counts only the pointer's own movement on the screen.
- While the box keeps its size, a pointer offset of dx by dy px is `Math.round(dx × 10000 / W)` by `Math.round(dy × 10000 / H)` bp. The two axes are separate, as `zoneRect` scales them (`packages/domain/src/geometry.ts:68-74`).
- Every move is computed from the boxes at pointer-down plus the whole offset. It is never added up step by step. So rounding does not drift, and a fast drag cannot jump over a neighbour.
- Only whole numbers reach the draft.

### 5.3 Snapping (drags only, not the arrow keys)

**A resize moves one line** (or two, for a corner):
1. The line's new position is its start plus the offset.
2. If a target (4.13) is within the tolerance, the line goes to the nearest target.
3. Otherwise it rounds to the nearest 100 bp.
4. Then it is clamped (5.4).

**A move uses one offset per axis for both edges**, so a move never changes width or height:
- On x, take the nearest target within the tolerance for the left edge and for the right edge. Use whichever needs the smaller correction.
- With no target in range, round the left edge to 100 bp, and move the right edge by the same amount.
- Do the same on y, with the top edge in place of the left.
- Example: a 3333 bp wide zone moved with no target in range ends with its left edge on a whole per cent and is still 3333 bp wide.

### 5.4 Clamping and overlap: block

- **Room.** For an edge moving outward, the room is the distance to the nearest obstacle. An obstacle is either the border, or the facing edge of another zone whose span on the other axis overlaps this zone's span (strictly, as `rectsOverlap`, `canvas.ts:46-52`).
- A zone that already overlaps the moving zone when the drag starts is not an obstacle. So a zone that typing made overlap can be dragged clear.
- **Move.** Clamp in both orders:
  - x first, then y within the room at the new x span;
  - y first, then x within the room at the new y span.

  Keep the result nearer the snapped target (the smaller |Δx| + |Δy|). A zone then slides along a neighbour instead of stopping dead.
- **Resize.** The dragged edge and every joined edge (4.5) move as one line by one offset. The offset is clamped so that:
  - the line stays inside 0 to 10000;
  - every zone on the line keeps its least size;
  - no zone on the line grows into a zone that is not on it.

  A corner moves two lines and is clamped in both orders, like a move.
- Touching is allowed. A zone that stops at a neighbour shares its edge exactly, and `zoneRect` keeps a shared edge shared in pixels (`geometry.ts:61-67`).
- **Push is cut:** it would change zones the person did not touch.
- **Showing an invalid state is cut for drags:** a gesture never puts a refused layout in the draft. Typing still can; it is shown, then refused at Save.

### 5.5 Least size

- The areas that count are the chosen shape's content area, plus the content area of every screen whose `assignedLayout.id` is this layout.
- On each axis, the floor is the largest, over those areas, of `max(100, ceil(16 × 10000 / side))` bp. Examples:
  - On 1920 × 1080 alone, that is 100 bp wide and 149 bp tall (1 % and 1.49 %).
  - A 192 × 96 LED needs 834 bp and 1667 bp.
  - A layout on Landscape with an assigned 1366 × 768 screen needs 118 bp and 209 bp.
- The floor applies to drags, Fill and Split. Split's disabled hint names the area that sets the floor.
- A stored zone that is already smaller may grow, but a drag does not shrink it further: its floor is the smaller of the rule and its current size.
- Typed values are not clamped. The contract's least size is 1 bp (`layout.ts:20`).

### 5.6 The 16 px rule

- `zoneRect` rounds edges, not sizes (`geometry.ts:68-74`). `Math.round` is monotone, and adding a whole number commutes with it. So whenever s ≥ 16, `round(a + s) ≥ round(a + 16) = round(a) + 16`. A side of 16 px or more before rounding stays 16 px or more after it. That is why 5.5 uses 16, not 17.
- The editor shows the rule; it does not enforce it at Save:
  - for the chosen shape: the existing Banner, the hatch and the size line;
  - for screens that use the layout: the slice 4 Banner.
- Both use `zoneSizes` (`lib/layouts.ts:331-346`). It rounds with the planner's own `zoneRect` and `effectiveContentRect`, as a push does (`packages/domain/src/layout.ts:69-84`).

### 5.7 Checks before Save

1. Each edge's text reads. If not, at that edge: "Enter a number from 0 to 100, with at most two decimals."
2. Right comes after Left. If not, at Right: "The right edge must be to the right of the left edge." The same check applies to Bottom and Top.
3. While the layout is the preset, the band height is a whole number from 5 to 50 (today's message, `lib/layouts.ts:188`). This message is set only while `bandPercent` is not null, so its summary link never points at a field that is not shown (`:297-302`).
4. Each zone has a playlist (today's check).
5. When 1 to 4 pass, build the input and run `LayoutInputSchema.safeParse` on it.
   - The schema is exported (`packages/contracts/src/index.ts:8`), and the portal may import it (`eslint.config.js:1648`).
   - Its issue paths go through the same router as the API's (4.17), so the contract is not copied by hand.
   - The words are chosen by path. `zones.N` gives "Overlaps {label}.", with the label of the zone `overlapsOf` names (6.2).
   - Any path with no field goes to the form line.

The API stays the authority.

## 6. Code plan

### 6.1 Files

| File | New or changed | Slice | What it does |
|---|---|---|---|
| `apps/portal/src/lib/layoutGeometry.ts` | new | 1, 2, 3 | Pure box arithmetic in bp. Slice 1: text, `boxOfEdges`, `leastSize`, `splitBox`, `mergeTargets`, `merged`, `overlapsOf`. Slice 2: `unitsFromPixels`, `snapTolerance`, `canMove`, `handlesOf`, `joinedEdges`, `dragged`. Slice 3: `fillBox`. It imports `@tinnox/contracts` only. |
| `apps/portal/src/lib/layoutHistory.ts` | new | 1 | A pure undo history with grouping and labels |
| `apps/portal/src/lib/layouts.ts` | changed | 1, 4 | Edges as text; draft actions; the preset worked out from the zones; the new dirty rule; checks, path routing, re-checks, summary targets; size lines and announcements; the frame's description names overlaps (1). Screen warnings and the default shape (4). |
| `apps/portal/src/features/layouts/useZoneDrag.ts` | new | 2 | Pointer handlers for one zone or handle: capture, the 3 px threshold, the offset in bp, commit or restore. Refs only, no effect. It exports the pure `settleDrag`. |
| `apps/portal/src/features/layouts/useZoneNudge.ts` | new | CMS-201 | The arrow keys on the canvas: the aim, a run of presses, and the sliders a keyboard reaches (4.20). `useLayoutEdits` uses it, and the model has it as `keys`. |
| `apps/portal/src/features/layouts/LayoutPreview.tsx` | changed | 1, 2, 4 | It takes the shape, its options and the per-zone boxes as props, draws the zones that read, and gets a neutral empty text (1). In edit mode: selection, the drag hook, the handle overlay, the hatch and overlap marks, the hint (2). Default shape and screen warnings (4). The SH-36 comment stays word for word. |
| `apps/portal/src/features/layouts/LayoutZone.tsx`, `layoutZone.css` | new | CMS-256 | Split from `LayoutPreview.tsx` and `layouts.css`: one zone as it is drawn, with no mark of the editor. The screen page's preview draws it too. |
| `apps/portal/src/features/layouts/LayoutZoneFields.tsx` | changed | 1, 2 | Four edge Steppers, the size line and the actions `Menu` (1). "Selected" and selection on focus (2). |
| `apps/portal/src/features/layouts/LayoutEditor.tsx` | changed | 1, 2 | The shape state and displays read lifted from the preview; `editLayout`; history; Undo and Redo; the announcer; the main-zone fact line; the custom note removed; doc comment updated (1). Selection (2). |
| `apps/portal/src/features/layouts/useLayoutEdits.ts` | new | CMS-161 | Split from `LayoutEditor.tsx`: every change of the draft with its history, messages, selection, focus and announcement. It uses `useZoneDrag`. |
| `apps/portal/src/features/layouts/useLayoutShape.ts` | new | CMS-161 | Split from `LayoutEditor.tsx`: the displays read, the chosen shape and the least zone size |
| `apps/portal/src/features/layouts/LayoutZoneActions.tsx`, `LayoutZoneNotices.tsx`, `LayoutSizeWarnings.tsx` | new | CMS-161 | Split from `LayoutEditor.tsx`: a zone's menu; what the chosen playlists mean together; the zones under 16 px |
| `apps/portal/src/features/layouts/StepperField.tsx` | new | CMS-161 | One per cent field: its Stepper, and when a visit to it ends |
| `apps/portal/src/features/layouts/useLayoutEditor.ts` | new | CMS-187 | Split from `LayoutEditor.tsx`: what the editor does, with none of its look. The draft and its save, the reread, the sizes and warnings, Undo and its keys, focus. It uses `useLayoutEdits`, `useLayoutShape` and `useUndoKeys`. |
| `apps/portal/src/lib/layoutFill.ts` | new | CMS-198 | What was chosen for a zone and is not a playlist yet: its name, how it is listed, and the requests that make it (4.19) |
| `apps/portal/src/features/layouts/useZoneFill.ts`, `LayoutZoneFill.tsx` | new | CMS-198 | The dialog that chooses media and apps for a zone: what it does, and how it looks |
| `apps/portal/src/features/layouts/useEdgeText.ts` | new | CMS-187 | Split from `LayoutZoneFields.tsx`: the text of one edge field, in per cent or pixels |
| `apps/portal/src/features/layouts/layouts.css` | changed | 1, 2 | The edge-field grid (1). The selected outline, handle overlay, hatch, `touch-action` on handles, `user-select` during a drag (2). Existing tokens only; geometry through `cssVars`. |
| `apps/portal/src/ui/Stepper.tsx` | changed | 1 | Honour a passed `inputMode` (`:83`). One line. |
| `apps/portal/src/ui/icons.ts` | changed | 1, 3 | Split, main and remove icons from lucide, and `Redo2` (1); a fill icon (3) |
| `apps/portal/src/lib/guidance.ts` | changed | 1, 2 | `LAYOUTS_EMPTY` reworded (1). `LAYOUT_CANVAS_HINT: Guided`, with an action for editors and nothing for others (2). |
| `packages/domain/src/viewer-wording.ts`, `scripts/lib/viewer-wording.test.ts` | changed | 1, 3 | New `CONTROL_WORDS` entries (4.16) |
| `apps/portal/src/draftSaves.test-support.tsx` | changed | 1 | `shownElsewhere` in `DraftSaveCase`; the second layout row (8.3) |
| `apps/portal/src/draftSaves.test.tsx` | changed | 1, 2 | `row.shownElsewhere ?? THEIRS` at `:713` and `:744` (1). Pointer surfaces found by computed `touch-action`; the header (`:1-25`) and the `:829` message updated (2). |
| `apps/portal/src/lib/layoutGeometry.test.ts`, `layoutGeometry.property.test.ts`, `layoutHistory.test.ts`, `layouts.test.ts`, `guidance.test.ts` | new or changed | 1-4 | Unit tests (8.1) |
| `apps/portal/src/features/layouts/useZoneDrag.test.ts` | new | 2 | `settleDrag` |
| `apps/portal/src/features/layouts/LayoutEditorGeometry.test.tsx`, `LayoutCanvas.test.tsx` | new | 1-4 | Component tests (8.2) |
| `tests/e2e/12-layouts-portal.spec.ts`, `tests/test-counts.json` | changed | 1, 2 | One e2e test each; exact counts; Vitest floors raised in every slice |
| `docs/shortcuts.json`, `docs/portal-v2/stage-b.md`, `docs/portal-v2/design-system.md`, `docs/portal-v2/README.md`, `apps/portal/src/ui/README.md`, `tests/README.md` | changed | 1, 2 | Registers and documents (8.6) |

**The look and the logic (CMS-187).** A new design replaces the `.tsx` files above, `layouts.css` and `layoutZone.css`. It keeps the `use*.ts` hooks beside them and `lib/layouts.ts`, `lib/layoutGeometry.ts`, `lib/layoutHistory.ts` and `lib/layoutFill.ts`.

- `LayoutEditor.tsx` calls `useLayoutEditor`, whose `LayoutEditorModel` lists what a screen shows and what it may call. The model holds no class name, no component and no arrangement of the page.
- The page keeps its own notices: `onSaved` and `onSaveFailed` tell it when.
- Focus finds a control by its test id, so a new design keeps the ones the hook's comment lists. It puts `formRef` on the form and `summaryRef` on the error summary.
- A new canvas gives each zone `pointer.zone(index)`, as a direct child of the box the zones are measured in, and each handle `pointer.handle(index, handle)`. `handleHitBoxes` says which handles there are and where, from the size of that box, which the canvas measures itself (`useContentSize` in `LayoutPreview.tsx`).
- Round the zones, the new canvas has one element that can take focus and is no tab stop, with the handlers of `keys.canvas`. Inside it, and outside any `role="img"`, it draws one slider for each of `keys.grips`, with its `onFocus` and with `gripId` as `data-grip`.
- A new number field tells `changeEdge` and `changeBand` whether a change is `settled`, and calls `leaveField` when focus leaves it (`StepperField.tsx`), since one visit is one Undo step.
- Lint holds the import side: the hooks and `lib/layout*.ts` import nothing from `ui/`, no component and no stylesheet (`eslint.config.js`).

No new npm dependency is added. Pointer events, pointer capture and `getBoundingClientRect` are enough.

### 6.2 Pure functions

`lib/layoutGeometry.ts`:

```ts
import { LAYOUT_UNITS, rectsOverlap, type LayoutBox, type Rect } from '@tinnox/contracts';

export type Side = 'left' | 'top' | 'right' | 'bottom';
export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
/** In bp, on each axis. */
export interface PerAxis { readonly x: number; readonly y: number }
/** One area a floor comes from, for the Split hint. */
export interface NamedArea { readonly label: string; readonly area: Rect }

export const MIN_SIDE = 100; // 1 %
export const GRID = 100;     // drags round to whole per cent

// slice 1
export function percentText(units: number): string;                    // 3333 -> "33.33"
export function unitsFromPercentText(text: string): number | null;      // "33.33" -> 3333
export function boxOfEdges(left: number, top: number, right: number, bottom: number): LayoutBox | null; // null when right <= left or bottom <= top
/** Section 5.5: the floor on each axis, and the area that sets it on each. */
export function leastSize(areas: readonly NamedArea[]): { readonly min: PerAxis; readonly by: { readonly x: string; readonly y: string } };
export function splitBox(box: LayoutBox, into: 'columns' | 'rows', min: PerAxis): readonly [LayoutBox, LayoutBox] | null;
/** The first side (left, top, right, bottom) of zone `index` that other zones exactly cover, and those zones. */
export function mergeTargets(boxes: readonly LayoutBox[], index: number): { readonly side: Side; readonly zones: readonly number[] } | null;
/** The boxes after removing zone `index`: the targets grown across it, or a gap. */
export function merged(boxes: readonly LayoutBox[], index: number): readonly LayoutBox[];
/** For each zone that overlaps an earlier one, the first such zone (as checkLayoutZones reports). */
export function overlapsOf(boxes: readonly (LayoutBox | null)[]): ReadonlyMap<number, number>;

// slice 2
export function unitsFromPixels(px: number, sidePx: number): number;
/** min(8 px, 200 bp) on each axis, for a content box of this size in CSS px. */
export function snapTolerance(content: { readonly width: number; readonly height: number }): PerAxis;
/** True when the zone has room on at least one side (5.4). */
export function canMove(boxes: readonly LayoutBox[], index: number): boolean;
/** The handles drawn on zone `index`: inner edges only, the 48 px rule of 4.5. */
export function handlesOf(boxes: readonly LayoutBox[], index: number, content: { readonly width: number; readonly height: number }): readonly Handle[];
/** Edges on the line of that side whose spans overlap it by more than 0 bp, or lie within `tolerance` of it; gathered until nothing joins. */
export function joinedEdges(boxes: readonly LayoutBox[], index: number, side: Side, tolerance: PerAxis): readonly { readonly index: number; readonly side: Side }[];
/** All boxes after a drag of (dx, dy) bp from `start`: snapped, joined, then blocked (5.3, 5.4). */
export function dragged(start: readonly LayoutBox[], index: number, handle: Handle, dx: number, dy: number,
  options: { readonly tolerance: PerAxis; readonly min: PerAxis }): readonly LayoutBox[];

// slice 3
/** Null when nothing would change. */
export function fillBox(boxes: readonly LayoutBox[], index: number, axis: 'x' | 'y'): LayoutBox | null;
```

`lib/layoutHistory.ts` (slice 1):

```ts
export interface Step<D> { readonly before: D; readonly label: string }
export interface History<D> { readonly past: readonly Step<D>[]; readonly future: readonly Step<D>[]; readonly open: string | null }
export const EMPTY_HISTORY: History<never>;
/**
 * Always drops the future. Pushes `before` unless `group` is non-null and equals the open
 * group (one step per field visit). Keeps at most `limit` steps (default 100).
 */
export function recorded<D>(history: History<D>, before: D, label: string, group: string | null, limit?: number): History<D>;
/** The same history with `open: null`. */
export function closed<D>(history: History<D>): History<D>;
/** Both return a history with `open: null`, so the next keystroke starts a new step. */
export function undone<D>(history: History<D>, current: D): { readonly history: History<D>; readonly value: D; readonly label: string } | null;
export function redone<D>(history: History<D>, current: D): { readonly history: History<D>; readonly value: D; readonly label: string } | null;
```

`useZoneDrag.ts` exports one pure function, which is tested on its own:

```ts
/** What ends a drag does: release commits, a cancel or a capture lost before release restores, anything after the end is ignored. */
export function settleDrag(active: boolean, event: 'up' | 'cancel' | 'lost'): 'commit' | 'restore' | 'ignore';
```

`lib/layouts.ts` (changed and new exports):

```ts
export type ZoneField = 'playlistId' | Side;
export interface LayoutZoneDraft {
  readonly playlistId: string;                                   // '' while none is chosen
  /** Per cent of each screen's content area, as typed. */
  readonly left: string; readonly top: string; readonly right: string; readonly bottom: string;
}
// LayoutDraft keeps { name, description, bandPercent: string | null, zones }.

export function zoneDraftOf(box: LayoutBox, playlistId: string): LayoutZoneDraft;
/** One entry per zone: its box, or null when an edge does not read or is inverted. */
export function draftBoxes(draft: LayoutDraft): readonly (LayoutBox | null)[];
/** Every box, or null while one is null: what drags and actions work on. */
export function allBoxes(draft: LayoutDraft): readonly LayoutBox[] | null;
/** The zones to send, or null while any box is null (replaces draftZones). */
export function draftInputZones(draft: LayoutDraft): LayoutZoneInput[] | null;
/** The band text; when it reads, zones 0 and 1 take the preset's edges, so `zones` always holds the last valid sizes. */
export function withBand(draft: LayoutDraft, text: string): LayoutDraft;
/** One edge typed; sets bandPercent to null. */
export function withEdge(draft: LayoutDraft, index: number, edge: Side, text: string): LayoutDraft;
/** When bandPercent is null: String(bandPercentOf(boxes)) or null. Otherwise the same draft. */
export function withPresetDerived(draft: LayoutDraft): LayoutDraft;
/** New boxes from a drag or an action; the same draft when the boxes are equal. */
export function withBoxes(draft: LayoutDraft, boxes: readonly LayoutBox[]): LayoutDraft;
export function splitZone(draft: LayoutDraft, index: number, into: 'columns' | 'rows', min: PerAxis): LayoutDraft | null;
export function removeZone(draft: LayoutDraft, index: number): LayoutDraft | null;       // null at 2 zones
export function mainFirst(draft: LayoutDraft, index: number): LayoutDraft;
export function fillZone(draft: LayoutDraft, index: number, axis: 'x' | 'y'): LayoutDraft | null; // slice 3

/** What undo restores: the zones and the band text, never the name or the description. */
export type ZoneEdit = Pick<LayoutDraft, 'bandPercent' | 'zones'>;
export function zoneEditOf(draft: LayoutDraft): ZoneEdit;
export function withZoneEdit(draft: LayoutDraft, edit: ZoneEdit): LayoutDraft;

/** `zones.1.x` -> { zone: 1, field: 'left' }; `zones.1` -> left; `zones.1.playlistId` -> playlistId; else null. */
export function zoneFieldOfPath(path: string, zoneCount: number): { readonly zone: number; readonly field: ZoneField } | null;
/** The errors without every geometry message the local checks no longer give. Never adds one. */
export function recheckedGeometry(errors: LayoutErrors, draft: LayoutDraft): LayoutErrors;
/** "100 × 15 % · 1920 × 162 px on Landscape 1920 × 1080. Too small on this shape." */
export function zoneSizeLine(box: LayoutBox, size: ZoneSize, shapeLabel: string, overlaps: string | null): string;
export function zoneAnnouncement(label: string, box: LayoutBox): string;
/** The content areas of the screens whose assignedLayout is this layout, for leastSize (slice 1). */
export function assignedAreas(displays: readonly Pick<DisplayDto, 'name' | 'canvas' | 'contentRect' | 'assignedLayout'>[], layoutId: string): readonly NamedArea[];

// slice 4 (as built: boxes are draftBoxes(draft), and a zone whose edges do not read, null, is left out)
export interface ScreenZoneWarning { readonly screen: string; readonly label: string; readonly rect: Rect }
export function assignedScreenWarnings(
  displays: readonly Pick<DisplayDto, 'name' | 'canvas' | 'contentRect' | 'assignedLayout'>[],
  layoutId: string, boxes: readonly (LayoutBox | null)[], labels: readonly string[],
): readonly ScreenZoneWarning[];
export function defaultShapeValue(displays: readonly Pick<DisplayDto, 'id' | 'assignedLayout'>[], layoutId: string): string;
```

Behaviour that changes in `lib/layouts.ts`:
- `layoutDraftFromDto` writes the edges as text.
- `layoutIsDirty` is true when any of these hold:
  - the boxes, the zone count or the playlists differ from the stored ones;
  - any edge text fails `unitsFromPercentText`;
  - `bandPercent` is not null and `bandPercentValue(bandPercent)` is null.

  It no longer compares the band text itself (today `:135`). So leaving the preset with equal boxes, or typing "085" for 85, is not dirty. A band text of "60", or an empty band field, is dirty, and Save then shows the band message.
- `draftZones` (`:149-162`) is replaced by `draftInputZones`, which reads `zones` only. `withBand` keeps `zones` in step, so geometry has one source.
- `validateLayoutDraft` runs 5.7. It sets `bandPercent` only while the draft is the preset.
- `LayoutZoneErrors` gains `left`, `top`, `right` and `bottom`.
- `layoutErrorsFromApi` routes through `zoneFieldOfPath`.
- `withoutLayoutError` takes `{ zone, field }`.
- `layoutErrorEntries` targets `layout-zone-{n}-{field}`.
- `zoneSizeSentence` (`:349-359`) adds "zone 3 overlaps the main zone" when a zone overlaps. The description of a layout with no overlap does not change.
- The SH-44 marker at `:27` changes only after open question 1 is answered (8.6).

### 6.3 State

- **The draft** (`useDraftSave`, saved): `LayoutDraft { name, description, bandPercent, zones }`. Geometry lives only in `zones`, as text.
- **Page state** (never saved), since CMS-161 in `useLayoutEdits` and, for `shapeValue` and `displays`, `useLayoutShape`:
  - `errors` (exists, `LayoutEditor.tsx:107`);
  - `shapeValue: string | null`, lifted from `LayoutPreview.tsx:37` (null means automatic from slice 4; Landscape before that);
  - `displays`: the `useLoad(loadDisplays)` lifted from `LayoutPreview.tsx:12`, `:38`;
  - `selected: number | null`: 0 for an editor at the start, null when read-only, clamped to the zone count;
  - `history: { at: string; h: History<ZoneEdit> }`, read as empty when `at !== saved.updatedAt`. `onSaved` sets `at` to the new version and keeps `h`;
  - `announcement: { text, seq }`, as the playlist editor's live region (`apps/portal/src/features/playlists/editor/PlaylistEditor.tsx:124`, `:325-331`).
- **`LayoutPreview`** holds only the measured size of its content box, for the handles.
- **The drag** is a ref in `useZoneDrag` (its `Drag` type), or null when no drag is active. A press that has written nothing is dropped when the stored layout is read again, since the read may have discarded the draft it holds.

### 6.4 From input to draft

Every write goes through one function in `LayoutEditor` (since CMS-161 `edit` in `useLayoutEdits`; a move or resize, Undo, Redo and leaving a field call `form.edit` themselves):

```ts
const editLayout = (next: LayoutDraft, label: string, group: string | null, record = true): boolean => {
  const before = zoneEditOf(draft);
  if (next === draft) return true;
  if (!form.edit(next)) return false;   // refused while pending or read-only (useDraftSave.ts:392-397)
  if (record) setHistory(/* recorded(h, before, label, group) */);
  setErrors(/* recheckedGeometry(...) for a geometry edit; all zone messages cleared for a structural one */);
  return true;
};
```

- **Edge Stepper.** `onChange(text)` calls `editLayout(withEdge(draft, i, edge, text), '{label} {edge} changed', 'field:i:edge')`. `onBlur` closes the group, then applies `withPresetDerived` with `record = false`.
- **Band Stepper.** It calls `editLayout(withBand(draft, text), 'band height changed', 'band')`, and `onBlur` closes the group.
- **Playlist select.** As today (`LayoutEditor.tsx:172-177`), through `editLayout`, as one step.
- **Body press.** `onClick` on a zone selects it, for any pointer type. A scroll fires no click, so a touch that scrolls selects nothing.
- **Mouse or pen press on a zone**, when `!form.locked` and `allBoxes(draft) !== null`:
  - select the zone;
  - call `setPointerCapture`, measure the content box and set the ref: a move if `canMove`, otherwise a swap (CMS-184). A swap writes nothing on a move but its marks, which are state; its release calls the same function as the menu's Swap.
- **Handle press** (any pointer type), under the same conditions: call `setPointerCapture`, measure the content box and set the ref.
- **Pointer move.** Ignore other pointer ids, and movement under 3 px. Otherwise call `editLayout(withBoxes(startDraft, dragged(...)), '', null, false)`. Nothing is recorded yet.
- **Pointer up.** `settleDrag(true, 'up')` gives `'commit'`:
  - if the boxes changed, record one step with `before = zoneEditOf(startDraft)`, apply `withPresetDerived` and announce;
  - **then clear the ref**.
- **`pointercancel`, or `lostpointercapture` while the ref is still set.** Restore with `editLayout(startDraft, '', null, false)`, then clear the ref. The browser fires `lostpointercapture` after every `pointerup`. The ref is already cleared by then, so `settleDrag(false, 'lost')` gives `'ignore'` and a finished drag is never reverted.
- **Menu actions.** Call `editLayout(withPresetDerived(action(draft, i)), label, null)`. Then move the selection, move focus (7.2) and announce. An action that would give null never reaches `editLayout`: its item is disabled instead.
- **Undo and Redo buttons.**
  - Return at once if a drag ref is set.
  - Otherwise `undone(...)` gives a value, and the button calls `form.edit(withZoneEdit(draft, value))`.
  - History moves only if the edit is taken.
  - Then clear the zone messages, clamp the selection and announce.
  - Focus stays on the button (it is soft-disabled, not disabled).

### 6.5 Fit with `useDraftSave` and the held-save table

- The hook does not change.
  - `edit` refuses while pending or read-only (`useDraftSave.ts:392-397`).
  - `locked` is `pending || readOnly` (`:489`).
  - A draft that equals the stored one moves `editedFrom` (`:365-378`). So an undo back to the stored state is clean, and the next save names the right version.
- Every new control in `formRoot` `layout-editor` follows `form.locked`:
  - the edge Steppers are `disabled`;
  - the actions `IconButton` is soft-disabled with `aria-disabled` (`IconButton.tsx:37-44`), which stops it acting;
  - Undo and Redo are soft-disabled;
  - handles are not rendered, and the selected zone has no pointer handlers.
- `freeWhilePending` does not change. "Preview on" is already in it (`apps/portal/src/draftSaves.test-support.tsx:1016-1020`).
- **The check learns pointer surfaces (slice 2).** Today `CONTROLS` matches roles, tabindex, `draggable` and form elements (`apps/portal/src/draftSaves.test.tsx:249-266`). A pointer-only `div` matches none of them. `openControls` (`:295-304`) will also count every visible element in its roots whose computed `touch-action` is `none`, and `showsLocked` never counts it as locked, as it does for `draggable` (`:273`).
  - A touch drag needs `touch-action: none` before the press, so a real drag surface cannot hide from the check.
  - The code renders that property, on handles only, when the user is an editor and the form is not locked.
  - The `:829` message and the header (`:1-25`) are updated to say so.
- **What it still does not see:** a mouse-only pointer handler on an element without `touch-action: none`. A component test holds the canvas (8.2), but that form is a blind spot. Open question 6 asks whether to record it.
- Nothing uses HTML drag and drop, so `draggable` stays false.

## 7. Accessibility

### 7.1 Every pointer action has a keyboard and a form equivalent

| Pointer | Keyboard and form |
|---|---|
| Select a zone | Focus any control in its fieldset |
| Drag to move | The Left and Right, or Top and Bottom, Steppers (arrows ±1 %, Page keys ±10 %, typing to 0.01 %), or the zone's sliders on the canvas |
| Drag a zone with no room onto another (swap) | "Swap with {zone}" in either zone's actions menu |
| Drag an edge | That edge's Stepper, or its slider on the canvas |
| Drag a shared edge (two or more zones change) | One zone's Stepper and then "Move zone 2 with it" (4.6), each zone's Stepper, or the line's one slider |
| Click an edge or a zone, then press an arrow key | That edge's Stepper, with the edges in pixels, or its slider |
| Drag a corner | Two Steppers |
| Snap to a neighbour | Type the neighbour's edge value, which its fieldset shows |
| Undo and Redo | The same buttons, by Tab and Enter or Space |
| (no pointer form on the canvas) | Split, Remove, Make main zone, Fill: the zone's actions menu |

This meets "Drag/swipe/pinch/path gestures need tap/click and keyboard alternatives" (`.agents/skills/web-design-guidelines/command.md:108`) and WCAG 2.5.7.

For 2.5.8, the handles are not focusable, and axe's target-size rule judges focusable targets. The claim therefore rests on the fields, which are the equivalent control. It does not rest on the handles' 24 px boxes, which may be cut down in small zones (4.5). That axe raises nothing on the canvas is unverified pending runtime.

### 7.2 Roles, names, focus, announcements

- **Frame.** It stays `role="img"` with its description (`CanvasFrame.tsx:58-63`; `zoneSizeSentence`). The description names overlapping zones. A too-small zone is named by the existing live Banner (`LayoutPreview.tsx:108-119`). Zones and handles inside the frame are not focusable, and handles are `aria-hidden`.
- **Sliders of the arrow keys** (4.20). They are in a group named "Zones on the preview", which takes the focus of a press on the canvas and is no tab stop. Each has `role="slider"`, a name such as "Main zone, bottom edge" or "Zone 2, position from the left", its orientation, and its value in per cent, with the text in the unit of the edge fields. Arrow Up is "more" on a vertical slider, and moves up here, so its number counts from the bottom while its text gives the place from the top, as the fields do. A name holds still during a run, although "Band" becomes "Zone 2" at the first press. The mark is light with a dark line each side, so it shows over any picture; in a contrast theme it takes the theme's colours.
- **Canvas marks.** The hatch, the overlap mark and the zone labels on the canvas are visual extras only. Their text is in and under each fieldset's size line.
- **Steppers.** Native `role="spinbutton"` (`Stepper.tsx:84`) with value text such as "12 %" (`:92-94`). Each sits in its zone's named `fieldset`, so "Left (%)" has its own context per zone, as the Playlist select does today (`LayoutZoneFields.tsx:26-29`).
- **Actions.** An `IconButton` named "Actions for {zone label}", since a label is required (`IconButton.tsx:14`). `MenuItem`s use `disabled` and a short `hint` when they do not apply.
- **Undo and Redo.** `IconButton`s named "Undo" and "Redo". There are no `aria-keyshortcuts`.
- **Focus:**
  - after Split: the new zone's Playlist select;
  - after Remove: the actions button of the first zone that took its place, otherwise of the main zone;
  - after Make main zone: the moved zone's actions button;
  - after Swap from the menu: the same zone's actions button;
  - after "Move zones 2 and 3 with it", which goes: the field of the edge typed, near where the button was, so the page does not scroll;
  - after Undo or Redo: it stays on the button ("Saved" may be spoken beside "Undone: …" when the step leads back to the saved version, since both are true); after a key it stays where it is, or goes to Undo when its control went with the zone;
  - a failed Save still focuses the summary (`LayoutEditor.tsx:179-190`).
- **Announcements.** One polite live region. It speaks:
  - the new edges after a drag, a Fill or a Split, and of both zones after a swap;
  - "Zones 2 and 3 moved with the right edge of the main zone." (4.6);
  - "The main zone is removed; zone 2 is now the main zone.";
  - "Zone 3 is now the main zone.";
  - "Undone: {label}." and "Redone: {label}.";
  - at the end of a run of arrow keys, what no slider said (4.20).

  It does not speak on every pointer move, or when focus moves into a fieldset. The offer of 4.6 is in a polite status of its own, always there for an editor, so it is read when it comes.
- **Hint.** `LAYOUT_CANVAS_HINT` sits under the frame, for editors only: "Drag an edge, or click or Tab to it and use the arrow keys. Drag a zone with no room to move onto another to swap them. Or use the Zones card." It fits the three lines the card keeps for it (`layouts.css`). While an edge does not read, `LAYOUT_CANVAS_PAUSED` takes its place. It is read through `guidanceText`, so a Viewer gets nothing (lint `NO_ROLE_TEXT`).
- **Nothing is shown by colour alone.** A selected zone has a solid outline (the others are dashed) and the word "Selected" in its fieldset.
- **Motion.** No transitions are added.
- **Target size.** The Steppers keep 40 px buttons on touch (`controls.css:326-338`).

## 8. Tests

### 8.1 Unit tests (Node project, `*.test.ts`)

`lib/layoutGeometry.test.ts`:
- `percentText` and `unitsFromPercentText` round-trip for every value from 0 to 10000. "33.333", "", "-1" and "101" are refused.
- `splitBox` on odd sizes (3333 gives 1666 and 1667), and null under twice the least size.
- `leastSize` over two areas names the one that sets each axis.
- `mergeTargets` and `merged`:
  - the preset band;
  - the L-shape's band (main zone and right panel both grow);
  - a full-height main zone beside two stacked zones;
  - a gapped layout with no covered side (gap).
- `overlapsOf` agrees with `checkLayoutZones` on random sets.
- `canMove` is false for every zone of the preset and of every split result, and true for an inset zone.
- `handlesOf`:
  - the preset gives one handle per zone;
  - no handle on the border;
  - the 48 px rule;
  - every hit box lies inside the content box;
  - a 3840 × 270 shape in a 300 px column gives no handles on y.
- `snapTolerance` is capped at 200 bp; on that strip it is under 8 px.
- `joinedEdges`:
  - the band's top joins the main zone's bottom;
  - an L-shape line carries three edges;
  - in a 2 × 2 grid, the top-left zone's bottom does not join the top-right zone's bottom;
  - a typed 1 bp hairline joins within the tolerance.
- `dragged`:
  - a move never changes width or height, including a 3333 bp wide zone near a target;
  - a move is blocked at a neighbour and shares its edge;
  - a zone that already overlaps is no obstacle;
  - both clamp orders: A at (0-20, 0-20) and B at (30-50, 0-20), dragged toward (40-60, 40-60), lands at (40-60, 40-60);
  - a resize stops at the least size, and a stored 50 bp zone does not shrink further;
  - snapping goes to an edge inside the tolerance, and to the grid outside it.
- `fillBox` (slice 3) closes a gap on x and on y, and gives null when nothing changes.

`lib/layoutGeometry.property.test.ts` (fast-check, imported as `fc`, no seed):
- From any valid set of 2 to 4 zones, any sequence of drags, fills, splits and removes gives a set that `LayoutInputSchema` accepts. That means whole numbers, in bounds, no overlap, and 2 to 4 zones.
- After a handle drag, edges that touched still touch.
- A move keeps every zone's size.

`lib/layoutHistory.test.ts`:
- grouping, and closing a group;
- type, undo, type in the same group: the second typing is its own step;
- a new step drops the future, also inside an open group;
- the limit of 100;
- undo then redo.

`features/layouts/useZoneDrag.test.ts`: `settleDrag`. Up then lost commits once. Cancel restores. Lost before up restores.

`lib/layouts.test.ts` (changed):
- the draft from the DTO is edge text;
- dirty:
  - leaving the preset with equal boxes is not dirty;
  - "085" is not dirty;
  - an unreadable edge is dirty;
  - band text "60" is dirty;
  - an empty band field is dirty;
- `withBand` keeps `zones` in step;
- `withPresetDerived`:
  - a drag that snaps the band to 20 % keeps the preset;
  - `mainFirst` on the band ends it;
  - equal boxes give the same draft;
- `splitZone`, `removeZone`, `mainFirst` and `fillZone`; `withZoneEdit` keeps the name;
- checks:
  - an unreadable edge on a custom layout gives a message at that edge and no Band height entry;
  - an inverted pair gives a message at Right;
  - a `safeParse` overlap goes to the later zone's edge that has least to move;
- routing: API paths `zones.1.x`, `zones.1.height`, `zones.1` and `zones.1.playlistId` reach their fields;
- `recheckedGeometry`: the example of 4.17 drops zone 3's message and keeps a playlist message;
- `zoneOverlapLine` and `zoneSizeSentence` with an overlap;
- `assignedAreas`; slice 4: `assignedScreenWarnings` picks only screens that use the layout, and `defaultShapeValue`;
- existing tests that build numeric zone drafts are updated (`layouts.test.ts:123-238`).

`lib/guidance.test.ts`: it accepts `LAYOUT_CANVAS_HINT` with no Viewer text (`:153-154`), and the new `LAYOUTS_EMPTY` text.

### 8.2 Component tests (Chromium project, `*.test.tsx`)

Keys are sent with `userEvent.type(locator, '{ArrowUp}')`, never `userEvent.keyboard` (`NO_BARE_KEYBOARD`, `eslint.config.js:1600`). Only the tests of the undo keys need modifier keys.

`features/layouts/LayoutEditorGeometry.test.tsx` (new, slice 1), rendered as `LayoutEditorWebPages.test.tsx` does:
- Typing Band Top moves `layout-preview-zone-1`. The first keystroke leaves the preset: Band height goes, and "Band" becomes "Zone 2". Typing it back to the preset and leaving the field brings Band height back.
- Clearing zone 2's Left still draws zone 1, and the frame keeps its shape.
- Split, Remove (with a merge) and Make main zone from the menu, with the focus targets of 7.2 and their announcements.
- Remove, then Undo: the zone and its playlist come back. Redo removes it again.
- A name typed after a zone edit survives an Undo.
- Undo and Redo are soft-disabled while a save is held.
- History stays after the person's own save. It is empty after "Load the current version" brings another version.
- A Save with an overlap shows the message at the field, and the summary link focuses it. Fixing the overlap from the other zone removes the message.
- As a Viewer: every Stepper is disabled, and there are no actions menus and no Undo or Redo.

`features/layouts/LayoutCanvas.test.tsx` (new, slice 2):
- A click selects a zone. Focus in a fieldset selects its zone.
- In the preset, the selected main zone shows one handle, at its bottom. No handle sits on the border.
- For an editor, handles have computed `touch-action: none`.
- While a save is held, no element in the form has `touch-action: none`. A drag with `userEvent.dragAndDrop` from the main zone's handle leaves `layout-zone-0-bottom` unchanged. Whether the browser provider's drag sends pointer events that capture is unverified pending runtime; if it does not, the e2e test of slice 2 holds the drag, and open question 6 covers the rest.
- As a Viewer: no handles, no "Selected" and no hint.

`features/layouts/LayoutArrowKeys.test.tsx` (new, CMS-201): what a click aims at (an edge from both its sides, a corner, the middle one of three columns, a zone with room); the sliders with their names and values; a held key, a run there and back and one over both axes, each as one step; Undo in the middle of a run; a limit; a window that loses the focus; an aim that Undo leaves on the border or without its zone; a drag straight after a press; and the keys left alone in fields, selects, menus and on the page, for a Viewer, while a save is held and while an edge does not read.

Slice 3 adds to `LayoutCanvas.test.tsx`: Fill width and Fill height close a gap, and are disabled when they would change nothing.

Slice 4 adds: the screens Banner, and the default shape follows the first screen that uses the layout.

The Vitest floors in `tests/test-counts.json` are raised in each slice to the totals the run reports: `"unit"` (11442, `:38`) and `"component (chromium)"` (1311, `:40`). The file says to raise a floor when a project grows (`:2`).

### 8.3 Held-save table

**Slice 1: a harness change and a second row.**

The 'reload' cases expect `row.read(screen)` to equal `THEIRS`, the name `savedElsewhere` serves (`draftSaves.test.tsx:399`, `:713`, `:744`; `draftSaves.test-support.tsx:218-225`). A zone edge cannot show a name. So:
- **Harness.** Add an optional `shownElsewhere?: string` to `DraftSaveCase`, right after `savedElsewhere`. That is below `:202`, so the source of RES-77 (`docs/security/controls.json:2303`) does not move. At `:713` and `:744`, compare with `row.shownElsewhere ?? THEIRS`.
- **Second row** in the `features/layouts/LayoutEditor.tsx` entry (since CMS-187 `useLayoutEditor.ts`; `draftSaves.test-support.tsx:999-1036`), named "the layout editor's zone edges". The fixture is the 8500/1500 band (`:387-398`).
  - `field` and `change`: `layout-zone-1-top`, filled with "90". That leaves a valid gap.
  - `changeAgain`: `userEvent.type(..., '{ArrowUp}')`.
  - `read`: the field's value.
  - `answer`: `LAYOUT` at version `T`, with the zones that were sent, mapped back to `{ playlist: { id, name }, x, y, width, height }`.
  - `wholeDocument: 'reload'`, `rereads`, `guard` and the rest are as in the first row.
  - `savedElsewhere`: serves `{ ...LAYOUT, name, updatedAt: version, zones: <the band at 8000> }`.
  - `shownElsewhere: '80'`.
- Two rows for one form are allowed. Rows are matched by `form` name in a set (`draftSaves.test.tsx:477-484`), and the media editor already has two (`draftSaves.test-support.tsx:884-930`).

**Slice 2: the `touch-action` rule of 6.5.**

`freeWhilePending` does not change.

### 8.4 Accessibility scans

- **`pages.a11y`.** No new entry. `/layouts/:id` is already scanned as editor and as Viewer at about 414 px, in both themes (`apps/portal/src/pageScans.test-support.tsx:503`). The main zone is selected at the start, so the editor scan sees its handle, and the sliders of the arrow keys at rest. Since CMS-201 one more scan, in both themes, has a slider in use.
- **`MID_WIDTH_PAGES` does not change.** The page's arrangement changes from 1100 px only, which `LayoutEditorNarrow.test.tsx` covers, and the list is "one for each layout the portal has" (`:376-389`). Widths between a phone and 1280 px other than 768 are not scanned; that is a known residual, RES-93 (`controls.json:2503-2509`). The RES-100 comment stays at `pageScans.test-support.tsx:500`, where `controls.json:2589` pins it.
- No dialog is added, so the dialog scan registers do not change.
- `fieldColumn.tablet.test.tsx:73-87` needs no change and must still pass.
- **e2e `11-accessibility.spec.ts`.** No new route. `VIEWER_PAGE_CONTROLS` does not change ("Preview on" only, `:453-457`), and the count stays 105 (`tests/test-counts.json:15`).

### 8.5 End to end (exact counts)

New tests make their own layouts through `operator.api.createLayout` (`tests/e2e/support/operator.ts:373`). Each goes before the CSP and web-storage test (`12-layouts-portal.spec.ts:398`), so that test still covers the page last. The serial band tests (`:201-270`) are not disturbed.

| Slice | Spec | New test | Count |
|---|---|---|---|
| 1 | `12-layouts-portal.spec.ts` | "zones are sized by their edge fields, split, made main, removed and brought back with Undo, and stored to the basis point" | 10 → 11 |
| 2 | `12-layouts-portal.spec.ts` | "a band is resized by dragging the edge it shares with the main zone, and the stored basis points follow" | 11 → 12 |

- Final `tests/test-counts.json`: `"12-layouts-portal.spec.ts": 12` (`:16`). `"13-layouts-player.spec.ts": 11` (`:17`), set by the question 5 player test in its own pull request.
- If question 4 is answered (c), the slice 1 test drops its split and remove part. If question 5 is answered (c), there is no move to test, and the slice 2 test stays a resize.
- `tests/e2e-parts.json` does not change: there is no new spec file.
- The phone test (`12:367-384`) and the CSP and web-storage test (`12:398-401`) stay, and now cover the new controls.

### 8.6 Registers and documents

- **`docs/shortcuts.json` SH-44** (`:425-433`). Slice 1 cannot ship with today's marker, because the marker says numeric fields come "when the client asks (question 1)". So the change waits for open question 1. Under its option (a) or (b), slice 1 changes:
  - the marker at `lib/layouts.ts:27` to "one preset (bottom band); top and side presets and a template gallery when the client asks (question 1).";
  - `what` to "The layout editor offers one preset (a bottom band); other zones are sized by hand.";
  - `removedBy` to "Add top and side presets and a template gallery when the client asks (question 1).";
  - `hash`, to match;
  - `acceptedBy`, per open question 2.

  `stage-b.md:2615` (the entry's `source`) gets the new marker text.
- **SH-36** (`:345-353`). The comment at `LayoutPreview.tsx:34` stays word for word, and so does the entry. (Since CMS-183 both say one thumbnail per zone, with no playback or 1:1 zoom.)
- No new shortcut. The cuts of section 3 are design choices, written in `stage-b.md`. `npm run check:shortcuts` holds both entries.
- **`docs/portal-v2/design-system.md`, section 8:**
  - slice 1, at `:217`: "The layout editor's edge fields are a grid of at most two columns that stacks one per row when two Steppers do not fit." This is the exception to paired fields.
  - slice 2: one new line for canvases. A selected zone has a solid outline in the canvas ink. Handles sit on inner edges only, are pointer-only and carry `touch-action: none`, and fields are the equivalent. Nothing is shown by colour alone.
  - `:214` does not change.
- **`docs/portal-v2/stage-b.md`:**
  - slice 4's as-built notes: the custom note (`:2613`) goes, and the shortcut line (`:2615`) changes (above);
  - Keyboard (`:2624`) adds that a pointer may drag inner edges, while the canvas stays a picture for the keyboard and assistive technology;
  - the editor's test ids (`:2630`) drop `layout-custom-note` and add the edge, actions, Undo and Redo ids;
  - the deferred list (`:2814`): numeric fields (slice 1) and drag (slice 2) are done;
  - client questions 1 (`:2839`) and 6 (`:2844`) are recorded once Michael answers questions 1 and 4.
- **`tests/README.md:21-29`**: the new 12-layouts-portal tests, in slices 1 and 2.
- **`apps/portal/src/ui/README.md`**: the Layouts notes (around `:1560`) in slices 1 and 2, and the Stepper `inputMode` note in slice 1.
- **`docs/portal-v2/README.md:26`** (row B, "a free canvas editor is deferred"): reworded when slice 2 ships.
- **`apps/portal/src/draftSaves.test.tsx`**: the header (`:1-25`) and the `:829` message (slice 2).
- **`packages/domain/src/viewer-wording.ts`** and **`scripts/lib/viewer-wording.test.ts:81`**: slices 1 and 3.
- No change to `AGENTS.md`, `.cursor/BUGBOT.md`, the migrations or `docs/security/controls.json`, unless question 6 is answered (a).

## 9. Delivery in slices

Each slice is one pull request. It passes every check on its own and leaves the page whole.

### Slice 1: edges by number, two to four zones, Undo (no canvas work)

Gated by questions 1, 4 and 5.

- **Draft** (`lib/layouts.ts`): edges as text; `withBand`, `withEdge`, `withPresetDerived`; the new dirty rule; `draftInputZones`.
- **Geometry** (`lib/layoutGeometry.ts`): the text functions, `boxOfEdges`, `leastSize`, `splitBox`, `mergeTargets`, `merged` and `overlapsOf`.
- **Checks**: 5.7 with `LayoutInputSchema.safeParse`, path routing, re-checks and summary targets.
- **Shape lifted** into `LayoutEditor`. The preview draws the zones that read and gets a neutral empty text.
- **Zone fieldsets**: four edge Steppers, the size line, and the actions menu with Split into columns, Split into rows, Make main zone and Remove zone. The main-zone fact line. `LAYOUTS_EMPTY` reworded.
- **Undo and Redo**: `lib/layoutHistory.ts` and the two buttons.
- **Stepper** honours `inputMode`.
- **The preset is worked out from the zones**, and the custom note goes.
- **Live region** for the announcements.
- **Viewer walk words**: Split, Undo, Redo, Make.
- **SH-44** changed as question 1's answer allows.
- **Tests**: unit and component tests, the harness change and second held-save row, and one e2e test (12: 11).
- **Docs**: stage-b.md, design-system.md `:217`, tests/README.md, ui README.
- **Proves:**
  - the contract is fully reachable by keyboard and form (2 to 4 zones, any valid geometry);
  - saves are exact to the basis point;
  - every structural action can be undone;
  - the held-save table holds geometry edits;
  - the portal refuses what the contract refuses, at the right field.

### Slice 2: the canvas (select, resize, move where there is room, snap)

Gated by question 1, option (a).

- **Pure functions**: `unitsFromPixels`, `snapTolerance`, `canMove`, `handlesOf`, `joinedEdges` and `dragged`.
- **`useZoneDrag.ts`** with `settleDrag`.
- **Preview in edit mode**: selection, the handle overlay, the hatch and overlap marks, the hint.
- **The held-save check** finds pointer surfaces by `touch-action`.
- **Tests**: unit and component tests, and one e2e test (12: 12).
- **Docs**: design-system.md section 8, README row B, ui README, stage-b.md Keyboard, tests/README.md.
- **Proves:**
  - a drag never leaves an overlap or a fraction;
  - a shared edge moves both zones;
  - pointer surfaces are gone while a save is pending;
  - no handle is clipped;
  - the page still fits 320 px and passes axe at about 414 px (component, editor and Viewer, both themes) and at 1280 px (e2e);
  - the Viewer walk passes.

### Slice 3: Fill

- `fillBox`, `fillZone`, and the Fill width and Fill height items. "Fill" is added to `CONTROL_WORDS`.
- **Tests**: unit and component only.
- **Proves:** a gap closes in one action each way.

### Slice 4: the screens that use the layout

- `assignedScreenWarnings` and its Banner; `defaultShapeValue`.
- **Tests**: unit and component only.
- **Proves:** a zone that would block a real screen's push is named while editing, with no new read.

**Cut, possible later:** zoom; a taller frame; more presets (more starting shapes came with CMS-202); align; adding a zone into a gap; handles on the border.

## 10. Risks and things unverified pending runtime

1. **Touch.**
   - Only handles carry `touch-action: none`, and only while editable. A touch on a zone body selects on click and lets the page scroll.
   - The preset's handles are one strip each, 24 px tall and as wide as the frame, so a scroll is blocked only there.
   - Pointer capture on iOS Safari and Android Chrome is unverified pending runtime. Nothing in the repository tests touch dragging.
2. **axe on non-focusable handles inside `role="img"`.** Expected to pass, because nothing there is focusable. axe-core is not installed in this worktree. Unverified pending runtime.
3. **`userEvent.dragAndDrop` and pointer capture** in the component test. If it cannot drive the drag, the e2e test holds it (8.2).
4. **Steppers in a narrow zone.** The widths in 4.1 are estimates. The stack rule and the 390 and 320 px no-scroll test are the guard.
5. **A render on every pointer move.** Each move is one store write and one render. That is expected to be fine with four zones. If not, apply at most one move per animation frame.
6. **Player rendering of gaps and inset zones.** No player or e2e test covers it (`apps/player-web/src/core/layout-boxes.test-support.ts:3-10`; `packages/domain/src/layout.test-support.ts:65`, `:85`). See question 5.
7. **Real hardware with 3 or 4 zones and video in several.** Untested (DEC-22 test T1, `docs/decisions-2026-11.md:37`; `stage-b.md:2885`). See question 4.
8. **The hairline at a shared zone edge at a fractional scale** is listed as not verified (`stage-b.md:2885`). Snapping and joined edges make shared edges more common.
9. **The save toast.** Closed by question 8. It promised "Changes waiting" (`LayoutEditor.tsx:231-233`). But push state compares planned manifests (`apps/api/src/publishing.ts:968-989`), so a change that rounds to the same pixels leaves a screen "Up to date".
10. **Changing the draft to edge text** touches every reader of `LayoutZoneDraft`, for example `webPageZoneCount` (`LayoutEditor.tsx:152`). The typecheck finds them.
11. **Labels that change.** "Band" becomes "Zone 2" at the first edge keystroke, and comes back when focus leaves if the zones are again the preset.
12. **Undo can restore a playlist deleted in the meantime.** Save then answers 400 at `zones.n.playlistId`, which already goes to the field (`lib/layouts.ts:239-248`).
13. **Large canvases.** Over 10000 px, 1 bp is more than 1 px (up to 1.64 px at 16384), so not every pixel edge can be hit. This comes with the contract.
14. **Very wide or thin screens.** On a long strip there are no handles on the short axis, so the fields do that work there. Whether that is enough for operators is unverified.
15. **A screen-reader pass** of the editor is still open (`stage-b.md:2885`), and since CMS-201 it includes the sliders on the canvas (4.20) with NVDA, JAWS and VoiceOver. One is needed before slice 2 ships.

## 11. Open questions for Michael

Each question has options and their costs. No choice is made here.

**1. Client question 1 and SH-44's condition. This gates every slice.**

**Answered 2026-12-21 by Michael: (a), the drag editor.** Slice 1 records it at `stage-b.md:2839` and narrows SH-44 as in 8.6.

SH-44's `removedBy` says numeric x, y, width and height fields come "when the client asks (question 1)" (`docs/shortcuts.json:432`). The marker says the same (`lib/layouts.ts:27`). Client question 1, "A canvas editor or templates?", has no recorded answer (`stage-b.md:2839`).

Yodeck question Y7 (`docs/open-questions.md:86`) is a related but separate item. It is about inspecting Yodeck's own layout editor.

Every slice, slice 1 included, removes part of the limit that the register ties to the client's answer.

- a. Michael records an answer to client question 1 that allows a canvas editor, and all slices go ahead. Cost: two lines in `stage-b.md`, and SH-44 narrowed as in 8.6.
- b. Michael accepts a narrowed SH-44 for numeric fields only, with an owner and a date (question 2). Slice 1 ships, and the canvas (slices 2 and 3) waits for the client. Cost: SH-44 narrowed as in 8.6, and the canvas waits.
- c. Nothing ships until the client answers. Cost: all work waits.

**2. Who accepts the narrowed SH-44.**

**Answered 2026-12-22 by Michael: (a), Michael accepts it, dated 2026-12-22.** Asked in chat "Shall I start slice 1 with you as owner of the narrowed SH-44, dated 2026-12-22?", Michael answered "I approve".

It is "unowned" today (`docs/shortcuts.json:430`). AGENTS.md asks who may accept a changed limit, and for an owner and a date.

- a. Michael accepts it, with a date. Cost: one field.
- b. It stays unowned. Cost: a review may flag it.

**3. DEC-30 and VNNOX as a reference.**

**Answered 2026-12-22 by Michael: (b), a decision row.** DEC-53 (`docs/decisions-2026-11.md`) lets the four choices below stand under DEC-31's no-reuse boundary. It may need the client's agreement, because DEC-30 is theirs.

DEC-30 is decided by the client. It makes Yodeck the reference for editor interaction (`decisions-2026-11.md:45`). DEC-31 bars reuse (`:46`), and no decision names VNNOX.

This plan follows Yodeck in having Undo and Redo, a selection with handles, a choice of screen shape and snapping. It differs in four places:
- Undo and Redo sit in the Preview card, not the top bar;
- snapping has no on/off setting;
- there is no zoom;
- it is not a full-window editor.

- a. Follow Yodeck where they differ, and use VNNOX only where Yodeck is silent. Cost: Undo and Redo move to the page header, which must be checked at 320 px; a "Snap to grid" checkbox is added, held in memory only; zoom is added, which changes SH-36. A full-window editor would be a new page pattern and a larger piece of work.
- b. Add a decision row that lets VNNOX ideas in under DEC-31's no-reuse boundary. Cost: one row. It may need the client's agreement, because DEC-30 is theirs.
- c. Ask the client. Cost: slices 2 and 3 wait for the answer.

**4. Three or four zones before hardware test T1.**

**Answered 2026-12-21 by Michael: (b), 2 to 4 zones with the video note.** Slice 1 records it at `stage-b.md:2844`.

Client question 6's recorded default is "4 on the wire, 2 from the editor" (`stage-b.md:2844`). Video in several zones is untested on Pi-class players (DEC-22, `decisions-2026-11.md:37`).

- a. Allow 2 to 4 zones now. Slices stay as written. Cost: field risk until T1, and the default at `stage-b.md:2844` needs a new record.
- b. As (a), and add a portal note when two or more zones' playlists hold video. The note uses `kinds` (`packages/contracts/src/playlist.ts:221-222`), so it needs no new read. Cost: one function, one Banner and one component test. The note warns about a risk that nobody has measured. The default at `:2844` needs a new record.
- c. Keep layouts at 2 zones until T1. Cost: one constant. Split is never enabled and Remove is never offered. `splitBox`, `mergeTargets` and the 3-4 zone part of the slice 1 e2e test wait. The fields, Make main zone, Undo and the canvas still ship. The default at `:2844` stands.

**5. Gaps, and the player test for them.**

**Answered 2026-12-21 by Michael: (a), the player test first.** It ships as its own pull request before slice 1, because slice 1 can already make a gap.

Gapped and inset layouts have no player or e2e test (risk 6). The API already accepts them. In this plan, typed edges, a drag that shrinks a zone, and Remove's fallback can all make a gap.

- a. A separate card first: one e2e test in `13-layouts-player.spec.ts` of a gapped and an inset layout. It goes before the CSP test (`:533`) and assigns the band layout back at its end, because the spec is serial (`:32`) and the test at `:515` expects the band. Or it uses its own screen. The count goes from 10 to 11 in that pull request. If it fails, a player fix goes in its own card. Cost: one test and one pull request, possibly followed by player work, before any slice that can make a gap.
- b. Ship with gaps allowed and untested, as the API allows today. Cost: none now. A player defect would first show in the field.
- c. Keep the editor to full tilings until (a) is done. Save refuses a layout whose zones do not cover the area (no overlap, and the areas sum to 10000²). Remove is offered only when `mergeTargets` finds a side. Cost: one check and one message, less freedom, and no drag-to-move at all, because a full tiling has no room.

**6. A pointer handler the held-save check cannot see.**

**Answered 2026-12-22 by Michael: (a), a residual.** RES-146 (`docs/security/controls.json`), owner Michael, review by 2027-03-22. Its source is the line of the `draftSaves.test.tsx` header that states the limit.

After slice 2, a mouse-only pointer handler on an element without `touch-action: none` is not judged by the held-save table (6.5). AGENTS.md treats a form no check sees as a residual.

- a. Record a residual: "a pointer handler on an element without `touch-action: none` is not judged by the held-save table", with Michael as owner and a review date. Cost: one entry in `docs/security/controls.json`.
- b. Record nothing, and rely on review and the component test of 8.2. Cost: none now. A later reviewer has no record to check against.
- c. Make the zones focusable widgets that `CONTROLS` matches. Cost: the frame stops being `role="img"`, an ARIA role whose axe result is unknown, and more held-save and Viewer-walk surface.

**7. Things beyond today's contract.**

**Answered 2026-12-24 by Michael: build what is useful, makes sense to have, is not too complex and opens no security hole.** Judged against the code, two pass and the rest stay deferred (CMS-172).

Built:
- **Zone names.** An optional name of up to 40 characters for each zone, for people only. Migration 0033 adds `layout_zone.name`, nullable, with two CHECKs and no new grant; Michael approved its outline the same day. The label stays and the name follows it ("Zone 2 · Ticker"), because a push refusal says "Zone 2". The name is not in the manifest, and not in an audit row.
- **Edges in pixels.** "Zone edges in" switches the edge fields between per cent and whole pixels of the content area chosen in "Preview on". It is a way to type: the layout keeps basis points, and neither the unit nor the shape is saved. **No design size is stored**, so there is no migration for it. "Preview on" already opens on a screen that uses the layout, and a stored size would suggest that a layout is exact in pixels on every screen. A typed pixel comes back as the same pixel on a side of up to 10000 px; on a longer side it may land one pixel away (risk 13). The band height and the drag announcements stay in per cent.

Deferred:
- **Overlap, z-order and transparency:** the manifest refuses zones that overlap (`packages/contracts/src/manifest.ts`), so it takes a new manifest version, a player release and a reload of the screens in the field.
- **A background colour:** a gap is black by the player's rule (`player-protocol-v1.md:313`). It takes a manifest field and a player that draws it.
- **A fit setting per zone:** every playlist item already has its own fit, and apps take none, so a zone's fit would be a third setting for the same thing. It gains only one case: one playlist in two zones with a different fit in each. The advice below that it needs a new manifest version is wrong: each asset carries its own `fit`, which the planner sets (`packages/domain/src/playlist.ts`).
- **A media item or an app placed straight in a zone:** a playlist of one item does the same today. `layout_zone.playlist_id` is NOT NULL, and the planner, the delete guards and the play records all work by playlist. Since CMS-198 the editor chooses media and apps for a zone and makes that playlist itself (4.19); the zone still holds a playlist.
- **More than 4 zones, or one zone:** the manifest, the player's capability profile, the play records and the database CHECK all stop at 4, and three or four zones with video are still untested on real hardware (DEC-22, test T1). For one zone, assign the playlist to the screen.

The question as it was asked: each needs work this plan does not do:
- overlap, z-order or transparency: the contract, the planner, a new manifest version (v7 or later, `player-protocol-v1.md:507`), a player release, and perhaps a `z` column;
- a background colour: a migration, contract fields and a new manifest version (gaps are black today, `:313`);
- a fit setting per zone, or a media item or app placed straight in a zone: a migration (`layout_zone.playlist_id` is NOT NULL, `db/migrations/0011_stage_b_layouts.sql:35-56`), the contract and the planner. A fit setting also needs a new manifest version;
- a stored design size, for pixel entry: a migration and a contract field, but no manifest change;
- zone names: a migration and a contract field;
- more than 4 zones, or one zone: the database CHECK (`0011:47`), `maxLayoutZones` (`limits.ts:137`) and the frozen manifest.

For each:
- a. Open a card for it. Cost: a contract round and a migration review, and for most, a player release and a field reload.
- b. Leave it deferred, as `stage-b.md:2813-2821` records. Cost: none now.

**8. The save toast.**

**Answered 2026-12-22 by Michael: (b), softened to the house sentence.** Michael asked to follow Fable 5.2's recommendation. The detail is now "Nothing changes on a screen until you push.", as the playlist editor says (`PlaylistEditor.tsx:116`). It is true after every save. Option (c) would still be wrong after an edit saved and saved back, and for a screen that is Not pushed yet, Blocked or Parked, because push state compares with the manifest last pushed (`packages/domain/src/push.ts`). The schedule editor's toast, which had the same sentence, was changed to match (`ScheduleEditor.tsx:154`).

It says screens "show Changes waiting until you push" (`LayoutEditor.tsx:133`). That is untrue for an edit that rounds to the same pixels (risk 9).

- a. Keep the words. Cost: none, but a small untruth stays.
- b. Soften them, for example "Screens whose zones changed show Changes waiting until you push." Cost: one string and the tests that read it. The schedule editor's similar sentence would then differ.
- c. Say it only when some screen that uses the layout gets different pixels, worked out from the displays already loaded. Cost: one pure function and its tests.

## 12. Review notes

Code-truth critic:
1. Second held-save row cannot pass the 'reload' cases (`read` never equals THEIRS): **fixed** (8.3: `shownElsewhere` in the harness, below `:202`; the row serves the band at 8000).
2. Slice 1 needs the shape outside LayoutPreview: **fixed** (4.2, 6.1, 6.3: shape state and displays read lifted in slice 1).
3. A null `draftZones` blanks the preview and gives an orphan Band height error: **fixed** (4.2: the preview draws the zones that read; 5.7 and 6.2: the band message only in the preset; a message for each edge).
4. Handles clipped at the content area's border: **fixed** (4.5: handles only on inner edges, hit boxes kept inside the content area; a unit test).
5. `lostpointercapture` after `pointerup` would revert every drag: **fixed** (6.4: commit then clear the ref; `settleDrag` and its test).
6. The open group survives an undo, and undo during a drag: **fixed** (6.2: `undone` and `redone` close the group, `recorded` always drops the future; 6.4: undo ignored during a drag; tests).
7. The dirty rule hides a band that reads but is out of range: **fixed** (6.2: the band text is dirty when not 5 to 50; test).
8. A selected main zone blocks phone scrolling: **fixed** (choice 8, 4.5: only handles take touch and carry `touch-action: none`).
9. A one-column fallback contradicts `design-system.md:217`: **fixed** (4.1, 8.6: the exception is written at `:217`).
10. Wrong `open-questions.md` row cited: **fixed** (Q1 cites `stage-b.md:2839` and SH-44; Y7 is named as a separate item).
11. Move snapping is undefined for two parallel lines: **fixed** (5.3: one offset per axis, the smaller correction wins; test).
12. `historyCommand` misreads Shift+Z: **fixed** (shortcut keys removed; there is no `historyCommand`; CMS-173 brings the keys back in `useUndoKeys`, with tests of Shift).

Checks-and-rules critic:
1. Second row fails the 'reload' cases (blocker): **fixed** (same as code-truth 1; both test files listed in 6.1).
2. Adding to `MID_WIDTH_PAGES` moves RES-100 and tests nothing new: **fixed** (8.4: no change, RES-93 cited; the arrangement does not change).
3. An opt-in attribute is a blind spot, and `touch-action` set during a drag is too late: **fixed** (6.5: detection by computed `touch-action`, set on handles from render; the remaining blind spot is Q6).
4. Handle clipping makes the 2.5.8 claim false: **fixed** (4.5 and 7.1: inner-edge handles kept inside; 2.5.8 rests on the fields).
5. Stale overlap messages after fixing the other zone: **fixed** (4.17, 6.2: `recheckedGeometry` on every geometry edit; test).
6. The player test in slice 1 cannot be skipped and disturbs a serial spec: **fixed** (moved to Q5(a), with placement and restore rules).
7. Edge Steppers do not fit as pairs: **fixed** (4.1, 8.6: a stacking grid, recorded as an exception).
8. The Viewer walk could hold hidden controls: **fixed** (4.16: Split, Undo, Redo, Make and Fill added to `CONTROL_WORDS`).
9. Canvas labels are hidden in small zones and inside `role="img"`: **fixed** (4.6, 7.2: text in the fieldset's size line and the frame's description; marks are visual extras).
10. Slice 1 cannot be built without the shape: **fixed** (same as code-truth 2; `leastSize` moved to slice 1).
11. Slice 1 empties the preview with a wrong sentence: **fixed** (4.2: zones that read are drawn, and the empty text is neutral).
12. Documents of record missing: **fixed** (6.1 and 8.6 list tests/README.md, `stage-b.md:2630`, the draftSaves header and `:829`, test-counts.json, both e2e specs and shortcuts.json).

Scope-and-questions critic:
1. A player test presented as portal work (blocker): **fixed** (removed from the slices; Q5 with options a to c; under Q5(a) the player test lands in its own pull request and raises 13-layouts-player to 11).
2. Q1 option (b) treats slice 1 as free of question 1: **fixed** (Q1 restated as a gate on every slice; the SH-44 edit happens only after an answer).
3. DEC-30 makes Yodeck the decided reference: **fixed** (section 2 compares Yodeck; Q3 rewritten with options a to c).
4. The pointer-control blind spot is hidden: **fixed** (Q6 with options; the check is now structural).
5. Remove has no undo until slice 3: **fixed** (Undo and Redo moved into slice 1).
6. Rearranging the page is over-engineering and breaks "longer content in the wide column": **fixed** (4.1: today's arrangement stays; the sticky card, skeleton change, MID_WIDTH addition and `:214` rewrite are dropped; superseded by CMS-173, whose testers never had the preview and the fields on screen together).
7. The editor's own Ctrl/Cmd+Z is over-engineering: **fixed** (buttons only; no form focusing, key handler or Escape cancel; the keys came with CMS-173).
8. Fill space and a hand copy of `checkLayoutZones`: **fixed** (Fill space cut; Save runs `LayoutInputSchema.safeParse`; `overlapsOf` is kept only for the live "Overlaps" words; the equality property test is dropped).
9. Texts still describe a band: **fixed** (section 3: `LAYOUTS_EMPTY` reworded; the Band column stayed until CMS-257 made it Zones; the create dialog was reworded with its starting shapes in CMS-173).
10. Q3 is not neutral: **fixed** (now Q4, with plain costs and what each option changes in the slices; the `stage-b.md:2844` record noted).

Geometry-and-UX critic:
1. A move changes the zone's size when each edge snaps alone: **fixed** (5.3; unit and property tests).
2. A move goes nowhere in a full tiling: **fixed** (choice 7, 4.4: move only with room, no move cursor otherwise; swapping is later work).
3. "A neighbour that shares a whole side" leaves gaps in ordinary tilings: **fixed** (4.9: exact cover of one side by several zones; L-shape and stacked tests).
4. Leaving the preset is driven by events: **fixed** (4.10: the preset is worked out at commit points; `withBoxes` returns the same draft when equal; a no-op press records nothing).
5. Undo can remove the focused element: **fixed** (Undo is by button only, soft-disabled, so it keeps the focus).
6. The touch design does not work: **fixed** (only handles carry `touch-action: none`, from render; the body selects on click).
7. Tolerance and handles break on very wide or thin frames: **fixed** (4.5: the 48 px rules; 4.13: tolerance capped at 200 bp; 3840 × 270 unit cases).
8. "Touching" is undefined at end points, and a typed hairline blocks drags: **fixed** (4.5: overlap of more than 0 bp, plus joining within the tolerance; 2 × 2 and hairline tests).
9. A fixed x-then-y clamp lands far from the pointer: **fixed** (5.4: both orders, the nearer kept; test).
10. `lostpointercapture` reverts finished drags: **fixed** (same as code-truth 5).
11. The least size ignores screens that use the layout: **fixed** (5.5: floor over the chosen shape and assigned screens, in slice 1; the Split hint names the area).
12. An unreadable band is not dirty: **fixed** (same as code-truth 7).
13. The preview goes blank with the wrong message: **fixed** (same as code-truth 3; component test).
14. History keyed on object identity is wiped by a no-change re-read: **fixed** (4.12, 6.3: keyed on `updatedAt`, kept across the person's own save).
15. Undo leaves the field group open: **fixed** (same as code-truth 6).
16. In-zone labels are hidden where they matter: **fixed** (same as checks-and-rules 9).
17. A mouse needs two presses to drag an unselected zone: **fixed** (6.4: a mouse or pen press selects and starts the drag; touch taps first).

No critic point was rejected outright. Two were taken in part:
- Scope 8: `overlapsOf` stays, but only to name the overlapping zone in live text.
- Checks-and-rules 3: the remaining blind spot goes to Q6 rather than being closed by a check.
