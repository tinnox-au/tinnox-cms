import { describe, expect, it } from 'vitest';
import config from '../vite.config.ts';

// The portal's own page headers were proven by the browser suite alone (control matrix B9 and
// S25, tests/e2e/05-hardening.spec.ts); the player's have had a test like this one since
// stage A (apps/player-web/src/build-checks.test.ts). These are the headers `vite dev` and
// `vite preview` send, which a production reverse proxy must send too.
describe('[B9.2][S25.2] portal build checks', () => {
  it('serves anti-framing and no-sniff headers in dev and preview', () => {
    const expected = {
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    };
    expect(config.server?.headers).toMatchObject(expected);
    expect(config.preview?.headers).toMatchObject(expected);
  });
});
