/// <reference types="node" />
/**
 * Contract tests for wayfinding maps in the CMS (docs/wayfinding-plan.md sections 6.1 to 6.3).
 *
 * The CHECKs of migration 0027 (db/migrations/0027_wayfinding_maps.sql) hold the same values,
 * and packages/db/test/migration-0027.integration.test.ts restates them: packages/db takes only
 * types from this package (D19), so each side is pinned where it is written. A change here is a
 * change to that migration's rules, by a new migration.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE,
  WAYFINDING_CLOSURE_MAX_REFS,
  WAYFINDING_CLOSURE_REASONS,
  WAYFINDING_LINK_LABEL_MAX_LENGTH,
  WAYFINDING_LINK_TOKEN_BYTES,
  WAYFINDING_LINK_TOKEN_PATTERN,
  WAYFINDING_MAP_NAME_MAX_LENGTH,
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  WAYFINDING_PUBLISH_CONFIRMATIONS,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_VERSION_MAX_WARNING_CODES,
  WAYFINDING_WARNING_CODE_PATTERN,
  WayfindingClosureReasonSchema,
  WayfindingLinkTokenSchema,
  WayfindingPublishConfirmationSchema,
  WayfindingRefSchema,
} from './index.ts';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('what the database holds too (migration 0027)', () => {
  it('pins the text limits', () => {
    expect(WAYFINDING_MAP_NAME_MAX_LENGTH).toBe(120);
    expect(WAYFINDING_MAP_NAME_MAX_LENGTH).toBe(ABSOLUTE.maxNameLength);
    expect(WAYFINDING_PUBLIC_TITLE_MAX_LENGTH).toBe(80);
    expect(WAYFINDING_LINK_LABEL_MAX_LENGTH).toBe(120);
  });

  it('pins the closed lists', () => {
    expect(WAYFINDING_PUBLISH_CONFIRMATIONS).toEqual(['public_and_safe_1']);
    expect(WAYFINDING_CLOSURE_REASONS).toEqual([
      'works',
      'cleaning',
      'event',
      'hazard',
      'lift_out_of_service',
    ]);
    for (const confirmation of WAYFINDING_PUBLISH_CONFIRMATIONS) {
      expect(ok(WayfindingPublishConfirmationSchema, confirmation)).toBe(true);
    }
    for (const reason of WAYFINDING_CLOSURE_REASONS) {
      expect(ok(WayfindingClosureReasonSchema, reason)).toBe(true);
    }
    expect(ok(WayfindingPublishConfirmationSchema, 'public_and_safe_2')).toBe(false);
    expect(ok(WayfindingClosureReasonSchema, 'Works')).toBe(false);
    expect(ok(WayfindingClosureReasonSchema, 'other')).toBe(false);
  });

  it('pins the counts and the document size', () => {
    expect(WAYFINDING_CLOSURE_MAX_REFS).toBe(200);
    expect(WAYFINDING_VERSION_MAX_WARNING_CODES).toBe(100);
    expect(WAYFINDING_V2_LIMITS.maxDocumentBytes).toBe(8_388_608);
    expect(WAYFINDING_V2_LIMITS.maxRefLength).toBe(64);
  });

  it('pins the patterns', () => {
    expect(WAYFINDING_LINK_TOKEN_PATTERN.source).toBe('^[A-Za-z0-9_-]{43}$');
    expect(WAYFINDING_LINK_TOKEN_PATTERN.flags).toBe('');
    expect(WAYFINDING_WARNING_CODE_PATTERN.source).toBe('^[a-z][a-z0-9_]{0,63}$');
    expect(WAYFINDING_WARNING_CODE_PATTERN.flags).toBe('');
    // A reference, as a link's starting place and a closure's lists hold it: the database
    // writes the same pattern out (wayfinding_link_start_ref_shape and the two closure CHECKs).
    expect(ok(WayfindingRefSchema, 'a'.repeat(64))).toBe(true);
    expect(ok(WayfindingRefSchema, 'a'.repeat(65))).toBe(false);
    expect(ok(WayfindingRefSchema, 'G.12_east-wing')).toBe(true);
    for (const bad of ['', '.a', '-a', '_a', 'a,b', 'a b', 'a/b', 'é']) {
      expect(ok(WayfindingRefSchema, bad), bad).toBe(false);
    }
  });
});

describe('a link token', () => {
  it('is what 32 random bytes are as base64url', () => {
    expect(WAYFINDING_LINK_TOKEN_BYTES).toBe(32);
    for (let n = 0; n < 200; n += 1) {
      const token = randomBytes(WAYFINDING_LINK_TOKEN_BYTES).toString('base64url');
      expect(token).toHaveLength(43);
      expect(ok(WayfindingLinkTokenSchema, token)).toBe(true);
    }
    // Every byte value, so both of base64url's own characters appear.
    expect(ok(WayfindingLinkTokenSchema, Buffer.alloc(32, 0xff).toString('base64url'))).toBe(true);
    expect(ok(WayfindingLinkTokenSchema, Buffer.alloc(32, 0xfb).toString('base64url'))).toBe(true);
  });

  it('is never shorter, longer, padded or in the other base64 alphabet', () => {
    const token = 'A'.repeat(43);
    expect(ok(WayfindingLinkTokenSchema, token)).toBe(true);
    for (const bad of [
      token.slice(1),
      `${token}A`,
      `${token}=`,
      `${token.slice(1)}+`,
      `${token.slice(1)}/`,
      `${token.slice(1)}\\`,
      `${token.slice(1)} `,
      `${token}\n`,
      `${token.slice(1)}\n`,
      '',
    ]) {
      expect(ok(WayfindingLinkTokenSchema, bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('a warning code', () => {
  it('is a lower-case identifier of at most 64 characters', () => {
    for (const good of [
      'a',
      'network_in_pieces',
      'more_warnings_not_listed',
      `a${'9'.repeat(63)}`,
    ]) {
      expect(good).toMatch(WAYFINDING_WARNING_CODE_PATTERN);
    }
    for (const bad of ['', '_a', '9a', 'A', 'a-b', 'a,b', 'a b', `a${'9'.repeat(64)}`, 'a\n']) {
      expect(bad, JSON.stringify(bad)).not.toMatch(WAYFINDING_WARNING_CODE_PATTERN);
    }
  });
});
