import { useEffect, type ReactNode } from 'react';
import { BackLink, ErrorNotice, IconButton, Truncate, VisuallyHidden } from '../ui/index.ts';
import { cx } from '../ui/cx.ts';
import { MenuIcon } from '../ui/icons.ts';
import { LicenceBanner } from './LicenceBanner.tsx';
import { publishHeight } from './publishHeight.ts';
import { useShell } from './ShellContext.ts';
import { useDocumentTitle } from './useDocumentTitle.ts';

/** Where an editor page's back link leads and what it is called: "All playlists". */
export interface PageBackLink {
  readonly to: string;
  readonly label: string;
}

export interface PageHeaderProps {
  /** The page's one `h1`. */
  readonly title: string;
  /** A short line under the title, in secondary text: "10 screens, as each player last reported." */
  readonly subtitle?: ReactNode;
  /** A back link above the title: editor pages, and sub-pages such as Settings > Tags. */
  readonly back?: PageBackLink | undefined;
  /**
   * The editor frame: the title (an object's name) may shorten with an ellipsis, after two
   * lines on a phone, where a plain page's title wraps instead. Set by EditorPage only.
   */
  readonly editor?: boolean;
  /** Page-level actions, between the title and the global controls. */
  readonly actions?: ReactNode;
  /**
   * The organisation's name, shown as a quiet capsule before the global controls. Its width
   * is capped, so a long name is shortened and the title keeps the rest of the line.
   */
  readonly organisation?: string | undefined;
  /** The global controls at the far end: account menu, push button. */
  readonly global: ReactNode;
}

/** Its height differs with the width, the title and the actions: the page scrolls clear of it. */
const publishHeaderHeight = publishHeight('--tx-page-header-h');

/**
 * The sticky frosted header shared by the two page frames: the large page title (with a back
 * link above it on editor pages, an optional subtitle under it) and the controls at the end.
 * A hairline under it appears once content scrolls beneath. Pages do not render it directly:
 * use `Page` or `EditorPage`.
 */
export function PageHeader({
  title,
  subtitle,
  back,
  editor = false,
  actions,
  organisation,
  global,
}: PageHeaderProps) {
  const { drawerMode, navOpen, openNav } = useShell();
  return (
    <header
      ref={publishHeaderHeight}
      className={cx(
        'tx-page-header tx-glass',
        back !== undefined && 'tx-page-header--back',
        editor && 'tx-page-header--editor',
      )}
    >
      <div className="tx-page-header__inner">
        {drawerMode && (
          <IconButton
            icon={MenuIcon}
            label="Open navigation"
            className="tx-page-header__menu"
            aria-haspopup="dialog"
            aria-expanded={navOpen}
            onClick={openNav}
          />
        )}
        <div className="tx-page-header__heading">
          {back !== undefined && (
            <BackLink to={back.to} className="tx-page-header__back">
              {back.label}
            </BackLink>
          )}
          <Truncate as="h1" className="tx-page-header__title">
            {title}
          </Truncate>
          {subtitle !== undefined && subtitle !== null && subtitle !== false && (
            <p className="tx-page-header__subtitle">{subtitle}</p>
          )}
        </div>
        {actions !== undefined && actions !== null && actions !== false && (
          <div className="tx-page-header__actions">{actions}</div>
        )}
        {organisation !== undefined && (
          <span className="tx-org-label">
            <VisuallyHidden>Organisation: </VisuallyHidden>
            <Truncate className="tx-org-label__name">{organisation}</Truncate>
          </span>
        )}
        <div className="tx-page-header__global">{global}</div>
      </div>
    </header>
  );
}

/**
 * The scrolling content column under the header: the `main` landmark the skip link targets.
 * The licence banner opens it while the organisation is read-only or its licence ends soon; a
 * failed sign-out is reported under it, as an alert.
 */
export function PageMain({ children }: { readonly children: ReactNode }) {
  const { signOut } = useShell();
  return (
    <main id="main" className="tx-page-main" tabIndex={-1}>
      <LicenceBanner />
      {signOut.error !== null && (
        <ErrorNotice
          error={signOut.error}
          title="Sign-out did not complete"
          onDismiss={signOut.dismissError}
          className="tx-page-main__notice"
        />
      )}
      {children}
    </main>
  );
}

/** Sets the document title and tells the shell which page is showing. */
export function usePageFrame(documentTitleText: string, announce = true): void {
  const { announcePage } = useShell();
  useDocumentTitle(documentTitleText);
  useEffect(() => {
    if (announce) announcePage(documentTitleText);
  }, [announce, announcePage, documentTitleText]);
}
