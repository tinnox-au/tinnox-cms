import { describe, expect, it } from 'vitest';
import {
  assertNoInlineScript,
  assertSelfContainedWorker,
  SECURITY_HEADERS,
} from '../build/shell-plugin.mjs';

describe('[B9.2] player build checks', () => {
  it('refuses an inline script in the built page, and accepts external ones', () => {
    expect(() => {
      assertNoInlineScript('<html><script>alert(1)</script></html>');
    }).toThrow(/inline script/);
    expect(() => {
      assertNoInlineScript('<script type="module">import "./x.js"</script>');
    }).toThrow(/inline script/);
    expect(() => {
      assertNoInlineScript(
        '<script type="module" crossorigin src="/assets/index-abc.js"></script>',
      );
    }).not.toThrow();
  });

  it('refuses a worker bundle that imports a chunk, since the worker is a classic script', () => {
    expect(() => {
      assertSelfContainedWorker({
        type: 'chunk',
        imports: ['assets/deadline-abc.js'],
        dynamicImports: [],
      });
    }).toThrow(/sw\.js must be one self-contained script, but it imports assets\/deadline-abc\.js/);
    expect(() => {
      assertSelfContainedWorker({ type: 'chunk', imports: [], dynamicImports: ['assets/x.js'] });
    }).toThrow(/self-contained/);
    expect(() => {
      assertSelfContainedWorker(undefined);
    }).toThrow(/no sw\.js chunk/);
    expect(() => {
      assertSelfContainedWorker({ type: 'chunk', imports: [], dynamicImports: [] });
    }).not.toThrow();
  });

  it('[S25.2] serves anti-framing and no-sniff headers in dev and preview', () => {
    expect(SECURITY_HEADERS).toMatchObject({
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    });
  });
});
