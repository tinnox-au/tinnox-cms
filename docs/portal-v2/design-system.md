# Portal v2 design system

Date: 2026-11-15, restyled 2026-11-16. Status: the binding visual and interaction spec for the redesigned operator portal (`apps/portal`). Source of the structure: `docs/yodeck-ui-observation.md`. Source of the look: the approved restyle mockups in `docs/portal-v2/restyle-mockups/` (Foundations, Main, DashboardDark, Media, Playlist, Screens).

**Look, 2026-11-16.** By client decision on 2026-11-16 (DEC-34, `docs/decisions-2026-11.md`) the portal follows the approved restyle mockups: an Apple-like neutral palette with one blue accent and the system typeface. Sections 1 to 3 describe the look, section 3a what changed in the components and the shell. Sections 4 to 10 describe structure and behaviour, which the restyle did not change.

## 1. Direction in one paragraph

The portal follows Yodeck's layout: a left sidebar of sections, a page header with a title on the left and account controls plus one primary "Push to screens" button on the right, list pages built from a search row, a toolbar, a table and a create button, and editor pages with a back link and Cancel and Save at the top right. On top of that structure it wears a calm, Apple-like, neutral finish: a light grey page with white cards that have a 20 px radius and neither border nor shadow, a single blue accent for filled buttons and links, status shown as a small coloured dot with coloured text, one system typeface throughout, pill buttons, hairline separators between rows, generous spacing and short eased motion. Dark mode follows the system and uses true black with dark grey cards. It must not look like a recoloured Yodeck: icons, wording, illustrations and the table treatment are our own.

## 2. Hard rules

1. No remote assets. Fonts and icons are bundled from npm packages and served from the portal's own origin. The production Content-Security-Policy in `apps/portal/index.html` stays as strict as it is today (`style-src 'self'`, `font-src 'self'`, `script-src 'self'`). The system typeface needs no download; Inter is self-hosted for systems without it.
2. No inline `style="..."` in static HTML and no `dangerouslySetInnerHTML`. Dynamic geometry goes through the `cssVars` helper (React's `style` prop, which writes through the CSSOM and the policy allows).
3. Accessibility is WCAG 2.2 AA: every control reachable and operable by keyboard, a visible focus ring, text contrast at least 4.5:1, control boundaries and focus rings at least 3:1, targets at least 24 by 24 px, no information by colour alone (a status always carries its text next to the dot), dialogs trap focus and restore it, menus follow the ARIA menu-button pattern, `prefers-reduced-motion` removes movement. `apps/portal/src/styles/tokens.test.ts` enforces the colour pairs. `tests/e2e/11-accessibility.spec.ts` runs axe on every page of the route table (`apps/portal/src/routes.manifest.ts`) in light and dark, with the landmark rules (`region`, `landmark-one-main`) and a check that every open dialog, native `<dialog>` included, has an accessible name, and fails on every finding at any impact unless `tests/a11y-allowlist.json` lists it with a reason and a date, then walks the route table again as the seeded Viewer and also fails on an instruction or a control that role cannot use (SCR-18 to SCR-20, `scripts/lib/viewer-wording.ts`); `apps/portal/src/shellScreens.a11y.test.tsx` scans the screens outside the route table (sign-in, the session check and its failure, the route error page, the page a role may not open, the alert confirmation page) with the same rules in the CI quality job’s component project; a listening pass with a real screen reader is still manual.
4. Light and dark themes both ship; dark follows `prefers-color-scheme`. Colours live only in `apps/portal/src/styles/tokens.css` as plain values and are only ever referenced through the semantic tokens in section 3.
5. Wording is TINNOX's own, in Australian English and sentence case ("Push to screens", "Add media"). The product name is "TINNOX CMS". The logo image is not embedded; the brand mark is the text wordmark described in section 6.
6. Nothing from Yodeck is reused: no icon, illustration, template artwork, screenshot or sentence.

## 3. Tokens

All tokens are CSS custom properties on `:root` in `apps/portal/src/styles/tokens.css`. Dark values go under `@media (prefers-color-scheme: dark)`. `src/styles/tokens.test.ts` checks every text and boundary pair against WCAG 2.2 AA in both themes.

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f5f5f7` | `#000000` | Page background; the sidebar sits flat on it |
| `--surface` | `#ffffff` | `#1c1c1e` | Cards, the table card, dialogs, text inputs |
| `--surface-2` | `#f5f5f7` | `#2c2c2e` | Inset fill inside a card, hovered rows |
| `--surface-3` | `#e8e8ed` | `#3a3a3c` | Control fill: search field, segmented track, pressed states, selected chips |
| `--fill` | black 6% | white 10% | Secondary button, small capsules ("Prototype", "Planned"), selected sidebar row |
| `--fill-hover` | black 10% | white 16% | Hover of the above |
| `--fill-disabled` | black 4% | white 6% | Disabled button |
| `--glass` | `#f5f5f7` at 80% | black 72% | Sticky header, with `backdrop-filter` |
| `--scrim` | black 32% | black 60% | Dialog backdrop |
| `--line` | black 8% | white 12% | Hairlines between rows, the sidebar edge |
| `--line-strong` | black 16% | white 20% | Dividers that must show |
| `--line-control` | `#86868b` | `#8e8e93` | Boundary of text inputs, checkboxes and switch tracks (3:1). Deliberately darker than the mockups' `#d2d2d7`, which reaches only 1.5:1 |
| `--ink` | `#1d1d1f` | `#f5f5f7` | Primary text |
| `--ink-2` | `#67676c` | `#a3a3a8` | Secondary text, captions, table headers, placeholders. Specified `#6e6e73` / `#a1a1a6`; darkened (light) and lightened (dark) a little so it reaches 4.5:1 on `--surface-3` and on a `--fill` capsule |
| `--ink-3` | `#86868b` | `#6e6e73` | Disabled text only (never for text that must be read) |
| `--accent` | `#0071e3` | `#0071e3` | Filled controls: primary button, checked box, switch that is on, badge, progress and meter fills |
| `--accent-hover` | `#0068d6` | `#0068d6` | Hover of a filled control (darker, so white text keeps 4.5:1) |
| `--on-accent` | `#ffffff` | `#ffffff` | Text and icons on an accent fill |
| `--link` | `#0066cc` | `#2997ff` | Links, text buttons, icons that mark something active |
| `--link-hover` | `#004f9e` | `#5eb0ff` | Hover of a link |
| `--focus` | `#0071e3` | `#2997ff` | Focus ring `0 0 0 2px var(--surface), 0 0 0 4px var(--focus)`; a focused field gets a 1 px `--focus` border instead. Dark is lighter: `#0071e3` reaches only 3:1 on the dark fills |
| `--focus-halo` | accent 18% | `#2997ff` at 30% | The 4 px soft ring around a focused field; text selection |
| `--ok` / `--ok-bg` | `#1d7a36` / `#e8f2eb` | `#30d158` / `#1e3225` | In sync, ready, success |
| `--warn` / `--warn-bg` | `#b25000` / `#f7eee6` | `#ff9f0a` / `#372c1c` | Changes waiting, processing, not reporting |
| `--danger` / `--danger-bg` | `#d70015` / `#fcebec` | `#ff5d53` / `#372424` | Errors, destructive actions (the destructive button is `--danger` text on `--danger-bg`). Dark specified `#ff453a`; lightened to reach 4.5:1 on a hovered row |
| `--on-danger` | `#ffffff` | `#000000` | Text on a filled `--danger` (the confirming button of a destructive dialog, the danger badge). White on the dark red is only 3.4:1 |
| `--neutral-bg` | `#ebebf0` | `#242426` | Skeletons, meter tracks, neutral badges |
| `--tag-*` | teal `#00829b`, sky `#0071e3`, slate `#6e6e73`, green `#248a3d`, amber `#b25000`, red `#d70015`, violet `#5e5ce6`, pink `#d12f6a` | `#40c8e0`, `#2997ff`, `#98989d`, `#30d158`, `#ff9f0a`, `#ff5d53`, `#7d7aff`, `#ff6482` | Tag dots; 3:1 on cards and inset fills |

Status is shown as an 8 px dot plus text in the status colour at weight 500, not as a filled pill. Neutral status uses `--ink-2` text and an `--ink-3` dot.

The blue has three jobs: a filled control uses `--accent` (with `--on-accent` on it); a link, text button or active icon uses `--link`; focus rings and focused field borders use `--focus`. The selected sidebar row and the selected tab use `--ink`, never the blue.

### Type

One family. `--font-body` and `--font-head` hold the same stack (`--font-head` is `var(--font-body)`; both names stay so nothing breaks):

`-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter Variable', 'Inter Fallback', 'Helvetica Neue', Arial, sans-serif`

San Francisco on Apple devices; self-hosted Inter Variable (with its metric-matched local fallback, `styles/fonts.css`) elsewhere. `--font-mono` is `ui-monospace, "SF Mono", Menlo, Consolas, monospace` (pairing codes, IDs, hashes).

| Style | Class / element | Size / line | Weight | Tracking |
|---|---|---|---|---|
| Big numerals (dashboard counts) | `.tx-numeral` | 44 / 48 | 600 | -0.03em, tabular |
| Page title | `h1`, `.tx-h1`, `.tx-display` | 34 / 40 (28 / 34 under 760 px, 20 / 26 under 360 px) | 700 | -0.022em |
| Card title | `h2`, `.tx-h2` | 21 / 28 | 600 | -0.01em |
| Heading | `h3`, `.tx-h3` | 15 / 20 | 600 | -0.01em |
| Row title | `.tx-row-title` | 15 / 20 | 500 | -0.01em |
| Body | `body`, `.tx-body` | 14 / 20 | 400 | -0.005em |
| Body strong | `.tx-strong` | 14 / 20 | 600 | -0.005em |
| Caption | `.tx-small` (with `.tx-muted` for `--ink-2`) | 13 / 18 | 400 | 0 |
| Label, table header | `.tx-caption` | 12 / 16 | 600 | 0, sentence case, `--ink-2` |
| Capsule ("Prototype", "Planned", badges) | component | 11 to 12 | 600 | `--ink-2` on `--fill`, pill radius |

Numbers in tables, counters and durations use `font-variant-numeric: tabular-nums`. Links keep a soft underline, because the link blue alone is under 3:1 against body text.

### Shape, space, depth, motion

| Token | Value |
|---|---|
| Radius | `--r-xs: 6px`, `--r-sm: 10px` (sidebar rows, menu items, small tiles), `--r-md: 12px` (fields, search, segmented track, thumbnails), `--r-lg: 20px` (cards, dialogs), `--r-pill: 980px` (buttons, chips, capsules). The selected segment uses 9 px |
| Space scale | 4, 8, 12, 16, 20, 24, 32, 40, 56 as `--s-1` to `--s-9` |
| Control heights | `--h-sm` 32, `--h-md` 40 (buttons, search field), `--h-lg` 44 (text inputs, page primary, sign-in) |
| Shadows | Cards have none. `--shadow-1: 0 1px 3px rgb(0 0 0 / 0.12)` lifts a thumb (selected segment, switch knob); `--shadow-2` for menus, popovers and toasts; `--shadow-3` for dialogs and drawers. Dark adds a white 8% hairline ring to the floating layers |
| Motion | `--ease: cubic-bezier(.2, .7, .2, 1)`; `--t-fast: 120ms`; `--t: 200ms`; `--t-slow: 320ms`. Under `prefers-reduced-motion: reduce` all durations are 0 and transforms are removed. |
| Layout | Sidebar 240 px (collapsed 72 px). Content column fluid with 36 px side padding (16 px under 900 px wide), maximum 1440 px. |

### 3a. Restyle 2026-11: what changes in components and shell

Phase 1 (done) replaced the tokens, the type scale and the fonts. Phase 2 restyled the components and phase 3 the shell (section 4 is up to date). Phase 4 brought every page to the same language; the page rules are at the end of this list.

- **Cards:** white on the grey page, 20 px radius, no border, no shadow; inset areas inside a card use `--surface-2`.
- **Buttons:** pills, 40 px. Primary `--accent` with `--on-accent`; secondary `--fill` with ink text at weight 500; text buttons transparent in `--link`; destructive `--danger` text on `--danger-bg`; disabled `--fill-disabled` with `--ink-3`.
- **Segmented control:** `--surface-3` track, 12 px radius, 3 px padding; the selected segment is `--surface`, 9 px radius, `--shadow-1`, weight 600.
- **Fields:** search is filled `--surface-3`, 12 px radius, 40 px, no border. Text inputs are `--surface`, 12 px radius, 44 px, a 1 px `--line-control` border; on focus a 1 px `--focus` border and a 4 px `--focus-halo` ring.
- **Status:** an 8 px dot and coloured text at weight 500 replaces the filled status pill. Capsules ("Prototype", "Planned", badges) are 11 to 12 px, weight 600, `--ink-2` on `--fill`.
- **Tables:** inside one white card, no outer border, no zebra; header row 12 px / 600 `--ink-2` with no fill; rows separated by `--line`.
- **Sidebar:** flat on `--bg` with a `--line` on its right edge; rows 40 px, 10 px radius; the selected row is `--fill` with `--ink` text at weight 600; section icons in the accent colour, Settings and Audit log icons in `--ink-2`. The Media sub-items keep their structure.
- **Tabs:** the selected tab is `--ink`, not the accent.
- **Pages (phase 4):**
  - The count line of a list page is the page header's subtitle ("35 screens, as each player last reported.", "47 files · 4.3 MB of 5.0 GB used"), not a line inside the first card.
  - A box inside a card is an inset fill (`--surface-2`, 12 px radius, no border). No 1 px outlined boxes; `--line` only between the rows of a list.
  - A row's main link is a row title (`.tx-row-title`, 15/500, `--ink`), underlined on hover and focus. It is not blue.
  - Card titles are 21/600; the 13 px label style is for sub-sections inside a card.
  - Big counts use `.tx-numeral`. The dashboard shows four separate status cards (24 px apart, like all cards), then Changes waiting beside Library, Needs attention, and Recent activity. The four status cards share their label, number and hint rows (CSS subgrid), so the numbers of a row stay level when one card's label wraps. In its lists the statuses start on one line.
  - The playlist editor puts the sequence in the wide column with the media library under it in the same column, and Details and Push beside them from 1100 px. The side column is a third of the grid, kept between 320 and 380 px, so it gives way first: 320 px at 1200 px with the full sidebar, which keeps three library tiles in the wide column. Below 1100 px the order is sequence, library, Details, Push, so on a phone the library is right under the sequence it adds to; that is also the tab order at every width.
  - The screen page's top row holds the summary card and the Details card, ending on one line; the Content card and the tab card each span the full width under it, so every tab fits at 1440 px.
  - Settings: one column of group cards filling the content column; from 1600 px two balanced columns, read down the first, then the second (the DOM order). A notice about a group stays with the group under it.
  - Page header from 760 px up: a page title is never cut (it is not clipped and its width is the heading's floor); a subtitle keeps at least 260 px; the organisation capsule is hidden between 760 and 1439 px (the account menu's heading carries the name) and capped at 168 px under 1680 px; the global controls drop to a second line only when they still do not fit. From 900 px the heading keeps the height of a title with a subtitle, so the title sits at the same place on every page. Editor titles still shorten with an ellipsis.

## 4. Application shell

Restyled in phase 3 of the 2026-11 restyle (DEC-34). Mockups: `restyle-mockups/Main.dc.html`, `DashboardDark.dc.html`, `Playlist.dc.html`.

```
+------------------------+--------------------------------------------------------+
| TINNOX (Prototype)     |  Page title           [Org] (MF) [Push to screens (2)]  |
|                        |  optional subtitle                                     |
| [Dashboard          ]  |                                                        |
|  Media               v |  page content (cards 24 px apart)                       |
|    All media           |                                                        |
|    Images              |                                                        |
|    Videos              |                                                        |
|    Audio      Planned  |                                                        |
|    ...                 |                                                        |
|  Apps         Planned  |                                                        |
|  Playlists             |                                                        |
|  Layouts      Planned  |                                                        |
|  Schedules    Planned  |                                                        |
|  Screens               |                                                        |
|                        |                                                        |
|  Settings              |                                                        |
|  Collapse sidebar      |                                                        |
+------------------------+--------------------------------------------------------+
```

- **Sidebar:** 240 px, sticky, full height, flat on `--bg` (no glass, no card) with a `--line` hairline on its right edge. At the top the wordmark (section 6) and the "Prototype" capsule. Rows are 40 px tall, 10 px radius (`--r-sm`), 10 px inner padding, an 18 px icon and a 14 px label; hover is `--fill`. The current page is `--fill` with `--ink` text at weight 600, never the accent colour. Section icons are drawn in `--link` (the accent blue for text and icons); Settings and the collapse control in `--ink-2`; Media's sub-items (one step in, 36 px rows, 13 px, 16 px icons) in `--ink-2`, the current one in `--link`. A closed group that holds the current page (and, collapsed, the Media icon) also gets the `--fill`. "Planned" is a capsule: 11 px at 600, `--ink-2` on `--fill`; on a filled row (hover or current) the capsule turns `--surface` so its text keeps 4.5:1. Media is a disclosure group; it opens automatically on any media route and can be closed by hand. The collapse button reduces the sidebar to 72 px of icons with tooltips (Media opens as a menu); the choice lasts for the page session only, held in memory (the portal uses no web storage: the lint rule and an end-to-end test forbid it). Between 900 and 1199 px the sidebar starts as that 72 px rail, so the content keeps a laptop's width; the person's toggle then wins for the page session. The audit log is reached from the account menu, not from the sidebar (unlike the mockup), so the navigation structure is unchanged.
- **Navigation drawer:** under 900 px the sidebar becomes a native modal `<dialog>` drawer (at most 304 px wide, `--bg`, `--shadow-3`, `--scrim` behind), opened by a menu button at the start of the header. It has a close button, closes on Escape, the backdrop and any navigation, and then puts focus on the page content.
- **Page header:** sticky and frosted (`.tx-glass`: `--glass` with `backdrop-filter`). Unscrolled it reads as part of the page; a `--line` hairline fades in over the first 16 px of scrolling (a CSS scroll-driven animation; browsers without it show the hairline all the time). It is 88 px tall on a wide window (`--header-h` is redefined to 88 px inside `.tx-shell`; 72 px under 900 px, where the header may wrap). Left: the page `h1`, the large title (34/40 at 700, tracking -0.022em; 28/34 under 760 px and 20/26 under 360 px, where the controls beside it leave about 107 px), never cut on a plain page (under 760 px it wraps, balanced), and an optional subtitle (`Page`'s `subtitle` prop, 15 px `--ink-2`). Page-level actions (at most a refresh icon button and one button such as "Send emergency message") sit between the title and the global controls and are 40 px tall like them; a list's create button is never a header action (section 7). A sub-page of Settings (Tags, Alerts) has a back link ("‹ Settings") above its title, as an editor page has (`Page`'s `back` prop); so has a single emergency message ("‹ All emergency messages"). The content then holds no second back link. Right, 10 px apart: the organisation capsule (`--fill`, `--ink` text at 500, 40 px, pill, width capped so a long name is shortened; shown from 1440 px up and hidden under it, where the account menu's heading names the organisation; it becomes the workspace switcher later), the account button (a 40 px circle with the initials on `--surface-3`; a 3 px `--fill-hover` ring on hover; menu: name and role, Settings, Users, Audit log, Sign out), and the primary pill **Push to screens** with a white count badge when changes are waiting. Under 760 px the header keeps to two lines and stays sticky: the menu button, the title (with its back link above and its subtitle under it) and the account and push buttons, the buttons centred on the title, then the page's actions at the end of a second line. The focus order there is a decision, not an oversight: it stays the markup's, the same as on a wide screen (menu button, back link, title, the page's actions, the account button, the push button), although the actions are drawn on the second line after the account and push buttons. Every width so has one order, and the page's own actions come before the global controls. Focus is not moved to the drawn order (`reading-flow`): only some browsers have it, so the order would then differ by browser. Under 480 px the push button shows its send icon and the count only; its name stays for assistive technology.
- **Editor pages** (`EditorPage`, for example the playlist editor and the screen page): the back link ("‹ All playlists") above the object name as `h1`; at the right, aligned with the title, the status ("Saved", "Unsaved changes"), quiet Discard or Cancel and primary Save, then the account button. The header is 88 px tall, as on list pages (8 px around the 32 px back link and the 40 px title). Under 760 px the header keeps to two lines: back link, title and account button, then the status and the actions. The menu button and the account button are centred on the title, which takes at most two lines before it shortens with an ellipsis (the whole name stays in its `title`). Under 480 px the playlist editor's buttons show their first word, "Discard" and "Save", keeping "Discard changes" and "Save draft" as their accessible names, so "Unsaved changes" is read whole down to 320 px.
- **Content column:** `main#main`, at most `--content-max` (1440 px) wide, 36 px gutters (16 px under 900 px; `--gutter` is redefined inside `.tx-shell`), 12 px under the header and 56 px at the bottom. Pages space their cards 24 px apart (`tx-stack--loose`). The emergency banner above the header sits on the same column: the shell's gutter and at most `--content-max` wide.
- **Prototype notice:** there is no environment strip any more. The "Prototype" capsule beside the wordmark replaces it: its pointer tooltip (`title`) is "Internal engineering prototype. Synthetic data only.", and the same sentence is in the document as visually hidden text, so assistive technology reads it. The sign-in screen keeps the sentence as a note under the Sign in button.
- **Screens without the shell** (sign-in, session check, session error, route error): one centred `--surface` card, 24 px radius, no border or shadow, on `--bg`; the wordmark, the 34 px title (28 px on a phone), the explanation in `--ink-2`, and a full-width accent pill button.
- **Identity provider pages** (username and password, one-time code, their errors): served by the development Keycloak, not by the portal. The login theme `infra/keycloak/themes/tinnox` restyles Keycloak's own `keycloak.v2` pages to the same card, fields and pill button, with a "Local development" capsule beside the wordmark. It only adds a stylesheet and two wordings; templates and element ids are Keycloak's. Its colours are a copy of the portal tokens (Keycloak is another origin and cannot load the portal stylesheet), so a token change must be repeated in `resources/css/tinnox.css`. The realm selects the theme with `loginTheme` in `infra/keycloak/realm-template.json`; an existing local realm picks it up when the Keycloak container is recreated (`npm run setup`, then `npm run infra:up`). Production signs in through Amazon Cognito's managed login, styled by `ApiClientBranding` in `infra/aws/identity.yml` (the same card, wordmark and pill button, light or dark as the device is; images in `infra/aws/branding/`). Its colours are copies of the tokens too, so a token change must be repeated there; its wording is Cognito's and cannot be changed.
- A skip link to `#main` stays first in the tab order.

## 5. Components

Each lives in `apps/portal/src/ui/` with its styles in `apps/portal/src/styles/`. Class names are prefixed `tx-`.

| Component | Spec |
|---|---|
| `Button` | Pill. Variants: `primary` (`--accent` fill, `--on-accent` text), `secondary` (`--fill`, ink text at weight 500), `ghost` (transparent, `--link` text), `danger` (`--danger` text on `--danger-bg`), `danger-solid` (filled, only inside a confirm dialog). Sizes 32, 40, 44. Optional leading icon. Busy state shows a spinner and keeps the width. |
| `IconButton` | 36 px circle, ghost by default, needs an `aria-label`, shows a tooltip. |
| `SplitButton` | Primary action plus a chevron segment opening a menu of related actions. |
| `Menu` | Popover on `--surface` with `--shadow-2` and `--r-md`; items 36 px, icon plus label, destructive items in `--danger` after a divider. Arrow keys, Home, End, typeahead, Escape. Used by row action buttons, the account menu and split buttons. |
| `Dialog` | Built on the native `<dialog>` element with `showModal()`. `--r-lg`, `--shadow-3`, scrim, title row with a close button, a scrolling body, a footer with the secondary action on the left of the primary. Widths 480, 640, 880. Under 560 px (section 10) the title is 19/24 on the close button's row and the description runs under both across the sheet's width; a footer note (`footerStart`) takes its own line and the buttons share the next one in equal halves, each at least as wide as its label, stacking full width when the labels do not fit side by side. Focus on open goes to the element marked `data-autofocus`, else the first control; on a touch screen (`pointer: coarse`) a search field is passed over and the dialog itself takes focus, so the on-screen keyboard does not cover a picker's list and footer; a field the person must type into (a name, an address) keeps the focus. |
| `ConfirmDialog` | A dialog that names the object and the consequence; the destructive button is never the default focus. |
| `Toast` | Bottom centre, pill-shaped, auto-dismiss after 5 s unless it reports an error; announced through an `aria-live` region. |
| `Field` | Label above the control, optional hint below, error text in `--danger` with an icon, wired with `aria-describedby`. |
| `TextInput`, `Textarea`, `Select` | 44 px tall, `--r-md`, `--surface` with a 1px `--line-control` boundary (3:1); focus is a 1px `--focus` border and a 4px `--focus-halo` ring. Native `<select>` with a custom chevron. On a touch screen (`pointer: coarse`) field text is 16/22 (inputs, textareas, selects including the compact select, the search field) so iOS Safari does not zoom the page on focus; the viewport never sets `maximum-scale` or `user-scalable=no`. |
| `SearchField` | 40 px, `--r-md`, filled `--surface-3` without a border, a leading search icon and a clear button. Accepted deviation: the filled field has no 3:1 boundary by design; it is identified by its magnifier icon, its placeholder and its accessible name. |
| `Switch` | 36 by 22 px track, `--accent` when on; a real checkbox with `role="switch"`. |
| `Checkbox` | 18 px, `--r-xs`, `--accent` when checked, supports the mixed state for "select all". |
| `Stepper` | Minus, numeric input, plus, in one pill; arrow keys step; used for durations. On a touch screen the minus and plus buttons are 40 px inside the 44 px field and the number is at least 24 px wide and 16 px, as field text is. |
| `Segmented` | Apple-style segmented control for two to four exclusive choices (list or grid, calendar view, "My apps" or "Discover"). Under 400 px each option is as wide as its label, an icon beside a label is hidden and the options are drawn tighter, so two or three choices stay one row; under 360 px a four-option track is two rows of two equal columns. Icon-only tracks keep their icons and padding. |
| `Tabs` | Underline tabs for longer sets (the screen settings tabs, the add-media dialog). ARIA tabs pattern. The first tab's label starts on the content edge. A "Planned" note is a capsule (11/14 at 600, `--ink-2` on `--surface-3`). The tab row is its own size container: from 560 px of room a row that does not fit wraps; under 560 px (a phone, a dialog that is a sheet, a narrow card) the tabs are drawn tighter (8 px side padding) and stay on one row that scrolls sideways in its own strip. Its scrollbar is not hidden, but a phone draws it only while the strip scrolls, so where the browser can tie an animation to scrolling the edge with more tabs behind it fades (one edge fade for the tab strip and the chip rail, `base.css`). The selected tab is scrolled into view when the page opens on it or the choice changes; the hairline stays on the content edges. |
| `Chip` | Pill for filters and tags; removable chips have a close button. A status filter with counts (Screens) holds its toggle chips in a `--surface-3` track (12 px radius, 3 px padding, 4 px between chips); chosen chips are lifted to `--surface` with `--shadow-1` and a tick, each one separate. Tag, folder and kind filter chips are separate pills whose chosen state is the ink fill with a tick. |
| `StatusPill` | An 8 px dot and the words in the status colour at weight 500, no fill: ok, warn, danger, neutral. Text always present. Lists and rows use the dot; an icon replaces it only in the screen page's status headline and where the words are hidden on a phone (the audit result column). In a phone-narrow table its words wrap, the dot staying on the first line, rather than widen the column. |
| `DataTable` | See section 7. |
| `Pagination` | "1 to 10 of 42", per-page select, previous and next icon buttons. The range and its buttons wrap as one unit (section 7). |
| `Card` | `--surface`, `--r-lg`, no border, 24 px padding. `CardHeader`: a 21/600 title (or the caption style), an optional description (13 px, at most 72ch) and actions on the title's line; a text action ends on the content edge. |
| `Facts` | A definition list of label and value pairs. Label column up to 168 px and at most a third of the list, so in a phone's card the value keeps the larger share; `stacked` puts the label above the value. A `time` fact (`<Fact label="Created" time={iso} />`) shows a timestamp in a `<time>` element whose date and time each stay on one line, so a narrow value column breaks after the comma, never inside the time. |
| `EmptyState` | Centred icon in a soft circle, display-style heading, one sentence, one primary button. On the page itself (page variant) when it is the page's whole content (a list's first run, not found, no permission); in a flush `Card` when it is one section among others (a tab panel, a list above another section, a report under its filters); the inline variant inside a table or a card with other content. A titled card that follows another empty state on the same page says it in one `tx-muted` line instead (`.tx-card__note`: Emergency messages, Recent messages). |
| `Thumb` | Media thumbnail with `--r-md`, fixed aspect box, a type badge in the corner, a neutral placeholder while loading or when there is no image. |
| `Skeleton` | Shimmering neutral blocks for loading lists; no spinners on whole pages. |
| `Banner` | Inline notice with tone (info, warn, danger, ok), an icon, text and an optional action. Replaces the old `Notice`. The icon stays on the first line of the text at every width; when the text and the actions do not fit on one line, only the actions wrap under the text. |
| `Tooltip` | Appears on hover and focus after 400 ms; never the only place a label exists. |

Icons come from the open-source `lucide-react` package (ISC licence), 20 px, 1.75 stroke, imported one by one.

## 6. Brand mark

Until TINNOX supplies official files, the mark is text: "TINNOX" in the system face, 17 px at 700 with 0.14em tracking in `--ink` (21 px on the sign-in screen). The link's accessible name is "TINNOX CMS" ("CMS" is visually hidden). In the shell a "Prototype" capsule follows it, outside the link (section 4). Collapsed sidebar: a 36 px rounded square in `--accent` with an `--on-accent` "T". Cognito's managed login pages (section 4) cannot set text in the system face, so they carry the mark as drawn outlines in `infra/aws/branding/`: the wordmark for light and dark mode, drawn to the system face's letter widths and spacing at 700 with 0.14em tracking, and the square "T" as the favicon. When the official files exist, they replace these too (each re-encoded into `infra/aws/identity.yml`, `infra/aws/README.md` section 6).

## 7. The list page pattern

Every list (media, apps, playlists, layouts, schedules, screens, users, audit) uses the same parts, top to bottom:

1. **Filter row:** `SearchField` (left, 320 px; from 640 px it gives up width down to 200 px before a filter beside it wraps under it; on Screens down to 180 px, so four chosen statuses still fit beside it at 1280 px), then the object's filters (status, type). Every control in the row is 40 px tall (search, select, segmented control, status track, buttons); filter chips are 32 px pills centred on it. At the right end, in this order: sort (grid view), the `Segmented` list or grid toggle, the refresh icon button, and the primary create button last. The row wraps at every width: the filters keep at least 200 px, so when the end group does not fit beside them it takes a line of its own, and when it is wider than that line it wraps inside itself; the row never makes the page scroll sideways. Under 640 px the search takes the first line whole and the filters start the next, where the end group joins them if it fits (Apps: the type select, refresh and Create app on one line); on Screens and Media the search shares its line with the create button, which then follows it in the markup and the tab order, and the status track (Screens) or the chip rail (Media) starts the next line. Under 360 px that button shows its plus sign only; its name stays for assistive technology. On a phone a run of filter chips stays on one line that scrolls sideways inside itself, never the page (`.tx-chip-rail`); its scrollbar is not hidden, but a phone draws it only while the rail scrolls, so the edge with more chips behind it fades (the edge fade the tab strip has, section 5, `Tabs`), and a chip reached with Tab is scrolled clear of the fade: on Media the status and tag chips share a rail, the folders have a rail of their own, and sort (its words visually hidden under 480 px), the view toggle and refresh keep one line, the select giving up width first.
2. **Second row, only where the page has browse content of its own:** tag chips (Screens) or folder chips (Media) on the left; the view controls then sit at the end of this row, on a phone too, and the filter row's end holds only the create button. A list's count is the page header's subtitle; a count line under the filter row shows only while a search or filter narrows the list (it stays in the document as the live region), or when it says more than the subtitle ("2 of 20 addresses", "Newest 50 events").
3. **Table:** one `--surface` container with `--r-lg` and no border. The header row is transparent with caption-style labels; sortable headers are buttons with an arrow. Rows are 64 px tall, separated by hairlines, `--surface-2` on hover and when selected. First column: checkbox. Then a 44 px `Thumb` and the name as the row's link. Last column: a three-dot `IconButton` opening the row `Menu`. On a touch screen the whole name cell is the row's link, not only its text line, and the row's action (the three-dot button or a text action such as Remove) is 44 px tall. This grouped, hairline-separated list is the deliberate departure from Yodeck's separate row cards.
4. **Grid view:** cards of `--r-lg` with a 16:9 `Thumb`, name and a type icon; a checkbox appears on hover and focus and stays when ticked.
5. **Selection bar:** when one or more rows are ticked, a floating pill bar appears at the bottom centre: "3 selected", the bulk actions, and Clear. This replaces a disabled Actions button.
6. **Create:** the primary create button is the last control of the filter row ("Add media", "New playlist", "Add screen", "Create app", "Invite person"), so it is visible without scrolling; on Screens and Media under 640 px it follows the search instead (item 1).
7. **Pagination** at the bottom right of the table. The range and its previous and next buttons wrap as one unit, never the arrows alone; under 480 px the range has no least width, so the select, the range and the arrows share one line from a 375 px screen.
8. **Empty state** when there is nothing to list; a "no results" variant when a search or filter hides everything, with a Clear filters button.
9. **A cell does not wrap.** The name, status and content cells may have a second line (a description, the report age, "Changes waiting"; the audit log's Time and Action cells likewise); in a phone-narrow table an alert address breaks over lines, because cut to a few letters it would not say which mailbox it is, the Playback report's notes under a time wrap in their column at every width (the column is as wide as its longest line, up to 36cqi of the table card; in a phone-narrow table only as wide as its figure and header, so the item's name keeps the width), so a note never widens the table or costs one screen's card a column the next card keeps, and the report age under a screen's status wraps too, so it cannot widen Status past its fixed width; a Tags cell shows the first tag and "+N", with the other names in its tooltip. The first column starts 24 px in, on the line of a card's title. A fixed column may grow with the table card (`clamp()` with `cqi`; the card is the `tx-table` size container), a column whose text changes while the page is open (a status with its report age) has a fixed width, and columns that the name's second line repeats leave together. A table drops a whole priority step at a time, so it gives each droppable column a step of its own where it can (Media: Size and Details 4, Tags 3, Kind and Modified 2; Layouts: Band and Updated 4, Main zone 3, Screens 2; Pending invites: Role leaves with Expires on a phone, so Cancel stays in the card). Where the name's second line repeats the columns of priority 3 (Playlists; Schedules, under its description), it is the summary line (`.tx-list-summary`), shown once they have left; it wraps between its facts, never inside one, so a phone shows the last fact (whether a screen uses the item) whole. A fixed column that is not needed at full width on a phone gives way with `min()` and `cqi` (Tags: Used on). **Before a table scrolls sideways** it squeezes: once every column that may leave has left and the columns that always stay still do not fit, the columns with a fixed width give up the same share of their least width, each down to what its content needs (in a phone-narrow table a status breaks between its words, "Waiting for" over "TINNOX"); only then does the name give up its least width, down to a third of the card, because the name is what the row is. A table therefore fits its card from a 320 px phone with the row's action in view, and scrolls sideways only when even that does not fit.

**Page intro and section titles:** a page that needs a lead sentence (Emergency messages, Alerts, Audit log, Playback report) puts it first in the content as `.tx-page-intro` (15/20, `--ink-2`, at most 72ch). A section that is a list has its `h2` (21/600) on the page above its filter row ("People"); any other section's title is its card's header. A titled section's card is a flush `Card`: the title (21/600) and any total on a 24 px inset head (`.tx-card__head`), then the table, whose first column starts on the same line at every width (on the Playback report the last column also ends on it, under the total), or a one-line note or notice on the same inset (`.tx-card__note`) (Pending invites, Recent messages, each screen of the Playback report). A table inside a padded card runs to the card's edges. The Playback report's filters and its download buttons share one band from a 940 px column.

## 8. The editor page pattern

- Two columns from 1100 px up, in one grid (`.tx-editor`): a narrow "details" column (at most 360 px: preview, facts, where used) and a wide column for the work of the page (settings, events, sequence). One column below that.
- The longer content goes in the wide column. At the end of a page each column ends where its content ends; cards are not stretched to match.
- A card that spans both columns (`.tx-editor__full`: the screen page's Content and tab cards, the layout editor's Zones) follows only a row whose two cards end on one line (`.tx-editor--even`). No full-width card sits under two columns of unequal height.
- The layout editor puts Details beside Preview and Zones across the full width under them, the zones side by side.
- Settings are grouped under caption-style group titles with a hairline above each group.
- Form rows are label-above on narrow layouts and label-left (200 px label column) from 900 px up; on a page card the control column (control, hint and error) is at most 560 px wide at every width, label above or label left. A dialog's fields fill its body; the dialog's width bounds them.
- A fieldset of equal short choices (a schedule event's days) is a grid of equal columns, as many as fit, so the rows line up whatever the width. Paired number fields (width and height, left and top) stay side by side on a phone in two columns of at most 160 px.
- The playlist editor's library: tiles in an auto-fill grid (156 px minimum); in a card too narrow for two tiles its items are rows (a 44 px square picture, the name and facts beside it, the + at the row's end). Under 640 px its search and folder select each take a full line.
- Unsaved changes: Save becomes enabled, a quiet "Unsaved changes" label appears next to it, and leaving the page asks for confirmation.
- Save reports with a toast. Validation errors are shown at the field and summarised in a `Banner` at the top of the form with links to the fields.

## 9. States every page must show

Loading (skeleton), empty, error with a Retry button (the existing `ErrorNotice` behaviour, restyled), partial failure, and success confirmation. Processing media shows a `warn` pill "Processing" and refreshes itself. Failed media shows a `danger` pill and the reason. In a phone-narrow table the reason is cut to two lines with the error code under it, as in a grid tile; the inspection detail is on the details page. A screen shows what its player last reported, in the words of P2-04 (In sync, Standing by, Updating, Not reporting, Error, Waiting for player, Nothing pushed, Not paired), always with when that report arrived; the portal has no "online" or "offline".

## 10. Responsive behaviour

The portal is used on laptops and large monitors first. It must stay usable on a tablet and a phone, down to 320 px wide: the sidebar starts as a 72 px rail under 1200 px and becomes a drawer under 900 px, tables drop their least important columns (declared per table), then let their fixed columns and the name give up width (section 7, item 9), before they scroll horizontally, two-column editors stack, and dialogs become full-width sheets under 560 px, attached to the bottom edge, with a smaller title and the footer layout of section 5's `Dialog` row. Most rules follow the window; a table, a tab row and the playlist editor's library follow the width of their own container, so the same part behaves the same in a card, a dialog or a page.

**Tablets (760 to 1199 px).** Under 1200 px the sidebar is the 72 px rail; under 1100 px an editor is one column, and the form's control column stays at most 560 px wide on a page card (section 8); under 900 px the sidebar is a drawer, the gutters are 16 px, the header is 72 px tall and form labels go above their fields. A table keeps the columns that say most: the media library drops Size and Details, then Tags on its own, so a tablet in portrait still shows each file's kind and date.

**Phones (under 760 px).** Under 760 px the page header is two lines (section 4) and the title steps down to 28/34. Under 640 px a list's search takes a line of its own, the filters and the end group share the next, and a run of filter chips becomes a rail that scrolls sideways in itself (section 7, item 1). Under 560 px dialogs are sheets; a tab row stays on one line that scrolls sideways in its own strip, its edge fading where more tabs are behind it, the selected tab scrolled into view (section 5, `Tabs`); on the dashboard a card's title and its text action share the first line and the description runs under both, across the card. A table whose card is under 480 px is phone-narrow: the cells tighten, the name gives up its thumbnail and keeps 112 px, and a status in a fixed-width column wraps between its words. Under 480 px the pagination's range keeps no least width, the push button shows its icon and count only, and the playlist editor's buttons their first word. Under 400 px a segmented control's options are as wide as their labels. Under 360 px the page title is 20/26, the create button that follows the search (Add screen, Add media) shows its plus sign only and a four-option segmented control is two rows of two. Nothing makes the page itself scroll sideways: a part that cannot fit scrolls inside its own box. A row of choices that must read as one control (the tag colour swatches) stays on one row: on a sheet too narrow for its 36 px targets each target gives up width, down to its 26 px dot.

**Touch screens (`pointer: coarse`, a phone or a tablet at any width).** Field text is 16/22, and a stepper's number 16 px, so iOS Safari does not zoom into a focused field, and the viewport keeps pinch zoom (no `maximum-scale`, no `user-scalable=no`). Targets grow where a finger needs them: a table's whole name cell is the row's link (from 8 px into the cell, so a tap that just misses the row's checkbox does not open the row), so is a dashboard row, a list row's second link (a layout's main zone, a schedule's default playlist) reaches 40 px, the row's action is 44 px, a stepper's minus and plus are 40 px with a number at least 24 px wide, and the audit log's object link reaches 40 px within its row. A dialog that would open on a search field takes focus itself, so the on-screen keyboard does not cover the list being searched; a field the person must type into keeps the focus (section 5, `Dialog`).
