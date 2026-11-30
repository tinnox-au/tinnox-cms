import type { ReactNode } from 'react';
import { cx } from './cx.ts';
import { Icon } from './Icon.tsx';
import type { IconComponent } from './icons.ts';
import { Truncate } from './Truncate.tsx';

export type StatusTone = 'ok' | 'warn' | 'danger' | 'neutral';

interface StatusPillBaseProps {
  readonly tone: StatusTone;
  /** Replaces the leading dot. */
  readonly icon?: IconComponent;
  readonly className?: string;
}

/**
 * The status in words, always present: colour alone never carries the meaning. The words are
 * cut short at the pill's maximum width (<Truncate>), so words that are not plain text must also
 * say their whole as `title`; plain text is its own.
 */
export type StatusPillProps = StatusPillBaseProps &
  (
    | { readonly children: string; readonly title?: string }
    | { readonly children: ReactNode; readonly title: string }
  );

/**
 * A status: a leading 8 px dot (or an icon) and the words in the tone's colour at weight 500. Screen status wording follows the rule in
 * docs/portal-v2/README.md (P2-04): report what the player software last said.
 */
export function StatusPill({ tone, children, icon, className, title }: StatusPillProps) {
  return (
    <span className={cx('tx-pill', tone !== 'neutral' && `tx-pill--${tone}`, className)}>
      {icon === undefined ? (
        <span className="tx-pill__dot" aria-hidden="true" />
      ) : (
        <Icon icon={icon} size={14} className="tx-pill__icon" />
      )}
      <Truncate
        className="tx-pill__label"
        full={title ?? (typeof children === 'string' ? children : '')}
      >
        {children}
      </Truncate>
    </span>
  );
}
