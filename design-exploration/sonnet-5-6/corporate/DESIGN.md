# Corporate: "Estate"

Demo organisation: Orvane Group, an invented professional-services firm (no organisation of that name found; a pending toy trademark "ORVANE" is unrelated). 24 screens at five sites, signed in as an Admin, "now" is Wed 17 Feb 2027, 10:42 am AEDT.

## Idea in three sentences

Estate treats a company's screens as a property portfolio: the first thing you see is every site as a column, with each screen drawn in its own canvas shape and current state beside that site's local time. A warm graphite surface, ivory primary buttons, one champagne accent and a serif for titles and figures make it read as a head-office operations tool rather than a consumer app. Security is carried by restraint and plain wording: status is always what the player last reported, unpushed changes stay visibly waiting, and recent activity names who did what.

## Sector research

These are mostly vendor guides (marketing, not neutral buyer research), read as hints about what a corporate buyer asks.

| Expectation | Source | What this design does |
|---|---|---|
| IT can see screen and player health across locations: status, errors, last heartbeat | [Pickcel: enterprise signage RFP guide](https://www.pickcel.com/learn/enterprise-digital-signage-rfp-guide) (read; vendor) | Site board on the dashboard; every status says when the player last reported |
| Priority or emergency messages that pre-empt scheduled content | same guide | "Send emergency message" in the header of the dashboard and screens pages |
| Role-based access and audit logs for content changes | [Korbyt: choosing signage software](https://www.gokorbyt.com/resource/blog/choosing-right-digital-signage-software-in-2026/) (read; vendor) | Recent activity with person and time on the dashboard, link to the audit log, audit note on sign-in |
| Brand consistency, often as locked templates and approval steps | vendor checklists (search summary only, not read) | TINNOX has neither, so neither is shown. Consistency is shown with what exists: the same playlists and apps reused across sites |

## Directions considered

1. **Estate (chosen).** Dark graphite, ivory and champagne; serif display; sites as columns with screen shapes. Critique: a dark-only theme is a commitment (long editing sessions in a bright office), the board relies on a legend for its glyphs, and champagne on graphite can drift towards "hotel". It won because it is the most recognisable at thumbnail size, puts the multi-site estate first, and status colours read very clearly on graphite.
2. **Ledger.** Warm white, ruled tables, serif headings, numbers set like an annual report. Critique: handsome but plain; its restraint is exactly what the government sector should own, so the two would look alike at thumbnail size. Rejected.
3. **Atrium.** Ink sidebar, white cards, blue accent. Critique: the generic business-software template; nothing about it says multi-site or premium, and it is interchangeable with competitors. Rejected.

Also considered and dropped: a map of sites and uptime percentages (neither is in the product).

## Palette

| Token | Value | Use |
|---|---|---|
| `--bg` | `#111316` | Page |
| `--rail` (new) | `#0c0e10` | Sidebar |
| `--surface` / `--surface-2` / `--surface-3` | `#181b1f` / `#1e2227` / `#2a2f36` | Panels, raised rows, pressed controls |
| `--ink` / `--ink-2` / `--ink-3` | `#f1eee7` / `#b4b0a6` / `#8b887f` | Text: primary, secondary, quiet (4.9:1 on surface) |
| `--accent` / `--on-accent` | `#e8dfca` / `#16140f` | Primary buttons (ivory) |
| `--brand` (new), `--link` | `#d8bd8a` | Champagne: current page, links, section accents |
| `--focus` | `#e4c586` | Focus outline |
| `--line-control` | `#79818c` | Input borders |
| `--ok` / `--ok-bg` | `#92cfa3` / `#1a2b21` | In sync, Ready |
| `--info` / `--info-bg` (new) | `#94c3ee` / `#172835` | Updating, waiting for player, Processing |
| `--warn` / `--warn-bg` | `#f6a062` / `#35241a` | Not reporting |
| `--danger` / `--danger-bg` | `#ff8d80` / `#3a201f` | Error, emergency button |
| `--tag-*` | eight hues | Tag dots, always beside the tag's name |

Other new tokens: none beyond `--rail`, `--info`, `--info-bg` and `--brand`. Names otherwise follow the portal's `tokens.css`; translucent fills (`--fill`, `--line`) are white at low opacity.

## Type

- **Geist** (variable, SIL OFL 1.1) for the interface, with tabular numerals in tables. 14px body, 12px meta, 13.5px buttons.
- **Newsreader** (variable with optical sizes, SIL OFL 1.1) for page titles (34px), section titles (19 to 21px), site names and large figures (50px, light).

Both come from the `@fontsource-variable` packages; files and licences are in `fonts/`.

## Accessibility results

From the last full run of `design-exploration/tools/check.mjs` (`a11y.json`):

- axe (WCAG 2.0 to 2.2, A and AA), nine pages and the 390px dashboard: **0 violations**.
- Token contrast pairs: **53 measured, 0 failing**, none unmeasured.
- No sideways scroll at the tested widths, no remote or failed requests, no broken links.
- 185 items axe could not decide. 179 are text inside the drawn signage artwork (hidden from screen readers; it stands for customers' own content). The other 6, checked by eye: two zone numbers and a playlist step number (too short for axe to judge); a playlist item name and the "Lobby with ticker" preview heading, reported as overlapped though nothing visibly covers them (ink on surface is 14.9:1); and the screens table's site group headers (`th scope="rowgroup"`, which axe cannot match to cells).

Checked beyond the tool: all nine pages reflow at 320px (tables scroll inside their own panel); every link and control is at least 24 by 24px (measured); tabbing through the screens page shows a visible 2px focus outline on every stop.

Not verified: no screen reader run; keyboard walk on one page only; forced-colours mode, 200% browser zoom and Safari/Firefox not checked; no light theme; long real-world names not tested.

## Tokens only

Putting `tokens.css` and the two fonts on the current portal (which today is Apple-like light and dark, blue accent) would give: graphite surfaces, ivory primary buttons, champagne links and current-page mark, serif page titles and figures, and slightly tighter corners. That is a visibly different, more premium skin, but every page keeps its present layout: no site board, no screen shapes, no local times, no inspector, no open-playlist strip. A corporate buyer would see a dark theme, not a tool made for an estate. About 1.5 developer days (S), mostly contrast checks of existing components, and a decision on whether to keep a light theme (another 1 to 2 days).

## Structural changes

Estimates are developer days including tests and accessibility checks.

| Change | Why | Cost |
|---|---|---|
| Dashboard: screens grouped by site, drawn in canvas shape and state, with each site's local time and a legend; counters above it | The multi-site view asked for first; readable at a glance | M (4 days) |
| Screens list: grouped by site with a shape glyph per row | Same model everywhere | S (2 days) |
| Dashboard "Needs attention": the player's error message beside the status | Diagnosis without opening the screen | S (1 day) |
| Media: inspector for the selected file with preview, details and "Used in" | See the effect of a file without leaving the grid (usage data already exists) | M (3 days) |
| Apps: wayfinding band above the list and a live preview pane | Surfaces wayfinding; preview without opening the editor | S (1.5 days) |
| Playlists: open playlist shown as a strip with start times above the list | The loop is visible as time, not rows | M (3 days) |
| Layouts: open layout preview with numbered zones and a zone table | Zone geometry readable without the editor | S (2 days) |
| Schedules: week grid with a now line under the list | Today's product lists events only | M (2.5 days) |
| Reports: per-screen tables two to a row, with share bars | More screens per screenful | S (1.5 days) |
| Sign-in: split page with sample screen artwork | Says what the product does; carries no customer name before sign-in | S (1 day) |
| Single dark theme and serif display type | The sector's identity | S (1.5 days, counted under "Tokens only") |

## Review rounds

**Round 1 (every page at 1440×900 and the dashboard at 390px).** First tool run: 11 violations (avatar accessible name, phone wordmark outside a landmark, a link marked by colour only), all fixed. Seen by eye: recent activity cut off; a site said "7 of 7 in sync" when one was standing by; screen glyphs too small; the LED glyph overlapped screen names; the screens table was cut mid-row; layout zone labels covered the artwork's text; playlist step numbers covered the wordmark in the thumbnails; reports left half the page empty; the sign-in artwork was unbalanced and showed the customer's name before anyone had signed in; phone "Needs attention" rows were cramped. All fixed.

**Round 2 (compared every control and sentence with the portal source, then looked again).** The report page lacked the product's "Group by", search, "Last played" column and its three honesty sentences, and had invented a "first four shown" note: rebuilt. A dashboard counter hint invented "holding screen": now "Error or not reporting". A web page was shown "Processing" (now a new video, with a placeholder instead of a thumbnail). Smaller: the dashboard freshness line, level columns in the sign-in artwork, playlist captions that wrapped badly, schedule hour labels on the header line, table group headers marked as columns, and sideways scrolling at 320px on eight pages.

**Round 3 (measured target sizes).** Table checkboxes were 16px and several text links 17 to 20px tall. Both now have a 24px hit area; the layout did not move.

**Last pass before committing.** The reason shown under a screen in Error was wording I had made up; it is now the player's own ("image could not be displayed"). The report tables were cut off at 1280px; below 1400px they now stack.
