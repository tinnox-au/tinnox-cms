// The web window's interface (CMS-18 section 3.2): its table, its bodies and its constants.
import { describe, expect, it } from 'vitest';
import { LOCAL_PATH_PREFIX } from './loopback.ts';
import {
  SOUND_IMAGE_FEATURE,
  TOUCH_IMAGE_FEATURE,
  WEB_IMAGE_FEATURES,
  WEB_PREPARE_LEASE_MS,
  WEB_PRELOAD_MS,
  WEB_READY_LIMIT_MS,
  WEB_ROUTE_ERRORS,
  WEB_ROUTES,
  WEB_SHOW_LEASE_MS,
  WEB_SHOW_RENEW_MS,
  WEB_WINDOW_STATES,
  WebPrepareRequestSchema,
  WebShowRequestSchema,
  WebStatusResponseSchema,
} from './web-routes.ts';

const valid = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('WEB_ROUTES', () => {
  it('has the four routes of section 3.2, under /local/web/', () => {
    expect(Object.values(WEB_ROUTES).map((route) => `${route.method} ${route.path}`)).toEqual([
      'GET /local/web/status',
      'POST /local/web/prepare',
      'POST /local/web/show',
      'POST /local/web/hide',
    ]);
    for (const route of Object.values(WEB_ROUTES))
      expect(route.path.startsWith(LOCAL_PATH_PREFIX)).toBe(true);
  });

  it('names the five states, the features and the refusals', () => {
    expect(WEB_WINDOW_STATES).toEqual(['none', 'preparing', 'ready', 'showing', 'failed']);
    expect(WEB_IMAGE_FEATURES).toEqual(['web-window-1', 'web-frame-1']);
    expect(TOUCH_IMAGE_FEATURE).toBe('touch-1');
    expect(SOUND_IMAGE_FEATURE).toBe('sound-1');
    expect(WEB_ROUTE_ERRORS.every((code) => /^[a-z_]{1,64}$/.test(code))).toBe(true);
  });

  it('keeps the lease lengths of section 8', () => {
    expect(WEB_PREPARE_LEASE_MS).toBe(25_000);
    expect(WEB_SHOW_LEASE_MS).toBe(5_000);
    expect(WEB_SHOW_RENEW_MS).toBe(2_000);
    // Two renewals fit in a lease, so one late renewal does not end the page.
    expect(WEB_SHOW_RENEW_MS * 2).toBeLessThan(WEB_SHOW_LEASE_MS);
    expect(WEB_PRELOAD_MS).toBe(10_000);
    expect(WEB_READY_LIMIT_MS).toBe(15_000);
    // A preparation lasts past the preload and the ready limit of its turn.
    expect(WEB_PREPARE_LEASE_MS).toBeGreaterThanOrEqual(WEB_PRELOAD_MS + WEB_READY_LIMIT_MS);
  });
});

describe('the bodies', () => {
  const features = {
    'web-window-1': true,
    'web-frame-1': false,
    'touch-1': false,
    'sound-1': false,
  };

  it('status gives a ticket exactly when there is a window', () => {
    expect(valid(WebStatusResponseSchema, { state: 'none', ticket: null, features })).toBe(true);
    expect(valid(WebStatusResponseSchema, { state: 'showing', ticket: 3, features })).toBe(true);
    expect(valid(WebStatusResponseSchema, { state: 'none', ticket: 3, features })).toBe(false);
    expect(valid(WebStatusResponseSchema, { state: 'ready', ticket: null, features })).toBe(false);
    expect(valid(WebStatusResponseSchema, { state: 'loading', ticket: 1, features })).toBe(false);
    expect(
      valid(WebStatusResponseSchema, {
        state: 'none',
        ticket: null,
        features: { 'web-window-1': true, 'touch-1': false },
      }),
    ).toBe(false);
    // A supervisor of an older release says nothing of touch or sound: its web features still count.
    expect(
      valid(WebStatusResponseSchema, {
        state: 'none',
        ticket: null,
        features: { 'web-window-1': true, 'web-frame-1': false },
      }),
    ).toBe(true);
    // No address in any answer.
    expect(
      valid(WebStatusResponseSchema, {
        state: 'ready',
        ticket: 1,
        features,
        url: 'https://example.com/',
      }),
    ).toBe(false);
  });

  it('prepare takes a canonical public address and a width, nothing else', () => {
    const body = { url: 'https://dashboard.example.com/', pageWidthPx: 1920 };
    expect(valid(WebPrepareRequestSchema, body)).toBe(true);
    expect(valid(WebPrepareRequestSchema, { ...body, url: 'https://dashboard.example.com' })).toBe(
      false,
    );
    expect(valid(WebPrepareRequestSchema, { ...body, url: 'http://127.0.0.1:7421/' })).toBe(false);
    expect(valid(WebPrepareRequestSchema, { ...body, url: 'https://localhost/' })).toBe(false);
    expect(valid(WebPrepareRequestSchema, { ...body, pageWidthPx: 100 })).toBe(false);
    expect(valid(WebPrepareRequestSchema, { ...body, ticket: 1 })).toBe(false);
  });

  it('show names a ticket, a positive whole number', () => {
    expect(valid(WebShowRequestSchema, { ticket: 1 })).toBe(true);
    for (const ticket of [0, -1, 1.5, '1', null])
      expect(valid(WebShowRequestSchema, { ticket })).toBe(false);
  });
});
