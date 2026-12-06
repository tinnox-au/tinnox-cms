/**
 * The update result a Linux player reports in its heartbeat version (design 14.4), read for the
 * rollback alert. The page builds the string in deviceVersion
 * (apps/player-web/src/platform/device-platform.ts):
 * `player-device/<version> r<running> <letter><sequence>`.
 */

/** The result letters of the page: f failed, d demoted, x rejected, i cut off, e environment. */
export type UpdateResultCode = 'f' | 'd' | 'x' | 'i' | 'e';

export interface UpdateResult {
  readonly running: number;
  readonly code: UpdateResultCode;
  readonly sequence: number;
}

/** The results that say a release did not run on the display; `i` and `e` do not (14.4). */
export type AlertCode = 'f' | 'd' | 'x';
export const isAlertCode = (code: UpdateResultCode): code is AlertCode =>
  code === 'f' || code === 'd' || code === 'x';

// Sequences have 1 to 15 digits and no leading zero, so each is a safe integer.
const VERSION = /^player-device\/[0-9A-Za-z.+-]+ r([1-9][0-9]{0,14}) ([fdxie])([1-9][0-9]{0,14})$/;

/** The result in a version string, or null for any other string (nothing is raised for it). */
export function parseUpdateResult(version: string | null): UpdateResult | null {
  const match = version === null ? null : VERSION.exec(version);
  if (match === null) return null;
  return {
    running: Number(match[1]),
    code: match[2] as UpdateResultCode,
    sequence: Number(match[3]),
  };
}
