/** Pure rules for the accessible name of a tab. No DOM. */

/**
 * True when a disabled tab's reason already starts with its note, as in the note "Planned"
 * and the reason "Planned. Not available yet." The note stays visible but is left out of
 * the name so a screen reader says "Advanced. Planned. Not available yet." Case is ignored.
 * The note must end at a word boundary ("Plan" does not repeat "Planned").
 */
export function reasonRepeatsNote(note: string | undefined, reason: string | undefined): boolean {
  if (note === undefined || reason === undefined) return false;
  const start = note.trim().toLocaleLowerCase('en-AU');
  const text = reason.trim().toLocaleLowerCase('en-AU');
  if (start === '' || !text.startsWith(start)) return false;
  const next = text.charAt(start.length);
  return next === '' || !/[\p{L}\p{N}]/u.test(next);
}
