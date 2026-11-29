import { patchOf, type ChangedFields, type PatchFields } from './patchOf.ts';

/** A value no field of a form holds, so a base made of it differs from every draft. */
const UNLIKE = Symbol('a value no field holds');

/**
 * The patch that sends every field of `fields`, for a test of what a PATCH method of
 * apps/portal/src/api does with a body: made by `patchOf` (the only maker of a ChangedFields)
 * against a base in which each field differs, so none is left out.
 */
export function changed<T extends PatchFields<T>>(fields: T): ChangedFields<T> {
  // A base of the same keys, each holding UNLIKE: not a T, but patchOf only compares it.
  const base: unknown = Object.fromEntries(Object.keys(fields).map((key) => [key, UNLIKE]));
  const patch = patchOf(base as T, fields);
  if (patch === null) throw new Error('changed() was given no field to send.');
  return patch;
}
