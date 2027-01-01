// EAX-07 (docs/reviews/2026-11-21-email-alerts-round-8; adoption plan step 41b, D24): a form
// that sends its whole object in a PATCH writes back, in the fields this person did not touch,
// whatever the form showed when it opened, over what someone else saved since. So does a diff
// against anything newer than the version the draft was edited from (BEH-1 of the group E
// review): compare with `editedFrom` (useDraftSave), as `patchOf` says. Every PATCH route keeps the
// stored value of a key it is not sent, so a body of the changed fields only is enough; the
// display PATCH gets no version check (D24): two people changing the same field is
// last-writer-wins, and both changes are in the audit log. Its working hours, one field of seven
// days, are the exception: `patchWorkingHours` sends the hours they were edited from.
//
// patchOf is the only maker of a ChangedFields, and every PATCH method of apps/portal/src/api
// (patchDisplay, patchDisplaySound, patchWorkingHours, patchMedia, patchTag, patchApp, patchWebPage, patchMember,
// renameFolder) takes nothing else,
// so a body written by hand does not compile; the API client's PATCH request takes no other body
// (RequestOptions, api/client.ts), so neither does an endpoint added later. A cast to ChangedFields is refused by lint (NO_BRAND_CAST in
// eslint.config.js) everywhere but here. Not seen: a test's `as never`, a value typed `any`, and a spread
// of a patch with a field written beside it (`{ ...patch, name }`), as for the other brands of
// the repository (AGENTS.md section 2).
// Residual RES-67 in docs/security/controls.json.

/** The brand: declared, never created, so nothing at run time carries it into a request body. */
declare const CHANGED: unique symbol;

/**
 * The fields of `T` that differ from what is stored, as `patchOf` found them: the body of a PATCH.
 * The brand names the keys of `T`, so the patch of a form's own fields (`{ name, description }`)
 * is taken where a route's patch type is asked for only when each of its keys is one of the
 * route's.
 */
export type ChangedFields<T> = { readonly [K in keyof T]?: T[K] } & {
  readonly [CHANGED]: keyof T;
};

/**
 * What `patchOf` compares: an object whose every field is present and holds a value JSON can
 * carry. `null` is a value (a field cleared: no description, no working hours), and is sent;
 * `undefined` would be a field absent, which JSON drops, so a change to it could never arrive.
 * The type refuses it, optional fields included: list the form's fields, each with its value.
 */
export type PatchFields<T> = { readonly [K in keyof T]-?: NonNullable<unknown> | null };

/**
 * Fields a route takes only together: when one of a group changed, the whole group is sent.
 * - `availableFrom` and `availableUntil` (`PATCH /api/media/:id`): `MediaPatchSchema` refuses one
 *   without the other, and checks that the window starts before it ends.
 * Not a group: `canvas` and `contentRect`. The display PATCH keeps the stored value of the one it
 * is not sent and checks the combination it would store (apps/api/src/routes/displays.ts), so a
 * rectangle that no longer fits the canvas someone else saved is refused, not stored. A canvas's
 * width and height are one field, `canvas`, compared whole.
 */
export const SENT_TOGETHER: readonly (readonly string[])[] = [['availableFrom', 'availableUntil']];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether two field values are the same as JSON would send them: arrays element by element and in
 * order (the seven days of working hours), objects key by key (a canvas, a content rectangle, an
 * app's content), with a key holding `undefined` the same as a key left out.
 * Tags are a set, and are not compared here as a list: a form sends the ones put on and taken off
 * (`tagDeltaBetween`, tagColours.ts), against no change.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameValue(item, b[index]))
    );
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!sameValue(a[key], b[key])) return false;
  }
  return true;
}

/**
 * The fields of `draft` that differ from `base` (with the rest of their group, SENT_TOGETHER),
 * or null when none does: an empty PATCH is refused by every route, and there is nothing to send.
 * In a save, `base` is the fields of the version the draft was edited from: the `editedFrom`
 * that useDraftSave hands `save`, never its `base`, which is what the page holds when Save is
 * pressed. That can have moved under the draft (another form's answer, a re-read), and a field
 * the person did not touch would then differ from it and be sent back over what someone else
 * saved since. Both hold the same fields, in the form the route takes them: a text already
 * tidied as the server would store it, so that a value typed back to what is stored is no change.
 */
export function patchOf<T extends PatchFields<T>>(base: T, draft: T): ChangedFields<T> | null {
  const changed = new Set<string>();
  for (const key in draft) {
    if (!sameValue(base[key], draft[key])) changed.add(key);
  }
  if (changed.size === 0) return null;
  const sent = new Set(changed);
  for (const group of SENT_TOGETHER) {
    if (group.some((key) => changed.has(key))) for (const key of group) sent.add(key);
  }
  const patch: { [K in keyof T]?: T[K] } = {};
  for (const key in draft) {
    if (sent.has(key)) patch[key] = draft[key];
  }
  // The one place a ChangedFields is made (lint refuses this cast in every other file).
  return patch as ChangedFields<T>;
}

/**
 * Sends `patch` with `send`. With nothing changed it sends nothing and answers `unchanged`, which
 * a form takes as its save's answer: what is stored is what it would have saved.
 */
export function sendChanges<T, A>(
  patch: ChangedFields<T> | null,
  send: (patch: ChangedFields<T>) => Promise<A>,
  unchanged: A,
): Promise<A> {
  return patch === null ? Promise.resolve(unchanged) : send(patch);
}
