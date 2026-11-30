import { describe, expect, it, vi } from 'vitest';
import { buildIdOfFiles } from '../lib/buildId.ts';
import type { FetchLike } from './client.ts';
import { loadServedBuildId } from './servedBuild.ts';

const ID = buildIdOfFiles(['assets/index-AbCd1234.js']);
const PAGE = `<!doctype html><html><head><meta name="tinnox-build" content="${ID}" /></head><body></body></html>`;

function answering(response: Response) {
  const fetcher = vi.fn<FetchLike>(() => Promise.resolve(response));
  return fetcher;
}

describe('loadServedBuildId (EAX-10)', () => {
  it('asks for the portal page without credentials or a cache, and returns its id', async () => {
    const fetcher = answering(new Response(PAGE, { status: 200 }));
    const id = await loadServedBuildId(new AbortController().signal, fetcher);
    expect(id).toBe(ID);
    const [path, init] = fetcher.mock.calls[0] ?? [];
    expect(path).toBe('/');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store' });
  });

  it('answers null for a page without an id, an error status and a failed read', async () => {
    const signal = new AbortController().signal;
    expect(
      await loadServedBuildId(signal, answering(new Response('<html></html>', { status: 200 }))),
    ).toBeNull();
    expect(
      await loadServedBuildId(signal, answering(new Response(PAGE, { status: 502 }))),
    ).toBeNull();
    const failing = vi.fn<FetchLike>(() => Promise.reject(new TypeError('network')));
    await expect(loadServedBuildId(signal, failing)).rejects.toThrow('network');
  });
});
