# Lane brief: sector UI design exploration for the TINNOX CMS portal

Every lane gets this same text. You are one of five lanes, each run by a different model. You design **three** prototypes: `corporate`, `government`, `education`. Your lane folder name is in your start message (`<lane>` below).

**This is a visual design exercise.** The owner's words: "you dont need to make buttons etc work, we just need design look, focus on design only". Sidebar links between the nine pages must work. Nothing else has to. No scripting effort, no menus that open, no form logic. Spend the effort on how it looks.

## Hard rules
- Write only in `design-exploration/<lane>/`. Never touch `apps/`, `packages/`, `db/`, `infra/`, `docs/`, `STATUS.md`, or the shared files of `design-exploration/` (`BRIEF.md`, `reference/`, `tools/`).
- Work only on the branch your worktree is on. Commit there, small and often. **Do not push. Do not merge, rebase or switch branch. Never touch `main`. No pull request.** Deploy nothing.
- Do not look at other lanes: no other worktree, no other lane's branch, no other folder in `design-exploration/`. If you come across one, close it.
- Every helper or subagent you start must run on **your own model**. Do not pass a `model` override and do not use an agent type that is pinned to another model (`Explore` and similar may be). If you cannot be sure, do the work yourself. Transcripts are checked afterwards.
- No real organisation's name, logo, crest or branding. Demo customers and people are invented (check an invented customer name with a quick web search). Do not imitate government branding: no crest, no coat of arms, no copy of a government design system's look.
- Invent no certification or compliance claim (IRAP, ISO 27001, Essential Eight, "WCAG certified" and so on).
- Show only features the product really has. The fact sheet below says what those are.
- Reuse nothing from Yodeck or any competitor: no assets, colours, wording or screenshots. Some repo documents describe Yodeck; take structure from TINNOX's own portal instead.
- No remote assets at run time: no CDN, web font link, analytics or remote image. A font may be used only if it has an open licence (SIL OFL or similar): take it from an `@fontsource` or `@fontsource-variable` npm package (`npm pack` in a scratch folder), copy the `.woff2` and its licence file into your sector folder. Icons: Lucide (already in the repository's `node_modules`, ISC licence) as inline SVG, or your own.
- Pictures (media thumbnails, screen previews): draw them yourself in SVG or CSS. They must look like believable signage artwork for that sector, not coloured gradients or grey boxes. No photo of a real person.

## Read first
- `AGENTS.md` section 5, and `.agents/skills/web-design-guidelines/` (`command.md`)
- `docs/portal-v2/README.md`, `docs/portal-v2/design-system.md`, `docs/portal-v2/restyle-mockups/`
- `apps/portal/src/styles/tokens.css`, `apps/portal/src/ui/README.md` (long: skim the component list)
- `design-exploration/reference/*.png`: captures of today's portal from the local development stack, including `/styleguide` with every component. **Look at all of them.** The odd names in them are test data. They replace running the portal yourself; the local stack is shared with other work, so do not sign in to it or change its data. If `http://localhost:5173/styleguide` answers, you may open that page to look.

## Where the portal is today
A rough prototype: Apple-like, neutral grey page, white cards, one blue accent, system typeface. Left sidebar: Dashboard, Media (All media, Images, Videos, Audio, Documents, Web pages), Apps, Playlists, Layouts, Schedules, Screens, Reports, with Settings at the bottom. Header: page title, an organisation selector, the user, and a primary "Push to screens" button. Dashboard: four screen-status tiles, changes waiting, library and storage, screens needing attention, recent activity. List pages: search, filter chips, list or grid, a table with a row menu. Reports opens a playback report with CSV downloads.

## The goal
A buyer in each sector should feel this software was made for their sector. That is how TINNOX will stand apart from competitors. The current look is generic. The owner's view of Yodeck's look: too friendly, not professional, and it does not feel secure. Avoid that.

Starting directions, to research and challenge, not to accept blindly:
- **Corporate:** polished, efficient, quietly premium. Multi-site estate at a glance, brand consistency, uptime.
- **Government:** sober, plain, accountable. Audit trail, roles, emergency messaging and accessibility are visible strengths. Nothing decorative.
- **Education:** campus-minded and welcoming but credible, never childish. Buildings, events, wayfinding, many occasional users.

"Secure" must come from restraint, clarity, honest status wording and visible accountability. Not from padlock icons or badges.

The three sectors from one lane must be clearly different in feeling, and recognisable at thumbnail size with the logo hidden. A different accent colour on the same layout is not enough.

## Product fact sheet (checked against the code on 25 December 2026)

**Status words, exactly these:** In sync, Standing by, Updating, Not reporting, Error, Waiting for player, Nothing pushed, Not paired. Never "online" or "offline". A status is what the player software last reported ("Last report 2 minutes ago"), not proof that a panel is lit. Status is never shown by colour alone. A screen's push state: Nothing assigned, Not pushed yet, Changes waiting, Up to date, Blocked. Media: Ready, Processing, Failed.

**Model:** a screen has a name, a site (a site has a name and a time zone), a canvas size in pixels, tags, working hours, and assigned content: one playlist, one schedule or one layout. Editing or assigning changes nothing on a screen until someone presses "Push to screens".

| Page | What it really shows |
|---|---|
| Sign-in | "Sign in to TINNOX CMS", a Sign in button, "Trouble signing in?". Sign-in happens at the organisation's identity provider with a password and a one-time code from an authenticator app, so this page has **no** user name or password field. |
| Dashboard | Four counters (In sync; Updating or waiting; Needs attention; Not paired), Changes waiting, Library (media files, playlists, storage used of limit), Needs attention (screen, status, last report), Recent activity (from the audit log: what, object, person, time). Header also has "Send emergency message" for Owners and Admins. |
| Media | Images, videos, PDF documents, web pages; folders; coloured tags; list or grid. Columns: Name, Kind, Details, Size, Tags, Modified, Status. Audio is marked "Planned". |
| Apps | Built-in types only: Clock, Date, Countdown, Ticker, QR code, Text, Directory; plus a Wayfinding entry (indoor and outdoor maps visitors open on their phone from a printed code, and on a touch screen). Columns: Name, Type, Used in, Updated. |
| Playlists | Columns: Name, Description, Items, Length, Screens, Modified. List or grid. The editor has a sequence of items with seconds on screen, transition Cut or Fade, shuffle. |
| Layouts | Two to four zones, each playing a playlist. Columns: Name, Main zone, Band, Screens, Updated. |
| Schedules | A default playlist plus weekly events (days, start, end, playlist) in the site's time zone. Columns: Name, Default playlist, Events, Screens, Updated. |
| Screens | Search, status filter with counts, tags, list or grid. Columns: Name, Status (with last report), Content (with push state), Site, Canvas, Tags. Subtitle: "N screens, as each player last reported. Screen licences: x of y in use." |
| Reports | Playback report: period, screens filter, "Download summary (CSV)", "Download detail (CSV)", then per screen a table of items with plays and time shown. Says honestly: logged by the player; it cannot tell whether the screen was switched on. |

**Also real, and usable as supporting detail:** audit log (time, action, result Succeeded / Failed / Refused, actor, object); roles Owner, Admin, Editor, Viewer; emergency messages (severity emergency, warning or notice; heading and short text; all screens or chosen screens; an end time; who sent it; per screen whether its player has reported showing it); e-mail alerts when a screen stops reporting; wayfinding maps with closures (lift, stairs, path); working hours; portrait, landscape and custom LED canvases.

**Not in the product. Do not show:** uptime percentages or any uptime history, approval or review workflows, screen groups, live screenshots or camera proof, remote reboot or volume, a geographic map of screens, analytics of viewers, AI, billing, social or calendar connectors, stock or template library, single sign-on settings, comments, notifications inbox. For "uptime" use what exists: status now, last report, alerts.

A new arrangement of real data (for example status counts by site or by building tag, or a week view of schedule events) is welcome. Mark it as structural in `DESIGN.md`. An overview page is allowed to show an item open or selected (for example a layout with its zones drawn, or a schedule's week) when that makes the page speak for its sector. Keep the page's list of objects visible.

**Words:** Australian English, sentence case, the word "screen" (never "display" for the object), "Push to screens", "Send emergency message". The brand is the text wordmark TINNOX; do not design a logo. Dates like "25 Dec 2026", Australian time zones.

## What to build
In `design-exploration/<lane>/<sector>/`, plain HTML and CSS, no build step, opens from `file://`:
- Nine pages with exactly these names: `sign-in.html`, `dashboard.html`, `media.html`, `apps.html`, `playlists.html`, `layouts.html`, `schedules.html`, `screens.html`, `reports.html`. Linked through the sidebar; sign-in's button leads to the dashboard. Keep the information architecture (the same sections, in the same order).
- Realistic invented data for that sector, consistent across the nine pages (same customer, same people, same counts). No empty states, no lorem ipsum.
- Designed for 1440 x 900: the first screenful must look composed, not cut off by accident. `dashboard.html` must also be properly designed at 390 px wide.
- `tokens.css`: use the portal's existing token names (`apps/portal/src/styles/tokens.css`) wherever one fits, plain colour values, all of them defined on `:root`. Add new tokens only where needed and list them. One theme is enough. The other CSS refers to colours only through tokens (artwork excepted).
- WCAG 2.2 AA. Real landmarks, headings, table markup, focus styles, 24 px targets.
- `DESIGN.md` with these headings, in this order (the report reads them):
  - `## Idea in three sentences` (exactly three sentences)
  - `## Sector research` (what buyers expect, with source links)
  - `## Directions considered` (at least three, with the critique, and why this one won)
  - `## Palette` (a table: token, value, use) and `## Type`
  - `## Accessibility results` (from the check tool, plus what you could not verify)
  - `## Tokens only` (what a theme alone would give) and `## Structural changes` (a table: change, why, rough cost S / M / L with a day estimate)
  - `## Review rounds` (what you saw wrong in each round and changed)

## How to work
Spend maximum effort. Use helpers freely (same model). For each sector:
1. Research the sector's buyers and what they expect of software.
2. Sketch at least three different directions. Critique them. Pick one and say why.
3. Build it. Take screenshots of every page. **Open the images and look at them**, criticise them as a senior product designer would, and improve. At least two full rounds.
4. Finish only when the result looks like a shipped product, not a template.

Before finishing, put the three dashboards side by side at thumbnail size with the wordmark hidden. If you cannot tell at once which sector each is for, go back.

## The check tool
`node design-exploration/tools/check.mjs <lane> <sector>` runs in well under a minute. It writes to `design-exploration/<lane>/<sector>/`:
- `screenshots/<page>.png` for the nine pages at 1440 x 900, and `screenshots/dashboard-390.png` (full page)
- `a11y.json`: axe results for WCAG 2.0 to 2.2 A and AA on every page, the contrast pairs of `tokens.css`, sideways scrolling, remote requests and broken sidebar links

Options: `--only dashboard,media` for a quick look, `--full` for full-page captures in `screenshots-full/` (not committed). You may run the three sectors at the same time. The committed `screenshots/` and `a11y.json` must come from a last full run on the final files, with 0 axe violations and 0 failing pairs (check by eye what it lists as undecided), or `DESIGN.md` says what is left and why.

## Done means
All three sectors have nine pages, `tokens.css`, `DESIGN.md`, `screenshots/` (10 files) and `a11y.json`; everything is committed on your branch; your last message lists the branch, the commit, what you could not do, and any helper you started. If a limit stops you, commit what you have and say exactly what is missing. Do not fake or skip silently.
