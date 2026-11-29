import type { DisplayDto, SiteDto } from '@tinnox/contracts';
import type { SaveFailure } from '../../../lib/writeFailure.ts';

export interface ScreenDetailData {
  readonly display: DisplayDto;
  /** Null when the screen's site is not among the organisation's sites. */
  readonly site: SiteDto | null;
}

/** Where a revocation was started; its outcome is shown there. */
export type RevokeOrigin = 'summary' | 'pairing';

export interface RevokeState {
  readonly origin: RevokeOrigin;
  /** The confirmation dialog is open. */
  readonly confirming: boolean;
  readonly busy: boolean;
  /** Why the last revocation did not go through: refused, or unconfirmed (SCR-11). */
  readonly failure: SaveFailure | null;
  /** What the API answered, in words, once the revocation is done. */
  readonly result: string | null;
}
