import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { draftsOf, InsideEditorPage } from '../hooks/useDraftSave.ts';
import { DraftLeaveGuard } from './DraftLeaveGuard.tsx';
import type { EditorPageProps } from './EditorPage.tsx';

/**
 * `EditorPage` without the shell, for the component test of one editor: the real frame needs
 * `AppShell` around it. It shows what the editor hands the frame (the back link, the title, the
 * status and the actions, the last two under test ids) and keeps what the real frame does with
 * `drafts`: the leave protection, and the refusal of a `useDraftSave` below it. A test mocks
 * shell/EditorPage.tsx with it, so "leaving asks first" and "leaves without asking" are still
 * decided by the editor's own drafts.
 */
export function EditorPageFrame({
  title,
  back,
  status,
  actions,
  drafts,
  children,
}: EditorPageProps) {
  const guarded = draftsOf(drafts);
  return (
    <>
      <Link to={back.to}>{back.label}</Link>
      <h1>{title}</h1>
      {status !== undefined && <div data-testid="editor-page-status">{status as ReactNode}</div>}
      {actions !== undefined && <div data-testid="editor-page-actions">{actions as ReactNode}</div>}
      <InsideEditorPage value>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
      </InsideEditorPage>
      {guarded.length > 0 && <DraftLeaveGuard drafts={guarded} />}
    </>
  );
}
