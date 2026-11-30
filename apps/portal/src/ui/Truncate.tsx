import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import { cx } from './cx.ts';

/**
 * What the cut text says in full. A plain string says it itself (`full` replaces it only when
 * the whole is longer than what is drawn); text made of parts (a name with a muted suffix, a
 * label and a count) must give `full`, so a cut name cannot be left without its whole.
 */
type TruncateText =
  | { readonly children: string; readonly full?: string }
  | { readonly children: ReactNode; readonly full: string };

type TruncateOwn<Tag extends ElementType> = {
  /** The element or component to render, as the text's own element; a span when omitted. */
  readonly as?: Tag;
  readonly className?: string;
} & TruncateText;

export type TruncateProps<Tag extends ElementType = 'span'> = TruncateOwn<Tag> &
  Omit<ComponentPropsWithoutRef<Tag>, keyof TruncateOwn<Tag> | 'title'>;

/**
 * The one way to cut a name with an ellipsis (FCU-03, adoption plan step 42): one line, the
 * rest clipped, and the whole text in `title`. A stylesheet that writes `text-overflow:
 * ellipsis` itself fails scripts/lib/stylesheet-scan.test.ts, so a cut name always comes
 * through here and can be read in full.
 *
 * What `title` does: a pointer that rests on the text shows the whole of it. It does not help a
 * (Residual RES-62 in docs/security/controls.json.)
 * keyboard, a touch screen or a switch user, none of whom can hover, so it is the least this
 * component promises, not a complete answer. A screen reader needs nothing from it: the clip is
 * CSS only, so the whole text is in the page and is read in full. The element is no more
 * focusable than its text was (no tabindex is added, which would put a stop in the tab order
 * for every name); where the name is a link, the page it opens shows the name in full. The
 * element needs a width to cut against, which the site's own rule gives (a flex item with
 * `min-inline-size: 0`, or a `max-inline-size`); the cut itself is `.tx-truncate` in
 * styles/base.css, the only rule that owns an ellipsis.
 *
 * `as` renders the text's own element, so a link or a heading is cut without a wrapper:
 * `<Truncate as={Link} to={path}>{name}</Truncate>`.
 *
 * It sets `dir="auto"`: the text is laid out in its own direction, so a right-to-left name keeps
 * its beginning and loses its end to the ellipsis. In a left-to-right page a left-to-right name
 * is drawn exactly as before; a right-to-left name is aligned to the right of its box.
 */
export function Truncate<Tag extends ElementType = 'span'>({
  as,
  className,
  children,
  full,
  ...rest
}: TruncateProps<Tag>) {
  const Element: ElementType = as ?? 'span';
  const whole = full ?? (typeof children === 'string' ? children : undefined);
  return (
    <Element
      // The text's own direction, from its first letter (FE-7 of the group E review): a Hebrew or
      // Arabic name is cut at its end, where the ellipsis belongs, not at its beginning. A
      // left-to-right name, or one with no letters, keeps the page's direction, so nothing moves;
      // a caller's own `dir` wins, as it comes after.
      dir="auto"
      {...rest}
      className={cx('tx-truncate', className)}
      // No title on empty text: there is nothing cut, and an empty one reads as a label.
      title={whole === '' ? undefined : whole}
    >
      {children}
    </Element>
  );
}
