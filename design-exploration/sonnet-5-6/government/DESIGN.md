# Government: "Register"

Demo organisation: Wrenfield City Council, an invented local council (no organisation of that name found). 26 screens at five sites, signed in as an Admin, "now" is Tue 16 Feb 2027, 10:42 am AEDT. No crest, coat of arms or government branding; the artwork carries only the invented council's name in plain type.

## Idea in three sentences

Register presents the screens as a council record rather than a dashboard: black ink on white, ruled tables with plain headings, and every figure explained in words a resident could follow. Accountability is on the first screenful: who is signed in and when they last signed in, whether an emergency message is up and who cleared the last one, what needs attention, and who did what with what result. Accessibility is the look itself, with high contrast, a typeface designed for low vision, large targets, status given by shape and word as well as colour, and nothing decorative.

## Sector research

| Expectation | Source | What this design does |
|---|---|---|
| Accessibility standards apply to government ICT procurement; NSW points buyers to AS EN 301 549 and sets WCAG 2.0 AA as the minimum for its websites | [NSW: accessibility standards for ICT](https://www.info.buy.nsw.gov.au/resources/government-accessibility-standards-for-ict) (read) | Designed to WCAG 2.2 AA and checked with the tool; no conformance claim anywhere |
| A federal agency says its own site aims to meet WCAG 2.2 | [Digital Transformation Agency: accessibility](https://www.dta.gov.au/accessibility) (read) | Same |
| Equal access to digital goods and services includes what an organisation procures | [Australian Human Rights Commission guidance](https://humanrights.gov.au/resource-hub/by-resource-type/publications/guidelines/articles/disability-rights/accessibility/chapter-2-how-provide-equal-access-digital-goods-and-services) (read) | Keyboard focus, reflow and target size treated as features |
| Plain language; an Australian year 7 reading level makes content usable for most people | [Style Manual: literacy and access](https://www.stylemanual.gov.au/accessible-and-inclusive-content/literacy-and-access) (read) | Short sentences, a "What it means" column for statuses (reading level not measured) |
| Event logs are protected and their clocks synchronised | [ASD: Information Security Manual, system monitoring](https://www.cyber.gov.au/business-government/asds-cyber-security-frameworks/ism/cyber-security-guidelines/guidelines-for-system-monitoring) (read) | Activity record with time, person, role and result, linked to the audit log. The product's log is append-only and stamped by the database; no claim of conformance with the manual |
| Emergency notices take precedence on council message boards | [Burdekin Shire electronic message board policy](https://www.burdekin.qld.gov.au/files/assets/public/v/1/about-council/documents/policies/permanent_electronic_message_board_policy.pdf) (search summary only, not read) | Emergency state is the first block on the dashboard; the send button is solid dark red |

## Directions considered

Considered on paper; only Register was built.

1. **Register (chosen).** White, black ruled tables, a navy masthead naming the signed-in person, a text-only menu, Atkinson Hyperlegible. Critique: austere, dense in places, and without icons the menu relies on words alone. It won because the things a council buys (the record, the roles, emergency messaging, accessibility) are on screen as content, and at thumbnail size it looks like neither of the other two sectors.
2. **Service portal.** A dark header, yellow focus and large links in the manner of government service sites. Rejected: it imitates a government design system, which the brief rules out, and it suits a public transaction service more than a staff tool.
3. **Control room.** A dark console with large status tiles. Rejected: reads as security theatre, fights bright office light, hides the record behind tiles, and would look like the corporate theme at thumbnail size.
4. **Gazette.** Serif headings and columns like a notice board. Rejected: decoration, and serif columns are slower to scan.

## Palette

| Token | Value | Use |
|---|---|---|
| `--bg`, `--surface` | `#ffffff` | Page and tables |
| `--surface-2` / `--surface-3` | `#f3f4f6` / `#e8ebef` | Menu column, tracks; selected row |
| `--masthead` (new) | `#0f2b3d` | Masthead |
| `--on-masthead`, `--on-masthead-2` (new) | `#ffffff` / `#c6d6e0` | Masthead text (14.7:1 and 9.8:1) |
| `--masthead-line`, `--masthead-hover` (new) | white at 45% / 12% | Sign out button |
| `--rule` (new) | `#14171a` | The heavy rule above each section, selected-row bar, pressed segments |
| `--ink` / `--ink-2` / `--ink-3` | `#14171a` / `#3f464d` / `#585f66` | Text (18.0, 9.6 and 6.5:1 on white) |
| `--accent` / `--on-accent` | `#0f4c68` / `#ffffff` | Primary buttons (9.3:1) |
| `--link` | `#0a4d77` | Links, always underlined |
| `--focus` | `#7a2fb5` | 3px violet focus ring (7.2:1 on white); white on the masthead |
| `--line-control` | `#5d646c` | Input and button borders |
| `--ok` | `#1b6838` | In sync, Standing by, Ready |
| `--info`, `--info-bg` (new) | `#17599a` / `#e5eff9` | Updating, waiting, Processing |
| `--warn` / `--warn-bg` | `#8a4a00` / `#fbeed8` | Not reporting; the attention row |
| `--danger` | `#a1161a` | Error, emergency button (white on it: 7.9:1) |
| `--nav-icon` | `#5d646c` | Kept for the portal's token set; this menu has no icons |
| `--tag-*` | eight hues | Tag squares, always beside the tag's name |

## Type

- **Atkinson Hyperlegible Next** (variable, SIL OFL 1.1), designed for low-vision legibility: 15px body, 30px bold page titles, 18px section titles, 14px tables, 12.5px secondary lines.
- **Atkinson Hyperlegible Mono** (variable, SIL OFL 1.1) for screen codes, canvas sizes, start times and zone positions.

From the `@fontsource-variable` packages; files and licences are in `fonts/`.

## Accessibility results

From the last full run of `design-exploration/tools/check.mjs` (`a11y.json`):

- axe (WCAG 2.0 to 2.2, A and AA), nine pages and the 390px dashboard: **0 violations**.
- Token contrast pairs: **53 measured, 0 failing**, none unmeasured.
- No sideways scroll at the tested widths, no remote or failed requests, no broken links.
- 116 items axe could not decide: 109 are text inside the drawn signage artwork (hidden from screen readers; it stands for the council's own content). The other 7, checked by eye: six sort arrows (a glyph only, ink on white) and the "Zones" heading on the layouts page, reported as overlapped though nothing covers it.

Checked beyond the tool: all nine pages reflow at 320px (wide tables scroll inside their own box); every link and control is at least 24 by 24px (measured); tabbing through the screens and sign-in pages shows the violet focus ring at every stop; no state is shown by colour alone (each status has its own shape and word).

Not verified: no screen reader run; keyboard walk on two pages only; forced-colours mode, 200% browser zoom and Safari/Firefox not checked; reading level not measured; no testing with low-vision users; no dark theme.

## Tokens only

Putting `tokens.css` and the two fonts on the current portal would give white pages with black ink, a deeper accent, square corners, a violet focus ring and a much more legible typeface. It would keep the icon sidebar, the card layout and the counters: no masthead saying who is signed in, no emergency block, no status table with meanings, no record of changes beside a file, no result column. A government buyer would see an accessible skin, not a tool built for accountability. About 1.5 developer days (S), including contrast checks of existing components, and a decision on the dark theme.

## Structural changes

Estimates are developer days including tests and accessibility checks.

| Change | Why | Cost |
|---|---|---|
| Masthead with organisation, person, role and previous sign-in; text-only menu | Who is acting is always visible; the previous sign-in lets a person spot use they did not make | S (1.5 days; needs a narrow read of the caller's own last sign-in) |
| Dashboard: emergency block with state, last message, sender, who cleared it and how many players reported it | Emergency messaging is a buying reason | S (1.5 days; data exists) |
| Dashboard: screens by status in a table with plain meanings instead of counter cards | Says what each word means | S (1 day) |
| Dashboard: activity with role and result; "Your access" with people per role | Accountability on the first screenful | M (2 days) |
| Dashboard "Changes waiting": what changed, by whom and when | The reason to push, before pushing | M (3 days; needs the changes behind each pending publication) |
| Media: record of changes and where the file is (screens that have it, screens waiting) | Answers "who put this on the screens" | M (4 days) |
| Playlists: order of play with start times under the list | The loop as a sequence in time | S (2 days) |
| Layouts: zone positions in pixels and the screens showing the layout | Checkable without opening the editor | S (1.5 days) |
| Schedules: week at a glance with a now line; screens using the schedule | Today's product lists events only | M (2.5 days) |
| Reports: the honesty statement as a ruled note above the controls | Read before the figures are used | S (0.5 day) |
| Sign-in: "Before you sign in" (who, what you need, what is recorded) | Plain expectations before an account is used | S (0.5 day) |
| Ruled, square, iconless theme | The sector's identity | S (1.5 days, counted under "Tokens only") |

## Review rounds

**Round 1 (every page at 1440×900 and the dashboard at 390px).** Tool: 37 violations, all the row "More" buttons whose name did not contain their visible text; fixed, and the missing `--nav-icon` pair defined. Seen by eye: media file names broke mid-word over four or five lines; the dashboard fold cut the activity table and the access list; a white "Sign out" (a CSS specificity slip); the screens pager, the playlist order and the second report table were cut off; on a phone the emergency button shared a row and activity entries were five lines tall; a library zone played the council meeting playlist; the report showed plays for a screen that follows a schedule; layout and schedule pages did not say which screens use them. All fixed.

**Round 2 (all pages again, plus 320px reflow, keyboard and target size).** Wide tables pushed the whole page sideways at 320px (now scroll in their own box, which then clipped the media "Status" column: fixed and checked on every table); layout descriptions underlined like links; "Made up of" and "Alert e-mails to" unclear; the media footer just off the screen; checkboxes and text links under 24px; tag squares all slate although the product colours tags; the schedule drew a lunchtime event over an all-day one, although the product plays the higher event (reordered, and the rule written on the page). All fixed.

**Last pass before committing.** The reason shown under a screen in Error was wording I had made up; it is now the player's own ("image could not be displayed"). Two poster lines said "online", a word the brief keeps away from screen status; reworded so there is no doubt.
