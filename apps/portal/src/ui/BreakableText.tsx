import { Fragment } from 'react';

export interface BreakableTextProps {
  /** An identifier such as `session.sign_in` or `unsupported_codec`. */
  readonly text: string;
  /** The characters a line may break after, such as `'._'`. */
  readonly after: string;
}

/**
 * An identifier that keeps whole where it fits and, only where it cannot, breaks after one of
 * its separators ("unsupported_" then "codec") rather than in the middle of a word or before a
 * lone letter. Each break is a `<wbr>`, so the text itself is unchanged; a part still wider than
 * its column needs the caller's `overflow-wrap`.
 */
export function BreakableText({ text, after }: BreakableTextProps) {
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (after.includes(text.charAt(index))) {
      parts.push(text.slice(start, index + 1));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}
