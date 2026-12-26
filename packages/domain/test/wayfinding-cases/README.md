# Wayfinding route cases

Questions to the route engine with their answers, as plain JSON: an engine written in another language, for example for a phone app, can be held to the same answers. `../wayfinding-cases.test.ts` holds this one to them. The sites are invented.

Each file has an `about` (the site in words and metres), one `map` (a format 2 document) and its `cases`: a `name`, a `question` and its `answer`.

A question has the fields of `WayfindingRouteRequestV2` (`packages/domain/src/wayfinding-route-v2.ts`). An answer is one of:

| `kind` | Fields |
|---|---|
| `route` | `paths` and `rides`: the references of the paths and the connectors, in the order travelled. `lengthM`, `timeS`. `startOffPathM`, `endOffPathM`: how far each end asked for is from the route. `lowestClearanceM`: the lowest height limit on the way, for a vehicle; else null. `lines`: for each level in turn, the line to draw, `[longitude, latitude]`; at least two points, the same one twice where nobody walks on that level. |
| `none` | `reason`, `end` (`from`, `to` or null) and `nearestPathM` (or null). |

To hold an engine to them:

1. Check the map first, as every holder of a map does. All of them pass.
2. Give every field of the answer. A number may be 0.05 off, and a degree of a line 0.0000005 (5 cm).
3. Ask each question twice, the second time with the features of every layer in reverse order. The answer is the same.

**The rules the answers follow** (section 5.4 of `docs/wayfinding-plan.md`; the numbers are `WAYFINDING_V2_COSTS` and `WAYFINDING_V2_ROUTING` in `packages/domain/src/wayfinding-route-v2.ts`):

- **Metres.** With R = 6,371,008.8 m and angles in radians, x = R · Δlongitude · cos(latitude of the centre) and y = R · Δlatitude, about the centre of the box round every coordinate of the map. Another radius puts lengths out by more than the 0.05.
- **Time.** The quickest way wins. On foot 1.2 m/s, a vehicle 15 km/h. Stairs 15 s a level; an escalator or a travelator 20 s; a ramp 30 s, or 15 s in a vehicle; a lift 30 s and then 6 s a level; an entrance 5 s. A connector whose points lie apart adds that distance at the same pace.
- **Ties.** Of two ways within 0.000001 s, the one with fewer rides. Of two paths as near within 0.000001 m, the one whose reference comes first, in small letters. References are the same in capitals.
- **Who may use what.** Step-free never takes stairs or an escalator, whatever they are marked, nor anything marked not step-free. A vehicle passes only under a limit above its height. `oneway: vehicles` binds vehicles, `oneway: all` everyone. A connector's `direction` binds everyone.
- **A place** is put on the nearest path of its level. When the question may not use that one, the nearest it may use stands in if it is no more than 3 m further away; if none is, the answer is `no_route` with that `end`, and `nearestPathM` is how far the nearest usable path is.
- **A position** is put on the nearest path the question may use, if that is within 30 m, or within `accuracyM` when that is more (50 m at most); else `off_map`.
- **No route.** The profile is judged first, then `from`, then `to`; the first that fails is the answer. `end` is null when both ends are on a path and no way joins them. To the public, a hidden place or level gets the answer of one that does not exist.

**Adding a case.** Work the answer out by hand, from the site and the rules above. Never copy what the engine gave: it would then agree with itself.

**Not here:** the directions in words, the nearest emergency place, the effect of a closure, a moving start (`headingDeg`, `onPath`), `offMapM`, malformed questions beyond those here, and maps the checker refuses. Ties that only rounding makes need coordinates no checked map has at will; this engine's own tests, `../../src/wayfinding-route-v2*.test.ts`, hold those.
