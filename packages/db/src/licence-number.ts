/**
 * The number of a licence, `TNX-XXXX-XXXX` (docs/licence-phase-1-build-spec.md section 4.3). It is
 * drawn here for both writers of a licence: the staff tool (scripts/lib/licence-records.ts) and
 * the payment (licenceGrantPaid in ./sec.ts).
 */
import { randomBytes } from 'node:crypto';

/**
 * The Crockford Base32 alphabet of a licence number: the digits and the capital letters without
 * I, L, O and U, 32 characters in all.
 */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Draws one licence number. Injectable, so a test can force a collision. */
export type LicenceNumberDraw = () => string;

/**
 * A fresh licence number, `TNX-XXXX-XXXX`: eight characters from eight bytes of node:crypto's
 * random source, each byte's low five bits naming one of the 32 characters. 256 is a multiple
 * of 32, so every character is equally likely (no modulo bias). About 40 bits: enough for
 * uniqueness, which the database holds (licence_grant_number_key); the number is not a secret.
 */
export function drawLicenceNumber(random: (size: number) => Uint8Array = randomBytes): string {
  const characters = Array.from(random(8), (byte) => CROCKFORD.charAt(byte & 31)).join('');
  return `TNX-${characters.slice(0, 4)}-${characters.slice(4)}`;
}

/** How many numbers one licence draws before its writer gives up. */
export const LICENCE_NUMBER_DRAWS = 5;
