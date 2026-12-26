import type { ReactNode } from 'react';
import { READ_ONLY_ORGANISATION_NOTE } from '../../lib/licence.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Banner } from '../../ui/index.ts';

export interface ReadOnlyNoteProps {
  /**
   * One line for an active organisation: what the person can do here and who makes changes. Never
   * an instruction to act.
   */
  readonly children: ReactNode;
}

/**
 * The one line at the top of an editor, or of a section of the screen page, that opens read-only
 * (docs/portal-v2/stage-c.md, section 7.3). In an active organisation the signed-in role is the
 * reason, and the line is `children`. In try-out or locked the licence is, for every role, so one
 * sentence takes its place; the licence banner says why. Import it by this file's path, not
 * through `index.ts`.
 */
export function ReadOnlyNote({ children }: ReadOnlyNoteProps) {
  const { licence } = useSession();
  return (
    <Banner tone="info">
      {licence.state === 'active' ? children : READ_ONLY_ORGANISATION_NOTE}
    </Banner>
  );
}
