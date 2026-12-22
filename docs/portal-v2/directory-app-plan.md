# Portal v2: the Directory app (implementation plan)

Date: 2026-12-21. Status: **DECIDED**, 2026-12-21. Card CMS-142. Michael answered section 11 in chat on 21 December 2026, taking the recommended option for every question ("Accept all", "a) Refusal code"): see section 11's "Answered" paragraph. He also chose the start order: what does not need manifest version 7 starts from `main` now, and the contracts and migration wait for wayfinding step 3.1 to merge ("Start what's independent"). The name "Directory" was agreed by Michael on 21 December 2026, in chat. Every claim about code or documents was read at `origin/main` `41833a8c`, plus the unmerged wayfinding branch `claude/wayfinding-3-1-manifest` at `ee44eb49` where named. Nothing was run. Claims about how text renders on a screen are marked "unverified pending runtime" and listed in section 12.

Revised on 2026-12-21 after a review by Fable 5.2, which checked the citations against the code: two citations corrected, section 6.3 and the build plan made neutral on Q8, the missing costs of a new manifest version added to the build plan, and one question added (Q11, the size of a manifest). Fable's recommendations were given to Michael in chat, and he took them (section 11).

Precedent: the web page app (CMS-18), planned in `stage-c-web-pages.md`, which added an app type across every layer: contracts, migration, API, manifest, player and portal. This plan follows its layout.

**What it delivers.** An operator builds a tenant directory board in the Apps section, as a new built-in app type, Directory. It is a titled table that they edit in the portal like a spreadsheet: one row per tenant, with up to three columns (for example an arrow, a level and a tenant name). They choose colours, a fixed row spacing and a sort order. Adding or removing a tenant no longer means re-spacing every row by hand, because the player lays the rows out. A directory goes into a playlist like any app. It fills a whole screen, or one zone of a layout next to a logo, a title or a video.

**Model in five sentences.** A directory is one app row of a new type, `directory`, whose settings hold the title, the column headers, the rows and the style. The shared renderer (`packages/app-render`) draws it from the box it is given: the same code in the portal preview and on the screen. When the rows do not fit, it shrinks the text, adds columns or pages through the rows (section 4.3, question Q6). Released players reject a manifest that holds an app type they do not know, so the first push of a directory needs a new manifest version and a player release (section 6.4). A logo or background image is not part of the first build unless Michael chooses otherwise (section 7): a layout zone can hold the logo today.

**Not in this plan** (with the seam each one keeps):
- Directory data fed from other systems (a spreadsheet link, a booking system): that is outside data, CMS-3's review. Paste and CSV import of section 5.3 cover the client's case by hand.
- Touch, search and a "you are here" map: that is the Wayfinding app (CMS-117, `docs/wayfinding-plan.md`), whose resting screen has its own directory panel (`docs/wayfinding-plan.md:317`). Section 4.6 says why the two are built separately.
- Several tables with different headers inside one app. Example (a)'s two sections become two directory apps in two zones of a layout (section 2).
- Fonts other than the renderer's system font stack (`packages/app-render/src/render.ts:33`).

---

## 1. What exists today

- **App types.** Six built-in types (`packages/contracts/src/app.ts:7-10`), whose list is the twin of the database's `app_type_known` check. That check was created in `db/migrations/0007_stage_b_apps.sql:26` and widened under the same name for `web` in `db/migrations/0024_web_pages.sql:70-72`. The unmerged wayfinding branch widens it again, for `wayfinding`, in migration 0030 (`ee44eb49`, `db/migrations/0030_wayfinding_on_screens.sql`). `LIBRARY_APP_TYPES` is every type an app row may have; `APP_TYPES` is the built-in apps that the Apps page and the manifest's `app` item read (`packages/contracts/src/app.ts:12-21`).
- **What an app shows.** `AppContentSchema` is a discriminated union of the six types, each a strict object (`packages/contracts/src/app.ts:100-109`). It is the body of the create and edit requests and of the app's answer (`:111-153`). The database checks only that settings are an object of at most 4,096 bytes (`app_settings_shape`, `db/migrations/0007_stage_b_apps.sql:30-32`); the contract validates every write (`:21`).
- **Settings are flat.** The contract states the invariant: "settings objects are flat (string and boolean values only)" (`packages/contracts/src/app.ts:40-43`). Two comparisons rely on it:
  - The push comparison, `sameContent`, compares settings key by key with `===` (`packages/domain/src/push.ts:152-166`), called for every app item (`:237`). An array value would never be `===` another array, so a directory would always count as changed: the screen would always show "push needed". The function reads settings as `Record<string, unknown>` (`:159-160`), so the compiler would not flag an array; only a test would. It never uses `JSON.stringify`, because a stored jsonb value comes back with its keys in another order (`:154-155`). jsonb keeps the order of an array, not of an object's keys, so rows held as arrays of cells compare more simply than rows held as objects.
  - The portal's own `sameContent` does the same over strings and booleans (`apps/portal/src/lib/apps.ts:129-146`). With an array, the editor would always count as unsaved. It is typed `string | boolean` (`:136-137`), so an array setting fails to compile there, which at least shows where the change is needed.
- **The manifest app item** carries a copy of the content and no `assetId`, "an app is not media and never gets a download URL" (`packages/contracts/src/manifest.ts:185-198`). It embeds `AppContentSchema` (`:195`) and is part of version 3 (`:200`), and of the item unions of every later version, for example version 6 (`:433-437`). Players parse every version with strict objects. A new version is cut "whenever a released player would reject the document" (`docs/player-protocol-v1.md:507`). An app item of an unknown type passes the version check and then fails the schema: a released player reports the manifest as `malformed`, not as an unsupported version (`packages/contracts/src/manifest.ts:711`, `:741-748`). It keeps its last content in both cases (`docs/player-protocol-v1.md:502-506`).
- **Manifest versions.** Versions 1 to 6 are on `main` (`packages/contracts/src/manifest.ts:27-32`). The server writes the lowest version that fits (`packages/domain/src/manifest.ts:53-59`). Version 7 is taken on the wayfinding branch (`ee44eb49`) for the `wayfinding` item kind. That branch also amends the version rule: dated events and layouts in schedules move to the version after wayfinding's (its diff of `docs/player-protocol-v1.md:507`). The database lists the versions a stored manifest may have (`publication_manifest_shape`, last widened in `db/migrations/0024_web_pages.sql:102-106`).
- **The device's stored records.** A device stores a manifest version only once its supervisor's stored-state level holds it. A new version is read for one release before it is written (`packages/contracts/src/manifest.ts:546-553`). `DEVICE_STORED_MANIFEST_VERSION` is 6 (`packages/player-state/src/records.ts:51`). So a new version costs the Linux device two releases. The wayfinding branch defers version 7's stored format to its step 3.3, "with its two device releases" (commit message of `ee44eb49`).
- **The renderer.** `packages/app-render` draws every built-in app for the player and the portal preview, with no network and no HTML strings (`packages/app-render/src/index.ts:1-4`). A build check fails on `innerHTML`, `fetch(`, `import(` and the like (`docs/portal-v2/stage-b.md:543`). `renderApp` (`packages/app-render/src/render.ts:352`) draws each type through the switch in `build` (`:334-349`). It reads `textColour` and `backgroundColour` from every type's settings (`:353`). A `ResizeObserver` sizes everything from the root's own box (`:400-417`). The readability floor is one twelfth of the short side, and text may shrink to one twenty-fourth before it is cut (`:407-412`; `docs/portal-v2/stage-b.md:519`). `fit.ts` holds the binary search for the largest font size that fits (`packages/app-render/src/fit.ts:1-29`).
- **The player** draws an app item with `renderApp` inside a layer (`apps/player-web/src/ui/presenter.ts:807-830`) for the item's time on screen.
- **API.** `apps/api/src/routes/apps.ts` creates, edits and deletes built-in apps. The type is fixed for life (`:121-123`), and an edit replaces the whole settings object (`:137`). On `main` its statements leave out only the `web` type (`IS_BUILT_IN_APP` is `a.type <> 'web'`, `apps/api/src/web-page-rows.ts:36`). The wayfinding branch does not touch the API yet, so that sentence goes stale when wayfinding's routes land. The audit details of `app.create` and `app.delete` name the type; `app.update` names the top-level fields changed, never the content (`apps/api/src/routes/apps.ts:93`, `:152`; `packages/contracts/src/audit.ts:514-528`).
- **Portal.** The Apps page filters by `APP_TYPES` (`apps/portal/src/features/apps/AppsPage.tsx:258-263`). The create dialog offers one tile per type (`apps/portal/src/features/apps/CreateAppDialog.tsx:130`). The editor has one settings block per type (`apps/portal/src/features/apps/AppEditor.tsx:304-488`). Its preview is the player's renderer (`apps/portal/src/features/apps/AppPreview.tsx:13-42`), in a landscape shape, a portrait shape or the shape of one of the organisation's screens (`apps/portal/src/lib/apps.ts:317-329`); there is no square shape. A field error is filed under the third segment of its path, `content.settings.<field>` (`apps/portal/src/lib/apps.ts:212-218`), so an error inside an array (`content.settings.rows.3.name`) would fall to the form as a whole. The portal prints in one place: the wayfinding link code (`apps/portal/src/features/wayfinding/LinkCodeDialog.tsx:46`, `apps/portal/src/features/wayfinding/wayfinding.css:157`). It writes CSV in one place, the playback report (`apps/portal/src/features/reports/saveCsv.ts`), and reads CSV nowhere.
- **Layouts** have up to four zones (`packages/contracts/src/limits.ts:137`). An app fills its zone like a screen.

## 2. The use case

Clients keep tenant directories in Google Slides today. Each row is a separate text box placed by hand over a striped background, so adding or removing a tenant means re-spacing every row.

**(a) Square 1:1 board.** A logo and the title "276 FLINDERS STREET". Below it, two sections side by side, each with a coloured header bar: "LVL TENANTS - A to G", and a second company's "LVL TENANTS". Each row is a direction arrow (left or right), a level and a tenant name. The long list is split across two slides, A to G and H to Z. The second section sits above a logo and a tagline.

As built with this plan: a layout of four zones on a square screen. Zone 1 holds the logo and title, as an image, or a Text app. Zones 2 and 3 hold two Directory apps, each with three columns (arrow, level, tenant). Zone 4 holds the logo and tagline image. The A to G and H to Z split is either one A to Z directory that pages through its rows (section 4.3), or two directories, A to G and H to Z, in one zone's playlist. The two side-by-side directories must use the same font size and row height to look like one board. That needs the fixed row count or the fixed text size of section 3.3, not independent auto-fit.

**(b) Portrait board.** A title bar "CARLOW HOUSE | 289 FLINDERS LANE", a header row "LVL | TENANTS - A to Z", and about 21 rows of level and name, evenly spaced, with empty striped rows below them.

As built with this plan: one Directory app full screen, two columns, A to Z, with a fixed number of row slots (say 26). The 21 tenants fill the first 21 slots and the last 5 are drawn empty and striped. A new tenant takes a slot and nothing moves.

## 3. A directory: the settings

The shape the settings take is question Q2 (flat, or with a row array), and the limits are Q3. This section lists what the settings must say, whatever the shape.

### 3.1 Content

| Field | Rule |
|---|---|
| Title | Optional, one line, at most 80 characters (the QR caption's limit, `packages/contracts/src/app.ts:29`). Drawn in a title bar above the header row. Empty leaves the bar out |
| Columns | 1 to 3. Each has a kind, `text` or `arrow`, and a header of at most 40 characters (may be empty). At most one `arrow` column. The last `text` column is the wide one (the tenant name); the others size to their content |
| Rows | 0 to N (Q3). A row has one cell per column: a `text` cell is one line of at most 80 characters; an `arrow` cell is one of `none`, `left`, `right`, `up`, `down`, `up-left`, `up-right` |
| Sort | `manual`, `a-z` (by the wide column) or `level` (by the first text column that is not the wide one). Q4 says whether the portal applies it on save or the renderer applies it on the screen |

Text cells follow `appTextSchema` (`packages/contracts/src/text.ts:65-77`): trimmed, no control or text-direction characters, well-formed. The cells are tenant content under row-level security, like every app's settings. They never reach an audit row: `app.update` names only `content` (`apps/api/src/routes/apps.ts:152`).

### 3.2 Style

| Field | Rule |
|---|---|
| Background colour | `ColourSchema` (`packages/contracts/src/app.ts:34-35`) |
| Text colour | As above |
| Title bar colour, title text colour | As above |
| Header row colour, header text colour | As above |
| Row stripe colour | As above: every second row slot is drawn in it, empty slots included. The same as the background means no stripes |
| Row slots | `auto` (as many rows as there are, sized to fill the box) or a fixed number from 5 to 40. Fixed slots give even gaps that do not move when a tenant is added: the "fixed row gap" of example (b) |
| Text size | `auto` (the largest size at which every row fits its slot) or one of a few fixed steps relative to the slot height. A fixed step lets two directories in two zones match |
| Overflow | Q6: what happens when the rows do not fit at the smallest allowed size |
| Time per page | Only with paging: 5 to 60 seconds |

`textColour` and `backgroundColour` keep their names, because `renderApp` reads both from every type (`packages/app-render/src/render.ts:353`). The contrast warning the editor gives for text and background (`apps/portal/src/lib/apps.ts:285-303`) is given for each colour pair: title, header and row text against their fills, the stripe included.

### 3.3 What the settings leave out on purpose

- Per-row colours, bold or icons other than the arrow: the client's boards do not use them, and each would add a contract field.
- Column widths: the renderer sizes them (section 4.2).
- Merged cells, multi-line cells: a tenant name is one line, shrunk to fit.

## 4. Drawing it: `packages/app-render`

A new builder, `directory(root, settings, ctx)`, joins the switch of `build` (`packages/app-render/src/render.ts:334-349`), in its own file (`directory.ts`) so `render.ts` stays readable. It keeps every rule of the package: DOM calls only, text through `textContent`, styles through `style.setProperty`, arrows as SVG built with `createElementNS` as the QR code is (`docs/portal-v2/stage-b.md:536-540`). It does not use Unicode arrow characters, whose look depends on the device's fonts.

### 4.1 Layout

- The root keeps its padding of 4% of the short side (`packages/app-render/src/render.ts:405-406`). Inside it, from the top: the title bar, the header row, then the row slots, which share the rest of the height evenly.
- A row slot's height is the remaining height divided by the slot count: the row count with `auto`, else the fixed count. Empty slots are drawn, striped, with no text.
- The text is left-aligned (the root centres text for the other types, `packages/app-render/src/render.ts:361`). The level column is right-aligned or centred, so "2" and "12" line up.

### 4.2 Fit

- **One text size for every row.** A directory with each row fitted on its own would look ragged. The builder finds the largest size at which the longest cell of every column fits its column and the row fits its slot. This is a search over the size, as `searchFontSize` does (`packages/app-render/src/fit.ts:1-12`), with a test that measures the whole table at that size, not one element. Narrow columns take their content's width at that size; the wide column takes the rest.
- **The readability floor.** The other types never go below one twelfth of the short side (`packages/app-render/src/render.ts:407-412`). On a portrait 1080 x 1920 screen that is 90 px, so about 17 lines at the package's line height of 1.15 (`packages/app-render/src/render.ts:367`); example (b) needs 23 (the title, the header and 21 rows). On a square 1080 x 1080 zone it is about 9 lines. A directory needs a floor of its own, for example one fortieth of the short side (27 px on 1080). The number needs a look on a real screen (section 12) and is part of Q5.
- **Text size fixed.** With a fixed step, the size is a share of the slot height and is not searched. A name too long for its column is shrunk on its own, down to the floor, then cut with an ellipsis. The portal warns about each such row (section 5.4).
- **Overflow.** `onOverflow(true)` (`packages/app-render/src/render.ts:20-21`) is called when the rows need a size below the floor, or (with paging) never, since paging takes them.

### 4.3 Overflow: three ways, question Q6

| Way | What the screen does | Good for | Cost |
|---|---|---|---|
| **Page** | Rows that do not fit at the floor go to page 2, 3 and so on. Each page is shown for the time per page, then the next; a small "1 / 2" in the header row. The page is chosen from the clock (`env.now()`, `packages/app-render/src/render.ts:15-16`), so it carries on across turns and both zones of example (a) change page together | Long lists, example (a)'s A to G and H to Z | A visitor may wait for their page. The item's time on screen should be a whole number of pages: the portal can suggest it but cannot be sure, because the page count depends on the screen's size (section 5.5) |
| **Shrink** | Every row on one page, at whatever size fits, down to the floor of the other types' last resort (one twenty-fourth of the short side) | A list a little too long | Text gets small; past the last resort rows are cut |
| **Columns** | On a wide box, the rows flow into two or three columns side by side, each with its own header row, before any page is added | Landscape screens with short names | Only helps when the box is wide; in a portrait box it does nothing |

They combine: for example columns first, then paging. Whichever is chosen is drawn by the player, so it is player behaviour (Q6).

Paging inside one item uses the existing per-second timer (`everySecond`, `packages/app-render/src/render.ts:385-393`). It starts no new timer kind, and `dispose` stops it as for the clock (`packages/app-render/src/render.ts:423-428`). With reduced motion the pages change with no transition.

### 4.4 Sort

If the renderer sorts (Q4), it uses `Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' })`, so "2" comes before "12" and case does not matter. Levels such as "G", "LG", "M" and "B1" sort as text with numbers. A board that needs basement before ground before level 1 uses manual order. Two browsers with different ICU data could order unusual names differently (unverified pending runtime). That is one reason to sort in the portal on save (Q4, option a).

### 4.5 Tests

Pure parts in Node, as the package does today (`docs/portal-v2/stage-b.md:487`): the slot arithmetic, the page split, the sort and the size search against a fake measure. The DOM parts in the browser-mode component tests the portal already runs. A fixture per example (a) and (b) at 1080 x 1080, 1080 x 1920 and 1920 x 1080, plus a zone of a layout.

### 4.6 Separate from Wayfinding

The Wayfinding app's resting screen has its own directory panel, which pages through itself and shows level, walking time and a direction arrow per row (`docs/wayfinding-plan.md:317`), built in its step 3.2 (`:491`). The two are built separately: Michael saw them as two separate apps and agreed on 2026-12-21 ("Yes, start them"). Wayfinding's panel lists places from a map, with routes worked out on the screen, and is one part of the map's drawing. A directory is an operator's own table that fills its box. Their settings, manifest items and editors share nothing. Both reuse the existing size search (`packages/app-render/src/fit.ts:1-29`) and nothing more is designed to be shared. If an identical piece shows up once both exist (an arrow shape, the choice of page by the clock), a later change can pull it into one helper.

The word "directory" then means two things in the portal: the Directory app, and the directory panel of a Wayfinding screen. Wayfinding's portal copy can call its panel "the list of places" if that confuses operators.

## 5. The portal editor

The Directory editor is the existing app editor (`AppEditor.tsx`) with a settings block for the new type, like every other type. Its table is the large part. The work is frontend, so the round also applies `.agents/skills/web-design-guidelines/` (`AGENTS.md` section 6).

### 5.1 The grid

- A table of text inputs, one row per tenant, with one column per directory column; an arrow column is a select with the seven arrows drawn as icons and named in words ("Left", "Up and right").
- **Add row**: a button below the table, and Enter in the last cell of a row adds a row under it.
- **Delete row**: a button per row, with an Undo toast rather than a confirmation (the row is in the draft until Save).
- **Reorder** (only with manual sort): Move up and Move down buttons on each row, and also drag. Drag alone is not keyboard-accessible.
- **Columns**: a small section above the grid to set 1 to 3 columns, each column's kind and header. Removing a column asks first, since it drops that column's cells.
- Keyboard: Tab moves through cells as in any form. Arrow keys between cells, as in a spreadsheet, is a later improvement, since a grid that captures arrow keys needs the ARIA grid pattern done fully.
- Errors land on the cell (`content.settings.rows.3.cells.1`). Today's error filing takes only the third path segment (`apps/portal/src/lib/apps.ts:212-218`), so it needs a row-and-cell case.
- The draft and its held save are the editor's (`useDraftSave`, `apps/portal/src/features/apps/AppEditor.tsx:114-136`); the held-save table (`apps/portal/src/draftSaves.test.tsx`) gains the directory's case. The draft comparison (`apps/portal/src/lib/apps.ts:129-146`) must compare rows cell by cell (Q2).

### 5.2 Sort

A segmented control: Manual, A to Z, By level. Under Q4 option a, choosing A to Z or By level reorders the grid at once and keeps it sorted as rows are added; manual order keeps the grid's order. Under option b the grid keeps the order the operator typed, and the preview shows the sorted result.

### 5.3 Paste and CSV

- **Paste**: pasting into a cell, with text that holds tabs or line breaks (what Excel, Numbers and Google Sheets put on the clipboard), fills the grid from that cell, adding rows as needed. Only `text/plain` is read. Before it applies, a short summary says "Adds 18 rows, replaces 3", with Undo after.
- **CSV import**: a button that reads a `.csv` or `.tsv` file in the browser and opens the same summary. Nothing is uploaded; the server sees only the resulting settings, validated as any save.
- Parsing: a small parser in the portal for quoted fields, commas, tabs and line breaks. It refuses past the row limit (Q3) with a plain message and drops leading and trailing blank lines. A header row is detected only when the operator ticks "First row is headers". The parser reads text the operator chose, in their own browser, and writes only to the draft; the server validates every cell as it does today.
- **Arrow column from text**: "L", "Left", "←" and "R", "Right", "→" map to the arrows; anything else is left as `none`, and the summary says so.

### 5.4 Live preview

- `AppPreview` already draws any `AppContent` with the player's renderer (`apps/portal/src/features/apps/AppPreview.tsx:19-42`); the directory needs no change there, beyond the type joining the union.
- The preview shapes gain "Square 1080 × 1080" (`apps/portal/src/lib/apps.ts:317-329`). Example (a) has no other way to preview a square board unless the organisation already has a square screen.
- With paging, the preview shows the page count and Previous and Next buttons, so the operator can check each page without waiting. This needs the view to accept a page override, an option of `AppEnv` used only by the portal.
- With fixed text size, a note lists the rows whose names were shrunk or cut on the chosen shape.

### 5.5 The time on screen

The playlist item's time on screen is set in the playlist, not the app. With paging, the editor tells the operator how many pages each preview shape needs ("On Portrait 1080 × 1920: 2 pages, 30 seconds"). As built (slice 6d), the hint covers the preview shape chosen in "Preview on", not every shape at once: each shape would need its own layout run. The playlist editor can suggest that time when a directory is added. A turn shorter than all pages shows only the first pages that fit; the next turn carries on from the clock (section 4.3).

### 5.6 Print view

Two possible meanings; Michael to say which is wanted (Q9):
1. **A checking list**: the rows as a plain black-on-white table on A4, for a building manager to mark up. Printed from the editor with `window.print()` and a print stylesheet, as the wayfinding link code is (`apps/portal/src/features/wayfinding/LinkCodeDialog.tsx:46`, `apps/portal/src/features/wayfinding/wayfinding.css:157`).
2. **The board on paper**: the preview at A4 or A3 for the glass case at reception, drawn by the renderer into a print-sized box. This needs a print-only page with its own route in the route manifest (`apps/portal/src/routes.manifest.ts`) and its accessibility scan. Colours print only where the browser prints backgrounds, which the operator must switch on (unverified pending runtime).

### 5.7 Elsewhere in the portal

- The create dialog's tiles and the Apps page's filter read `APP_TYPES` (section 1); the directory needs an icon (`apps/portal/src/features/apps/appIcons.ts`) and a label.
- `defaultContent` (`apps/portal/src/lib/apps.ts:59`) gives a new directory a title, two columns ("LVL", "TENANTS") and three example rows, so the preview is not empty.
- The dialog and page accessibility scans (`apps/portal/src/dialogs.a11y.test.tsx`, `apps/portal/src/pages.a11y.test.tsx`) cover the editor with a directory open.

## 6. Contracts, manifest, API and database: the cost

### 6.1 Contracts

- `'directory'` joins `APP_TYPES` (`packages/contracts/src/app.ts:8`) and therefore `LIBRARY_APP_TYPES` (`:19`), unless Q1 chooses an item kind of its own.
- A `DirectorySettingsSchema` and a seventh arm of `AppContentSchema` (`:101-108`), strict as the others. Its shape is Q2; its limits Q3.
- The flat invariant (`:40-43`) is broken by a row array. Either it is changed to say "flat, except `rows`, compared element by element", and both comparisons (`packages/domain/src/push.ts:157-166`, `apps/portal/src/lib/apps.ts:134-146`) learn to compare arrays, or the rows are kept flat (Q2, option c).
- A byte limit in the contract, matching the database's size check (section 6.2), so that content the contract accepts never fails that check. Character limits alone do not do it: 100 rows of 80-character cells can be larger than 32 KB once encoded. What the API answers when the database check refuses a row is unverified pending runtime.
- Contract tests in the style of `packages/contracts/src/contracts.test.ts`: a valid directory, every refused form, the limits.

### 6.2 Database

- `app_type_known` widened by a new migration, under its own name, as 0024 did (`db/migrations/0024_web_pages.sql:70-72`). If wayfinding's 0030 has merged by then, the new list must keep `'wayfinding'` (`ee44eb49`, 0030 section 1). The new file takes the next number above `origin/main`'s, at least 0031 (`npm run check:migrations`).
- The settings size check, `pg_column_size(settings) <= 4096` (`db/migrations/0007_stage_b_apps.sql:30-32`). At about 60 bytes a row (an arrow, a level and a 30-character name, with jsonb's keys), 4 KB holds about 60 rows. That covers example (b)'s 21 rows. A building with 80 tenants would not fit. That figure is an estimate, unverified pending runtime: it depends on the shape of Q2 and on whether the check sees the compressed size. Q3 decides whether the limit stays.
- If a manifest version is added: `publication_manifest_shape` widened to list it (`db/migrations/0024_web_pages.sql:102-106`), as 0007, 0011 and 0024 did.
- **The size of a whole manifest.** The same check caps a stored manifest at 500 items and 1 MiB (`db/migrations/0024_web_pages.sql:110-111`). Each app item carries a full copy of its settings (section 1). The browser route allows 200 items by default (`packages/contracts/src/limits.ts:77`; `docs/player-protocol-v1.md:495`), so 200 apps at the 4 KB maximum come to about 819 KB, which fits. If a directory may be 32 KB (Q3 b), about 33 large directories in one publication exceed 1 MiB. No publish refusal code covers size (`PUBLISH_REJECTION_CODES`, `packages/contracts/src/playlist.ts:334`), so the publish would fail at the database check. That is Q11. The item limit can already be raised to 500 (`packages/contracts/src/limits.ts:128`), and above 256 items of 4 KB the cap can be reached today. That edge exists already and is noted, not new.
- The database checks whose twins the contract holds are listed in `tests/integration/twins-registers.ts:118-119` (`app_settings_shape`, `app_type_known`). A changed or new check updates that register.
- Each such migration needs a `-- Locks:` line (ACCESS EXCLUSIVE on `app`, and on `publication` if its check changes, as 0024's says, `db/migrations/0024_web_pages.sql:46-54`), an entry in `db/upgrade-tests.json`, and a test that every existing row passes. No grant changes: `tinnox_app`'s INSERT, SELECT and UPDATE on `app` (0007) cover a new type.

### 6.3 API

No new route. The directory is a built-in app, so `apps/api/src/routes/apps.ts` creates, edits, lists and deletes it unchanged. Its statements leave out only `web` on `main` (`apps/api/src/web-page-rows.ts:36`; section 1). The cross-organisation and roles-matrix tests (`tests/integration/cross-org.test.ts`, `tests/integration/roles-matrix.test.ts`) already cover the routes; they gain a directory fixture. Audit stays `app.create`, `app.update`, `app.delete`, with the type and field names only (`packages/contracts/src/audit.ts:514-528`). An edit sends the whole settings object (`apps/api/src/routes/apps.ts:137`), so one cell changed sends every row. At 4 KB that is nothing.

Whether the publish path refuses a directory for a screen whose player cannot read it is Q8. A push today judges the screen's route, not its player build: a player declares nothing about itself except `player.version` (`docs/player-protocol-v1.md:500`). Web items are refused by a route flag (`web_pages_not_enabled`, `:495`), and wayfinding's branch adds another route flag (`ee44eb49`, `packages/contracts/src/capability.ts`). A route flag cannot tell an old player from a new one on the same route. Judging the build each heartbeat reports would be a new mechanism; wayfinding left that same question open for its step 3.3 (`docs/wayfinding-plan.md` section 14.18 at `ee44eb49`).

### 6.4 Manifest and player

- **Why a new version.** The manifest app item embeds `AppContentSchema` strictly (`packages/contracts/src/manifest.ts:190-197`). A released player's copy of that schema has six types. A manifest with a directory in it is refused as `malformed` (`:741-748`), and the player keeps its last content (`docs/player-protocol-v1.md:502-506`). By the version rule (`docs/player-protocol-v1.md:507`) that means a new manifest version, which the server writes only when a directory is in the publication, as `manifestVersionFor` does for web items (`packages/domain/src/manifest.ts:53-54`).
- **Freezing the older versions.** If `AppContentSchema` itself gains the type, every version that embeds it would accept a directory too (`packages/contracts/src/manifest.ts:195`, `:200`, `:433-437`), and so would the schema of a player's stored records, which is the full manifest union (`:553`). The older versions would then need a frozen copy of the six-type union, so a contract change cannot widen a frozen version. That is versions 3 to 6. Version 7 joins them, unless Directory rides in version 7 before any player reads it (Q7). Then version 7's app item takes seven types from the start. That is part of Q1.
- **A new version's other branches.** A new version also needs its case in the helpers that read every version, such as `manifestRuns` and `manifestZones` (`packages/contracts/src/manifest.ts:576`, `:628`), as version 7 did on the wayfinding branch. It may also need a case in the backup-restore check, which wayfinding's version 7 extended (`ee44eb49`, `scripts/backup-restore-check.sh`). Whether a version with no new file needs one there is not checked.
- **Which number.** Version 7 is wayfinding's (`ee44eb49`). Directory takes version 8, or rides in version 7 if version 7 is not yet frozen by a released player when Directory ships (Q7).
- **Player releases.** `player-web` gains the type (the renderer), the new version in `parseManifest` (`packages/contracts/src/manifest.ts:692-751`) and its tests. A Chrome-tab player takes it when its page is reloaded (`docs/player-protocol-v1.md:502`). A Linux device needs a signed release. If the version is new to the device's stored records, it needs two releases (`packages/contracts/src/manifest.ts:546-553`, `packages/player-state/src/records.ts:51`). That is fewer if Directory shares a version whose two releases wayfinding already plans (Q7).
- **The presenter.** With Q1 option a, nothing changes in `presenter.ts`: an app item is drawn by `renderApp` (`apps/player-web/src/ui/presenter.ts:807-830`). With option b, a new item kind adds a branch there, in the push comparison and in the item helpers, as web items and wayfinding did (`packages/contracts/src/manifest.ts:489-501`).

## 7. A logo or background image

Example (a) has two logos and example (b) none. A logo inside the app needs a media reference. The web page's fallback image is the precedent, and it shows the full cost:

- A column on `app` with a composite foreign key into `media (id, org_id, is_page)`, a check that only the one type uses it, an index for media deletes, and a column grant (`db/migrations/0024_web_pages.sql:64-97`).
- The manifest item carries the image's id, type, size, SHA-256, fit and pixel size, so the player downloads and checks it with the other assets (`ManifestWebFallbackSchema`, `packages/contracts/src/manifest.ts:399-410`). A plain app item has no `assetId` "on purpose" (`:185-189`), so the item gets a new field or a kind of its own.
- `publication_asset_guard` widened so the image gets its `publication_asset` row; without it the player cannot download the image, retention does not keep it and "where is this used" does not see it. For web pages this took a migration the build plan had not foreseen (`db/migrations/0025_publication_asset_web_fallback.sql:4-16`).
- The delete rule: an image a directory uses cannot be deleted, and the "where is this used" list names the directory.

Today, without any of that, example (a)'s logos go in layout zones as images (section 2), and example (b) needs none. Whether v1 includes a logo or background image is Q10.

## 8. The two alternatives

### 8.1 Render the table to an image

The portal draws the board (with the same renderer, into a canvas) at the screen's size and uploads it as an image to the media library.

- **Avoids:** a new manifest version, a player release, any change to the push comparison, and the frozen-schema work of section 6.4. Every released player shows images.
- **Costs:**
  - The table must still be stored to be edited again. That means the app row of a new type anyway (the `app_type_known` and size questions remain; the manifest ones go), or a source kept beside the media row, which no table has today.
  - Each edit uploads a new file. The media routes have no "replace the file of this item" (`apps/api/src/routes/media.ts`), so every playlist that held the old image must be pointed at the new one, or a replace route added (a new write path for media, with its audit and tests).
  - One image per size: a board for a square zone and a portrait screen is two images. Text is scaled with the image, so it is sharp only at the size drawn.
  - Paging becomes several images in a playlist; the "fixed row gap" stays, since the drawing does it.
  - The canvas draws text with the portal computer's fonts, which differ between operators' machines (unverified pending runtime).
  - The image pipeline was built for photographs: the upload is checked and re-encoded by the media worker. A JPEG of thin text may show artefacts; PNG avoids them (unverified pending runtime).

### 8.2 Use a web page

The client keeps the table in a published Google Sheet (or any page) and shows it as a web item (CMS-18).

- **Avoids:** everything new in TINNOX. It exists today.
- **Costs:**
  - Web pages are off per organisation until TINNOX staff switch them on, with a checklist that includes supervised pilot devices and a written answer on DEC-13 (`docs/portal-v2/stage-c-web-pages.md` sections 4.2 and 7).
  - The screen loads the page live every turn and needs the internet. If the page cannot be loaded, the screen shows the fallback image or moves to the next item (`stage-c-web-pages.md`, "What it delivers").
  - In a layout zone, a page must allow being framed; Google's pages may refuse it (unverified pending runtime). Example (a) is a layout.
  - The look is whatever the page's own styles give: no striped slots, no fit to the box, no control over row spacing from the CMS. The client would still be editing a spreadsheet, not the board.
  - The address is treated as a secret, and the client's data sits with a third party they chose (DEC-49's decision H).

## 9. Limits (proposed; Q3)

| Limit | Value | Why |
|---|---|---|
| Columns | 1 to 3, at most one arrow | Both examples |
| Rows | 100 (or about 60 if the 4 KB check stays) | An office tower's tenant list; the client's largest board is A to Z over two slides |
| Cell text | 80 characters | A long company name on one line |
| Column header | 40 characters | "TENANTS - A to Z" |
| Title | 80 characters | "CARLOW HOUSE \| 289 FLINDERS LANE" |
| Row slots | auto, or 5 to 40 | Example (b) has about 26 |
| Time per page | 5 to 60 seconds | Long enough to find a name |
| Readability floor | one fortieth of the short side (to confirm on a screen) | Section 4.2 |

## 10. Build plan

Models as for CMS-18: Sonnet for mechanical pieces, Opus 5.5 for ordinary steps, Fable 5.2 for the design-heavy ones; the reviewer is never the builder's model. The steps assume Q1 option a. Option b adds a branch to steps 1, 3 and 4. Section 11 is answered; section 10.1 gives the routing of each slice.

| # | Step (one pull request each) | Files | Needs | Build / review |
|---|---|---|---|---|
| 1 | Contracts: the `directory` type and settings (Q2, Q3), with a byte limit that matches the database check; the frozen older app union; the new manifest version (Q7) and its cases in `manifestRuns`, `manifestZones` and `parseManifest`; the flat invariant's new wording and a test that the push comparison sees one changed cell; with Q8 a, the publish refusal code; with Q11 a, the size refusal code; the protocol document's version rule | `packages/contracts`, `packages/domain` (push comparison, `manifestVersionFor`), `docs/player-protocol-v1.md` | Answers | Opus / Fable |
| 2 | Migration: `app_type_known`; the size check (Q3); `publication_manifest_shape`; Locks line; upgrade test; the twin register (`tests/integration/twins-registers.ts`); for a new version, the backup-restore check if it needs a case; grants snapshot unchanged | `db/migrations`, `packages/db`, `db/upgrade-tests.json`, `tests/integration`, `scripts` | 1 | Opus / Fable |
| 3 | Renderer: `directory.ts` with layout, fit, overflow (Q6), sort (Q4), arrows; the page override for the portal; the fixtures of 4.5 | `packages/app-render` | 1 | Fable / Opus |
| 4 | Player: the new version read; the release; for the Linux device, the stored-state steps (Q7) | `apps/player-web`, `packages/player-state`, `apps/player-supervisor` | 1, 3 | Opus / Fable |
| 5 | API and publish: the directory fixture in the cross-organisation and roles tests; with Q8 a, the refusal for players that cannot read it; with Q11 a or b, the size refusal or the cap | `apps/api`, `tests/integration` | 1, 2 | Opus / Opus |
| 6 | Portal: the settings block, the grid, paste and CSV, sort, the square shape, page buttons, the time hint, print (Q9), scans | `apps/portal` | 1, 3; 5 to integrate | Opus / Opus (frontend round); Sonnet for the CSV parser's test table |
| G | The switch `DIRECTORY_APPS_ENABLED` (decided 2026-12-22): the API refuses creating a directory with it off, the portal hides the type, the release script passes it, on in test and end-to-end | Opus | Fable | S | No |
| 7 | End to end: create a directory by paste, push it to a screen and a layout zone, see both pages, edit a row, push again; a push to a player too old to read it (refused with Q8 a; with Q8 b, the screen's manifest error and the Overview hint) | `tests/e2e` | 2 to 6 | Opus / Fable |

Order: 1 first; then 2, 3 and 6 in parallel (no shared files); 4 after 3; 5 after 2; 7 last. A first look on a real screen at the floor of section 4.2 belongs between 3 and 6, with the fixtures of example (b) on a portrait screen at viewing distance.

### 10.1 Routing by slice

Drawn up by Fable 5.2 on 2026-12-21 from the answers of section 11 and agreed by Michael ("Yes, start them"). Fable builds only the hard or security-critical slices; everything Fable builds gets an Opus review; the reviewer is never the builder's model. The coordinating session runs on Opus 5.5.

| # | Slice | Build | Review | Size | Waits for wayfinding |
|---|---|---|---|---|---|
| 1a | Freeze the six-type app union for manifest versions 3 to 6 and the stored-record schema; the test that they refuse a directory | Fable | Opus | M | No |
| 1b | `DirectorySettingsSchema` (rows as string-cell arrays), its limits and byte limit, contract tests; exported, not yet in the union | Opus | Fable | M | No |
| 1c | Both `sameContent` comparisons compare arrays; the one-changed-cell test | Opus (Fable writes the test) | Fable (Opus for the test) | S | No |
| 1d | The seventh arm in `AppContentSchema` and `APP_TYPES`; version 7's app item takes seven types; `manifestVersionFor`; the protocol document | Opus | Fable | M | Yes (#256) |
| 1e | The type wired into shared lists (icon, label, `defaultContent`, fixtures), in 1d's pull request | Sonnet | Opus | S | Yes (#256) |
| 2 | Migration 0031: `app_type_known` keeping `'wayfinding'`, the directory-only size check, Locks line, upgrade test, twin register | Fable | Opus | M | Yes (#256) |
| 3a | Pure layout: slot arithmetic, the directory's floor, the whole-table size search, the page by `env.now()`; Node tests | Fable | Opus | M | No |
| 3b | `directory.ts`, the DOM builder: stripes, SVG arrows, paging on `everySecond`, the page override | Opus | Fable | M | No |
| 3c | Fixtures of examples (a) and (b) at three sizes and in a zone | Sonnet | Opus | S | No |
| 4 | Player test that a version 7 manifest with a directory draws; release coupling | Opus | Fable | S | Yes, step 3.3 |
| 5a | `manifest_too_large`: the code, the size measured before the insert, an integration test | Opus | Fable | M | No |
| 5c | The push plan (`GET /api/push`) learns the size refusal, so a screen whose manifest is over the cap shows the refusal instead of "pending" for ever (found in 5a's review; `docs/portal-v2/stage-a.md:183`). Lands before slice 2's 32 KB limit | Opus | Fable | S | No |
| 5b | Directory fixtures in the cross-organisation and roles tests; the Overview wording | Sonnet | Opus | S | Yes (#256) |
| 6a | Grid component: rows, columns, reorder, undo, sort on save | Opus | Fable | L | No |
| 6b | Paste and CSV parser with its summary (Sonnet writes the test table) | Opus | Fable | M | No |
| 6c | Square preview shape | Sonnet | Opus | S | No |
| 6d | Editor block, cell error filing, contrast pairs, page buttons, time hint, print list | Opus | Fable | M | Yes (#256) |
| 6e | Held-save table case, accessibility scans | Sonnet | Opus | S | Yes (#256) |
| 7 | End to end, including the old-player case | Opus | Fable | M | Yes, step 3.3 |

Order: 1a, 1b, 3a, 5a, 6a, 6b and 6c from `main` now, in parallel; then 1c and 3b; then 3c and the look on a real screen at the floor. After wayfinding's pull request #256 merges: 1d with 1e, then 2, 5b, 6d and 6e. Steps 4 and 7 wait for wayfinding step 3.3, since no player reads version 7 before it (`PLAYER_MANIFEST_VERSION` is 6 on that branch, `apps/player-web/src/core/staging.ts:16`). 1d cannot land alone: adding the type breaks the exhaustive switch in `build` and the portal's `string | boolean` comparison, so 1c, 3b and 1e land in or before its pull request. Migration 0030 already adds version 7 to `publication_manifest_shape`, so 0031 changes only the two checks on `app`. Q8 b needs wording only: the Overview tab already gives a hint for `manifest_unsupported_version` (`apps/portal/src/features/displays/detail/OverviewTab.tsx:224`).

## 11. Open questions for Michael

Per the rule that a migration, contract, manifest or player change is Michael's to decide: each question below gives options and what each costs.

**Answered by Michael on 2026-12-21**, in chat, taking the options a review by Fable 5.2 recommended: **Q1 a**, **Q2 a** (rows as arrays of string cells), **Q3 b** (a larger limit for `directory` only, 16 to 32 KB, with a matching byte limit in the contract), **Q4 a**, **Q5 a**, **Q6 a** (fit down to the directory's own floor, then page by the clock; columns may follow later), **Q7 a** (ride in version 7 with wayfinding; if wayfinding's first release that reads version 7 is cut before the Directory renderer is ready, version 8, sharing the device's release pair where possible), **Q8 b**, **Q9 a**, **Q10 a**, **Q11 a**. The options not chosen are kept below as the record of what was considered.

**Decided by Michael on 2026-12-22**, in chat, after the build's final review found that a directory pushed to a screen freezes it until a player reads version 7 (wayfinding step 3.3): (1) **a switch**, `DIRECTORY_APPS_ENABLED` per environment, on in test and end-to-end and off in production until the player release that reads version 7, in the pattern of `WEB_PAGES_ENABLED` (`stage-c-web-pages.md` section 4.2); with it off, a directory cannot be created, the portal does not offer one, and (decided the same day, "Gate save and publish", after the switch's review) a playlist save and a publish or push refuse a directory, the publish with the code `directory_not_enabled`, as the web-pages switch does; the switch is not registered as a security control and has no mutation tests (Michael, same day, "No control"): it is a release switch, covered by its integration tests; (2) **migration order**: the licence e-mail branch's 0031 merges first and the Directory migration is renumbered to 0032 before it merges; (3) **one pull request** for CMS-142 from the combined branch.

| | Question | Options | What each costs |
|---|---|---|---|
| Q1 | **How a directory goes into the manifest** (contract, manifest) | a) A seventh arm of `AppContentSchema`, carried by the existing `app` item in a new manifest version, with versions 3 to 6 (and 7, unless Directory rides in it, Q7) given a frozen copy of the six-type union. b) Its own item kind, `directory`, with its own settings schema, as web items and wayfinding are; `AppContentSchema` unchanged. c) No manifest change: the image route of section 8.1. | a) The smallest change to the player (the presenter is unchanged) and the API (no new route); touches every manifest version's union, and the stored-record schema, to freeze them. Rules out Q10 b, whose image needs an asset on the item. b) Leaves the six-type union and both `sameContent` comparisons alone, but adds a branch to the presenter, the push comparison, the item helpers, the report and the publish planner; a directory would no longer be "an app" in the API or the Apps page without extra work. c) See section 8.1 |
| Q2 | **Settings shape** (contract) | a) A `rows` array of cell arrays (and a `columns` array) in the settings; the flat invariant's wording changed, and both comparisons taught to compare arrays element by element. b) As a, but only through Q1 b's own schema, so the invariant stays for built-in apps. c) Keep settings flat: rows as one multi-line text field, cells split by a tab (`"12\tAcme Pty Ltd\n…"`), and columns as flat fields (`column1Kind`, `column1Header`, …). | a) Two comparison functions change, in the push path that every screen's status relies on; a mistake there shows "push needed" forever or never, and the domain one's types would not catch it (section 1). Cells held as arrays of strings, not objects, keep the comparison and the byte count smallest. b) As Q1 b. c) No comparison changes; the contract validates rows by parsing a string, so an error says "line 7" instead of pointing at a cell, the editor converts grid to text and back, and a stray tab in a name splits a cell |
| Q3 | **Size limit** (migration) | a) Keep `app_settings_shape`'s 4 KB for every type: about 60 rows. b) A larger limit for the `directory` type only (for example 32 KB), in a new check. c) Rows in a table of their own (`app_directory_row`, with RLS, the tenant policy, grants, the catalogue snapshot and cross-organisation cases). | a) No change to the check; a large building does not fit and is split across two apps. b) One check, and a matching byte limit in the contract (section 6.1); every copy of the app in a manifest grows with it, so a publication with many large directories can pass the manifest's 1 MiB cap (Q11). c) The largest change (new table, new grants, new statements for list, edit and copy into the manifest); rows could then be edited one at a time without sending them all |
| Q4 | **Where sorting happens** (player, if b) | a) The portal sorts on save; the stored order is the shown order; the renderer never sorts. b) The settings store the sort, and the renderer sorts on the screen. | a) Nothing for the player to get wrong; changing sort rewrites the row order, so going back to "manual" keeps the sorted order, not the old one. b) Manual order is kept while a sort is chosen; a player sorts with its own ICU, which may differ from the portal's preview for unusual names (section 4.4) |
| Q5 | **Readability floor for a directory** (player) | a) A floor of its own, a fixed share of the short side (for example one fortieth), set after a look on a real screen. b) The operator chooses a minimum size in the settings. c) The same floor as every app (one twelfth). | a) A number to confirm on a screen at viewing distance. b) One more field, and the operator can choose a size that cannot be read. c) Example (b) does not fit on one page (section 4.2), so it always pages or shrinks below the floor |
| Q6 | **Overflow** (player) | a) Page, with a time per page. b) Shrink only. c) Columns first, then page. d) The operator chooses one of the above per directory. | a) A visitor may wait for their page; the item's time should be a whole number of pages. b) Long lists become small text and, past the last resort, cut rows. c) The most renderer code; on a portrait screen it is the same as a. d) Every way built and tested, and one more setting |
| Q7 | **Which manifest version, and the device releases** (manifest, player) | a) Ride in version 7 with wayfinding, if version 7 has not reached a released player when Directory is ready. b) Version 8, after wayfinding's 7. c) Wait for the version after wayfinding's that dated events would take, and share it. | a) Couples the two cards' release dates: the first player that reads version 7 must draw directories as well as maps, or it reports a version 7 manifest with a directory as `malformed`. Saves a version 8 schema, a second widening of `publication_manifest_shape`, the new version's other branches (section 6.4), and a further stored-state level with its two device releases. b) Independent of wayfinding; one more version, one more `player-web` release and two more device releases. c) Shares a release with work that has no card yet |
| Q8 | **Refusing a push to a player that cannot read it** (contract, API) | a) A publish refusal code (for example `directory_needs_newer_player`), judged on the version each screen's heartbeat reports. b) No refusal: the screen reports the manifest error and keeps its last content, and the Overview tab says to reload, as for earlier versions (`docs/player-protocol-v1.md:502-506`). | a) A new code and a new mechanism: the push today judges routes, not player builds (section 6.3), so it would parse the `player-web/…` and `player-device/…` versions that heartbeats report. Wayfinding left the same question open for its step 3.3 (`docs/wayfinding-plan.md` section 14.18 at `ee44eb49`; its "Which players" rule, `docs/wayfinding-plan.md:318`), so a mechanism decided once could serve both. b) Nothing new; an operator who pushes to an old screen sees nothing change and must read the screen's status |
| Q9 | **Print view** (portal only) | a) A checking list of the rows. b) The board drawn on paper. c) Both. d) Neither in v1. | a) A print stylesheet in the editor. b) A print page with its own route, scans, and a background-print caveat. c) Both. d) Nothing |
| Q10 | **Logo or background image in v1** (migration, contract, manifest, player) | a) None: logos go in layout zones (section 2). b) One optional image per directory, drawn at the top or behind the rows, by the fallback image's route (section 7). | a) Example (a) needs a four-zone layout and a square screen or zone setup; no new media path. b) A column, key, index and grant; the guard widened for `publication_asset`; the manifest item carries the asset; the delete rule and "where is this used" updated; and Q1 b, since a plain app item carries no asset |
| Q11 | **The size of a whole manifest** (contract, API; only if Q3 raises the limit) | a) A publish refusal code for a manifest over the cap (for example `manifest_too_large`), worked out from the built document before it is stored. b) A cap on directory items per publication (or on their total bytes), checked with the item limit. c) No change: keep Q3 a's 4 KB, so 200 items stay under 1 MiB. | a) A new code in `PUBLISH_REJECTION_CODES` (`packages/contracts/src/playlist.ts:334`), its portal wording, and the size measured before the insert; an exact rule for any mix of items. b) Simpler to explain, but an arbitrary number, and it does not cover a route whose item limit is raised (section 6.2). c) Q3 a's cost: a large building is split across two apps |

**How the questions depend on each other.** These are dependencies, not choices:
- Q1 and Q2: Q2 a follows from Q1 a; Q2 b exists only with Q1 b.
- Q1 and Q10: Q10 b needs an asset on the item, which a plain app item does not carry, so it needs Q1 b and a guard migration like 0025. Q10 a leaves Q1 open.
- Q1 and Q7: with Q7 a, the frozen union covers versions 3 to 6, and version 7's app item takes seven types before any player reads it.
- Q3, Q2 and Q11: the byte budget depends on the row shape, and a larger limit raises Q11.
- Q5 and Q6: the floor is the point at which paging or shrinking starts, so one look on a real screen settles both.
- Q7 and Q8: a version shared with wayfinding gives old players one `manifest_unsupported_version` path for both features, which changes what Q8 b costs.

## 12. Unverified pending runtime

- That one fortieth of the short side (27 px at 1080) is readable on a portrait 55-inch screen at a lobby's viewing distance (section 4.2).
- That about 60 rows fit the 4 KB settings check, and whether the check sees the compressed or uncompressed size (section 6.2).
- That `Intl.Collator('en-AU', { numeric: true })` orders the same in the portal's browser and the device's Chromium (section 4.4).
- That a published Google Sheet refuses or allows being framed in a layout zone (section 8.2).
- That a canvas-drawn board looks the same on two operators' computers, and that the media worker's re-encoding keeps thin text clean (section 8.1).
- That browsers print the board's colours only when background printing is on (section 5.6).
- What the API answers when the database's settings size check refuses a row the contract accepted (section 6.1), and whether `pg_column_size` in the manifest's 1 MiB check sees the compressed size (section 6.2).
- That one fortieth is the right share at all: the review suggested trying one thirty-second as well (section 4.2).
