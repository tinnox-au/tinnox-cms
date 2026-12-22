// Web pages (CMS-18; docs/portal-v2/stage-c-web-pages.md sections 2 and 4): the address rules of
// section 2.2 over the table in web-address-table.test-support.ts, the settings and request
// shapes, and the audit details that never carry the address.
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  APP_TYPES,
  AUDIT_CATEGORIES,
  assertWebAddressRules,
  checkWebAddress,
  LIBRARY_APP_TYPES,
  ORG_FEATURES,
  SessionFeaturesSchema,
  StoredWebAddressSchema,
  WEB_ADDRESS_MAX_LENGTH,
  WEB_ADDRESS_PROBLEM_MESSAGES,
  WEB_ADDRESS_PROBLEMS,
  WEB_APP_TYPE,
  WEB_PAGE_FIELDS,
  WEB_PAGE_WIDTH_PX,
  webAddressInputSchema,
  WebPageDtoSchema,
  WebPageSettingsSchema,
  webPageCreateSchema,
  webPagePatchSchema,
  AUDIT_ACTIONS,
  type WebAddressRules,
  type WebAppAuditDetails,
  type AuditEventShapes,
} from './index.ts';
import { ADDRESS_ROWS, E2E_RULES, TABLE_RULES } from './web-address-table.test-support.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RULES: WebAddressRules = { ownDomains: ['tinnox-one.com.au'], extraAllowedSuffix: null };

describe('checkWebAddress: the table of refused and accepted addresses', () => {
  it('has at least 60 rows, and a refused row for every problem', () => {
    expect(ADDRESS_ROWS.length).toBeGreaterThanOrEqual(60);
    const seen = new Set(
      ADDRESS_ROWS.flatMap((row) => (row.expected.ok ? [] : [row.expected.problem])),
    );
    expect([...seen].sort()).toEqual([...WEB_ADDRESS_PROBLEMS].sort());
    expect(ADDRESS_ROWS.filter((row) => row.expected.ok).length).toBeGreaterThanOrEqual(15);
  });

  it.each(ADDRESS_ROWS.map((row) => [row.note, row] as const))('%s', (_note, row) => {
    const rules = row.rules === 'e2e' ? E2E_RULES : TABLE_RULES;
    expect(checkWebAddress(row.input, rules)).toEqual(row.expected);
  });

  it('gives back an href that it accepts again unchanged', () => {
    for (const row of ADDRESS_ROWS) {
      if (!row.expected.ok) continue;
      const rules = row.rules === 'e2e' ? E2E_RULES : TABLE_RULES;
      expect(checkWebAddress(row.expected.href, rules), row.note).toEqual(row.expected);
    }
  });
});

describe('checkWebAddress: the rules a caller gives', () => {
  it('refuses rules a caller could not mean', () => {
    expect(() => assertWebAddressRules(RULES)).not.toThrow();
    expect(() =>
      assertWebAddressRules({ ownDomains: [], extraAllowedSuffix: 'pages.test' }),
    ).not.toThrow();
    for (const ownDomains of [
      ['TINNOX-one.com.au'],
      ['.tinnox-one.com.au'],
      ['com'],
      ['tinnox-one.com.au.'],
    ]) {
      expect(
        () => assertWebAddressRules({ ownDomains, extraAllowedSuffix: null }),
        ownDomains[0],
      ).toThrow();
    }
    // The extra suffix can only open the reserved .test domain, never localhost or a public name.
    for (const extraAllowedSuffix of [
      'localhost',
      'local',
      'example.com',
      'test.example.com',
      '.test',
      '',
    ]) {
      expect(
        () => assertWebAddressRules({ ownDomains: [], extraAllowedSuffix }),
        extraAllowedSuffix,
      ).toThrow();
    }
    expect(() =>
      webAddressInputSchema({ ownDomains: [], extraAllowedSuffix: 'localhost' }),
    ).toThrow();
  });

  it('lifts only the reserved-name rule for hosts under the extra suffix', () => {
    const rules = { ownDomains: [], extraAllowedSuffix: 'pages.test' };
    expect(checkWebAddress('https://pages.test/', rules)).toEqual({
      ok: true,
      href: 'https://pages.test/',
    });
    expect(checkWebAddress('https://a.pages.test/x', rules)).toMatchObject({ ok: true });
    expect(checkWebAddress('https://other.test/', rules)).toEqual({
      ok: false,
      problem: 'reserved_name',
    });
    expect(checkWebAddress('https://xpages.test/', rules)).toEqual({
      ok: false,
      problem: 'reserved_name',
    });
    expect(checkWebAddress('https://a.pages.test:8443/', rules)).toEqual({
      ok: false,
      problem: 'port',
    });
    expect(checkWebAddress('http://a.pages.test/', rules)).toEqual({
      ok: false,
      problem: 'not_https',
    });
    expect(checkWebAddress('https://u@a.pages.test/', rules)).toEqual({
      ok: false,
      problem: 'credentials',
    });
    expect(checkWebAddress('https://pages.test/', RULES)).toEqual({
      ok: false,
      problem: 'reserved_name',
    });
  });

  it('has an operator sentence for every problem, which never echoes an address', () => {
    for (const problem of WEB_ADDRESS_PROBLEMS) {
      const message = WEB_ADDRESS_PROBLEM_MESSAGES[problem];
      expect(message).toMatch(/^[A-Z].*\.$/);
      expect(message).not.toMatch(/\{|\}/);
    }
  });
});

describe('the address in a request and as stored', () => {
  const input = webAddressInputSchema(RULES);

  it('parses an accepted address to its canonical href, and refuses with the problem’s sentence', () => {
    expect(input.parse('HTTPS://Dashboard.Example.COM:443/a?b#c')).toBe(
      'https://dashboard.example.com/a?b#c',
    );
    const refused = input.safeParse('https://app.test.tinnox-one.com.au/');
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toBe(WEB_ADDRESS_PROBLEM_MESSAGES.own_domain);
    expect(input.safeParse(42).success).toBe(false);
  });

  it('reads back only a canonical address within the read rules', () => {
    const ok = (value: unknown) => StoredWebAddressSchema.safeParse(value).success;
    expect(ok('https://dashboard.example.com/a?b#c')).toBe(true);
    expect(ok('https://pages.test/')).toBe(true);
    expect(ok('https://dashboard.example.com')).toBe(false);
    expect(ok('https://Dashboard.example.com/')).toBe(false);
    expect(ok('https://localhost/')).toBe(false);
    expect(ok('https://10.0.0.1/')).toBe(false);
    expect(ok(`https://example.com/${'a'.repeat(WEB_ADDRESS_MAX_LENGTH)}`)).toBe(false);
  });
});

describe('web page settings and shapes', () => {
  const settings = {
    url: 'https://dashboard.example.com/',
    pageWidthPx: WEB_PAGE_WIDTH_PX.default,
  };

  it('keeps the width from 320 to 3840, default 1920', () => {
    expect(WEB_PAGE_WIDTH_PX).toEqual({ min: 320, max: 3840, default: 1920 });
    expect(WebPageSettingsSchema.safeParse(settings).success).toBe(true);
    for (const pageWidthPx of [319, 3841, 1000.5]) {
      expect(WebPageSettingsSchema.safeParse({ ...settings, pageWidthPx }).success).toBe(false);
    }
    expect(WebPageSettingsSchema.safeParse({ ...settings, fallbackMediaId: U(1) }).success).toBe(
      false,
    );
  });

  it('keeps the settings flat: one string and one number (push.ts compares them with ===)', () => {
    expect(Object.values(settings).map((v) => typeof v)).toEqual(['string', 'number']);
  });

  it('takes a create body with every field, and a patch of at least one', () => {
    const create = webPageCreateSchema(RULES);
    const body = {
      name: 'Lobby board',
      url: 'https://dashboard.example.com',
      pageWidthPx: 1920,
      fallbackMediaId: null,
    };
    expect(create.parse(body)).toEqual({ ...body, url: 'https://dashboard.example.com/' });
    expect(create.safeParse({ ...body, fallbackMediaId: U(4) }).success).toBe(true);
    const { pageWidthPx: _w, ...noWidth } = body;
    expect(create.safeParse(noWidth).success).toBe(false);
    expect(create.safeParse({ ...body, url: 'https://localhost/' }).success).toBe(false);
    expect(create.safeParse({ ...body, type: 'web' }).success).toBe(false);

    const patch = webPagePatchSchema(RULES);
    expect(patch.safeParse({}).success).toBe(false);
    expect(patch.parse({ fallbackMediaId: null })).toEqual({ fallbackMediaId: null });
    expect(patch.parse({ url: 'https://EXAMPLE.com' })).toEqual({ url: 'https://example.com/' });
    expect(patch.safeParse({ url: 'https://192.168.1.10/' }).success).toBe(false);
  });

  it('returns a DTO with the stored, canonical address', () => {
    const dto = {
      id: U(1),
      name: 'Lobby board',
      description: null,
      url: 'https://dashboard.example.com/',
      pageWidthPx: 1920,
      fallbackMediaId: null,
      usageCount: 0,
      createdAt: '2026-12-13T00:00:00.000Z',
      updatedAt: '2026-12-13T00:00:00.000Z',
    };
    expect(WebPageDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      WebPageDtoSchema.safeParse({ ...dto, url: 'https://dashboard.example.com' }).success,
    ).toBe(false);
    expect(WebPageDtoSchema.safeParse({ ...dto, settings: {} }).success).toBe(false);
  });

  it('tells the portal whether web pages, wayfinding and directories are on, and nothing else', () => {
    expect(
      SessionFeaturesSchema.safeParse({ webPages: true, wayfinding: false, directory: true })
        .success,
    ).toBe(true);
    expect(SessionFeaturesSchema.safeParse({ webPages: true, wayfinding: false }).success).toBe(
      false,
    );
    expect(SessionFeaturesSchema.safeParse({}).success).toBe(false);
    expect(SessionFeaturesSchema.safeParse({ webPages: true }).success).toBe(false);
    expect(SessionFeaturesSchema.safeParse({ wayfinding: true }).success).toBe(false);
    expect(
      SessionFeaturesSchema.safeParse({
        webPages: false,
        wayfinding: false,
        directory: false,
        documents: true,
      }).success,
    ).toBe(false);
  });
});

describe('the web app type', () => {
  it('is a library type, not a built-in app', () => {
    expect(WEB_APP_TYPE).toBe('web');
    expect(LIBRARY_APP_TYPES).toEqual([...APP_TYPES, 'web', 'wayfinding']);
    expect(APP_TYPES).not.toContain('web');
  });
});

describe('the audit shapes of web pages never carry the address', () => {
  it("lists org.feature_set, the staff tool's action, under its own category (step 3)", () => {
    expect(AUDIT_ACTIONS).toContain('org.feature_set');
    expect(AUDIT_CATEGORIES).toContain('org');
    expect(ORG_FEATURES).toEqual(['web_pages', 'wayfinding']);
  });

  it('names fields, never values', () => {
    expect(WEB_PAGE_FIELDS).toEqual([
      'name',
      'description',
      'url',
      'pageWidthPx',
      'fallbackMediaId',
    ]);
    expectTypeOf<WebAppAuditDetails['app.update']['fields'][number]>().toEqualTypeOf<
      (typeof WEB_PAGE_FIELDS)[number]
    >();
    expectTypeOf<WebAppAuditDetails['app.create']>().toEqualTypeOf<{ readonly type: 'web' }>();
    expectTypeOf<WebAppAuditDetails['app.delete']>().toEqualTypeOf<{ readonly type: 'web' }>();
  });

  it('records only the feature and its value for the switch, with a provisioning run’s references', () => {
    type Detail = AuditEventShapes['org.feature_set']['detail'];
    expectTypeOf<keyof Detail>().toEqualTypeOf<
      'feature' | 'enabled' | 'requestRef' | 'executedBy' | 'approvedBy' | 'confirmedWith'
    >();
    expectTypeOf<Detail['feature']>().toEqualTypeOf<'web_pages' | 'wayfinding'>();
    expectTypeOf<Detail['enabled']>().toEqualTypeOf<boolean>();
  });
});
