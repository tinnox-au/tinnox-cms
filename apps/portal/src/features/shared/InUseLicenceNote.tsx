import { inUseLicenceNote } from '../../lib/licence.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';

/**
 * Under an in-use refusal (409 `media_in_use`, `playlist_in_use`, `app_in_use`,
 * `schedule_in_use` or `layout_in_use`) while the organisation is in try-out or locked: the
 * refusal says to take the item out of use first, and that is a change, which read-only refuses
 * too, so this says what a read-only organisation can delete and what a licence brings back
 * (docs/licence-phase-1-build-spec.md section 7; Michael's decision of 2026-12-17). Nothing while
 * the organisation is active.
 *
 * Placed inside the refusal's own alert, and only under an in-use refusal: the place that shows
 * the refusal decides that (its code, or `isInUseRefusal` of lib/licence.ts). It is given nothing
 * of the error and shows a fixed sentence, so no failure crosses into it. The one place before a
 * refusal is the playlist delete window, which knows that the playlist is in use (Michael,
 * 2026-12-24).
 */
export function InUseLicenceNote() {
  const { licence } = useSession();
  const text = inUseLicenceNote(licence.state, licence.trial);
  if (text === null) return null;
  return <p data-testid="in-use-licence-note">{text}</p>;
}
