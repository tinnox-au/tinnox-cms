/**
 * The guard on TINNOX's contact line (item 44; decision 23, point 1): the placeholder never ships.
 * Outside production nothing else stops it (the reviewed-host refusal is production's only,
 * apps/api/src/config.ts), so this test refuses it on every run.
 */
import { describe, expect, it } from 'vitest';
import { LICENCE_CONTACT_LINE } from './licence.ts';

describe('LICENCE_CONTACT_LINE', () => {
  it('is not the placeholder', () => {
    expect(LICENCE_CONTACT_LINE).not.toContain('[');
    expect(LICENCE_CONTACT_LINE).not.toContain('item 44');
    expect(LICENCE_CONTACT_LINE).not.toContain('not yet decided');
  });
});
