import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseFragment } from '../core/fragment.ts';
import { shoppingCentreDocument } from '../core/site.test-support.ts';
import { loadPage } from './page-source.ts';

// The public build (src/developer-text.ts false): it has no files mode, so an address with no
// link never reads a file, even on a host that serves map files.
vi.mock('../developer-text.ts', () => ({ DEVELOPER_TEXT: false }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a page of the public build opened with no link', () => {
  it('says to open a link and asks for nothing, whatever files the host has', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify(shoppingCentreDocument()))),
    );
    vi.stubGlobal('fetch', fetch);
    expect(await loadPage(parseFragment(''))).toEqual({
      kind: 'message',
      message: 'no_link',
      detail: [],
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
