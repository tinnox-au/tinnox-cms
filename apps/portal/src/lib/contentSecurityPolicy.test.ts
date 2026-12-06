// TR-02.3: the portal's built page lets the browser connect to its own origin and nothing else, so
// the browser never calls the identity provider (or anything else) cross-origin. Sign-in runs on the
// API (the back end for front end): the browser only navigates to the provider and back. A wider
// connect-src would let a script injected into the portal send what it can read to another host.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const INDEX_HTML = fileURLToPath(new URL('../../index.html', import.meta.url));

/** The directives of index.html's Content-Security-Policy <meta>, by name. */
function policyOfIndexHtml(): Map<string, string[]> {
  const html = readFileSync(INDEX_HTML, 'utf8');
  const metas = [
    ...html.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi),
  ];
  expect(metas).toHaveLength(1);
  const directives = new Map<string, string[]>();
  for (const part of (metas[0]?.[1] ?? '').split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name === undefined || name === '') continue;
    // The browser obeys the first of a repeated directive; a repeat is a mistake either way.
    expect(directives.has(name.toLowerCase())).toBe(false);
    directives.set(name.toLowerCase(), sources);
  }
  return directives;
}

describe("the portal's Content-Security-Policy (TR-02.3)", () => {
  it("keeps connect-src 'self' and nothing else", () => {
    expect(policyOfIndexHtml().get('connect-src')).toEqual(["'self'"]);
  });

  it("keeps default-src 'self', so no unlisted directive opens another origin", () => {
    expect(policyOfIndexHtml().get('default-src')).toEqual(["'self'"]);
  });

  it("keeps form-action 'self', so no form posts to the identity provider", () => {
    expect(policyOfIndexHtml().get('form-action')).toEqual(["'self'"]);
  });
});
