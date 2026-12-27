# Wayfinding page: the address and its deep-link values

This is the contract of the address the wayfinding phone page (`apps/wayfinding-web`) is opened with: what is in it, what the page does with each part, and what it does with anything it does not know. It belongs to `docs/wayfinding-plan.md`, section 6.4. Whoever makes such addresses (the portal's link addresses and print sheets in step 2.4, the wayfinding app's QR text on a screen in phase 3, the touch kiosk in phase 4) follows it. The page's parser is `parseFragment` in `apps/wayfinding-web/src/core/fragment.ts`; `apps/wayfinding-web/src/core/deep-link-contract.test.ts` holds this text and that parser to each other, so a change to one is a change to both.

## The address

```
https://<map host>/#t=<token>&from=<place>&to=<place>&step-free=1&level=<level>
```

- `https://<map host>/` is the map host (`MAP_ORIGIN`). `wayfindingLinkAddress` (`packages/contracts/src/wayfinding-operator.ts`) makes the part up to and including `#t=<token>`; a screen or a kiosk adds the other keys after it.
- Everything after the `#` is the **fragment**. A browser never sends the fragment to a server and never puts it in a referrer, so neither the token nor the other values reach any server, log or other site. The page reads them, posts the token alone (`POST /map/v1/open`, a JSON body of `{ "token": "..." }`) to its own origin, and keeps the rest on the phone.
- The page leaves the fragment in the address bar, so reloading the page opens the same map again. It stores it nowhere. If the fragment of an open page changes (another code opened in the same tab), the page reloads and starts again with the new one.

## The fragment

The fragment is `key=value` pairs joined with `&`. Each value is percent-encoded; `+` is not a space. A pair with no `=` has the empty value. Keys are lower case and matched exactly. The fragment is read only up to 1024 characters: a longer fragment is not read at all and counts as a link that does not open a map (a real one is about 150 characters).

| Key | Value | What the page does |
|---|---|---|
| `t` | The link's token: exactly 43 characters of `A-Z a-z 0-9 - _` (`WAYFINDING_LINK_TOKEN_PATTERN`). | Opens the map through the link. The key makes the address a link: with a `t` whose value is not a token, or an empty one, the page says the link does not open a map and sends nothing. With no `t` at all the page is in its development mode (the README of the app). |
| `from` | A place of the public map, by its reference. | Starts the route there. It wins over the link's own starting place. A kiosk is a place a route may start from. |
| `to` | A place of the public map, by its reference. | Sets the destination, when it is a place a visitor can ask to go to (not a kiosk). |
| `step-free` | `1` or `0`. | `1` chooses the route that avoids steps, when the map has paths for walking. `0` is the same as no key: the page opens the way it would with none (walking, or the vehicle on a map with no paths for walking). |
| `level` | A level of the public map, by its reference. | Shows that level when the map opens, even when a route's first step is on another one. |

A reference is 1 to 64 letters, digits, dots, hyphens or underscores, and starts with a letter or a digit (`WayfindingRefSchema`). Places and levels are found by reference with capitals ignored, as the map format compares them.

## What the page does with what it does not know

- **An unknown key** is ignored; the keys the page knows still apply. A later version of this contract may add keys, so a maker of addresses must not rely on an unknown key being refused.
- **A key that comes twice**: the first one counts. If the first one is no good, the key is absent; a later one never takes its place.
- **A value that is not what its key takes** (a token of the wrong length, a reference with a space or a `<`, `step-free=yes`, a bad percent escape, a value over its length) is dropped, and the key with it. The page does not say so; the other keys still apply.
- **A reference the public map has no such place or level for** (a typing mistake, a hidden place, a place of another map) is ignored in the same way, so the page opens as it would without that key. A hidden place cannot be told from one that does not exist.
- **Whatever the value is, it is never written into the page as markup.** A value is used only after it has been matched with a reference of the map, a token of the fixed shape or a flag, and what the page shows is the map's own name for the place, set as text.
- **The link's starting place** (the `startRef` of the open answer) is used when `from` is absent or is not a public place. After that the page's own start applies: the map's one kiosk when it has exactly one.

The order the page applies the values in is: the start (`from`, else the link's place), the destination (`to`), the way of travelling (`step-free`), the level (`level`). A destination with no start opens the "Where are you?" choice.

## Making an address

- Take the link's address from the portal (`wayfindingLinkAddress`), and add keys with `&`. Put no spaces or markup in a value; references need no encoding.
- `from` is for a place that is fixed: the place a screen or a kiosk stands at ("You are here"), or the starting place of a route a visitor shares. Use the reference of a place in the public map; a place hidden at publish is ignored.
- An address carries nothing about a visitor but the route they chose to pass on: `from`, `to` and `step-free`, when the visitor pressed "Share this route" on the phone page or reads the code of a touch kiosk. It is never a position or any coordinate: a route that starts at the phone's position is shared with no `from`, and the page that opens it starts at the link's own starting place, else the map's one kiosk when it has exactly one, else it asks. A vehicle's route is not shared, as no key says vehicle or height, nor is the way to the nearest of a kind, as `to` names one place.
- `wayfindingRouteAddress` (`packages/domain/src/wayfinding-kiosk.ts`) makes the address of a route, for the kiosk's code and for the page.
- Keep the address under 1024 characters. A QR code of an address of about 150 characters is small; keep it that way.
- A closure is not in the address: the page gets the closures in force from the open answer and opens them again at their end time (plan 6.3).

## An address for each room

One link serves every room of a map: only the reference in `to` changes. The portal makes such an address in the window of a link's code (Apps, Wayfinding, the map's page, the link's "Show code and address"), where a member chooses the place by name. A system that knows its rooms can fill in the same pattern itself, for example a booking system with a template for the text of a confirmation:

```
https://<map host>/#t=<token>&to=<room reference>
```

- `https://<map host>/#t=<token>` is the link's address as the portal shows it with no place chosen, the same for every room. Make a link of its own for each system: revoking it then stops that system's addresses and no others.
- `<room reference>` is the reference of the place in the published map, not the room's name or its door number, unless the map was drawn that way. Keep it in the booking system beside each room. For one room, choose it in the portal and copy what the address has after `&to=`. For many, use the "Reference" column of the list that "Download places as CSV" gives on the map's page, with care:
  - Download it while no draft waits. The list is the newest draft's when there is one, not the published map's.
  - Use only the rows whose "Audience" is public and whose "Use" is not a kiosk. The list holds hidden places and kiosks too, and the page ignores both as a destination.
  - Read the "Reference" column as text. A spreadsheet turns a reference that looks like a number into another one: `1.10` becomes `1.1`.
- Add `&from=<reference>` only where every visitor starts at one place, such as the reception. Without it the page starts at the link's own starting place, else at the map's one kiosk when it has exactly one, else it asks.
- The token opens the map to whoever has the address: put it only where the people who may see the map read it. Everything after the `#` must stay there. An address with `?to=` in place of `#…&to=` sends the room to the server and does not open the map.
- A place that a later version hides or removes is ignored, as above: the address still opens the map, with no destination, and says nothing of it. A version that renames a place and keeps its reference changes nothing here. Check the rooms' addresses after a publish that takes places away.
- Some e-mail and calendar programs replace an address by one of their own that forwards to it. The maker of such a program then holds the whole address, the key and the room: use a link of its own for e-mail, which can be revoked. Try one address from a real invitation on a phone before all rooms get one.
