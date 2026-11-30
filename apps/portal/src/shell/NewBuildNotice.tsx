import { useState } from 'react';
import { pageBuildSource, useNewerBuild, type BuildSource } from '../hooks/useNewerBuild.ts';
import { Banner, Button } from '../ui/index.ts';
import { RefreshCw } from '../ui/icons.ts';
import { useHasUnsavedWork } from './UnsavedWork.ts';

/**
 * What the notice says, as `{ fact, action }` (SCR-18): the fact, and the one step to take. The
 * reload needs no role, so every reader gets the action. `unsaved` is added while a page holds a
 * draft, because a reload would lose it.
 */
export const NEW_BUILD_WORDS = {
  fact: 'A newer version of the portal is available.',
  action: 'Reload this page to use it. Until you do, some saves and pages may be refused.',
  // A save from this tab can be the one the newer version refuses (FE-2 of the group E review),
  // so the words do not send the person into saving again and again.
  unsaved:
    'This page has unsaved changes. Reloading loses them, so the browser asks first. Save them before you reload; if the save is refused, note what you changed, then reload and make the changes again.',
} as const;

export interface NewBuildNoticeProps {
  /** Where the running build and the served one come from. Default: the page and the server. */
  readonly source?: BuildSource;
  /** Reloads the page. Default: the browser's reload, which a page with a draft answers with the browser's own question (DraftLeaveGuard). */
  readonly onReload?: () => void;
}

/** The custom property that carries the strip's height to the column (shell.css, `.tx-new-build`). */
const NOTICE_HEIGHT = '--tx-notice-h';

/**
 * Publishes the strip's height on the column it sits in, so the sticky page header below it can
 * start under it, and removes it when the strip goes. A ref callback: React runs the returned
 * function when the strip unmounts.
 */
function publishHeight(strip: HTMLDivElement): () => void {
  const column = strip.parentElement;
  if (column === null) return () => undefined;
  const write = (): void => {
    column.style.setProperty(NOTICE_HEIGHT, `${String(strip.getBoundingClientRect().height)}px`);
  };
  write();
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(write) : null;
  observer?.observe(strip);
  return () => {
    observer?.disconnect();
    column.style.removeProperty(NOTICE_HEIGHT);
  };
}

/**
 * The notice that the server serves a newer portal than this tab runs (EAX-10, step 44a): the
 * adoption of a release that changes what the API sends, which a tab opened before it cannot
 * read. It never reloads by itself. Pressing "Reload page" reloads; with a draft open the
 * browser's prompt from `DraftLeaveGuard` still asks first, and the notice says so before the
 * press. It is a sticky strip above the page header (FE-3 of the group E review), so a reader
 * scrolled down a long editor still sees it; it sits in the column's flow, so the page below it
 * moves down once by its height when it appears.
 */
export function NewBuildNotice({ source, onReload }: NewBuildNoticeProps) {
  // Read once: the source of the running page does not change under it.
  const [own] = useState<BuildSource>(() => source ?? pageBuildSource());
  const newer = useNewerBuild(own);
  const unsaved = useHasUnsavedWork();
  if (!newer) return null;
  return (
    <div className="tx-new-build" ref={publishHeight}>
      <Banner
        tone="info"
        live="polite"
        title={NEW_BUILD_WORDS.fact}
        actions={
          <Button
            size="sm"
            icon={RefreshCw}
            onClick={
              onReload ??
              (() => {
                window.location.reload();
              })
            }
          >
            Reload page
          </Button>
        }
      >
        <p>{NEW_BUILD_WORDS.action}</p>
        {unsaved && <p>{NEW_BUILD_WORDS.unsaved}</p>}
      </Banner>
    </div>
  );
}
