import type { PermissionKey } from '@tinnox/contracts';
import type { KeyUse } from '@tinnox/domain';
import type { ReactNode } from 'react';
import { guidanceText, type Guided, type GuidedByLicence } from '../../lib/guidance.ts';
import { useCan, useReadOnlyOrganisation } from '../../session/AuthenticatedSession.tsx';

export interface GuidanceProps {
  /** The entry of a table in `lib/guidance.ts`. */
  readonly text: Guided | GuidedByLicence;
  /** The key that decides who may take the step: the reader without it gets no action. */
  readonly permission: PermissionKey;
  /**
   * What the step does with the key, for the read-only rule (useCan): an add or a change unless
   * it says otherwise; `'look'` for a step that only opens a page, which a read-only organisation
   * may still do.
   */
  readonly use?: KeyUse;
  /**
   * Shown after the fact in place of `text.action` to a reader who has the key: a link or button
   * where the table's sentence would only describe one, or a further `<Guidance>` whose words
   * depend on another key (the licence banner: whom to ask, by member.manage, after a line read
   * by content.write). The reader without the key still gets `text.otherwise`.
   */
  readonly action?: ReactNode;
}

/**
 * The words of a `Guided` for the signed-in role (SCR-18 to SCR-20, adoption plan step 44a): the
 * fact for everyone, the action only for a role holding `permission`, and for the others who can
 * (`otherwise`); or, while the organisation is read-only, its `whileReadOnly`. It renders text
 * only, so it sits wherever the sentence did. Where the page already holds the answer (a
 * `readOnly` flag, a prop), call `guidanceText` instead.
 */
export function Guidance({ text, permission, use, action }: GuidanceProps) {
  const mayAct = useCan(permission, use);
  const readOnlyOrganisation = useReadOnlyOrganisation();
  if (mayAct && action !== undefined) {
    return (
      <>
        {text.fact !== '' && `${text.fact} `}
        {action}
      </>
    );
  }
  return guidanceText(text, mayAct, readOnlyOrganisation);
}
