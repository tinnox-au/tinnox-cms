import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { cx } from './cx.ts';
import { mainLandmark } from './focusReturn.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import {
  CircleCheck,
  CircleExclamationPoint,
  Info,
  TriangleExclamationPoint,
  X,
  type IconComponent,
} from './icons.ts';

export type BannerTone = 'info' | 'ok' | 'warn' | 'danger';

export interface BannerProps {
  readonly tone?: BannerTone;
  readonly title?: string;
  /** The message. Text, a paragraph, or a short list (an error summary with links to fields). */
  readonly children?: ReactNode;
  /**
   * One or two small buttons at the right: "Try again", "Review". When the banner goes with the
   * focus on one of them, or on the close button, focus goes back to where it was before it
   * entered them (see BannerActions).
   */
  readonly actions?: ReactNode;
  /** Adds a close button. */
  readonly onDismiss?: () => void;
  /**
   * Whether the banner is announced when it appears. `assertive` (role alert) is for an
   * error the person must hear now; `polite` (role status) for the result of an action.
   * A banner that is simply part of the page stays `off`.
   */
  readonly live?: 'off' | 'polite' | 'assertive';
  /** Replaces the tone's icon. */
  readonly icon?: IconComponent;
  /** To move focus to the banner, for example an error summary after a failed save. */
  readonly ref?: Ref<HTMLDivElement>;
  readonly tabIndex?: number;
  readonly className?: string;
}

const TONE_ICON: { readonly [K in BannerTone]: IconComponent } = {
  info: Info,
  ok: CircleCheck,
  warn: TriangleExclamationPoint,
  danger: CircleExclamationPoint,
};

const LIVE_ROLE = { off: undefined, polite: 'status', assertive: 'alert' } as const;

/**
 * The banner's buttons. Pressing one often takes the banner away, and the button with it, which
 * would drop focus to the document (WCAG 2.4.3). Focus then goes back to where it was before it
 * entered the buttons (the Save the notice is about), or, when that has gone too, to the dialog
 * around the banner or the page's `main` landmark. The page does not scroll to it, and focus that
 * is anywhere else is left alone.
 */
function BannerActions({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const buttons = ref.current;
    if (buttons === null) return;
    let cameFrom: HTMLElement | null = null;
    const onFocusIn = ({ relatedTarget: from }: FocusEvent) => {
      if (from instanceof HTMLElement && !buttons.contains(from)) cameFrom = from;
    };
    buttons.addEventListener('focusin', onFocusIn);
    // A layout effect's cleanup runs before React takes the element out, so the focus is still
    // on the button here.
    return () => {
      buttons.removeEventListener('focusin', onFocusIn);
      if (!buttons.contains(document.activeElement)) return;
      if (cameFrom?.isConnected === true) cameFrom.focus({ preventScroll: true });
      // Nothing to go back to, or it takes no focus now (disabled, or in a closed dialog).
      if (buttons.contains(document.activeElement)) {
        (buttons.closest('dialog') ?? mainLandmark())?.focus({ preventScroll: true });
      }
    };
  }, []);
  return (
    <div ref={ref} className="tx-banner__actions">
      {children}
    </div>
  );
}

/** An inline notice with a tone, an icon and optional actions. It replaces the M0 `Notice`. */
export function Banner({
  tone = 'info',
  title,
  children,
  actions,
  onDismiss,
  live = 'off',
  icon,
  ref,
  tabIndex,
  className,
}: BannerProps) {
  return (
    <div
      ref={ref}
      className={cx('tx-banner', tone !== 'info' && `tx-banner--${tone}`, className)}
      role={LIVE_ROLE[live]}
      tabIndex={tabIndex}
    >
      <Icon icon={icon ?? TONE_ICON[tone]} className="tx-banner__icon" />
      <div className="tx-banner__body">
        {title !== undefined && <p className="tx-banner__title">{title}</p>}
        {children}
      </div>
      {(actions !== undefined || onDismiss !== undefined) && (
        <BannerActions>
          {actions}
          {onDismiss !== undefined && (
            <IconButton icon={X} size="sm" label="Dismiss" tooltip={false} onClick={onDismiss} />
          )}
        </BannerActions>
      )}
    </div>
  );
}
