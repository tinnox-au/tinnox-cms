# Education: "Quad"

Demo organisation: Aldermere University, an invented university (no organisation of that name found). 32 screens in six buildings (A to F), signed in as an Admin, "now" is Mon 22 Feb 2027, 10:42 am AEDT, the first day of orientation week.

## Idea in three sentences

Quad turns the portal into a campus directory: every building has a letter and a colour, and those follow its screens, playlists, schedules and reports, so someone who uses the system twice a term can still find their place. The first screenful answers the three things a campus team asks on a Monday: which screens are fine in each building, what is playing this week and what is closed on the visitor map. It is warm (paper page, eucalyptus rail, rounded panels, a plain sentence saying what a playlist, layout or schedule is) but keeps its figures, status words and "push" step exact, so it reads as credible rather than playful.

## Sector research

| Expectation | Source | What this design does |
|---|---|---|
| Many departments and student groups share the screens, and each is responsible for what it puts up | [Flinders University: digital screens](https://staff.flinders.edu.au/workplace-support/topic/digital-screens) (read); [University of Oregon: digital signage](https://service.uoregon.edu/TDClient/2030/Portal/KB/Article/32950/Digital-Signage) (read) | Building letters and colours everywhere; a three-step note on Media; a plain explaining sentence on Apps, Playlists, Layouts and Schedules |
| One central system with room for local content | [University of Vermont: digital signage](https://www.uvm.edu/stratcomm/digital-signage) (read) | Estate view by building, with each building's own playlists |
| Campus maps, a campus event calendar and an emergency notice that overrides other content belong on a campus signage system | [University of Oregon](https://service.uoregon.edu/TDClient/2030/Portal/KB/Article/32950/Digital-Signage) (read) | Visitor map and this week's schedule events on the dashboard; "Send emergency message" for Owners and Admins |
| Screens are an emergency channel that takes over everything | [Flinders University](https://staff.flinders.edu.au/workplace-support/topic/digital-screens) (read) | The emergency button on Dashboard and Screens, set apart from "Push to screens" |
| A campus map shows closures and accessible routes, including lifts out of service | [Virginia Tech: new interactive campus map](https://news.vt.edu/articles/2022/08/new-interactive-campus-map.html) (read) | Closures with their reason beside the map; the product already routes phones around them |
| Accessibility and usability of layouts and content | [University of Oregon](https://service.uoregon.edu/TDClient/2030/Portal/KB/Article/32950/Digital-Signage) (read) | Designed to WCAG 2.2 AA and checked with the tool; no conformance claim |
| Messages are moderated or approved before they show | [Flinders University](https://staff.flinders.edu.au/workplace-support/topic/digital-screens) (read); [Bond University digital signage procedure](https://bond.edu.au/system/files/filedepot/38/Digital%20Signage%20Procedure.pdf) (search summary only, not read) | **Gap:** the product has no approval step, so none is shown. "Push to screens" is the one deliberate step before anything changes, and the activity list says who did it |

## Directions considered

Considered on paper; only Quad was built.

1. **Quad (chosen).** Buildings as the organising idea: lettered, coloured, on every page, with a week of events and the visitor map. Critique: six colours need care (letters always carry the identity, colour only helps), and buildings must exist as data. It won because it speaks to how a campus already finds its way, and at thumbnail size it looks like neither of the other sectors.
2. **Noticeboard.** A home page of pinned poster thumbnails. Rejected: lively but close to childish, hides status, and does not scale to 32 screens.
3. **Timetable.** Everything organised around a week grid. Rejected: good for events, weak for the estate and wayfinding, and only four screens here follow a schedule.
4. **University brand skin.** Maroon or navy header with serif headings in the manner of university websites. Rejected: imitates institutional branding, and at thumbnail size it would sit between the government and corporate themes.

## Palette

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f6f3ec` | Warm paper page |
| `--surface` | `#ffffff` | Panels and cards |
| `--surface-2` / `--surface-3` | `#faf8f3` / `#ece7dc` | Days; today, tracks |
| `--rail`, `--rail-hover`, `--rail-line` (new) | `#143f35` / `#1c4f43` / cream 20% | Side rail |
| `--on-rail`, `--on-rail-2` (new) | `#f4f1e8` / `#b8d3c7` | Rail text (10.4:1 and 7.4:1) |
| `--rail-current`, `--on-rail-current` (new) | `#f4f1e8` / `#143f35` | Current page pill |
| `--ink` / `--ink-2` / `--ink-3` | `#17201c` / `#424c47` / `#5a645e` | Text (15.0, 8.0 and 5.5:1 on the page) |
| `--accent` / `--on-accent` | `#1c5b4a` / `#ffffff` | Primary buttons (7.9:1) |
| `--highlight`, `--on-highlight` (new) | `#f2b33d` / `#17201c` | Today, the push count, the person's initials (9.0:1); focus ring on the rail |
| `--link` | `#1d5c8f` | Links |
| `--focus` | `#b45309` | 3px focus ring (4.5:1 on the page) |
| `--line-control` | `#6f7a73` | Input and button borders (4.5:1 on white) |
| `--ok` / `--ok-bg` | `#1e6b3c` / `#e4f2e7` | In sync, Standing by |
| `--info` / `--info-bg` (new) | `#1c5d91` / `#e3eef8` | Updating, Waiting for player, Processing |
| `--warn` / `--warn-bg` | `#8a4f00` / `#fcefd9` | Not reporting, changes waiting |
| `--danger` | `#b3261e` | Error, emergency button, closures, the "now" line |
| `--b-a` to `--b-f` (new) | `#a2411c` `#1f5ca8` `#7b3a86` `#0b6b6b` `#855800` `#4c4aa0` | Buildings A to F (white letters 6.2 to 7.5:1) |
| `--b-a-bg` to `--b-f-bg` (new) | pale tints of the same | Event blocks, canvas shapes |
| `--on-building` (new) | `#ffffff` | Letters on building colours |
| `--tag-*` | eight hues | Tag dots, always beside the tag's name |

## Type

- **Bricolage Grotesque** (variable with optical size, SIL OFL 1.1) for page and panel titles, building badges and big figures: 32px page titles, 19px panels.
- **Instrument Sans** (variable, SIL OFL 1.1) for everything else: 14.5px body, 13.5px tables, 11 to 12.5px secondary lines and labels.

From the `@fontsource-variable` packages; files and licences are in `fonts/`.

## Accessibility results

From the last full run of `design-exploration/tools/check.mjs` (`a11y.json`):

- axe (WCAG 2.0 to 2.2, A and AA), nine pages and the 390px dashboard: **0 violations**.
- Token contrast pairs: **53 measured, 0 failing**, none unmeasured.
- No sideways scroll at the tested widths, no remote or failed requests, no broken links.
- 473 items axe could not decide: 472 are text inside drawn artwork (signage, the campus map and the sign-in picture; hidden from screen readers, except the map, which has a text alternative and its closures listed beside it). The other one, checked by eye: the single letter in a building badge on a media card (white on blue, 6.7:1).

Checked beyond the tool: all nine pages reflow at 320px; no box clips its content at 1440 and 1280px; every link and control is at least 24 by 24px (measured, all pages at 1440 and the dashboard at 390); tabbing through the dashboard, screens and sign-in pages shows the focus ring at every stop. No state is shown by colour alone (each status has its own icon and word), and no building is identified by colour alone (letter and name).

Not verified: no screen reader run; keyboard walk on three pages only; forced-colours mode, 200% browser zoom and Safari/Firefox not checked; the six building colours not simulated for colour vision (the letters carry them); no testing with students or staff; no dark theme.

## Tokens only

Putting `tokens.css` and the two fonts on the current portal would give a warm paper page, a eucalyptus accent, softer corners and much livelier headings. It would keep the card layout, counters and icon sidebar: no coloured rail (the sidebar has no token for it), no buildings, no week, no map on the dashboard, no building groups on Screens. A university would see a friendlier skin, not a campus tool. About 1.5 developer days (S), including contrast checks of existing components.

## Structural changes

Estimates are developer days including tests and accessibility checks.

| Change | Why | Cost |
|---|---|---|
| Building identity: a letter and colour per site, shown wherever a screen or its content appears | A campus's own way of finding things | M (4 days; two new site fields with a migration, or derived from site order with none) |
| Dashboard: screens by building with one status icon per screen; the four counters become chips | Find a problem by place | M (3 days; data exists) |
| Dashboard: this week's schedule events across all schedules | Events are campus life | M (3 days; data exists) |
| Dashboard: visitor map with current and coming closures | Wayfinding where it is checked every day | M (3 days; map renderer and closures exist) |
| Dashboard: "Changes waiting" grouped by what changed, with who and when | Explains the push before pushing | M (3 days; needs the changes behind each pending publication) |
| Side rail in its own colour, greeting with date, campus sign-in picture | Welcome for occasional users | S (1.5 days) |
| Media: "New to screens?" steps | Occasional contributors | S (0.5 day) |
| Media and Playlists: where each file or playlist is showing, by building | "Is mine up?" at a glance | M (3 days; needs an aggregate across playlists, layouts and schedules) |
| Playlists: filmstrip of the items | Recognise a playlist by its pictures | S (1.5 days) |
| Layouts: large cards with zone previews | Choose by sight | M (2 days) |
| Schedules: timetable of the week with the priority order written out | Overlaps are visible before they surprise someone | M (2.5 days) |
| Screens: cards grouped by building with the canvas shape | A door plate per screen | M (2 days; the canvas-shape drawing exists) |
| Reports: screen tables with thumbnails and time bars | Readable by non-specialists | S (1 day) |
| A plain sentence under Apps, Playlists, Layouts and Schedules | People who do this once a term | S (0.5 day) |

## Review rounds

**Round 1 (every page at 1440×900 and the dashboard at 390px).** Tool: no violations. Seen by eye: the dashboard cut off its third row and library strip; the building cards, week and map were too tall; "Changes waiting" repeated itself screen by screen; layout previews cut words off ("ibrary tours") because one picture was squeezed into every zone shape; two pictures overlapped their own text; screen cards' canvas sizes spilled over the edge and names wrapped; "A 4" on Playlists read like a paper size; parts of the sign-in bunting disappeared into the sky; screens had no tags. All fixed: compact cards, narrow weekend columns, changes grouped by content, artwork composed per zone shape, door plates re-laid.

**Round 2 (all pages again, plus 320px reflow, clipping, keyboard and target size).** Building names, list links and screen names measured under 24px; the Wednesday lunch event that never plays (a higher event covers it) was still in the schedule's markup, so a screen reader would have read it; the sign-in picture read like a children's book (sun, bunting, lollipop trees) and named the university before sign-in; the error reason was invented wording, now the player's own ("image could not be displayed"); no tags filter or site time zone on Screens; nothing on screen explained playlists, layouts or schedules to a newcomer; artwork bled past its frame. All fixed.

**Last pass before committing.** The map thumbnail on Media and Sign-in cut two labels off, and the campus map had no text alternative; both fixed.

**Thumbnail test (all three sectors).** The three dashboards side by side with names and wordmarks hidden: corporate is dark columns of sites, government a ruled white record under a navy bar, education a green rail with building cards and a coloured week. Clearly different.
