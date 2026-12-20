import { LICENCE_STATES, PERMISSION_KEYS, ROLES, type PermissionKey } from '@tinnox/contracts';
import { KEY_LICENCE, permissionsOf } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { canUse } from './AuthenticatedSession.tsx';
import {
  ACTIVE_LICENCE,
  LOCKED_LICENCE,
  sessionFor,
  TRYOUT_LICENCE,
} from './session.test-support.tsx';

/**
 * The one rule that hides a control (useCan, licence spec 7): the role's keys, then the read-only
 * rule of KEY_LICENCE, which apps/api/src/auth/licence-keys.test.ts holds to ROUTE_PERMISSIONS.
 */

const READ_ONLY = { tryout: TRYOUT_LICENCE, locked: LOCKED_LICENCE } as const;

/** The keys whose every write the API refuses while the organisation is not active. */
const CHANGES_ONLY: readonly PermissionKey[] = [
  'content.write',
  'screen.assign',
  'push.publish',
  'screen.details',
  'screen.hours',
  'screen.alerts',
  'map.publish',
];
/** One key, an add and a removal: hidden as an add, kept as a removal. */
const MIXED: readonly PermissionKey[] = [
  'screen.setup',
  'screen.pair',
  'member.manage',
  'alerts.manage',
  'map.write',
  'map.link',
];
/** Removals and emergency messages: never refused for a licence. */
const ALWAYS: readonly PermissionKey[] = ['content.delete', 'media.delete', 'emergency.trigger'];
/** Reads. */
const READS: readonly PermissionKey[] = [
  'org.read',
  'activity.read',
  'audit.read',
  'member.read',
  'report.read',
];

describe('canUse: the licence-aware rule of useCan (licence spec 6.1 and 7)', () => {
  it('sorts every key into one of the four, as KEY_LICENCE does', () => {
    expect([...CHANGES_ONLY, ...MIXED, ...ALWAYS, ...READS].sort()).toEqual(
      [...PERMISSION_KEYS].sort(),
    );
    for (const key of CHANGES_ONLY) expect(KEY_LICENCE[key], key).toBe('active');
    for (const key of MIXED) expect(KEY_LICENCE[key], key).toBe('mixed');
    for (const key of ALWAYS) expect(KEY_LICENCE[key], key).toBe('always');
    for (const key of READS) expect(KEY_LICENCE[key], key).toBe('none');
  });

  it('while active, follows the role alone, for every key and every use', () => {
    for (const role of ROLES) {
      const session = sessionFor(role, { licence: ACTIVE_LICENCE });
      for (const key of PERMISSION_KEYS) {
        const held = permissionsOf(role).includes(key);
        for (const use of ['change', 'remove', 'look'] as const) {
          expect(canUse(session, key, use), `${role} ${key} ${use}`).toBe(held);
        }
      }
    }
  });

  for (const [state, licence] of Object.entries(READ_ONLY)) {
    it(`in ${state}, hides every add and change and keeps removals, reads and pages`, () => {
      // The Owner holds every key: what is left is the licence's doing.
      const owner = sessionFor('owner', { licence });
      for (const key of CHANGES_ONLY) {
        expect(canUse(owner, key), key).toBe(false);
        expect(canUse(owner, key, 'remove'), key).toBe(false);
        expect(canUse(owner, key, 'look'), key).toBe(true);
      }
      for (const key of MIXED) {
        expect(canUse(owner, key), key).toBe(false);
        expect(canUse(owner, key, 'remove'), key).toBe(true);
        expect(canUse(owner, key, 'look'), key).toBe(true);
      }
      for (const key of [...ALWAYS, ...READS]) {
        for (const use of ['change', 'remove', 'look'] as const) {
          expect(canUse(owner, key, use), `${key} ${use}`).toBe(true);
        }
      }
    });

    it(`in ${state}, never gives a role a key it does not hold`, () => {
      for (const role of ROLES) {
        const session = sessionFor(role, { licence });
        for (const key of PERMISSION_KEYS) {
          if (permissionsOf(role).includes(key)) continue;
          for (const use of ['change', 'remove', 'look'] as const) {
            expect(canUse(session, key, use), `${role} ${key} ${use}`).toBe(false);
          }
        }
      }
    });
  }

  it('hides upload, pairing, publish and push while not active, for an Editor too', () => {
    for (const licence of Object.values(READ_ONLY)) {
      const editor = sessionFor('editor', { licence });
      expect(canUse(editor, 'content.write')).toBe(false); // upload
      expect(canUse(editor, 'screen.pair')).toBe(false); // pairing
      expect(canUse(editor, 'push.publish')).toBe(false); // publish and push
      // A player can still be revoked, and a screen deleted.
      expect(canUse(editor, 'screen.pair', 'remove')).toBe(true);
      expect(canUse(editor, 'screen.setup', 'remove')).toBe(true);
    }
    const viewer = sessionFor('viewer', { licence: TRYOUT_LICENCE });
    expect(LICENCE_STATES).toContain(viewer.licence.state);
    expect(canUse(viewer, 'screen.pair', 'remove')).toBe(false);
  });
});
