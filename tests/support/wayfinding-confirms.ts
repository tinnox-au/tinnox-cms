/**
 * What a test's publish confirms (DEC-63): the lists the portal sends, worked out with the same
 * function as the server's from the two documents and nothing closed.
 */
import type { WayfindingPublishConfirms } from '@tinnox/contracts';
import {
  checkWayfindingMapV2,
  deriveWayfindingPublicMap,
  wayfindingPublishReview,
  wayfindingReviewRefs,
} from '@tinnox/domain';

function publicPart(document: unknown) {
  const whole = checkWayfindingMapV2(document);
  if (!whole.ok) throw new Error(`not a checked map: ${JSON.stringify(whole.faults)}`);
  const shown = checkWayfindingMapV2(deriveWayfindingPublicMap(whole.checked));
  if (!shown.ok) throw new Error(`not a checked public part: ${JSON.stringify(shown.faults)}`);
  return shown.checked;
}

/** `before` null: a first publish. Otherwise what visitors see, and which publish of it. */
export function wayfindingConfirms(
  document: unknown,
  before: {
    readonly document: unknown;
    readonly compared: WayfindingPublishConfirms['compared'];
  } | null = null,
): WayfindingPublishConfirms {
  const next = publicPart(document);
  const review = wayfindingPublishReview(
    next,
    before === null ? null : publicPart(before.document),
    [],
    0,
  );
  return { compared: before?.compared ?? null, ...wayfindingReviewRefs(next, review) };
}
