# Portal v2 component kit

The components of `docs/portal-v2/design-system.md`. One file per component in this folder, styles in `src/styles/` (class prefix `tx-`), pure logic in `src/lib/`. The live gallery is `/styleguide` in a development build (no sign-in needed; it is absent from production builds).

```tsx
import { Button, DataTable, Dialog, useToast } from '../../ui/index.ts';
import { Plus, Trash } from '../../ui/icons.ts';
```

## Rules that apply to every component

- Import components from `ui/index.ts` and icons from `ui/icons.ts`, nowhere else. To use a new lucide icon, add its export to `ui/icons.ts` first.
- Colour comes only from the tokens in `styles/tokens.css`. Never write a hex value in a page or a component. `styles/tokens.test.ts` checks the token pairs for WCAG 2.2 AA in both themes; add a pair there when a new combination is introduced. Filled controls use `--accent` with `--on-accent` text; links, text buttons and active icons use `--link`; focus uses `--focus`. Never use `--ink-3` for text that must be read, and never set `--link` text on `--surface-3` (in dark it reaches 3.8:1, enough for an icon, not for text).
- Content-Security-Policy: no `style="..."` in markup and no `dangerouslySetInnerHTML`. For a value that is truly dynamic use React's `style` prop with `cssVars({ '--tx-name': value })` and read the variable in CSS.
- Props are `readonly`. Text is Australian English, sentence case. Everything an operator sees says "screen" (P2-03): "Screens", "Add screen", "Push to screens", paths under `/screens`. Code, API paths and contracts keep the name `display`. Screen status wording follows P2-04: say what the player software last reported; the portal has no word for a screen being reachable.
- Components that render links (`ButtonLink` with `to`, `MenuItem` with `to`, `NameCell`, `Tile`, `BackLink`, `Breadcrumb`) need a router above them.
- A soft-disabled control (`aria-disabled="true"` on `Button`, `IconButton`, a tab) stays focusable and ignores presses. Use it instead of `disabled` when the reason must be readable (wrap it in a `Tooltip` with `describe`) or when disabling would throw keyboard focus away.

## Layout and text classes

Plain class names for arranging components (`styles/layout.css`, `styles/base.css`).

| Class                                                                                | Use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tx-stack`, `tx-stack--tight`, `tx-stack--loose`                                     | Vertical rhythm: one shrinkable column with 16, 8 or 24 px gaps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tx-cluster`, `tx-cluster--end`, `tx-cluster--between`                               | A wrapping row of buttons, chips or facts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tx-page-intro`                                                                      | A page's lead sentence, first in the content (Emergency messages, Alerts, Audit log, Playback report): 15/20, `--ink-2`, at most 72ch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `tx-filter-row` > `tx-filter-row__filters` + `tx-filter-row__end`                    | List page row 1: `SearchField` (320 px; from 640 px it gives up width down to 200 px before a filter beside it wraps, 180 px on Screens), then the object's filters (status, type). Every control is 40 px tall; filter chips are 32 px pills centred on it. At the end, in this order: sort (grid view), the `Segmented` list or grid toggle, the refresh icon button, and the primary create button last. The row wraps at every width: the filters keep at least 200 px, the end group takes a line of its own when it does not fit beside them and wraps inside itself when wider than that line. Under 640 px the search takes the first line whole and the filters start the next, where the end group joins them if it fits (`tx-filter-row__filters` is then no box). Where the filters start with chips that need the whole next line (Screens, Media), the page renders its create button right after the search under 640 px only (`useMediaQuery`), not in the end group: it shares the search's line, the control after it starts the next, and under 360 px it shows its plus sign only and keeps its name |
| `tx-chip-rail`                                                                       | A run of filter chips, or groups of them, that under 640 px keeps one line and scrolls sideways inside itself, never the page; as a phone draws its scrollbar only while it scrolls, its edges fade where more chips lie beyond (the edge fade it shares with the tab strip, base.css), and a chip reached with Tab is scrolled clear of the fade (Media: the status and tag chips; the folders). Each child keeps its chips on one line (`flex: none`); the rail keeps 4 px around them for the focus ring and is positioned, so hidden text inside it is clipped. From 640 px it is no box (`display: contents`) and its chips wrap with their row |
| `tx-toolbar` > `tx-toolbar__count` + `tx-toolbar__end`                               | List page row 2, only where the page has browse content of its own: tag chips (Screens) or folder chips (Media) on the left, the view controls at the end (the filter row's end then holds only the create button). The count is the page subtitle; a `tx-toolbar__count` line shows only while a search or filter narrows the list (keep it in the document, visually hidden, as the live region) or when it says more than the subtitle ("2 of 20 addresses", "Newest 50 events")                                                                                                                                                                                 |
| `tx-editor`, `tx-editor--even`, `tx-editor__full`                                    | Editor page: one grid, a narrow details column (at most 360 px) and a wide column for the work of the page from 1100 px. `tx-editor__full` spans both columns; use it only after a row whose two cards end on one line, and then add `tx-editor--even` to the grid (it stretches that row's cards)                                                                                                                                                                                                                                                                                                                                                                  |
| `tx-display`, `tx-h1`, `tx-h2`, `tx-h3`, `tx-body`, `tx-small`, `tx-caption`         | The type styles. `h1` to `h3` elements already carry theirs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `tx-strong`, `tx-muted`, `tx-mono`, `tx-num`                                         | Weight 600, `--ink-2`, monospace, tabular numbers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tx-list-summary`, `__part`, `__fact` (through `NameCell`'s `summary`)               | The name cell's line that repeats the row's priority 3 columns (Playlists, Schedules, Layouts). It shows only once the table has dropped them (`data-drop` 2 or 3) and wraps between its facts, never inside one; a fact wider than the line is cut with its tooltip, which holds the fact alone. The dots between facts are hidden from assistive technology, which hears a comma there instead |
| `tx-truncate` (through `<Truncate>`; never written by hand), `tx-break`, `tx-nowrap` | Ellipsis on one line with the whole text as the title, break anywhere, no wrapping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `tx-code`                                                                            | An API error code or other literal inside a sentence: ink on `--fill`, no border; it stays whole (wraps as a unit, ellipsis only when wider than the line)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `tx-glass`                                                                           | The translucent fill of the sticky page header (the sidebar is flat on the page)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `tx-visually-hidden`, `tx-skip-link`                                                 | Assistive-technology-only text; the skip link (first in the tab order, `href="#main"`). Hidden text is absolutely positioned: any element of your own that scrolls sideways (`overflow-x: auto`, a filmstrip) needs `position: relative`, or hidden text inside it is placed against the page and makes the whole page scroll sideways. The kit's own scrollers already have it (the tab strip's hidden text sits inside its tabs, which have it)                                                                                                                                                                                                                                                                                     |
| `tx-visually-hidden-phone`                                                          | Visually hidden under 480 px only: words a phone leaves out of a control so its line keeps its room (a sort select's label, the push button's name, an editor button's second word); they stay in the control's name |

Tokens worth knowing: space `--s-1` to `--s-9` (4 to 56 px), radii `--r-xs` `--r-sm` `--r-md` `--r-lg` `--r-pill`, control heights `--h-sm` `--h-md` `--h-lg` (32, 36, 44), `--header-h` (72), `--sidebar-w` (240), `--sidebar-w-collapsed` (72), `--gutter` (32, or 16 under 900 px), `--content-max` (1440), motion `--t-fast` `--t` `--t-slow` with `--ease` (all zero under reduced motion), stacking `--z-sticky` `--z-drawer` `--z-float` `--z-toast`.

---

## Button, ButtonLink

```ts
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid';
type ButtonSize = 'sm' | 'md' | 'lg'; // 32, 40, 44 px

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant; // default 'secondary'
  size?: ButtonSize; // default 'md'
  icon?: IconComponent; // leading
  trailingIcon?: IconComponent;
  block?: boolean; // full width
  busy?: boolean; // spinner, same width, presses ignored, keeps focus
  type?: 'button' | 'submit' | 'reset'; // default 'button'
  ref?: Ref<HTMLButtonElement>;
}

interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?;
  size?;
  icon?;
  trailingIcon?;
  block?; // as Button
  to?: string; // in-app route (router Link)
  href?: string; // full-page navigation, for example the sign-in address
}
```

```tsx
<Button variant="primary" icon={Plus} onClick={openDialog}>Add media</Button>
<Button variant="primary" type="submit" busy={saving}>Save changes</Button>
<Button variant="danger" onClick={askDelete}>Delete</Button>
<ButtonLink variant="primary" size="lg" to="/screens/new" icon={Plus}>Add screen</ButtonLink>
```

Look (restyle 2026-11): every kind is a borderless pill. `primary` is the `--accent` fill with white text at 600; `secondary` is a translucent `--fill` with ink text at 500; `ghost` is the text button, transparent with `--link` text; `danger` is the destructive button, a `--danger-bg` tint with `--danger` text; disabled is one look for all kinds (`--fill-disabled`, `--ink-3` text).

Accessibility: one `primary` per view. `danger` is a red tint, not a filled red; `danger-solid` belongs to the confirming button of a destructive `ConfirmDialog` and nowhere else. `busy` sets `aria-busy` and `aria-disabled`, so focus is not lost while a save runs. A `Badge` may sit inside the label (`<Badge count={3} variant="inverse" label="3 changes waiting" />` on a primary button).

## IconButton

```ts
interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'children' | 'aria-label'
> {
  icon: IconComponent;
  label: string; // accessible name and tooltip text
  size?: 'sm' | 'md' | 'lg'; // 28, 36, 44 px circles
  variant?: 'ghost' | 'secondary' | 'primary' | 'danger'; // default 'ghost'
  tooltip?: boolean; // default true
  tooltipPlacement?: Placement; // default 'top'
  ref?: Ref<HTMLButtonElement>;
}
```

```tsx
<IconButton icon={RefreshCw} label="Refresh" onClick={reload} />
<IconButton icon={Copy} label="Copy ID" size="sm" onClick={copy} />
```

Look (restyle 2026-11): round and borderless. The default is transparent with a `--ink-2` icon and a `--fill` circle on hover; `secondary` sits on `--fill`; `sm` is 32 px.

Accessibility: `label` is required and should name the object in a row ("Actions for Foyer loop"). The tooltip repeats the name for sighted users; it is suppressed while the button's menu is open.

## SplitButton

```ts
interface SplitButtonProps {
  children: ReactNode; // label of the main action
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  menuLabel: string; // name of the chevron segment: "More save actions"
  menu: ReactNode; // MenuItem elements
  variant?: 'primary' | 'secondary'; // default 'primary'
  size?: ButtonSize;
  icon?: IconComponent;
  busy?: boolean;
  disabled?: boolean; // both segments
  type?: 'button' | 'submit';
  className?: string;
}
```

```tsx
<SplitButton
  onClick={save}
  busy={saving}
  menuLabel="More save actions"
  menu={
    <MenuItem icon={ListPlus} onSelect={saveAndAdd}>
      Save and add to playlist
    </MenuItem>
  }
>
  Save
</SplitButton>
```

Look (restyle 2026-11): two pill halves with a 2 px seam and 6 px inner corners.

Accessibility: two buttons in a `role="group"`; the chevron follows the menu-button pattern (see Menu).

## Menu, MenuItem, MenuSeparator, MenuLabel, MenuHeader

```ts
interface MenuProps {
  trigger: (props: MenuTriggerProps) => ReactNode; // spread props on a Button or IconButton
  children: ReactNode;
  label?: string; // only when the menu's name should differ from the trigger's
  placement?: Placement; // default 'bottom-start'
  onOpenChange?: (open: boolean) => void;
}

interface MenuItemProps {
  children: ReactNode;
  icon?: IconComponent;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  onSelect?: () => void; // runs after the menu closed and focus is back on the trigger
  to?: string; // makes the item a router link
  hint?: string; // short text at the end of the row
  type?: 'item' | 'radio' | 'checkbox';
  checked?: boolean; // for radio and checkbox items
}

type Placement =
  'top' | 'bottom' | 'left' | 'right' | `${'top' | 'bottom' | 'left' | 'right'}-${'start' | 'end'}`;
```

```tsx
<Menu
  placement="bottom-end"
  trigger={(props) => <IconButton {...props} icon={Ellipsis} label={`Actions for ${item.name}`} />}
>
  <MenuItem icon={Eye} to={`/media/${item.id}`}>
    Open
  </MenuItem>
  <MenuItem icon={Tags} onSelect={editTags}>
    Edit tags
  </MenuItem>
  <MenuSeparator />
  <MenuItem icon={Trash} tone="danger" onSelect={askDelete}>
    Delete
  </MenuItem>
</Menu>
```

Accessibility: the ARIA menu-button pattern. Enter, Space or Arrow Down opens on the first item, Arrow Up on the last; inside, arrows wrap, Home and End jump, letters jump to the next matching item, Enter activates an item, and so does Space (link items included); Escape closes and returns focus to the trigger, Tab closes. A disabled item takes focus like any other, so its `hint` (why it is off) is read; Enter, Space or a click on it does nothing and the menu stays open. A `hint` is read after the label ("Users, Planned"). Destructive items go last, after a `MenuSeparator`. An `onSelect` that opens a `Dialog` works: focus returns to the trigger first, so the dialog restores it there on close. The popover is drawn in the browser's top layer (native Popover API, with a fixed-position fallback), so a menu inside a dialog or a scrolling table is never clipped; it flips and clamps to the viewport (`lib/positioner.ts`). The menu follows its trigger as it moves. If the trigger leaves the screen, the menu closes and focus returns to the trigger without scrolling back. `MenuHeader` and `MenuLabel` are not focusable.

Look (restyle 2026-11): a borderless `--surface` card, 14 px radius, `--shadow-2` (which carries a faint white ring in dark). Rows are at least 36 px with an 8 px radius; hover and focus fill `--fill`, pressed `--fill-hover`, keyboard focus adds an inner `--focus` ring. The radio tick is `--link`, a danger item is `--danger` on `--danger-bg`, a disabled item `--ink-3`. Separators are inset `--line` hairlines; `MenuLabel` is 12 px / 600 `--ink-2`.

## Dialog

```ts
interface DialogProps {
  open: boolean;
  testId?: string; // data-testid of the <dialog> element, so a test scopes body and footer together
  onClose: () => void; // close button, Escape, backdrop press; the parent sets `open`
  title: string;
  description?: ReactNode;
  size?: 'sm' | 'md' | 'lg'; // 480, 640, 880 px; a bottom sheet under 560 px
  children: ReactNode; // scrolling body, mounted only while open
  footer?: ReactNode; // buttons, secondary first, primary last
  footerStart?: ReactNode; // a note at the far left of the footer
  busy?: boolean; // cannot be dismissed while true (a confirmation's one press)
  drafts?: readonly AnyDraftSave[]; // the useDraftSave results it saves: held while one is pending
  flush?: boolean; // no body padding
  className?: string;
  returnFocus?: ReturnFocus; // where focus goes when the opener has gone (see below); default 'opener'
}
type ReturnFocus = 'opener' | (() => HTMLElement | null);
```

```tsx
const subject = useOpening(open); // a new draft at each opening
const form = useDraftSave({
  name: null,
  saved: null,
  draftOf: () => '',
  isDirty: (name) => name !== '',
  guard: 'pending',
  subject,
  save: ({ value }) => api.createPlaylist(value),
  onSaved: openEditor,
});

<Dialog
  open={open}
  onClose={close}
  title="New playlist"
  description="Give it a name."
  drafts={[form]}
  footer={
    <>
      <Button onClick={close} aria-disabled={form.pending || undefined}>
        Cancel
      </Button>
      <Button variant="primary" busy={form.pending} onClick={() => form.submit(form.draft.trim())}>
        Create playlist
      </Button>
    </>
  }
>
  <Field label="Name">
    {(control) => (
      <TextInput
        {...control}
        value={form.draft}
        readOnly={form.locked}
        onChange={(event) => form.edit(event.target.value)}
      />
    )}
  </Field>
</Dialog>;
```

A dialog that saves gives its `useDraftSave` results to `drafts` (adoption plan step 41; the recipe is in `scripts/lib/draft-save-map.ts`, "Dialogs"). Decided there, with the reasons:

- **Held while pending.** While a save of one of `drafts` has not answered, the close button, Escape and a press on the backdrop are refused and the browser asks before a reload or a closed tab (FCX-04). That is what a hand-set `busy` gave, and more, and the dialog cannot forget it: the held-save table (`draftSaves.test.tsx`) presses Escape three times (Chromium closes a `<dialog>` itself on a repeated Escape, which `ModalSurface` refuses at the key and undoes if it happens), tries the close button and fires `beforeunload` on every form saved from a dialog, so a dialog that kept `busy` alone fails there. `busy` stays for a confirmation that sends no draft (`ConfirmDialog`).
- **No router blocker.** The dialog does not hold a navigation inside the portal: a router takes one blocker, which an `EditorPage` or a page's own guard (the media library's uploads) already holds, and the modal leaves only the browser's Back. After Back the hook drops the answer (its `onSavedAnywhere` still tells the app the server changed).
- **A fresh draft per opening.** `subject: useOpening(open)` (`hooks/useOpening.ts`) starts each opening from what is stored, with no failure, and drops the answer of a save sent in an earlier opening; `saved: useAtOpening(subject, items)` reads what the dialog works on once per opening. The form's own check messages live in the draft, so they start fresh with it.
- **Inside an editor page the page calls the hook.** `useDraftSave` throws below an `EditorPage`, so a dialog or a card rendered there (the playlist editor's push card, the media editor's "Add to playlist", the "Create tag" and "New folder" of the pickers) gets its form from the page, which adds it to the `EditorPage`'s `drafts` too.
- **A bulk save is one draft.** One `save` runs the requests one after another and resolves with the `BulkOutcome`: an item that failed is part of the answer, not a throw. The failed run is kept in the draft (`draftAfterSave`), with the selection and the chosen value, for "Try again".
- **Read, then replace, is one save.** The read and the `PUT` of "Add to playlist" are one `save`, so the picker takes no input from the press to the answer; the `PUT` names the version that was read, so a change made to the playlist in between answers 409 `stale` and is never overwritten (step 41c, D24), and pressing again reads it afresh.

Accessibility: a native `<dialog>` opened with `showModal()` (through `ModalSurface`, below), so it has the dialog role, the page behind is inert and Tab stays inside. It is labelled by its title, and described by its `description` or, without one, by what in its body has the id `describedBy` (for a question whose title does not name the thing asked about). Focus on open goes to the element marked `data-autofocus`, else the first control in the body, else the first footer button; on a touch screen (`pointer: coarse`) a search field is passed over and the dialog itself takes focus, so the on-screen keyboard does not cover the list being searched and the footer, and so is a field marked `data-autofocus="fine-pointer"` (the first field of a form of several parts the keyboard would cover: the emergency message's Heading), while any other field the person must type into (a name, an address) keeps it. On close it returns to the element that opened it. When that element has gone, at once or when the list is read again a moment later (a deleted row's "Actions" button, a selection bar that empties), focus goes to `returnFocus()` if it is a function, else to the page's `main` landmark, never to `<body>`, and goes there again for a few seconds if the control it went to is itself replaced when the list is read again (the last rows deleted, so the empty state replaces the table) (`focusReturn.ts`; it never takes focus from a control the person chose, and stops at the first pointer press). A list that deletes rows passes `returnFocus` that finds the next row's "Actions" button, else the previous row's, else the page's primary action (`useRowFocusReturn` in `features/shared`); `ConfirmDialog` requires the prop, so each confirmation decides (EAX-14). Keep the component mounted and toggle `open`; do not render it conditionally, or the exit transition and the focus return are lost.

Look (restyle 2026-11): a borderless `--surface` card with a 24 px radius and `--shadow-3` over the `--scrim` backdrop; the title is the card title (21 px / 600). The footer has no rule while the body fits; when the body scrolls, a `--line` hairline appears above the footer (scroll-driven, so browsers without scroll timelines show none). Footer buttons are the standard pills. Under 560 px the dialog is a sheet on the bottom edge with only its top corners rounded, and its footer buttons share the width. As a sheet, and in a low window (up to 600 px high), the whole dialog scrolls with the footer at its bottom edge, so a title of many lines cannot push the buttons out; where the footer would cover most of it, at 400 % zoom or under 320 px high, the footer scrolls too.

## ModalSurface

```ts
interface ModalSurfaceProps {
  // plus any <dialog> attribute (className, data-testid, aria-describedby, ...)
  open: boolean;
  onClose: () => void; // Escape, a press on the backdrop, or the browser closing the element
  'aria-label': string; // or 'aria-labelledby': string; one of the two is required, so a modal always has a name
  busy?: boolean; // while true Escape (however often) and the backdrop do not dismiss it, and a close the browser makes itself is undone
  returnFocus?: ReturnFocus; // as Dialog's
  initialFocus?: (dialog: HTMLDialogElement) => HTMLElement | null; // default: the browser's choice
  children?: ReactNode;
}
```

The one `<dialog>` of the portal (FCU-06). `Dialog` and `ConfirmDialog` put a title, body and footer on it; the navigation drawer in `shell/Sidebar.tsx` puts the sidebar on it (class `tx-drawer`, label "Navigation"). It opens with `showModal()` and writes once what the browser leaves out: Tab and Shift+Tab wrap at the ends (`focusWrap.ts`), Escape and a press that starts and ends on the backdrop ask `onClose` and leave `open` to the parent (not the second press of a double click, which may have opened it), focus returns to the opener on close or, when that has gone, goes where `returnFocus` says or to `main` (`focusReturn.ts`), and the element is closed again if the component unmounts while open. The element stays mounted and `open` toggles it, so a stylesheet's exit transition runs. Use it for a panel that is not a titled dialog; never write a `<dialog>`, or call `showModal()`, anywhere else: `tinnox/no-raw-dialog` refuses both in every other file of the portal, the rest of `ui/` included. `shell/modalFocus.test.tsx` presses the keys for real on a dialog and on the drawer, and `dialogs.a11y.test.tsx` scans every modal with axe.

## ConfirmDialog

```ts
interface ConfirmDialogProps {
  open: boolean;
  title: string; // a question naming the action: "Delete this file?"
  children: ReactNode; // names the object and the consequence
  confirmLabel: string; // "Delete file", "Revoke player"
  cancelLabel?: string; // default 'Cancel'
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string; // on the dialog; the buttons get `<testId>-cancel` and `<testId>-confirm`
  returnFocus: ReturnFocus; // required: useRowFocusReturn's finder when a row goes, else 'opener'
}
```

```tsx
<ConfirmDialog
  open={target !== null}
  title="Delete this file?"
  confirmLabel="Delete file"
  tone="danger"
  busy={deleting}
  onConfirm={doDelete}
  onCancel={() => setTarget(null)}
  returnFocus={returnFocus /* from useRowFocusReturn */}
>
  <p>
    <strong>{target?.name}</strong> will be removed from the library.
  </p>
</ConfirmDialog>
```

Accessibility: `getByRole('dialog')` finds it. Focus starts on Cancel, so Enter never confirms by accident. `returnFocus` has no default: a dialog that removes a row passes the finder of `useRowFocusReturn`, so focus lands on the next row, else the previous one, else the page's primary action; one that removes nothing the opener sits in (sign out, revoke, leave, discard) passes `'opener'`. Show a server refusal inside the dialog body or in a `Banner` on the page, as text.

## Toast: ToastProvider, useToast

```ts
interface ToastApi {
  success(message: string, options?: ToastOptions): string; // returns the toast id
  info(message: string, options?: ToastOptions): string;
  warn(message: string, options?: ToastOptions): string;
  error(message: string, options?: ToastOptions): string; // stays until dismissed
  show(tone: 'ok' | 'info' | 'warn' | 'danger', message: string, options?: ToastOptions): string;
  dismiss(id: string): void;
}
interface ToastOptions {
  detail?: string; // second line, for example an API error code
  action?: { label: string; onAction: () => void };
  durationMs?: number | null; // default 5000; null keeps it; errors default to null
}
```

```tsx
// once, around the application
<ToastProvider>
  <AppShell />
</ToastProvider>;

const toast = useToast();
toast.success('Playlist saved');
toast.error('The file was not deleted', { detail: 'media_in_use' });
```

Accessibility: announced through two always-present live regions (polite; assertive for errors). The words are written about 150 ms after the toast is raised, so `close(); toast.success(...)` in one handler is announced once the dialog has stopped making the page inert, and the same message twice in a row is announced twice. At most three show: when a fourth arrives, the oldest toast that would have left by itself goes, and an error goes only when all three showing are errors. Hovering or focusing the stack pauses the timers. The stack is last in the tab order, so never make a toast action the only way to do something. Dismissing a toast from the keyboard moves focus to the next toast, or back to where it was before it entered the stack. While a modal dialog stays open, everything outside it is inert, the toast stack and its live regions included: a toast is then drawn above the dialog but cannot be pressed or heard, so report inside an open dialog with a `Banner` (`live`) in the dialog, and keep toasts for after it closes. Report only what happened: no toast before the server has answered.

Look (restyle 2026-11): a borderless `--surface` capsule (24 px radius, at least 48 px tall) with `--shadow-2`; the tone shows as the icon colour (`--ok`, `--warn`, `--danger`, or `--ink-2` for information). The detail line is 13 px `--ink-2`.

## Field, FieldGroup, FormSection

```ts
interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | undefined; // its presence marks the control invalid
  optional?: boolean; // shows "Optional"
  required?: boolean; // aria-required
  children: (control: FieldControlProps) => ReactNode;
  className?: string;
}
interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  'aria-required': true | undefined;
}

interface FieldGroupProps {
  legend: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
  className?: string;
}
interface FormSectionProps {
  title: string;
  description?: ReactNode;
  layout?: 'stack' | 'rows';
  children: ReactNode;
}
```

```tsx
<form noValidate onSubmit={submit}>
  <FormSection title="Details" layout="rows">
    <Field label="Name" error={errors.name} required>
      {(control) => <TextInput {...control} value={name} onChange={onName} />}
    </Field>
    <FieldGroup legend="Canvas">
      <Field label="Width (px)" error={errors.width}>
        {(c) => <TextInput {...c} numeric inputMode="numeric" width="sm" />}
      </Field>
      <Field label="Height (px)" error={errors.height}>
        {(c) => <TextInput {...c} numeric inputMode="numeric" width="sm" />}
      </Field>
    </FieldGroup>
  </FormSection>
</form>
```

Accessibility: the label is tied to the control by `for`; hint and error by `aria-describedby`; an error sets `aria-invalid` and is shown with an icon, not by colour alone. `layout="rows"` puts labels in a 200 px column from 900 px wide; a `FieldGroup` keeps its inner labels above. Summarise several errors in a `Banner tone="danger"` at the top of the form with links that focus the fields. For a control that is not a single input (a `Segmented`), put `control.id` on a wrapper and give the control its own `label`.

## TextInput, Textarea, Select

```ts
interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  mono?: boolean; // pairing codes, ids, hashes
  numeric?: boolean; // tabular digits; keep type="text" and set inputMode
  prefix?: string;
  suffix?: string; // a fixed unit inside the field: "px", "s"
  width?: 'xs' | 'sm' | 'md' | 'lg' | 'full'; // 96, 160, 320, 480 px, or the container
  ref?: Ref<HTMLInputElement>;
}
interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: Ref<HTMLTextAreaElement>;
} // rows default 3
interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md'; // sm: 32 px, content width, for toolbars
  width?: ControlWidth;
  ref?: Ref<HTMLSelectElement>;
}
```

```tsx
<Field label="Site">
  {(control) => (
    <Select
      {...control}
      width="md"
      value={siteId}
      onChange={(event) => setSiteId(event.target.value)}
    >
      {sites.map((site) => (
        <option key={site.id} value={site.id}>
          {site.name}
        </option>
      ))}
    </Select>
  )}
</Field>
```

Look (restyle 2026-11): white fields, 44 px tall with a 12 px radius and a 1 px `--line-control` boundary (darker than the mockups' #d2d2d7, so it reaches 3:1). Focus turns the border `--focus` and thickens it to a 2 px edge (`inset 0 0 0 1px var(--focus)`) inside a 4 px `--focus-halo`, for inputs, selects, input groups, steppers and the search field; invalid is a 2 px `--danger` edge, and focus on an invalid field adds the standard ring. Labels are 13 px at 500. A small `Select` (`size="sm"`, per page) is a 32 px pop-up button on `--surface` with the same 1 px `--line-control` boundary (it has no placeholder, so its edge identifies it).

Accessibility: always inside a `Field` (or give an `aria-label`). `Select` is the native element, so the platform's own picker is used. Read-only inputs get a tinted fill; disabled ones cannot be focused.

## SearchField

```ts
interface SearchFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type' | 'aria-label'
> {
  value: string;
  onChange: (value: string) => void;
  label: string; // accessible name and default placeholder: "Search media"
  className?: string;
}
```

```tsx
<SearchField
  label="Search media"
  value={query}
  onChange={(next) => {
    setQuery(next);
    setPage(1);
  }}
/>
```

Look (restyle 2026-11): filled with `--surface-3`, 40 px, a 12 px radius and no border until it has focus. At most 320 px wide; under 640 px it fills its row. The clear disc is `--ink-2` (`--ink` on hover) so it keeps 3:1 on the field. The fill has no 3:1 boundary by design (accepted deviation, design-system.md section 5): the magnifier, the placeholder and the accessible name identify it.

Accessibility: filters as the person types; Escape clears a non-empty query (and only then reaches a surrounding dialog); the clear button is named "Clear search". Announce the result count next to it (`aria-live="polite"` on the toolbar count).

## Switch

```ts
interface SwitchProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'role' | 'checked' | 'onChange' | 'children'
> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode; // without one, pass aria-label
  hint?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}
```

```tsx
<Switch
  checked={shuffle}
  onChange={setShuffle}
  label="Shuffle"
  hint="Play the items in a new order each loop."
/>
```

Look (restyle 2026-11): an iOS switch, a 44 by 27 px track with a white 23 px thumb; on is `--ok` green, off is `--line-control` grey.

Accessibility: a real checkbox with `role="switch"` (the 44 by 27 px track is the target); Space toggles. Use it for a setting that takes effect at once; use `Checkbox` when a Save button applies the choice.

## Checkbox

```ts
interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'checked' | 'onChange' | 'children'
> {
  checked: boolean;
  mixed?: boolean; // the dash: some, not all
  onChange: (checked: boolean, event: ChangeEvent<HTMLInputElement>) => void;
  label?: ReactNode; // without one, pass aria-label ("Select Foyer loop")
  hint?: ReactNode;
}
```

```tsx
<Checkbox
  checked={all}
  mixed={some && !all}
  label="All tags"
  onChange={() => setPicked(toggleAll(ids, picked))}
/>
```

Look (restyle 2026-11): a 5 px radius and a 1 px `--line-control` border; ticked or mixed is the `--accent` fill.

Accessibility: an 18 px box in a 24 px target. `mixed` sets the DOM `indeterminate` property, which is read as "mixed".

## Stepper

```ts
interface StepperProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'min' | 'max' | 'step' | 'size'
> {
  value: string; // the text as typed; the page parses and validates it
  onChange: (value: string) => void;
  min: number;
  max: number;
  step?: number; // step default 1
  unit?: string; // shown after the number: "s"
  stepLabel: string; // names the buttons: "duration" gives "Decrease duration"
}
```

```tsx
<Field label="Seconds on screen" error={error}>
  {(control) => (
    <Stepper
      {...control}
      value={seconds}
      onChange={setSeconds}
      min={1}
      max={3600}
      unit="s"
      stepLabel="seconds on screen"
    />
  )}
</Field>
```

Look (restyle 2026-11): drawn like a TextInput (44 px, 12 px radius, the same focus) with round 32 px minus and plus buttons.

Accessibility: a text input with `role="spinbutton"` and the value attributes. Arrow Up and Down step by one, Page Up and Page Down by ten. At a bound the minus or plus button is soft-disabled (`aria-disabled`), so stepping to the limit never drops keyboard focus. Typing is never rewritten; parse with `parseStepperValue` from `lib/stepper.ts` (or the page's own validator, for example `parseImageDuration`).

## Segmented

```ts
interface SegmentedProps<T extends string> {
  label: string; // accessible name of the group
  options: readonly { value: T; label: string; icon?: IconComponent; disabled?: boolean }[]; // two to four
  value: T;
  onChange: (value: T) => void;
  iconOnly?: boolean; // labels become names and tooltips
  size?: 'sm' | 'md';
  className?: string;
  testId?: string; // each radio button gets `<testId>-<value>`
}
```

```tsx
<Segmented
  label="View"
  iconOnly
  value={view}
  onChange={setView}
  options={[
    { value: 'list', label: 'List', icon: List },
    { value: 'grid', label: 'Grid', icon: LayoutGrid },
  ]}
/>
```

Look (restyle 2026-11): an iOS segmented control. The track is `--surface-3` with a 12 px radius and 3 px padding; the chosen segment slides under the option as a `--surface` piece with a 9 px radius and `--shadow-1`, and its label is weight 600. In dark the segment is lifted with a `--fill-hover` tint over the track. Under 400 px wide the options take the width of their labels, an icon beside a label is hidden and the options are drawn tighter, so two or three choices stay one row; they wrap inside the track only when even that does not fit, and the chosen option paints its own segment (no slide). Under 360 px a four-option track (`data-count`) is two rows of two equal columns. Icon-only tracks keep their icons.

Accessibility: native radio buttons in a `radiogroup`: one tab stop, arrow keys move the choice.

## Tabs, TabPanel

```ts
interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: IconComponent;
  disabled?: boolean;
  disabledReason?: string;
  note?: string;
}
interface TabsProps<T extends string> {
  id: string;
  label: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string; // on the outer element (the size container that draws the hairline), not the tablist
}
interface TabPanelProps {
  tabs: string;
  tab: string;
  children: ReactNode;
  className?: string;
} // `tabs` = the id given to Tabs
```

```tsx
<Tabs id="screen" label="Screen sections" tabs={TABS} value={tab} onChange={setTab} />
<TabPanel tabs="screen" tab={tab}>{tab === 'overview' ? <Overview /> : <Canvas />}</TabPanel>
```

Look: the first tab's label and underline start on the content edge (every tab is shifted by its side padding, 12 px or 8 px in a narrow row, so a wrapped row starts on the same edge). A tab's `note` ("Planned") is a capsule: 11/14 at 600, `--ink-2` on `--surface-3`.

Accessibility: the ARIA tabs pattern with automatic activation: Tab reaches the selected tab, Arrow Left and Right move and select, Home and End jump. A disabled tab stays focusable and reads its `disabledReason` (also shown as a tooltip): "Planned. Not available yet." Render one `TabPanel`; keep the selected tab in the URL (`?tab=canvas`) where a page is linked to. Where the row has 560 px or more, tabs that do not fit wrap onto a second row. In a narrower container (a phone, a dialog that is a sheet) they stay on one row that scrolls sideways in its own strip, with its scrollbar visible (FCU-04) and, where the browser drives animations by scrolling, a fade on the edge with more tabs behind it; the selected tab is scrolled into view.

## Chip, ChipList

```ts
type TagColour = 'teal' | 'sky' | 'slate' | 'green' | 'amber' | 'red' | 'violet' | 'pink'; // TAG_COLOURS lists them
interface ChipProps {
  children: string | ReactNode; // a label that is not plain text must also give `title`
  title?: string; // the whole label for a pointer; required when `children` is not a string
  colour?: TagColour; // a tag: shows the colour dot
  icon?: IconComponent;
  size?: 'sm' | 'md'; // 24 px for table cells, 28 px
  onToggle?: (selected: boolean) => void; // makes it a filter (toggle button)
  selected?: boolean;
  onRemove?: () => void; // adds a close button
  removeLabel?: string; // "Remove tag Foyer"
  disabled?: boolean;
  className?: string;
}
```

```tsx
<div className="tx-cluster" role="group" aria-label="Status">
  <Chip selected={status.has('ready')} onToggle={(on) => setStatus(toggle(status, 'ready', on))}>Ready</Chip>
</div>
<ChipList label="Tags">{tags.map((tag) => <li key={tag.id}><Chip colour={tag.colour} onRemove={() => remove(tag.id)} removeLabel={`Remove tag ${tag.name}`}>{tag.name}</Chip></li>)}</ChipList>
```

Look: a borderless capsule, white on the grey page and `--surface-2` inside a card, table, tile, dialog or menu (a surface container sets `--tx-chip-bg`). A tag shows an 8 px colour dot before its name. A filter chip is 32 px with 14 px text; hover lays `--fill` over it; the selected one is filled with `--ink` and its text turns to `--surface` (white in light). Disabled is `--fill-disabled` with `--ink-3`.

Accessibility: a filter chip is a button with `aria-pressed`; selected chips gain a tick as well as a fill. The colour dot is decoration; the name carries the meaning. Group filter chips in a labelled `role="group"`. Put removable chips in a `ChipList`: when a chip is removed, the list moves keyboard focus to the next chip's remove button (or to itself when none is left), so focus is not dropped to the top of the page.

## StatusPill

```ts
interface StatusPillProps {
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
  children: string | ReactNode;
  title?: string;
  /* required when `children` is not a string */ icon?: IconComponent;
  className?: string;
}
```

```tsx
<StatusPill tone="ok">In sync</StatusPill>
<StatusPill tone="warn">Processing</StatusPill>
<StatusPill tone="neutral">Planned</StatusPill>
```

Look: no filled pill. An 8 px dot (or a 14 px icon) and the words in the tone's colour at 13 px, weight 500: `--ok`, `--warn`, `--danger`; neutral is `--ink-2` words with an `--ink-3` dot.

Accessibility: the words are always present; the dot or icon is decoration. Map `lib/status.ts` tones as `good` to `ok`, `bad` to `danger`.

## DataTable, NameCell

```ts
interface DataTableColumn<T> {
  id: string;
  header: string;
  headerHidden?: boolean;
  cell: (row: T) => ReactNode;
  sortable?: boolean; // header becomes a sort button; the page sorts
  align?: 'start' | 'center' | 'end';
  numeric?: boolean; // tabular digits, one line
  nowrap?: boolean;
  grow?: boolean; // takes spare width and truncates: the name column
  width?: string; // CSS width, also the least width: give it to columns of wrapping content; squeezed toward its content before the table scrolls
  priority?: 1 | 2 | 3 | 4; // when the columns do not fit, 4 leaves first, then 3, then 2; 1 stays
}
interface DataTableProps<T> {
  caption: string; // accessible name: "Media"
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[]; // already filtered, sorted and paged
  rowId: (row: T) => string;
  sort?: SortState | null;
  onSortChange?: (sort: SortState) => void;
  selection?: {
    selected: ReadonlySet<string>;
    onChange: (selected: ReadonlySet<string>) => void;
    rowLabel: (row: T) => string;
    isSelectable?: (row: T) => boolean;
    disabled?: boolean; // a form that is saving: the checkboxes show and take no change
  };
  rowActions?: (row: T) => ReactNode; // last column: a Menu behind a three-dot IconButton
  loading?: boolean;
  loadingRows?: number; // skeleton rows while there are none
  empty?: ReactNode; // an EmptyState with variant="inline"
  footer?: ReactNode; // the Pagination
  density?: 'default' | 'compact'; // 64 or 48 px rows
  testId?: string; // on the table's card
  rowTestId?: (row: T) => string;
  narrowRowNote?: (row: T) => ReactNode; // a line across the row, under it, only in a phone-narrow table; null for none
  className?: string;
}
interface NameCellProps {
  name: string;
  to?: string;
  media?: ReactNode;
  meta?: string | { text: string; className?: string; translate?: 'no' }; // a second line of text, cut with its whole as the title
  metaNode?: ReactNode; // a second line that is not text (wraps; never cut): not with `meta`
  summary?: readonly string[]; // the facts of the priority 3 columns, a line shown once they have left
}
```

```tsx
const list = applyListView(items, {
  search: { query, texts: (m) => [m.name] },
  filters,
  sort,
  accessors,
  page,
  pageSize,
});

<DataTable
  caption="Media"
  rows={list.rows}
  rowId={(m) => m.id}
  sort={sort}
  onSortChange={setSort}
  columns={[
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      grow: true,
      cell: (m) => (
        <NameCell
          name={m.name}
          to={`/media/${m.id}`}
          media={<Thumb size="sm" kind={m.kind} src={preview(m)} />}
        />
      ),
    },
    {
      id: 'size',
      header: 'Size',
      sortable: true,
      numeric: true,
      align: 'end',
      priority: 4,
      cell: (m) => formatBytes(m.bytes),
    },
  ]}
  selection={{ selected, onChange: setSelected, rowLabel: (m) => m.name }}
  rowActions={(m) => <RowMenu item={m} />}
  loading={state.status === 'loading'}
  empty={<EmptyState variant="inline" title="No media yet" />}
  footer={<Pagination info={list.info} onPageChange={setPage} onPageSizeChange={setPageSize} />}
/>;
```

Look: one `--surface` card with a 20 px radius and no outer border; no zebra. The header row is 12 px at weight 600 in `--ink-2` with no fill; rows are separated by `--line`; a hovered or selected row takes `--surface-2`. The name in a `NameCell` is the 15 px / 500 row title.

Accessibility: a real table with a caption and column headers. Sortable headers are buttons and the sorted column carries `aria-sort`. The header checkbox selects the rows on the page and shows the mixed state; Shift-click selects a range. Every control in a row is a native button, link or checkbox in reading order; the row itself is not clickable, the name is the link. When the columns no longer fit, they leave by `priority` (every column of priority 4, then 3, then 2) and return when there is room again. When the columns that always stay still do not fit, they are squeezed: the columns with a `width` give up the same share of it, each down to what its content needs, and if that is not enough the table is marked `data-tight` and the name gives up its least width too, down to a third of the card. Only then does the table scroll sideways (the scrolling area then becomes focusable). The fit is measured from the content, not from breakpoints, so give every column that can be missed a priority. The `grow` column keeps at least `--tx-table-name-least`: 240 px, or 112 px in a table narrower than 480 px, where the `NameCell` also drops its thumbnail; a page whose name needs another least width sets the property on its table (the audit log does). Helpers: `applyListView`, `nextSort`, `countLabel`, `PAGE_SIZE_OPTIONS` in `lib/listView.ts`; `pruneSelection`, `selectedRows` in `lib/selection.ts` (call `pruneSelection` after a reload or a delete).

## Pagination

```ts
interface PaginationProps {
  info: PageInfo; // from applyListView or pageInfo
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void; // omit to hide the select
  pageSizeOptions?: readonly number[]; // default 10, 25, 50, 100
  label?: string; // default 'Pagination'
  className?: string;
}
```

```tsx
<Pagination
  info={list.info}
  onPageChange={setPage}
  onPageSizeChange={(size) => {
    setPageSize(size);
    setPage(1);
  }}
/>
```

Accessibility: a `nav` landmark; the range ("1 to 10 of 42") is announced politely when it changes. On the first and last page the previous or next button is soft-disabled (`aria-disabled`) and keeps focus. `pageInfo` clamps the page, so a page number that no longer exists is safe to pass.

## SelectionBar

```ts
interface SelectionBarProps {
  ref?: Ref<HTMLDivElement>; // measure the bar when its actions wrap
  count: number;
  onClear: () => void;
  children?: ReactNode;
  label?: string;
}
```

```tsx
<SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
  <Button variant="ghost" size="sm" icon={FolderInput} onClick={move}>
    Move to folder
  </Button>
  <Button variant="danger" size="sm" icon={Trash} onClick={askDelete}>
    Delete
  </Button>
</SelectionBar>
```

Accessibility: renders nothing at zero. Floats at the bottom centre; the count is announced politely. Render it right after the list so Tab reaches it next. Clear moves focus to the last ticked row on view, without scrolling the page, because the button goes with the bar. Toasts move up while it is showing. When the count, the actions and Clear do not fit the width the bar wraps onto more rows (a rounded bar instead of a pill); it never scrolls sideways.

## Card, CardHeader

```ts
interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside';
  flush?: boolean;
}
interface CardHeaderProps {
  title: string;
  level?: 2 | 3 | 4;
  size?: 'caption' | 'title';
  description?: ReactNode;
  actions?: ReactNode;
  id?: string;
}
```

```tsx
<Card as="section" aria-labelledby="library-title">
  <CardHeader
    id="library-title"
    title="Library"
    actions={
      <Button variant="ghost" size="sm">
        View all
      </Button>
    }
  />
  <Meter
    label="Storage"
    value={used}
    max={limit}
    valueText={`${formatBytes(used)} of ${formatBytes(limit)} used`}
  />
</Card>
```

Accessibility: `CardHeader` renders a real heading (default `h2`) in the caption style (13 px / 600, `--ink-2`); `size="title"` is the 21 px / 600 card title. Pick `level` so the page outline stays in order. Cards are white (`--surface`) with a 20 px radius, no border and no shadow.

A titled section card (design-system.md section 7: Pending invites, Recent messages, each screen of the Playback report, the Licence page's contacts and notices) is a `flush` card that starts with `<div className="tx-card__head">` (the title and any total on a 24 px inset; a `CardHeader` may sit in it), then a table, whose first column stays on the title's 24 px line at every width, or a one-line note or a notice in `<p className="tx-muted tx-card__note">` (or a `div` around an `ErrorNotice`) on the same inset. A note may also stand above the table.

## EmptyState

```ts
interface EmptyStateProps {
  title: string;
  children?: ReactNode;
  icon?: IconComponent;
  action?: ReactNode;
  variant?: 'page' | 'inline';
  level?: 2 | 3;
  className?: string;
}
```

```tsx
<EmptyState
  icon={Monitor}
  title="No screens yet"
  action={
    <ButtonLink variant="primary" size="lg" to="/screens/new" icon={Plus}>
      Add screen
    </ButtonLink>
  }
>
  Add a screen, pair its player, and assign a playlist to it.
</EmptyState>
```

Look: the icon sits in a `--fill` circle in `--link`; the page title is 28 px / 700, the inline title 17 px / 600.

Accessibility: one sentence and at most one action. A Planned page is an `EmptyState` with no action. Use `variant="inline"` inside a card or as a table's `empty`; offer "Clear filters" when a search or filter hides everything. That button goes with the empty state, so it also puts focus in the list's search field (`elementByTestId`); `clearSearch.test.tsx` holds a case for every file that offers one. A titled card that follows another empty state on the same page says it in one `tx-card__note` line instead (Emergency messages: "No message has ended yet." under the page's empty state).

## Thumb

```ts
interface ThumbProps {
  src?: string | null; // missing shows the placeholder
  kind?: 'image' | 'video'; // badge and placeholder; video is tried as <video> first, then as an image
  size?: 'sm' | 'md' | 'lg' | 'fill'; // 44 px square, 72 px, 128 px, container width
  ratio?: 'wide' | 'square' | 'classic'; // 16:9, 1:1, 4:3 (not for sm)
  fit?: 'cover' | 'contain';
  alt?: string; // leave empty when the name is written next to it
  noBadge?: boolean;
  className?: string;
}
```

```tsx
<Thumb
  size="sm"
  kind={media.kind}
  src={media.status === 'ready' ? ROUTES.mediaPreview(media.id) : null}
/>
// Pages use MediaThumb (features/shared), which asks ROUTES.mediaThumbnail(id) for images.
```

Look: a 12 px radius (10 px for the 44 px `sm` square) on `--neutral-bg`; the kind badge is a small round capsule.

Accessibility: decorative by default (`alt=""`). The box keeps its size while loading (shimmer) and when the picture is missing or fails (icon). Request a preview only for ready media.

## Tile, TileGrid, TileSkeleton

```ts
interface TileGridProps {
  label: string;
  children: ReactNode;
  minTileWidth?: number;
  className?: string;
} // default 220 px
interface TileProps {
  name: string;
  to?: string;
  media: ReactNode; // a Thumb or a canvas-shaped preview
  meta?: ReactNode;
  actions?: ReactNode;
  selection?: { selected: boolean; onChange: (selected: boolean) => void; label: string };
  testId?: string;
}
```

```tsx
<TileGrid label="Media">
  {list.rows.map((m) => (
    <Tile
      key={m.id}
      name={m.name}
      to={`/media/${m.id}`}
      media={<Thumb kind={m.kind} src={preview(m)} />}
      meta={formatBytes(m.bytes)}
      actions={<RowMenu item={m} />}
      selection={{
        selected: selected.has(m.id),
        label: m.name,
        onChange: () => setSelected(toggleOne(selected, m.id)),
      }}
    />
  ))}
</TileGrid>
```

Look: white, 20 px radius, no border, no shadow, 10 px padding; the name is 14 px / 500. Hover is a faint fill, never a lift; a ticked tile has a 2 px `--accent` ring inside its edge.

Accessibility: a list of items; the name is the link. The checkbox shows on hover and focus, stays once ticked, and is always shown on touch devices. While loading, render `TileSkeleton` items in the grid inside a `SkeletonGroup`.

## Skeleton, SkeletonGroup

```ts
interface SkeletonProps {
  width?: string;
  height?: string;
  variant?: 'text' | 'block' | 'circle' | 'pill';
  className?: string;
}
// SkeletonGroup: { label?: string; children: ReactNode; className?: string }  (label default 'Loading')
```

```tsx
<SkeletonGroup label="Loading dashboard" className="tx-stack">
  <Skeleton width="40%" height="20px" />
  <Skeleton variant="block" height="120px" />
</SkeletonGroup>
```

Accessibility: skeletons are hidden from assistive technology; the group says "Loading" once as a status. Whole pages and lists load as skeletons, never behind a full-page spinner. `DataTable` draws its own with `loading`.

## Banner

```ts
interface BannerProps {
  tone?: 'info' | 'ok' | 'warn' | 'danger'; // default 'info'
  title?: string;
  children?: ReactNode; // text, a paragraph or a short list
  actions?: ReactNode; // one or two small buttons
  onDismiss?: () => void;
  live?: 'off' | 'polite' | 'assertive'; // role status or alert when it appears
  icon?: IconComponent;
  ref?: Ref<HTMLDivElement>;
  tabIndex?: number;
  className?: string;
}
```

```tsx
<Banner
  tone="danger"
  live="assertive"
  title="The media library could not be loaded"
  actions={
    <Button size="sm" icon={RefreshCw} onClick={reload}>
      Try again
    </Button>
  }
>
  {message} <span className="tx-code">{error.code}</span>
</Banner>
```

Look: a tinted block with a 14 px radius and no stripe or border. `info` is `--fill` (it shows on the page and in a card), the others are `--ok-bg`, `--warn-bg` and `--danger-bg` with the icon in the tone's colour.

Accessibility: replaces the M0 `Notice` and is the base for the restyled `ErrorNotice`. `live="assertive"` gives `role="alert"` (the end-to-end tests look for it on errors); `polite` gives `role="status"`. Tone is carried by the icon and the words as well as the tint. Show API error codes as text. When the banner goes with the focus on its close button or one of its `actions` (Dismiss, "Try again"), focus goes back to where it was before it entered them, else to the dialog around it or the page's `main` landmark, so a caller's `onDismiss` need not move it.

## ErrorNotice

```ts
interface ErrorNoticeProps {
  error: unknown; // what was thrown; an API error shows its message, code, details and request reference
  title?: string; // what did not happen: "The playlist could not be loaded"
  onRetry?: () => void; // adds "Try again"
  onDismiss?: () => void; // adds a close button
  className?: string;
  children?: ReactNode; // said inside the alert after the details: what the refusal means here
}
```

```tsx
{
  state.status === 'error' && (
    <ErrorNotice error={state.error} title="The playlists could not be loaded" onRetry={reload} />
  );
}
```

Accessibility: a `Banner tone="danger" live="assertive"`, so it has `role="alert"`. The portal v2 form of the M0 `ErrorNotice`, with the same content: the message, the API error code as text, the field details and the request reference. Nothing is rendered as HTML.

`ErrorNotice` is for a read that failed. The failure of a write goes to `WriteErrorNotice` (below): `tinnox/write-error-notice` refuses an `ErrorNotice`, or a `Banner tone="danger"`, fed from a write's caught error. A `renderRefusal` of `WriteErrorNotice` may return one with `children`, so a note about the refusal is part of its alert (a single media delete refused `media_in_use` in a read-only organisation: `InUseLicenceNote`).

## WriteErrorNotice

```ts
interface WriteErrorNoticeProps {
  failure: SaveFailure | null; // form.failure of useDraftSave, or writeFailureOf(error) (lib/writeFailure.ts); null renders nothing
  refused: string; // the title of a refusal: "The app was not created"
  unconfirmed: `${string} could not be confirmed`; // the title after a lost answer; the type holds the phrase
  reread: ReactNode | ((error: unknown) => ReactNode); // what was read again, and what to check before trying again
  onRetry?: () => void; // "Try again" on a refusal (not a refusal by role); after a lost answer only with `repeatable`
  repeatable?: boolean; // sending again after a lost answer changes nothing twice (a used confirmation link)
  renderRefusal?: (error: unknown) => ReactNode; // a refusal in a form of its own (an in-use list); null falls back
  stale?: StaleWords; // what a 409 `stale` says (D24): its title and detail; default STALE_WORDS
  onReload?: () => void; // after a 409 `stale`: "Load the current version", asked first (useDraftSave's reloadCurrent)
  onDismiss?: () => void;
  background?: boolean; // the write ran by itself (a file of the upload queue): its failure does not scroll the page
  className?: string;
}
```

```tsx
<WriteErrorNotice
  failure={form.failure}
  {...createdWords('The app was not created', 'app', 'The list of apps')}
/>
```

The notice of a write that did not go through (SCR-11, UTX-04; adoption plan step 41a). A write whose answer was lost (no answer, an unreadable one, any 5xx, the API's 500 `commit_outcome_unknown`; `writeFailureOf`) may have been carried out, so it is never shown as refused: the title says it "could not be confirmed", the body says the change may or may not have been made, then `reread`, and there is no blind "Try again". The API's answers that state the outcome (its own 429 and 503 codes) and an error the portal threw before sending are refusals. A refusal is shown as `ErrorNotice` shows it, under `refused`. The words come from `lib/writeFailure.ts` where they fit: `savedWords` (an editor, a card or a tab: the object is read again and the draft stays, and the notice says to save again if the changes still show as unsaved after that), `createdWords` (a create dialog or an inline create, which cannot know whether the object exists: the list is read again, the form stays as it was, and the notice says to look there before creating it again), `deletedWords` (a delete: the list or the object is read again, and deleting again is harmless), `duplicatedWords` (Duplicate in a list: the list is read again, and the notice says to look for the copy there first) and `bulkWords` (a run over several items, whose "Try again" stays, since each request sets the same value again). What each form reads again is its `reread` (useDraftSave's option, required) or, for an action without a draft, its own; the recipe is in `scripts/lib/draft-save-map.ts` ("Reread"), and the held-save table (`draftSaves.test.tsx`) fails a form that says a lost answer failed or reads nothing again. The push dialog keeps its own notice: a push carries an Idempotency-Key, so trying again after a lost answer is safe there, and it says so.

A 409 `stale` (D24, adoption plan step 41c) is a third state, which the whole-document saves of a playlist, a schedule or a layout, and a save of an app's content, can get: the document was saved after the version the save named. The playlist, schedule, layout and app editors give `documentWords(refused, 'playlist')` (the refused and unconfirmed words, and the stale words) and `onReload={form.reloadCurrent}`: the notice says this playlist was saved after the version you are editing, by someone else, from another tab or window, or by an earlier save of yours whose answer was lost (the portal cannot tell which when the re-read after that loss failed), that the changes are still here but every save is refused until the current version is loaded, and that loading it discards them; the playlist editor's Discard in that state loads the current version too; "Load the current version" asks first ("Load the current version?", "Discard my changes and load it" or "Keep my changes", `stale-reload-dialog`), then reads the document again and drops the draft once that read has answered (a read that fails leaves the draft and the notice, so the person can load again). There is no "Try again" and no merge. Add to playlist reads the playlist afresh on every press, so its words (`ADD_TO_PLAYLIST_WORDS`) say to add the file again, and it has no `onReload`.

A screen's working hours get a 409 `stale` too, when other hours were stored since the ones they were edited from. The Working hours tab gives its own `stale` words beside `savedWords`, and `onReload={form.reloadCurrent}`; its Discard in that state loads the current hours.

Accessibility: a refusal is an `ErrorNotice`; a lost answer is a `Banner tone="danger" live="assertive"` with the error code as text and the request reference, and a stale save a `Banner tone="warn" live="assertive"` with the same, so each has `role="alert"`; the confirmation of "Load the current version" is a `ConfirmDialog` beside the banner, not inside its alert region. A new failure scrolls the notice into view, clear of the sticky page header; focus stays where it is.

## Tooltip

```ts
interface TooltipProps {
  content: string;
  children: ReactElement; // exactly one control
  placement?: Placement; // default 'top'
  describe?: boolean; // also expose the text as the control's description
  disabled?: boolean;
}
```

```tsx
<Tooltip content="Push is held while there are unsaved changes" describe>
  <Button variant="primary" aria-disabled={dirty}>
    Push now
  </Button>
</Tooltip>
```

Accessibility: shows on hover and on keyboard focus after 400 ms; Escape, a press, or its control leaving the screen dismisses it; the pointer can move onto it. Never the only place a label exists: set `describe` when the text adds information, leave it off when it repeats the name (as `IconButton` does). Not shown for touch.

Look (restyle 2026-11): inverted, `--ink` fill with `--surface` text at 13 px / 500, 12 px radius, `--shadow-2`.

## Spinner

```ts
interface SpinnerProps {
  size?: 'md' | 'lg';
  label?: string;
  labelHidden?: boolean;
  className?: string;
}
```

```tsx
<Spinner label="Uploading" />
```

Accessibility: with a `label` it is a status and the text is shown (or hidden with `labelHidden`); without one it is decoration. Under reduced motion it pulses instead of turning.

## Avatar, Badge, Kbd

```ts
interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  labelled?: boolean;
  className?: string;
} // 28, 36, 44 px
interface BadgeProps {
  count: number;
  max?: number;
  label?: string;
  variant?: 'brand' | 'inverse' | 'neutral' | 'danger';
  showZero?: boolean;
  className?: string;
}
// Kbd: { children: ReactNode }
```

```tsx
<Avatar name={session.user.displayName} />
<Badge count={pending} variant="inverse" label={`${pending} changes waiting`} />
<Kbd>Esc</Kbd>
```

Look: `brand` (default) is `--accent` with `--on-accent`; `neutral` is the quiet capsule (`--ink-2` on the opaque `--surface-3`, which keeps 4.5:1 on a card, the page and an inset alike); `danger` is `--danger` with `--on-danger`.

Accessibility: the avatar is decorative unless `labelled`. A badge renders nothing at zero; give `label` unless nearby text already says the number. `inverse` is for a badge on an accent-filled button.

## BackLink, Breadcrumb

```ts
interface BackLinkProps {
  to: string;
  children: ReactNode;
  className?: string;
}
interface BreadcrumbProps {
  items: readonly { label: string; to?: string }[];
  className?: string;
} // the last item is the current page
```

```tsx
<BackLink to="/playlists">All playlists</BackLink>
<Breadcrumb items={[{ label: 'Media', to: '/media' }, { label: 'Spring campaign' }, { label: 'Lobby loop.mp4' }]} />
```

A sub-page one level down uses `Page`'s `back` prop (or `EditorPage`'s back link), not a breadcrumb. No page renders `Breadcrumb` today; only the style guide shows it.

Accessibility: `Breadcrumb` is a `nav` named "Breadcrumb" with `aria-current="page"` on the last item.

Look (restyle 2026-11): `BackLink` is a 14 px `--link` link with a leading chevron, as in the mockups ("‹ Playlists"), `--link-hover` on hover and no fill. `Breadcrumb` links are `--link`; the current page is `--ink` at weight 500; separators are `--ink-3` chevrons.

## Meter

```ts
interface MeterProps {
  label: string;
  value: number;
  max: number;
  valueText: string;
  variant?: 'stacked' | 'inline';
  note?: ReactNode;
  className?: string;
}
```

```tsx
<Meter
  variant="inline"
  label="Storage"
  value={storage.usedBytes}
  max={storage.limitBytes}
  valueText={`${formatBytes(storage.usedBytes)} of ${formatBytes(storage.limitBytes)}`}
/>
```

Look: a 6 px `--neutral-bg` track with an `--accent` fill (`--warn` and `--danger` near the limit).

Accessibility: `role="meter"` with the reading as `aria-valuetext`; the same reading is always visible. The bar turns to the attention colour from 80 per cent and to the danger colour from 95 per cent (`lib/meter.ts`).

## Facts, Fact

```ts
interface FactsProps {
  children: ReactNode;
  stacked?: boolean;
  className?: string;
}
type FactProps = {
  label: string;
  testId?: string; // lands on the value
} & (
  | { children: ReactNode }
  | { time: string; children?: ReactNode } // a timestamp from the API; children follow it
);
```

```tsx
<Facts>
  <Fact label="Desired" testId="status-desired">
    {desired}
  </Fact>
  <Fact label="Created" time={schedule.createdAt} />
  <Fact label="Cleared" time={message.clearedAt}>
    {` by ${memberLabel(message.clearedBy)}`}
  </Fact>
</Facts>
```

A `time` value is a `<time>` element in local time with its zone (`formatTimestamp`). Its date and its time each hold together, so a value column too narrow for both breaks after the comma, never inside "02:00:00 pm AEDT"; give every timestamp fact `time` rather than formatting it yourself.

Accessibility: a definition list. `testId` keeps the M0 `status-*` hooks on the values.

## Truncate

```ts
type TruncateProps<Tag extends ElementType = 'span'> = {
  as?: Tag;           // the text's own element or component: 'p', 'h1', Link; a span when omitted
  className?: string;
  children: string;   // or ReactNode with `full`
  full?: string;      // the whole text; required when `children` is not a string
} & the props of `as` (`to` for a Link, `data-testid`, `role`)
```

```tsx
<Truncate>{playlist.name}</Truncate>
<Truncate as={Link} to={`/playlists/${id}`} className="tx-schedule-list__link">{playlist.name}</Truncate>
<Truncate className="tx-audit-object__name" full={`${actor.name} (removed)`}>{actor.name}<span className="tx-muted"> (removed)</span></Truncate>
```

The one way to cut a name with an ellipsis (FCU-03). It renders the element with the class `tx-truncate` (`overflow: hidden`, `text-overflow: ellipsis`, `white-space: nowrap`: the one rule in the stylesheets that declares an ellipsis) and the whole text as its `title`. Give the element a width to cut against in its own rule (a flex or grid item with `min-inline-size: 0`, or a `max-inline-size`), never an ellipsis of its own: `scripts/lib/stylesheet-scan.test.ts` fails a stylesheet that declares `text-overflow: ellipsis` and a source file that writes the class `tx-truncate`. A kit component that cuts its text (`Chip`, `StatusPill`, `NameCell`, `Tile`, `Breadcrumb`, `PageHeader`, the sidebar) goes through it, and one whose text is not a plain string asks for the whole text as a prop of its own (`title`, `metaNode` and `meta` above). The element carries `dir="auto"` (a caller's own `dir` wins): a right-to-left name is cut at its end, not its beginning, and is aligned to the right of its box; a left-to-right name, or one with no letters, is drawn as before.

Accessibility: a `title` is shown to a pointer that rests on the text. It does nothing for a keyboard, a touch screen or a switch, which cannot hover, so a name that matters beyond a glance should also be reachable some other way (the page it links to, or a details view). A screen reader needs nothing from it: the clip is CSS, the whole text is in the page and is read in full. `Truncate` adds no `tabindex`: a stop in the tab order for every name would cost more than the hover text gives.

## BreakableText

```ts
interface BreakableTextProps {
  text: string; // an identifier: `session.sign_in`, `unsupported_codec`
  after: string; // the characters a line may break after: '._'
}
```

```tsx
<BreakableText text={event.action} after="._" />
```

For identifiers shown in a narrow column (audit actions, media error codes). The text stays whole where it fits and otherwise breaks only after one of its separators (`unsupported_` then `codec`), never in the middle of a word or before a lone letter. Each break is a `<wbr>`, so the text, its copy and what assistive technology reads are unchanged; a part still wider than its column needs the caller's `overflow-wrap`.

## Icon and icons.ts

```ts
interface IconProps {
  icon: IconComponent;
  size?: number;
  label?: string;
  className?: string;
} // size default 20
```

```tsx
import { Monitor } from '../../ui/icons.ts';
<Icon icon={Monitor} />            // decorative
<Icon icon={Monitor} size={16} label="Screen" />
```

Icons are lucide-react (ISC), re-exported one by one under lucide's own names (`Menu` is exported as `MenuIcon`). `Icon` draws them at 20 px with a 1.75 stroke (2 at 16 px and below). An icon is decorative unless it has a `label`; an icon that acts is an `IconButton`.

## Helpers

- `cx(...parts)`: joins class names, skipping falsy parts.
- `cssVars({ '--tx-name': value })`: typed custom properties for the `style` prop.
- `VisuallyHidden`: text for assistive technology only (for example the object a row button acts on).
- `usePopover` (not exported from `index.ts`): positions a `.tx-popover` wrapper against an anchor; `Menu` and `Tooltip` use it. Build new popovers on it rather than on a new dependency.

## Pure logic in src/lib (unit-tested, no DOM)

| Module           | Exports                                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `listView.ts`    | `applyListView`, `sortRows`, `nextSort`, `matchesSearch`, `normaliseSearch`, `paginate`, `pageInfo`, `rangeLabel`, `countLabel`, `compareValues`, `PAGE_SIZE_OPTIONS`, `DEFAULT_PAGE_SIZE`, types `SortState`, `SortAccessors`, `PageInfo`, `ListViewResult` |
| `selection.ts`   | `toggleOne`, `toggleAll`, `setMany`, `selectRange`, `summariseSelection`, `pruneSelection`, `selectedRows`                                                                                                                                                   |
| `positioner.ts`  | `computePosition`, `parsePlacement`, types `Placement`, `Side`, `Align`                                                                                                                                                                                      |
| `keyboardNav.ts` | `navActionForKey`, `moveIndex`, `typeaheadMatch`, `isTypeaheadKey`                                                                                                                                                                                           |
| `stepper.ts`     | `parseStepperValue`, `stepValue`, `canStep`, `clampToBounds`, `formatStepperValue`                                                                                                                                                                           |
| `meter.ts`       | `meterFraction`, `meterTone`, `meterPercentLabel`                                                                                                                                                                                                            |
| `toastQueue.ts`  | `pushToast`, `toastDuration`, `DEFAULT_TOAST_DURATION_MS` (used by `Toast`)                                                                                                                                                                                  |
| `initials.ts`    | `initials`                                                                                                                                                                                                                                                   |
| `contrast.ts`    | `contrastRatio`, `parseColour`, `composite`, `readTokenSets`, `resolveToken` (used by `styles/tokens.test.ts`)                                                                                                                                               |

---

## Shell

The application frame lives in `src/shell/`; its styles are `src/styles/shell.css`. `App.tsx` holds the session gate and the route table and should not need to change when a page is rebuilt: a page builder replaces the inside of one feature module (the table at the end of this section) and keeps its path and its named export.

```
AppShell  (route "/", inside the session gate)
  ToastProvider > PushProvider > ShellContext
  skip link (#main)
  Sidebar            wordmark and "Prototype" capsule, nav.ts, Settings, collapse button;
                     a drawer under 900 px
  column
    NoticeStrip         sticky, only while it holds a notice: SessionEndNotice, NewBuildNotice
    <Outlet />          the page, which renders Page or EditorPage:
                          header (h1 and subtitle, actions, global controls)
                          main#main (the content)
```

Rules for every page:

- Render exactly one frame, `Page` or `EditorPage`, as the root of the page component. The frame renders the page's only `h1`, the `main#main` landmark and the document title ("Playlists · TINNOX CMS"). Do not render another `h1`, `main` or skip link.
- The frame must be below `AppShell` (it reads the session, the shell state and `PushContext`).
- While a page loads, keep the frame and put a skeleton inside it (`title` can be a plain noun such as "Playlist" until the object's name is known).
- The shell holds its state in memory only: sidebar collapsed, drawer open. Nothing is written to web storage.
- `useToast()` works in every page: `AppShell` renders the one `ToastProvider`.

### Page

```ts
interface PageProps {
  title: string; // the h1; also the document title
  documentTitle?: string; // the page part of the document title when it should differ
  subtitle?: ReactNode; // optional short line under the title, in secondary text
  back?: { to: string; label: string }; // a sub-page's way back, above the title: { to: '/settings', label: 'Settings' }
  actions?: ReactNode; // page-level actions in the header, before the global controls
  children: ReactNode; // the content, inside main#main
}
```

```tsx
import { Page } from '../../shell/Page.tsx';

export function PlaylistsPage() {
  return (
    <Page title="Playlists">
      <div className="tx-stack">
        <div className="tx-filter-row">…</div>
        <DataTable … />
      </div>
    </Page>
  );
}
```

The list and overview frame: a sticky glass header, 88 px tall (72 px under 900 px), with the `h1` on the left, then `actions`, then the global controls in this order: the organisation label (`session.organization.name`), `AccountMenu`, `PushButton`. The title is never cut on this frame. The organisation label is hidden between 760 and 1439 px, so the account menu's heading always names the organisation too (`Page` passes `showOrganisation`). The content column scrolls under it, has the `--gutter` side padding and is at most `--content-max` wide. `actions` holds at most a refresh icon button and one 40 px button such as "Send emergency message"; a list's create button is never there, it is the last control of the filter row. A sub-page of Settings (Tags, Alerts) passes `back` ("‹ Settings"), and so does a single emergency message ("‹ All emergency messages"), shown above the title as on an editor page; the header stays 88 px tall. It replaces a breadcrumb or back link in the content. Under 760 px the header takes two lines (menu button and title, then actions and global controls) and under 480 px the push button shows its icon and count only; its name stays for assistive technology.

### EditorPage

```ts
interface EditorPageProps {
  title: string; // the object's name as the h1
  documentTitle?: string;
  back: { to: string; label: string }; // the link above the title: { to: '/playlists', label: 'All playlists' }
  status?: ReactNode; // a quiet label before the actions: "Saved", "Unsaved changes"
  actions?: ReactNode; // quiet Cancel first, primary Save last (a SplitButton where there are more save actions)
  drafts: EditorDrafts; // required: the results of the page's useDraftSave calls, or NOTHING_TO_SAVE
  children: ReactNode; // the content, inside main#main; lay it out with `tx-editor`
}
```

```tsx
import { useDraftSave } from '../../hooks/useDraftSave.ts';
import { EditorPage } from '../../shell/EditorPage.tsx';

// In the component that renders the frame, never in a tab, a step or a card inside it.
const form = useDraftSave({
  name: saved.name,
  saved, // what the server holds: what the form shows while nothing is changed, and where editedFrom comes from
  draftOf: draftFromPlaylist, // a function declared once
  isDirty,
  save: ({ editedFrom, value }) => api.replacePlaylist(editedFrom, value), // the only place the write is called; editedFrom.updatedAt is its version (D24)
  onSaved: (playlist) => {
    setSaved(playlist);
    toast.success('Playlist saved');
  },
});

<EditorPage
  title={saved.name}
  back={{ to: '/playlists', label: 'All playlists' }}
  drafts={[form]}
  status={form.dirty ? <span role="status">Unsaved changes</span> : 'Saved'}
  actions={
    <>
      <Button
        variant="ghost"
        aria-disabled={!form.dirty || form.pending || undefined}
        onClick={form.discard}
      >
        Discard
      </Button>
      <Button variant="primary" busy={form.pending} aria-disabled={!form.dirty} onClick={save}>
        Save
      </Button>
    </>
  }
>
  <div className="tx-editor">…</div>
</EditorPage>;
```

The editor frame: the back link, the object's name as `h1`, the status label and the actions. The global controls are reduced to the account menu, whose heading then also names the organisation. There is no push button in this frame; a page that pushes calls `usePush()` itself.

The frame also keeps the page's leave protection, from `drafts`: while one of the drafts has unsaved changes or a save that has not answered, a link inside the portal and "Sign out" open "Leave without saving?" ("Sign out without saving?") and the browser asks before a reload (FCX-04). Nothing is signed out until the person chooses "Sign out and discard changes", and the browser then does not ask again. A page with several forms gives all of them (`drafts={[details, canvas, tags]}`); a frame that edits nothing (loading, not found) gives `NOTHING_TO_SAVE`. After the object was deleted, `form.release()` (or `releaseAll(drafts)`) lets the navigation through. The fields of a form take the hook's result: `form.draft` is what they show, `form.edit(next)` changes it and is refused while a save is pending, and `form.locked` is the `readOnly`, `disabled` or `aria-disabled` of every control that changes the draft (and `draggable={!form.locked}`), not only of the text fields: the held-save table (`draftSaves.test.tsx`) fails a form with a control that still looks usable while its save is pending. What the whole app must learn of a save that went through, such as `push.refresh`, goes in `onSavedAnywhere`, which runs even after the page was left; `onSaved` is for the page. `save` is handed `editedFrom`, the version the draft was edited from, and `base`, what the page held when Save was pressed: a whole-document PUT names `editedFrom` as its version, and a PATCH sends `patchOf(fieldsOf(editedFrom), value)` (lib/patchOf.ts, D24) to `base.id`, never a diff against `base`, which can have moved under the draft (another form's answer, a re-read) and would send back a field the person did not touch. Checks on Save that look only at the fields that changed take `form.editedFrom()`, the same version, so a field that moved under the draft is not refused either; whether there is anything to send is still decided against `saved`. Until the save, such a field shows the value the person started from; the save's answer then shows the newer one.

### PushContext (features/push/PushContext.tsx)

```ts
interface PushRequest {
  only?: readonly string[]; // list only these screens (display ids); the operator can show all
  preselect?: readonly string[]; // tick exactly these, where they have changes waiting
  send?: { kind; id }; // "Push to ..." was pressed already: push this content to `preselect` at once
  displayIds?: readonly string[]; // earlier name of `preselect`
}
interface PushContextValue {
  plan: PushPlanResponse | null; // GET /api/push as last read; read it from here, never call api.getPushPlan in a page
  planError: unknown; // why the latest read failed; `plan` is then the last good answer
  pendingCount: number | null; // screens with changes waiting; null while not known (no badge)
  refresh: () => void; // read the plan again; does nothing while the push dialog is open
  openDialog: (request?: PushRequest) => void; // opens the one push dialog
  openPush: (request?: PushRequest) => void; // same function (the shell's button uses this name)
  refreshPending: () => void; // same function as refresh
}
// exports: PushContext, PushProvider, usePush(), types PushContextValue and PushRequest
```

```tsx
const push = usePush();
<Button variant="primary" onClick={() => push.openDialog({ only: selectedIds, preselect: selectedIds })}>
  Push
</Button>;
// after any save that can change what is waiting (playlist saved, playlist assigned, canvas changed):
push.refresh();
```

`AppShell` renders `PushProvider` once, inside the router, the session and the `ToastProvider`. The provider reads the plan on mount, every 30 s while the tab is visible and the dialog is closed, when the tab becomes visible again, and on `refresh()`. The header's `PushButton`, the dashboard, the playlist editor, the screens list and the screen page all use it, so there is one dialog and one count. The full contract, test ids and wording are in `features/push/README.md`.

### nav.ts

| Export                      | Use                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PRIMARY_NAV`               | The sidebar, top to bottom: links and the Media group. An item is `{ kind: 'link', id, label, to, icon, planned?, permission? }` or `{ kind: 'group', id, label, icon, children }`                                                   |
| `FOOTER_NAV`                | The sidebar's bottom list: Settings                                                                                                                                                                                                  |
| `ACCOUNT_NAV`               | The account menu above "Sign out": Settings, Users (only with `member.read`: `AccountMenu` skips an item whose `permission` the session lacks), Audit log (for everyone; filtered to content and screen events without `audit.read`) |
| `activeNavId(pathname)`     | The id of the sidebar link that is current. The deepest match wins, so `/media/<id>` is All media and `/settings/tags` is Settings; `null` for `/audit` and `/users`                                                                 |
| `activeGroupId(pathname)`   | The group that holds the current link (`media` on every media route)                                                                                                                                                                 |
| `navItemName(item)`         | The entry's name with "(planned)" where it applies, for tooltips                                                                                                                                                                     |
| `documentTitle(pageTitle)`  | "Playlists · TINNOX CMS"                                                                                                                                                                                                             |
| `screensPathFor(pathname)`  | The `/screens` address of an M0 `/displays` address, used by the redirect in `App.tsx`                                                                                                                                               |
| `HOME_PATH`, `PRODUCT_NAME` | `/dashboard`, "TINNOX CMS"                                                                                                                                                                                                           |

`planned: true` puts the "Planned" pill on an entry. When a planned section is built, remove the flag in `nav.ts` and point its route in `App.tsx` at the new page; `nav.test.ts` lists the planned entries and must be updated with it.

### Other parts of the shell

| File                                      | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppShell.tsx`                            | The frame above. Owns sign-out (the M0 behaviour: one attempt at a time, a page with unsaved changes asks first; a failure is shown by the page frame as an alert titled "Sign-out did not complete"), the drawer, the collapsed state, scroll-to-top on navigation, and a hidden live region that names the page after a navigation                                                                                                                                                                |
| `Sidebar.tsx`                             | The navigation. The Media group opens on every navigation to a media route. Collapsed, entries are icons with tooltips and Media opens as a menu. Under 900 px it is a `ModalSurface` drawer: Tab stays inside it, Escape, the backdrop and its close button return focus to the header's menu button; choosing a link moves focus to `main`                                                                                                                |
| `AccountMenu.tsx`                         | The avatar button and its menu: name and role (the role alone for a member TINNOX has not named yet), Settings, Users (only with `member.read`), Audit log (for everyone, filtered without `audit.read`), Licence, Sign out                                                                                                                                                                                                                                          |
| `PushButton.tsx`                          | The primary "Push to screens" pill with the pending count; without `push.publish`, a chip "N screens waiting" that links to the dashboard (on a phone, only the clock and the number show)                                                                                                                                                                                                                                                                  |
| `PageHeader.tsx`                          | The header and `main` shared by the two frames. Pages do not use it directly                                                                                                                                                                                                                                                                                                                                                                                |
| `NoticeStrip.tsx` | The strip above the page header that stays in view while the page scrolls; it publishes its height as `--tx-notice-h`, which the header and the scroll padding start below. A new notice of this kind goes inside it, never in a strip of its own |
| `SessionEndNotice.tsx` | From 10 minutes before the session's time limit (`expiresAt`): "Your session ends at 5:00 pm.", with "Sign in again", which comes back to the same page |
| `NewBuildNotice.tsx` | The server serves a newer portal than this tab runs, with "Reload page" |
| `LicenceBanner.tsx`                       | The licence banner at the top of `main` (in `PageMain`): try-out, licence ended, or ending within 60 days, from the session; nothing while active                                                                                                                                                                                                                                                                                                           |
| `Screens.tsx`                             | Screens without the shell: `SignInScreen`, `SessionCheckingScreen`, `SessionErrorScreen`, `RouteError` (the router's error element), and `RouteLoading` (the placeholder while a page's code loads on first visit)                                                                                                                                                                                                                                          |
| `NotFoundPage.tsx`                        | The page for an unknown address                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ForbiddenPage.tsx`                       | "Your role doesn't allow this": a page inside the shell, in place of one the member's role does not open, with "Go to dashboard"                                                                                                                                                                                                                                                                                                                            |
| `RequirePermission.tsx`                   | `RequirePermission({ permission, children })`: the page with the key, `ForbiddenPage` without it. Guards `/users` (`member.read`), `/screens/new` (`screen.setup`) and `/settings/alerts` (`alerts.manage`), as `routes.manifest.ts` says. `App.tsx` exports `routes`, so `RequirePermission.test.tsx` renders the manifest's guarded routes from the real route table. A refusal by role from the API is recognised with `isRoleRefusal` (`api/client.ts`) |
| `Wordmark.tsx`                            | The text brand mark; `compact` shows the square "T"                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ShellContext.ts`                         | `useShell()`: `drawerMode`, `navOpen`, `openNav`, `signOut`, `announcePage`. For the shell's own components                                                                                                                                                                                                                                                                                                                                                 |
| `useDocumentTitle.ts`, `useMediaQuery.ts` | Small hooks used by the frames and the shell                                                                                                                                                                                                                                                                                                                                                                                                                |

### Feature modules and routes

Routes are listed in `src/routes.manifest.ts`, which has no JSX: each path in the router's order, the permission its guard asks for (`RequirePermission`) and, for a page that shows one object, the kind of object whose id is `:id` (the page is mounted afresh for each id, `PerObject`). `App.tsx` gives each path its element in `ELEMENTS`, with the `lazyPage(load, render)` helper for a page: each feature module is loaded on first visit and becomes its own bundle, so a page's CSS file can be imported from the page itself. A page added to the manifest (`kind: 'page'`) needs its element in `App.tsx` and its scan in `tests/e2e/11-accessibility.spec.ts`; a redirect (`kind: 'redirect'`) needs only its element, which must be an eager one (`{ element }`, not `lazyPage`), and an address in `App.test.tsx`. `npm run typecheck` fails until each exists. Keep each file path and named export; replace only the inside.

| Path                                                   | Module                                      | Export                                                                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/dashboard`                                           | `features/dashboard/DashboardPage.tsx`      | `DashboardPage`                                                                                                                                                                     |
| `/media`, `/media/images`, `/media/videos`             | `features/media/MediaLibraryPage.tsx`       | `MediaLibraryPage({ kind })`, `kind: 'all' \| 'image' \| 'video'` (the three routes share one mounted page, so uploads carry on between them)                                       |
| `/media/:id`                                           | `features/media/MediaDetailPage.tsx`        | `MediaDetailPage`                                                                                                                                                                   |
| `/playlists`                                           | `features/playlists/PlaylistsPage.tsx`      | `PlaylistsPage`                                                                                                                                                                     |
| `/playlists/:id`                                       | `features/playlists/PlaylistEditorPage.tsx` | `PlaylistEditorPage`                                                                                                                                                                |
| `/screens`                                             | `features/displays/DisplaysPage.tsx`        | `DisplaysPage`                                                                                                                                                                      |
| `/screens/new`                                         | `features/displays/DisplayWizardPage.tsx`   | `DisplayWizardPage` (inside `RequirePermission permission="screen.setup"`)                                                                                                          |
| `/screens/:id`                                         | `features/displays/DisplayDetailPage.tsx`   | `DisplayDetailPage` (tab in `?tab=`)                                                                                                                                                |
| `/screens/:id/edit`                                    | `App.tsx`                                   | redirect to `/screens/:id?tab=canvas`                                                                                                                                               |
| `/displays`, `/displays/*`                             | `App.tsx`                                   | redirect to the same path under `/screens`, keeping the query and fragment                                                                                                          |
| `/settings`                                            | `features/settings/SettingsPage.tsx`        | `SettingsPage`                                                                                                                                                                      |
| `/settings/tags`                                       | `features/settings/TagsPage.tsx`            | `TagsPage`                                                                                                                                                                          |
| `/settings/alerts`                                     | `features/settings/AlertsPage.tsx`          | `AlertsPage` (inside `RequirePermission permission="alerts.manage"`)                                                                                                                |
| `/alerts/confirm`                                      | `features/alerts/AlertConfirmPage.tsx`      | `AlertConfirmPage`: outside the router and the session check; `App()` picks it by path, inside `StandaloneErrorBoundary` with `LoadingScreen` as the fallback (`shell/Screens.tsx`) |
| `/audit`                                               | `features/audit/AuditPage.tsx`              | `AuditPage`                                                                                                                                                                         |
| `/apps`                                                | `features/apps/AppsPage.tsx`                | `AppsPage` (list, type filter, create dialog)                                                                                                                                       |
| `/apps/:id`                                            | `features/apps/AppEditorPage.tsx`           | `AppEditorPage` (`AppEditor`: preview, settings, delete)                                                                                                                            |
| `/schedules`                                           | `features/schedules/SchedulesPage.tsx`      | `SchedulesPage` (list, search, create dialog, duplicate, delete)                                                                                                                    |
| `/schedules/:id`                                       | `features/schedules/ScheduleEditorPage.tsx` | `ScheduleEditorPage` (`ScheduleEditor`: details, default playlist, the ordered list of weekly events, delete)                                                                       |
| `/layouts`                                             | `features/layouts/LayoutsPage.tsx`          | `LayoutsPage` (search, create dialog, duplicate, delete)                                                                                                                            |
| `/layouts/:id`                                         | `features/layouts/LayoutEditorPage.tsx`     | `LayoutEditorPage` (`LayoutEditor`: details, band height, one fieldset per zone with its edges, zone actions, Undo and Redo, preview on a screen shape, delete)                                                                 |
| `/users`                                               | `features/users/UsersPage.tsx`              | `UsersPage` (inside `RequirePermission permission="member.read"`)                                                                                                                   |
| `/licence`                                             | `features/licence/LicencePage.tsx`          | `LicencePage` (the organisation's licences, from the session, for every role)                                                                                                       |
| `/media/audio`, `/media/documents`, `/media/web-pages` | `features/planned/PlannedPage.tsx`          | `PlannedPage({ section })`                                                                                                                                                          |
| (provider, no route)                                   | `features/push/PushContext.tsx`             | `PushContext`, `PushProvider`, `usePush`                                                                                                                                            |
| `/styleguide`                                          | `features/styleguide/StyleguidePage.tsx`    | default export, development builds only                                                                                                                                             |

Parts several pages share (tags, folders, thumbnails, pickers, status pills, the leave guard) are in `features/shared/` and documented in `features/shared/README.md`.

Notes for the Apps pages: an app is drawn in the portal by `features/apps/AppPreview.tsx`, which mounts `renderApp` from `@tinnox/app-render` (the player's renderer) inside a `CanvasFrame` (`features/displays/detail/CanvasFrame.tsx`; sizes `sm` 150 px, `md` 200 px, `lg` 176 px, `xl` 360 px for the app editor's preview). The preview uses this computer's time zone and says so for Clock, Date and Countdown. The screen page's assigned-content preview uses `AppPreview` too when the first playlist item is an app.

Notes for the Directory app's table (CMS-142, `docs/portal-v2/directory-app-plan.md` sections 5.1 and 5.2): `features/apps/DirectoryGrid.tsx` is a controlled component (`value`, `onChange`, cell `errors` keyed `"<row>.<cell>"`, `readOnly`) over `DirectoryTable` in `lib/directory.ts`, which also holds the limits and `sortDirectoryRows` (the portal sorts, Q4 a). Columns are fieldsets named "Column N" with Kind and Header; rows are a table of inputs named "<header>, row N". Enter in a row's last cell adds a row under it, and never submits the form around the grid; Delete row offers Undo in a toast that stays until it is used, dismissed or replaced by the next delete (one Undo, for the latest row; the editor's Cancel recovers earlier ones), and goes with the grid or when it turns read-only; Move up, Move down and the drag handle show with manual sort only. With A to Z or By level an edited row moves into place when focus leaves the table, so the editor applies `sortDirectoryRows` again on save. The editor passes unchanged rows back by reference: a row is known by its array. Read-only, the cells are plain text and the row and column buttons are left out. Rows keep an id of their own (keys, focus and Undo); focus moves by `data-row-id` and `data-part`, not by test ids. Test ids: `directory-grid`, `directory-add-column`, `directory-add-row`, `directory-row-count`, `directory-column-confirm`, per column `directory-column-{n}` with `-kind`, `-header`, `-remove`, per row `directory-row-{n}` with `-cell-{c}`, `-handle`, `-up`, `-down`, `-delete` (n and c count from 0).

Notes for the Schedules pages (stage B, slice 3): a schedule is a default playlist plus up to 50 weekly events. The list follows the Apps list (no grid, bulk selection or pagination). The editor is an `EditorPage` with three cards: Details, Default playlist and Events. Events are an ordered list (`<ol>`), not a grid and not a dialog: each event is a `<fieldset>` named "Event N" (`ScheduleEventRow.tsx`) with a native `Select` for the playlist and an "Open playlist" link beside it, seven day checkboxes (shown as Mon to Sun, with the full day name for assistive technology), Start and End time fields, optional First day and Last day date fields (CMS-199; shown while the session's `features.manifestV8` is on or the schedule holds a date), and Move up, Move down and Remove buttons; lines under the dates say when the last run is, that the event is over (with an "Ended" mark in the legend) or that events above it still win. The help text about priority, time zone and the player version (`scheduleHelp`) sits at the top of the Events card. Adding, moving and removing an event keeps focus inside the list; a Save that fails validation focuses the error summary, whose entries ("Event 3: Choose a playlist.") are links to the controls. The pure logic is `lib/schedules.ts` (drafts, validation, the mapping of the API's dotted error paths such as `events.2.playlistId`, list search and sort); `useEventDates.ts` reads the two date fields and the clock, and gives the row what to show. Test ids: `schedules-create`, `schedules-table`, `schedule-create-dialog`, `schedule-save`, `schedule-error-summary`, `schedule-default-playlist`, `schedule-add-event`, and per event `schedule-event-{n}` with `-playlist`, `-open`, `-day-{0..6}`, `-start`, `-end`, `-start-date`, `-end-date`, `-last-run`, `-ended`, `-below`, `-up`, `-down`, `-remove` (n counts from 0).

Notes for the Layouts pages (stage B, slice 4): a layout is two to four zones, each a rectangle with its own playlist; the pages offer one preset, a main zone and a band along the bottom. The list follows the Schedules list (Name, Main zone, Zones, Screens, Updated). The create dialog asks for a name, a starting shape (eight, in `lib/startingShapes.ts`, each drawn from the boxes its layout gets) and a playlist for each zone. The editor is an `EditorPage` with three cards: Details; Zones (the "Band height (%)" `Stepper`, 5 to 50, `layout-band-percent`, then one `<fieldset>` per zone named "Main zone" or "Band" with the shared `PlaylistSelect`, `layout-zone-{n}-playlist`); and Preview (`LayoutPreview.tsx`: a "Preview on" select of screen shapes in its header, after Undo and Redo, and a `CanvasFrame` with one outlined box per zone, placed through `cssVars`, with the first thumbnail of its playlist behind the label since CMS-183, drawn by `LayoutZone.tsx`, which the screen page uses too; the frame's description gives each zone's pixel size, and a warning names a zone that would be under 16 px on that shape; since the layout canvas editor's slice 4 "Preview on" opens on the first screen that uses the layout, and both warnings sit under the controls of the Zones card, so that their coming and going moves no control above them: `layout-preview-warning` for the chosen shape, then a second polite warning, `layout-screens-warning`, which names each zone under 16 px on the other screens that use it). Since the layout canvas editor's slice 1 (`docs/portal-v2/layout-canvas-editor-plan.md`) each fieldset also holds four edge Steppers in per cent (`layout-zone-{n}-left|right|top|bottom`, `inputMode="decimal"`, two decimals, one basis point each), a size line (`-size`) and an actions `Menu` (`-actions`: Split into columns, Split into rows, Fill width, Fill height, Swap with each other zone, Make main zone, Remove zone; Fill moves the zone's two edges on that axis out to its neighbours or the border, and is disabled with a hint when there is no gap); the edges are the form of the whole editor, by keyboard too. Undo and Redo (`layout-undo`, `layout-redo`) are soft-disabled `IconButton`s in the Preview card's header; history holds the zones and the band text, never the name or the description, and is emptied when another version is loaded. The Band height field shows whenever the zones are exactly the preset, under the zone fieldsets, so its coming and going never moves a control under a press. A polite live region (`layout-editor-announcer`) says what an action, an undo or a drag did. Since slice 2 the Preview is also the canvas for an editor: a click or tap on a zone selects it (the main zone is selected at the start, and focus in a fieldset selects its zone), and the selected zone gets a solid outline and "Selected" after its fieldset's legend, outside it. Handles on its inner edges only (a corner in a 24 px hit box, an edge along its whole length with a 10 px mark at its middle; no corner and at most one edge per axis in a zone under 48 px, none in a content area under 48 px) drag that edge and every edge that touches it; a mouse or pen also moves a zone that has room, by its body, and swaps one that has none with the zone it is dropped on (CMS-184). A drag snaps to the border or another zone's edge within the smaller of 8 px and 2 %, otherwise to whole per cent, stops at neighbours and at the least size, never overlaps, and is one Undo step, recorded on release; a cancel puts the zones back. Handles carry `touch-action: none` (a touch on a body selects and the page still scrolls), are `aria-hidden`, and are not rendered for a Viewer or while a save is pending; the frame stays `role="img"`. Since CMS-201 the arrow keys move what was clicked last, an edge, a corner or a zone with room, by one pixel of the shape shown (ten with Shift), and Tab reaches the same edges as sliders (`layout-preview-grip-{n}-{side|x|y}`), drawn over the picture through the `overlay` of `CanvasFrame`; a run of presses is one Undo step. `LAYOUT_CANVAS_HINT` under it (editors only) points to the Zones card, which has the fields and the actions menu. A zone under 16 px on the shape is hatched and a zone that overlaps another is tinted; lines under its size line say both in words, and a line under the frame gives the selected zone's edges and size (`layout-preview-readout`). Since the plan's question 7 each fieldset starts with an optional "Zone name" (`layout-zone-{n}-name`), which follows the zone's label in the legend and on the preview (`zoneTitle`: "Zone 2 · Ticker"), and "Zone edges in", a `Segmented` above the fieldsets, switches the edge Steppers between per cent and whole pixels of the content area of the shape in "Preview on"; the unit is not saved and the draft keeps per cent. Since CMS-198 "Choose media or apps" (`layout-zone-{n}-fill`) under each Playlist select opens `LayoutZoneFill` (`layout-fill-dialog`), the playlist editor's `LibraryCard` in a dialog; the choice stays in the draft and the layout's Save makes a playlist of it (`lib/layoutFill.ts`, `useZoneFill.ts`; the plan's section 4.19). The `Stepper` takes a passed `inputMode`, otherwise `numeric` or `decimal` from its step. A Save that fails validation focuses the error summary (`layout-error-summary`), whose entries are links to their controls. The logic is in `lib/layouts.ts` (`bandZones`, `bandPercentOf`, `validateLayoutDraft`, `zoneSizes`), `lib/layoutGeometry.ts` (basis-point arithmetic: split, merge, least size, overlaps; handles, joined edges, snapping and blocking for a drag; fill), `lib/layoutHistory.ts` (undo) `features/layouts/useZoneDrag.ts` (pointer capture, the 3 px threshold, commit or restore) and `features/layouts/useZoneNudge.ts` (the arrow keys).

Notes for the Users page (stage C, `docs/portal-v2/stage-c.md` section 7.4): `/users` needs `member.read` (Owners and Admins); "Invite person", the invite "Cancel" button and the row menu also need `member.manage`. The page has a People section (search `users-search`, "Invite person" `users-invite`, count `users-count`, "Current" / "Removed (n)" `users-show` kept in `?show=removed`, refresh `users-refresh`, `DataTable` `users-table`) and a Pending invites card (`users-invites`). The two lists load separately, and both reload after every write. A member TINNOX has not named yet reads "Unnamed person" with an 8-character reference from their membership ID (`memberLabel` in `lib/users.ts`), so two unnamed rows, their menus and the confirms can be told apart. The row menu (`users-row-actions`) offers only what `memberActions` allows (the rank rule: an Admin acts on Editors and Viewers only; nobody acts on their own row); a row the rank rule protects carries the hidden text "Managed by an Owner". Dialogs: Invite person (`users-invite-dialog`, role cards `users-invite-role-{role}`), Change role (`users-role-dialog`, consequence `users-role-consequence`), Correct name (`users-name-dialog`; its description mentions the "renamed" mark only when a set name is corrected; a name that a pending invite holds is refused with "An invite waiting for TINNOX uses this name."), Sign out everywhere (`users-sign-out-dialog`), Remove (`users-remove-dialog`, consequence `users-remove-consequence`) and Cancel invite (`users-invite-cancel-dialog`). When the answer to a write is lost (`isOutcomeUnknown`), each dialog says the change "could not be confirmed" (for example "The removal could not be confirmed"), never that it failed, and reloads both lists: the invite, role and name dialogs through `WriteErrorNotice` and their `useDraftSave` `reread` (step 41a; the role and name dialogs say what to check: "check whether Ada Admin is a Viewer before you try again"), the confirmations of the page by hand; a removal refused because the list was out of date says "The list was out of date". The pure logic is in `lib/users.ts`.

Notes for the Playback report page (CMS-16, `docs/portal-v2/stage-c-playback-report.md` section 8): `/reports/playback` needs `report.read`, which all four roles hold; the sidebar entry "Reports" names the same key, and `Sidebar` lists a keyed link only to a member who holds it (`navFor` in `shell/nav.ts`). The filter is kept in the address (`?period=`, `from`, `to`, each `screen`, `group=item`); the filter is checked in the form against the limits of section 7.3 (31 days, 93 for exactly one screen; at most 100 screens, and "All screens" is refused beforehand in an organisation of more), nothing is asked while it is refused, and a status region says why the report went. Screens are chosen in the shared `ScreenPickerDialog`. The "Screen and item" view puts each screen under its own heading with its own table, screens ordered by their total time on screen; media rows show `PreviewThumb`. The two CSV files are fetched as Blobs through `api.getPlaybackExport`, so `422 report_too_large` and a broken download are shown on the page; a download is dropped when the filter changes; `features/reports/saveCsv.ts` saves the file, adds a byte-order mark only if missing, and revokes its address after 10 s. The words and the figures are in `lib/playbackReport.ts`; the page never says "proof", "audited" or "verified" (`PLAYBACK_FORBIDDEN_CLAIMS`), and its test fails if it does. On a screen's page the header link "Playback report" opens the report for that screen.

Notes for the screen pages: the feature folder and the component names keep the code's word, `display` (`features/displays/`, `DisplaysPage`); the routes, the `h1`s and every label say "screen". The selected tab of the screen page is kept in the address as `?tab=`, with `canvas` for the canvas form.

The screen page's Content card (`features/displays/detail/ContentCard.tsx`) assigns a playlist, a schedule or a layout, at most one. With nothing assigned it shows "Assign playlist" (`screen-detail-choose-playlist`), "Assign schedule" (`screen-detail-choose-schedule`) and "Assign layout" (`screen-detail-choose-layout`). With content it shows the kind ("Playlist", "Schedule" or "Layout") above the name, "Open playlist", "Open schedule" or "Open layout" (`screen-detail-open-{kind}`), and one "Change" menu (`screen-detail-change-content`) with "Choose a playlist…", "Choose a schedule…", "Choose a layout…" and "Remove content"; the menu items have no test ids, so tests reach them by name. With a schedule the card adds "Default playlist: {name}" (`screen-detail-default-playlist`), and the mosaic, the summary and the preview show that default playlist. With a layout it adds "Main zone: {name}" (`screen-detail-main-playlist`), the mosaic and the summary show the main zone's playlist, and the preview draws every zone (`screen-detail-preview-zone-{n}`, by the layout editor's `LayoutZone`; CMS-256). The three pickers are `screen-detail-playlist-picker`, `screen-detail-schedule-picker` and `screen-detail-layout-picker`; their main button "Push to this screen" assigns and pushes in one press, with "Assign only" beside it (CMS-268). When a save swaps the buttons for the menu or back, focus moves to the control that took their place. The earlier test id `screen-detail-change-playlist` no longer exists.
