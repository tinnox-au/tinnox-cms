import type { DisplayDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { useScreenDrafts, type ScreenDrafts } from './useScreenDrafts.ts';

/**
 * The page's part for the test of one form of the screen page: it keeps the drafts and their
 * saves, as ScreenDetail does (`useScreenDrafts`), and hands them to the form under test.
 * Needs a session, the toasts and a push context around it.
 */
export function WithScreenDrafts({
  display,
  readOnly,
  onChanged = () => undefined,
  onReread = () => undefined,
  children,
}: {
  /** What the drafts start from and are saved against. */
  readonly display: DisplayDto;
  /** The role may change none of the forms. */
  readonly readOnly: boolean;
  readonly onChanged?: (display: DisplayDto) => void;
  /** Reads the screen again, as the page does after a lost answer or to load the current version. */
  readonly onReread?: () => void;
  readonly children: (drafts: ScreenDrafts) => ReactNode;
}) {
  const drafts = useScreenDrafts({
    display,
    status: null,
    onChanged,
    onTagsStale: () => undefined,
    onPaired: () => undefined,
    onReread,
    readOnly: {
      details: readOnly,
      canvas: readOnly,
      pairing: readOnly,
      tags: readOnly,
      workingHours: readOnly,
      alerts: readOnly,
      mute: readOnly,
      volume: readOnly,
    },
  });
  return <>{children(drafts)}</>;
}
