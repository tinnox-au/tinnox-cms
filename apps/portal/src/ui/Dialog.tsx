import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { savesPending, type AnyDraftSave } from '../hooks/useDraftSave.ts';
import { cx } from './cx.ts';
import { IconButton } from './IconButton.tsx';
import { X } from './icons.ts';
import { ModalSurface, type ReturnFocus } from './ModalSurface.tsx';

export type { ReturnFocus };

export interface DialogProps {
  readonly open: boolean;
  /**
   * Called when the person asks to close: the close button, Escape, or a press on the
   * backdrop. The parent decides, by setting `open`.
   */
  readonly onClose: () => void;
  readonly title: string;
  /** One line under the title. */
  readonly description?: ReactNode;
  /** Without a `description`: the id of what in the body is read out with the title. */
  readonly describedBy?: string;
  /** 480, 640 and 880 px wide. Under 560 px every dialog is a full-width sheet. */
  readonly size?: 'sm' | 'md' | 'lg';
  /** The scrolling body. Mounted only while the dialog is open, so its state starts fresh. */
  readonly children: ReactNode;
  /** Action buttons, secondary first: they sit at the right, the primary last. */
  readonly footer?: ReactNode;
  /** A note at the far left of the footer. */
  readonly footerStart?: ReactNode;
  /**
   * While true the dialog cannot be dismissed (no close button action, Escape or backdrop),
   * for the seconds a save is in flight. A dialog that saves through `useDraftSave` gives
   * `drafts` instead.
   */
  readonly busy?: boolean;
  /**
   * The drafts this dialog saves, the results of `useDraftSave` (hooks/useDraftSave.ts). While a
   * save of one of them has not answered, the dialog cannot be dismissed (close button, Escape,
   * backdrop) and the browser asks before a reload or a closed tab (FCX-04). It never holds a
   * navigation inside the portal: a router takes one blocker, which an `EditorPage` or a page's
   * own guard (the media library's uploads) already holds, and the modal leaves only the
   * browser's Back as a way out; an answer after the page has gone is dropped by the hook.
   */
  readonly drafts?: readonly AnyDraftSave[];
  /** Drops the body padding, for a body that brings its own edge-to-edge layout. */
  readonly flush?: boolean;
  readonly className?: string;
  /** `data-testid` of the `<dialog>` element, so a test can scope body and footer together. */
  readonly testId?: string;
  /** Where focus goes on close when the opener has gone (see `ReturnFocus`). Default `'opener'`. */
  readonly returnFocus?: ReturnFocus;
}

/** Matches `--t` in tokens.css: how long the content stays mounted while the dialog fades out. */
const EXIT_MS = 200;

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function firstFocusable(root: Element | null): HTMLElement | null {
  return root === null ? null : root.querySelector<HTMLElement>(FOCUSABLE);
}

/**
 * A search only narrows a list the person can scroll and tap. On a touch screen, focusing it
 * when the dialog opens would raise the on-screen keyboard over that list and the footer, so
 * the dialog keeps focus itself there. So it does for a field marked
 * `data-autofocus="fine-pointer"`: the first field of a form of several parts that the keyboard
 * would cover (the emergency message's Heading, over its severity, preview and screens). Any
 * other field the person has to type into keeps it.
 */
function skippedOnTouch(target: HTMLElement): boolean {
  return (
    ((target instanceof HTMLInputElement && target.type === 'search') ||
      target.dataset.autofocus === 'fine-pointer') &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

/**
 * A modal dialog with a title, a scrolling body and a footer, on the portal's modal surface
 * (`ModalSurface`: the native `<dialog>` opened with `showModal()`, with Tab kept inside,
 * Escape, the backdrop and the return of focus written there once).
 *
 * Focus on open goes to the first element marked `data-autofocus`, else the first control
 * in the body, else the first footer button, else the dialog itself; on a touch screen a search
 * field, or one marked `data-autofocus="fine-pointer"`, is passed over for the dialog itself
 * (see `skippedOnTouch`). On close it returns
 * to the element that had focus before; when that element has gone, to `returnFocus()` or
 * the page's `main` landmark (see `guardReturnedFocus`).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  describedBy,
  size = 'sm',
  children,
  footer,
  footerStart,
  busy = false,
  drafts,
  flush = false,
  className,
  testId,
  returnFocus,
}: DialogProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // The content outlives `open` by the exit transition, so it does not vanish mid-fade.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, EXIT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open]);

  const saving = savesPending(drafts);
  const held = busy || saving;
  const requestClose = () => {
    if (!held) onClose();
  };

  // A reload or a closed tab would lose the answer of the save on its way: the browser asks.
  useEffect(() => {
    if (!saving) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [saving]);

  return (
    <ModalSurface
      open={open}
      onClose={onClose}
      busy={held}
      returnFocus={returnFocus}
      initialFocus={(dialog) => {
        const target =
          dialog.querySelector<HTMLElement>('[data-autofocus]') ??
          firstFocusable(bodyRef.current) ??
          firstFocusable(footerRef.current) ??
          dialog;
        return skippedOnTouch(target) ? dialog : target;
      }}
      className={cx('tx-dialog', size !== 'sm' && `tx-dialog--${size}`, className)}
      data-testid={testId}
      // The title is in the page whenever the dialog is open or fading out; once the content has
      // unmounted the element is closed and hidden, so the name it points to is not read. The
      // description is optional, so it is left off while it is gone.
      aria-labelledby={titleId}
      aria-describedby={
        !mounted ? undefined : description !== undefined ? descriptionId : describedBy
      }
      aria-busy={held || undefined}
      tabIndex={-1}
    >
      {mounted && (
        <>
          <div className="tx-dialog__header">
            <div className="tx-dialog__heading">
              <h2 id={titleId} className="tx-dialog__title">
                {title}
              </h2>
              {description !== undefined && (
                <p id={descriptionId} className="tx-dialog__description">
                  {description}
                </p>
              )}
            </div>
            <IconButton
              icon={X}
              label="Close"
              tooltip={false}
              onClick={requestClose}
              disabled={held}
            />
          </div>
          <div ref={bodyRef} className={cx('tx-dialog__body', flush && 'tx-dialog__body--flush')}>
            {children}
          </div>
          {(footer !== undefined || footerStart !== undefined) && (
            <div ref={footerRef} className="tx-dialog__footer">
              {footerStart !== undefined && (
                <div className="tx-dialog__footer-start">{footerStart}</div>
              )}
              {footer}
            </div>
          )}
        </>
      )}
    </ModalSurface>
  );
}
