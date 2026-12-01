import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithDeadline, type Send } from './deadline.ts';

// FCX-01 (adoption plan step 43): a fetch the service worker starts for a page cannot hang for
// ever, and when its deadline passes the page gets a defined answer.

const TIMEOUT_MS = 4_000;
const request = (): Request => new Request('http://player.test/index.html');

/** A network that never answers, but stops when the request's signal aborts, as fetch does. */
const silent: Send = (_request, init) =>
  new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => {
      reject(new DOMException('aborted', 'AbortError'));
    });
  });

/** Starts `work` and reports how it settled so far. */
function track<T>(
  work: Promise<T>,
): () => { state: 'pending' } | { state: 'done'; value: T } | { state: 'failed'; error: unknown } {
  let outcome:
    { state: 'pending' } | { state: 'done'; value: T } | { state: 'failed'; error: unknown } = {
    state: 'pending',
  };
  void work.then(
    (value) => {
      outcome = { state: 'done', value };
    },
    (error: unknown) => {
      outcome = { state: 'failed', error };
    },
  );
  return () => outcome;
}

describe('[B9.2] fetchWithDeadline (FCX-01)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers a network error at the deadline when no headers come, and aborts the request', async () => {
    let signal: AbortSignal | undefined;
    const send: Send = (input, init) => {
      signal = init.signal ?? undefined;
      return silent(input, init);
    };
    const outcome = track(fetchWithDeadline(request(), TIMEOUT_MS, send));
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(outcome().state).toBe('pending');
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const settled = outcome();
    expect(settled.state).toBe('done');
    if (settled.state !== 'done') throw new Error('unreachable');
    expect(settled.value.type).toBe('error');
    expect(settled.value.ok).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it('answers at the deadline even when the network does not stop at the signal', async () => {
    const outcome = track(
      fetchWithDeadline(request(), TIMEOUT_MS, () => new Promise<Response>(() => undefined)),
    );
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    const settled = outcome();
    expect(settled.state === 'done' && settled.value.type).toBe('error');
  });

  it('answers a network error at once when the network fails', async () => {
    const response = await fetchWithDeadline(request(), TIMEOUT_MS, async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(response.type).toBe('error');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends a body that stalls after the headers with an error at the deadline', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<!doctype html>'));
      },
      pull() {
        return new Promise<void>(() => undefined);
      },
    });
    const response = await fetchWithDeadline(
      request(),
      TIMEOUT_MS,
      async () => new Response(stalled, { status: 200 }),
    );
    expect(response.status).toBe(200);
    const read = track(response.text());
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(read().state).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(read().state).toBe('failed');
  });

  it('passes an answer in time on unchanged, and leaves no timer behind', async () => {
    const response = await fetchWithDeadline(
      request(),
      TIMEOUT_MS,
      async () =>
        new Response('<!doctype html><title>player</title>', {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'text/html; charset=utf-8', etag: '"abc"' },
        }),
    );
    expect(response.status).toBe(200);
    expect(response.statusText).toBe('OK');
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('etag')).toBe('"abc"');
    expect(await response.text()).toBe('<!doctype html><title>player</title>');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes a failing status on as it came, for the caller to judge', async () => {
    const response = await fetchWithDeadline(
      request(),
      TIMEOUT_MS,
      async () => new Response('down', { status: 503 }),
    );
    expect(response.status).toBe(503);
    expect(response.ok).toBe(false);
    expect(await response.text()).toBe('down');
  });

  it('passes an answer with no body on as it is', async () => {
    const answer = new Response(null, { status: 204 });
    const response = await fetchWithDeadline(request(), TIMEOUT_MS, async () => answer);
    expect(response).toBe(answer);
    expect(vi.getTimerCount()).toBe(0);
  });
});
