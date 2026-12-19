import { PERMISSION_KEYS, type PermissionKey } from '@tinnox/contracts';
import {
  KEY_LICENCE,
  keyAllowedByLicence,
  MIXED_KEY_REMOVALS,
  type KeyLicence,
} from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { ROUTE_PERMISSIONS, type LicenceRule } from './permissions.ts';

/**
 * The portal hides what the read-only rule would refuse through KEY_LICENCE and
 * MIXED_KEY_REMOVALS (@tinnox/domain), because it cannot import this table
 * (docs/licence-phase-1-build-spec.md section 7). This test works both out again from
 * ROUTE_PERMISSIONS, so a row whose keys or licence rule change fails here until they say the
 * same: a key's class from all its rows, and, for a key that covers both an add and a removal,
 * which of its rows are the removals the portal offers while read-only (`useCan(key, 'remove')`,
 * each naming its entry).
 */

/**
 * The `route` rows decide for themselves, and each refuses while the organisation is not active
 * (spec 6.2 and 6.3): the pairing claim and upload with 409 licence_required, publish with 422
 * and push with every screen rejected, both with the issue licence_required. For the portal they
 * are refused like an `active` row. A new `route` row fails the next test until it is judged.
 */
const ROUTE_ROWS_REFUSED_WHILE_NOT_ACTIVE = [
  'POST /api/displays/:id/claim',
  'POST /api/media',
  'POST /api/playlists/:id/publish',
  'POST /api/push',
  // The wayfinding publish (CMS-116): refused while not active, by its route, with a denied row.
  'POST /api/wayfinding/maps/:id/publish',
];

function refusedWhileNotActive(rule: LicenceRule): boolean {
  return rule !== 'always';
}

/** The keys a row names: all of an `all` row, any of an `any` row (each may be the one used). */
function keysOfRow(rule: (typeof ROUTE_PERMISSIONS)[string]): readonly PermissionKey[] {
  return 'all' in rule ? rule.all : rule.any;
}

/** KEY_LICENCE as ROUTE_PERMISSIONS gives it. */
function derived(): Record<PermissionKey, KeyLicence> {
  const refused = new Map<PermissionKey, boolean[]>();
  for (const rule of Object.values(ROUTE_PERMISSIONS)) {
    if (rule.licence === undefined) continue;
    for (const key of keysOfRow(rule)) {
      refused.set(key, [...(refused.get(key) ?? []), refusedWhileNotActive(rule.licence)]);
    }
  }
  const out = {} as Record<PermissionKey, KeyLicence>;
  for (const key of PERMISSION_KEYS) {
    const rows = refused.get(key) ?? [];
    if (rows.length === 0) out[key] = 'none';
    else if (rows.every(Boolean)) out[key] = 'active';
    else if (rows.some(Boolean)) out[key] = 'mixed';
    else out[key] = 'always';
  }
  return out;
}

describe('the read-only rule by key, as the portal hides controls (licence spec 7)', () => {
  it('the `route` rows are the five that refuse while the organisation is not active', () => {
    const routeRows = Object.entries(ROUTE_PERMISSIONS)
      .filter(([, rule]) => rule.licence === 'route')
      .map(([key]) => key)
      .sort();
    expect(routeRows).toEqual([...ROUTE_ROWS_REFUSED_WHILE_NOT_ACTIVE].sort());
  });

  it('KEY_LICENCE says for every key what ROUTE_PERMISSIONS says', () => {
    expect(Object.keys(KEY_LICENCE).sort()).toEqual([...PERMISSION_KEYS].sort());
    expect({ ...KEY_LICENCE }).toEqual(derived());
  });

  it('one key covers both an add and a removal in exactly six places', () => {
    const mixed = PERMISSION_KEYS.filter((key) => KEY_LICENCE[key] === 'mixed');
    expect(mixed).toEqual([
      'screen.setup',
      'screen.pair',
      'member.manage',
      'alerts.manage',
      'map.write',
      'map.link',
    ]);
  });

  it('names, for each mixed key, exactly its rows that are never refused for a licence', () => {
    const mixed = PERMISSION_KEYS.filter((key) => KEY_LICENCE[key] === 'mixed');
    expect(Object.keys(MIXED_KEY_REMOVALS).sort()).toEqual([...mixed].sort());
    for (const key of mixed) {
      const rows = Object.entries(ROUTE_PERMISSIONS).filter(
        ([, rule]) => rule.licence !== undefined && keysOfRow(rule).includes(key),
      );
      const removals = rows
        .filter(([, rule]) => rule.licence === 'always')
        .map(([route]) => route)
        .sort();
      // Every other row of the key is `active` or `route`: refused while not active.
      expect(removals, key).toEqual([...(MIXED_KEY_REMOVALS[key] ?? [])].sort());
    }
  });

  it('allows a removal by a mixed key while read-only, and never its adds or changes', () => {
    for (const key of PERMISSION_KEYS) {
      const rule = KEY_LICENCE[key];
      for (const use of ['change', 'remove', 'look'] as const) {
        expect(keyAllowedByLicence(key, use, true), `${key} ${use} active`).toBe(true);
      }
      expect(keyAllowedByLicence(key, 'look', false), `${key} look`).toBe(true);
      expect(keyAllowedByLicence(key, 'change', false), `${key} change`).toBe(
        rule === 'none' || rule === 'always',
      );
      expect(keyAllowedByLicence(key, 'remove', false), `${key} remove`).toBe(rule !== 'active');
    }
  });
});
