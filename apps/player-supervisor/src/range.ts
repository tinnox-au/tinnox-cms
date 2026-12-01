// The Range header of a read (RFC 9110, section 14), for one range of bytes only. The player reads
// a whole file, or one range of a video; a request for several ranges is answered with the whole
// file, which the RFC allows a server to do with any Range header it chooses not to serve.

/** What to send for a file of `size` bytes. `start` and `end` are both included. */
export type RangeAnswer =
  | { readonly kind: 'whole' }
  | { readonly kind: 'part'; readonly start: number; readonly end: number }
  | { readonly kind: 'unsatisfiable' };

const SINGLE = /^bytes=(\d*)-(\d*)$/;
/** A number of bytes no file here reaches; a longer one is read as "to the end". */
const MAX_DIGITS = 16;

/**
 * Reads `header` for a file of `size` bytes:
 * - no header, a header that is not one `bytes=` range, or several ranges: the whole file;
 * - `bytes=a-b`, `bytes=a-` and the suffix `bytes=-n`: that part, cut at the end of the file;
 * - a range that starts at or past the end, a suffix of zero bytes, or any range of an empty
 *   file: unsatisfiable (416).
 */
export function parseRange(header: string | undefined, size: number): RangeAnswer {
  if (header === undefined) return { kind: 'whole' };
  const match = SINGLE.exec(header.trim());
  if (match === null) return { kind: 'whole' };
  const [, first = '', last = ''] = match;
  if (first.length === 0 && last.length === 0) return { kind: 'whole' };
  const number = (digits: string): number =>
    digits.length > MAX_DIGITS ? Number.MAX_SAFE_INTEGER : Number(digits);

  if (first.length === 0) {
    // The last n bytes.
    const suffix = number(last);
    if (suffix === 0 || size === 0) return { kind: 'unsatisfiable' };
    return { kind: 'part', start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = number(first);
  if (start >= size) return { kind: 'unsatisfiable' };
  if (last.length === 0) return { kind: 'part', start, end: size - 1 };
  const end = number(last);
  // A last byte before the first is not a range: the header is ignored.
  if (end < start) return { kind: 'whole' };
  return { kind: 'part', start, end: Math.min(end, size - 1) };
}
