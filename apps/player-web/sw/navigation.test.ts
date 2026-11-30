import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Send } from './deadline.ts';
import { answerNavigation, NAVIGATION_TIMEOUT_MS } from './navigation.ts';

// FCX-01 (adoption plan step 43): a navigation the service worker answers gets either the whole
// page from the network within the deadline or the cached shell, never a page that breaks off.

const PAGE =
  '<!doctype html><title>player</title><script type="module" src="/assets/x.js"></script>';
const request = (): Request => new Request('http://player.test/', { mode: 'same-origin' });
const shell = (): Response =>
  new Response('<!doctype html><title>cached shell</title>', {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });

/** A 200 whose body sends its first bytes and then stalls for ever. */
const stalledBody: Send = async () =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<!doctype html><title>pla'));
      },
      pull() {
        return new Promise<void>(() => undefined);
      },
    }),
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );

describe('answerNavigation (FCX-01)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves the cached shell, not half a page, when the body stalls after a 200', async () => {
    let settled: Response | undefined;
    void answerNavigation(request(), async () => shell(), stalledBody).then((response) => {
      settled = response;
    });
    await vi.advanceTimersByTimeAsync(NAVIGATION_TIMEOUT_MS - 1);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled?.status).toBe(200);
    expect(await settled?.text()).toBe('<!doctype html><title>cached shell</title>');
  });

  it('serves the cached shell when no headers come within the deadline', async () => {
    let settled: Response | undefined;
    void answerNavigation(
      request(),
      async () => shell(),
      () => new Promise<Response>(() => undefined),
    ).then((response) => {
      settled = response;
    });
    await vi.advanceTimersByTimeAsync(NAVIGATION_TIMEOUT_MS);
    expect(await settled?.text()).toBe('<!doctype html><title>cached shell</title>');
  });

  it('passes the whole page on with its status and headers when it arrives in time', async () => {
    const response = await answerNavigation(
      request(),
      async () => shell(),
      async () =>
        new Response(PAGE, {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'text/html; charset=utf-8', etag: '"abc"' },
        }),
    );
    expect(response.status).toBe(200);
    expect(response.statusText).toBe('OK');
    expect(response.headers.get('etag')).toBe('"abc"');
    expect(await response.text()).toBe(PAGE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('serves the cached shell when the server answers with a failing status', async () => {
    const response = await answerNavigation(
      request(),
      async () => shell(),
      async () => new Response('down', { status: 503 }),
    );
    expect(await response.text()).toBe('<!doctype html><title>cached shell</title>');
  });

  it('answers a plain 503 when the network fails and nothing is cached yet', async () => {
    const response = await answerNavigation(
      request(),
      async () => undefined,
      async () => {
        throw new TypeError('Failed to fetch');
      },
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe('The player is offline and its files are not cached yet.');
  });
});
