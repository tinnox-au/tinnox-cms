import type { ReactNode } from 'react';
import { useSession } from '../session/SessionContext.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { PageHeader, PageMain, usePageFrame, type PageBackLink } from './PageHeader.tsx';
import { PushButton } from './PushButton.tsx';

export interface PageProps {
  /** The page's one `h1`, shown in the header. Also the document title unless overridden. */
  readonly title: string;
  /** The page part of the document title when it should differ from the `h1`. */
  readonly documentTitle?: string;
  /** An optional short line under the title, in secondary text. */
  readonly subtitle?: ReactNode;
  /** A sub-page's way back, above the title: `{ to: '/settings', label: 'Settings' }`. */
  readonly back?: PageBackLink;
  /**
   * Page-level actions in the header, before the global controls. Most list pages leave this
   * empty: their create button sits at the end of the filter row.
   */
  readonly actions?: ReactNode;
  /** The page content, inside the `main` landmark. */
  readonly children: ReactNode;
}

/**
 * The standard page frame (design-system.md, section 4): a sticky frosted header with the
 * large `h1` (and an optional subtitle) on the left, the page's own actions, and the global
 * controls on the right in this order: organisation capsule, account button, "Push to
 * screens". The content column scrolls under it.
 *
 * Every list and overview page renders exactly one `Page`. It must be below `AppShell`.
 * The organisation capsule shows from 1440 px up and under 760 px; the account menu's heading carries the name
 * at every width.
 */
export function Page({ title, documentTitle, subtitle, back, actions, children }: PageProps) {
  const session = useSession();
  usePageFrame(documentTitle ?? title);
  return (
    <>
      <PageHeader
        title={title}
        subtitle={subtitle}
        back={back}
        actions={actions}
        organisation={session.organization.name}
        global={
          <>
            <AccountMenu />
            <PushButton />
          </>
        }
      />
      <PageMain>{children}</PageMain>
    </>
  );
}
