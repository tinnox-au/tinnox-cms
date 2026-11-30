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
  unsaved:
    'This page has unsaved changes. Reloading loses them, so the browser asks first; save them before you reload if you want to keep them.',
} as const;

export interface NewBuildNoticeProps {
  /** Where the running build and the served one come from. Default: the page and the server. */
  readonly source?: BuildSource;
  /** Reloads the page. Default: the browser's reload, which a page with a draft answers with the browser's own question (DraftLeaveGuard). */
  readonly onReload?: () => void;
}

/**
 * The notice that the server serves a newer portal than this tab runs (EAX-10, step 44a): the
 * adoption of a release that changes what the API sends, which a tab opened before it cannot
 * read. It never reloads by itself. Pressing "Reload page" reloads; with a draft open the
 * browser's prompt from `DraftLeaveGuard` still asks first, and the notice says so before the
 * press.
 */
export function NewBuildNotice({ source, onReload }: NewBuildNoticeProps) {
  // Read once: the source of the running page does not change under it.
  const [own] = useState<BuildSource>(() => source ?? pageBuildSource());
  const newer = useNewerBuild(own);
  const unsaved = useHasUnsavedWork();
  if (!newer) return null;
  return (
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
  );
}
