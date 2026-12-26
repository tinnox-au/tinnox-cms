import {
  useEffect,
  useRef,
  type DialogHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { guardReturnedFocus } from './focusReturn.ts';
import { keepTabInside } from './focusWrap.ts';

/**
 * Where focus goes on close when the control that opened a modal has gone, at once or a
 * moment later (the deleted row's "Actions" button, an emptied selection bar).
 *
 * - A function: called when it is needed, so it can look for the element that is there by
 *   then, such as the next row (`useRowFocusReturn`). Returning null falls back to the page's
 *   `main` landmark.
 * - `'opener'`: the modal removes nothing the opener sits in, so focus goes back to it; if it
 *   has gone all the same (the page navigated away), to the `main` landmark.
 */
export type ReturnFocus = 'opener' | (() => HTMLElement | null);

/**
 * A modal always has a name (FCU-05): `aria-label`, or `aria-labelledby` naming an element. Both
 * are required strings, so a modal with no name does not compile; the dialog-name scan
 * (`dialogNameProblems` in scripts/lib/a11y-rules.ts) catches an empty one, or one that names
 * nothing, at run time.
 */
type ModalName =
  | { readonly 'aria-label': string; readonly 'aria-labelledby'?: never }
  | { readonly 'aria-labelledby': string; readonly 'aria-label'?: never };

/** The attributes the surface owns: the open state, and the events that close or trap. */
type OwnedAttributes =
  | 'open'
  | 'ref'
  | 'children'
  | 'onCancel'
  | 'onClose'
  | 'onKeyDown'
  | 'onPointerDown'
  | 'onClick'
  | 'aria-label'
  | 'aria-labelledby';

export type ModalSurfaceProps = ModalName &
  Omit<DialogHTMLAttributes<HTMLDialogElement>, OwnedAttributes> & {
    readonly open: boolean;
    /**
     * Called when the person asks to close: Escape, a press on the backdrop, or the browser
     * closing the element itself. The parent decides, by setting `open`.
     */
    readonly onClose: () => void;
    /**
     * While true the modal cannot be dismissed (Escape, however often, or backdrop), for a save in
     * flight; a close the browser makes itself is undone.
     */
    readonly busy?: boolean;
    /** Where focus goes on close when the opener has gone (see `ReturnFocus`). Default `'opener'`. */
    readonly returnFocus?: ReturnFocus;
    /**
     * The element to focus once the modal is open. Without it the browser picks, as for any
     * modal dialog: the first control, or the element marked `autofocus`.
     */
    readonly initialFocus?: (dialog: HTMLDialogElement) => HTMLElement | null;
    readonly children?: ReactNode;
  };

/** True when a press on the dialog element landed outside its box, that is, on the backdrop. */
function isOnBackdrop(event: {
  readonly target: EventTarget;
  readonly currentTarget: HTMLDialogElement;
  readonly clientX: number;
  readonly clientY: number;
}): boolean {
  if (event.target !== event.currentTarget) return false;
  const box = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
}

/**
 * The one modal surface of the portal (FCU-06, adoption plan step 40): a native `<dialog>`
 * opened with `showModal()`, so the browser makes the rest of the page inert, closes on Escape
 * and gives the element the dialog role. What the browser leaves out is written here, once, for
 * every modal: Tab is kept inside (see focusWrap.ts), Escape and a press on the backdrop ask the
 * parent to close, the accessible name is required, and on close focus returns to the element
 * that had it before, or, when that has gone, to `returnFocus()` or the page's `main` landmark
 * (see `guardReturnedFocus`). `Dialog` puts a title, body and footer on it; the navigation
 * drawer puts the sidebar on it. No other file of the portal, in `ui/` or outside it, renders a
 * `<dialog>` of its own (`tinnox/no-raw-dialog`).
 *
 * The element stays mounted and `open` toggles it, so the exit transition is the stylesheet's.
 */
export function ModalSurface({
  open,
  onClose,
  busy = false,
  returnFocus,
  initialFocus,
  children,
  ...attributes
}: ModalSurfaceProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const pressedBackdrop = useRef(false);
  const closedByCode = useRef(false);
  const returnFocusRef = useRef(returnFocus);
  const initialFocusRef = useRef(initialFocus);

  useEffect(() => {
    returnFocusRef.current = returnFocus;
    initialFocusRef.current = initialFocus;
  }, [returnFocus, initialFocus]);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open) {
      if (dialog.open) return;
      opener.current = document.activeElement;
      dialog.showModal();
      initialFocusRef.current?.(dialog)?.focus();
      return;
    }
    if (!dialog.open) return;
    closedByCode.current = true;
    dialog.close();
    const previous = opener.current;
    opener.current = null;
    // The browser restores focus itself; this covers an opener it lost track of.
    if (
      previous instanceof HTMLElement &&
      previous.isConnected &&
      (document.activeElement === null || document.activeElement === document.body)
    ) {
      previous.focus();
    }
    // The opener may be gone now or once the page has read its list again.
    guardReturnedFocus(() => {
      const target = returnFocusRef.current;
      return target === undefined || target === 'opener' ? null : target();
    });
  }, [open]);

  // Leaving the page with the modal open (or the window growing past a drawer) must not leave
  // a modal behind.
  useEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open === true) {
        closedByCode.current = true;
        dialog.close();
      }
    };
  }, []);

  const requestClose = () => {
    if (!busy) onClose();
  };

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    // Only this element's own cancel is Escape. A file field's is sent when its picker is closed
    // with Cancel, and it bubbles; a window among this one's children has its own, which React
    // hands up the component tree. Neither is touched here (nor its close, in `onNativeClose`).
    if (event.target !== event.currentTarget) return;
    // Escape. The parent owns `open`, so the element is not allowed to close itself.
    event.preventDefault();
    requestClose();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    // While busy, Escape is refused before the browser sees it: Chromium skips the cancel
    // event on a second Escape with no user activation between, and closes the element itself.
    if (busy && event.key === 'Escape') {
      event.preventDefault();
      return;
    }
    keepTabInside(event);
  };

  const onNativeClose = (event: SyntheticEvent<HTMLDialogElement>) => {
    // Only this element's own close. A window among this one's children has its own, and React
    // hands that up the component tree, though the event does not bubble in the browser.
    if (event.target !== event.currentTarget) return;
    // The close event arrives after the fact. One caused by this component is expected;
    // any other means the browser closed the element itself (a second Escape in Chromium),
    // and the parent has to hear about it.
    if (closedByCode.current) {
      closedByCode.current = false;
      return;
    }
    if (!open) return;
    // A save is still on its way: the modal is not dismissed, so put it back.
    if (busy) {
      ref.current?.showModal();
      return;
    }
    onClose();
  };

  const onPointerDown = (event: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = isOnBackdrop(event);
  };

  const onClick = (event: MouseEvent<HTMLDialogElement>) => {
    // `detail` counts the presses made in a row: the second press of a double click on the control
    // that opened the modal lands on the backdrop, and must not close it again at once.
    if (pressedBackdrop.current && event.detail < 2 && isOnBackdrop(event)) requestClose();
    pressedBackdrop.current = false;
  };

  return (
    // This is the one `<dialog>` of the portal: every other modal goes through this component.
    <dialog
      {...attributes}
      ref={ref}
      onCancel={onCancel}
      onClose={onNativeClose}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onClick={onClick}
    >
      {children}
    </dialog>
  );
}
