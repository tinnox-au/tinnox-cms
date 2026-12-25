# Lane fable-5-2: three sector prototypes of the TINNOX CMS portal

Static design prototypes for `design-exploration/BRIEF.md`. Open a sector's `sign-in.html` from
the file system; its button leads to the dashboard and the sidebar links the other eight pages.
Nothing needs a build step and no page carries a script.

| Sector | Idea | Invented customer | Read first |
|---|---|---|---|
| `corporate/` | The estate ledger: a graphite rail, paper, hairline tables, one mark per screen, sites first with their local time | Halvern Group, six offices, 64 screens | `corporate/DESIGN.md` |
| `government/` | The public register: a plain masthead, navigation in words, ruled tables, every figure dated and every change named, the emergency line on every page | Tarrowmere Regional Council, eight sites, 38 screens | `government/DESIGN.md` |
| `education/` | The campus noticeboard: sandstone, one green "today" panel, buildings and posters, wayfinding closures, guidance for occasional users | Wrenfield University, two campuses, 86 screens | `education/DESIGN.md` |

`thumbnails.png` is the brief's last test: the three dashboards side by side at thumbnail size
with the wordmark hidden (`node design-exploration/fable-5-2/_build/thumbs.mjs` makes it again).

## What is in each sector folder

Nine pages, `tokens.css` (the portal's token names, plain values on `:root`), `styles.css`
(colour only through tokens), `fonts/` (open-licence `.woff2` files with their licence),
`art/` (signage artwork drawn for the invented customer, as SVG), `directions/` (the sketched
directions, as pictures), `DESIGN.md`, `screenshots/` (the check tool's ten files) and
`a11y.json`.

## How it was made

- `_build/PLAN.md` is the lane's plan: what must differ between the three sectors, and what
  changed during the builds. `_build/brief-<sector>.md` is each sector's starting direction.
- `_build/<sector>.mjs` assembles that sector's nine pages from one shell and one set of invented
  data; `_build/lib.mjs` holds the shared helpers (Lucide icons inline, the navigation order).
  The committed pages are the output; the scripts are not needed to open them.
- Three helpers built one sector each, all forks of the lane's session on the lane's own model
  (Fable 5.2), with no model override. Each sketched its directions, built, and reviewed its own
  screenshots in three or four rounds; the lane's session then read every screenshot of every
  sector and sent each back for one more round.

## Last check, on the committed files

`node design-exploration/tools/check.mjs fable-5-2 <sector>`, all three sectors: 0 axe
violations, 0 undecided, 53 of 53 contrast pairs passing, no sideways scroll, no remote or
failed requests, no broken links. The committed screenshots and `a11y.json` are from that last
full run. A fresh run reproduces them; on two education pages (Media, Playlists) it can differ
in about 26 pixels of anti-aliasing around the search field, by 2 levels at most, which the eye
cannot see.

Not done, in all three: no screen reader pass; no test at 200% or 400% zoom, with text-spacing
overrides or in forced colours; only the dashboard is designed at 390 px (the other pages hold
together there); seen only in the check tool's Chromium on macOS, and the artwork uses system
typefaces, since an SVG shown as a picture cannot load a font.
