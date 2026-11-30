import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { settle } from './heldReads.test-support.ts';
import { ownBuildId, useNewerBuild, type BuildSource } from './useNewerBuild.ts';

const OLD = '0123456789ab';
const NEW = 'ba9876543210';
const NEWEST = 'ffffffffffff';

// A look every 10 ms (usePoll checks six times a period).
const EVERY_MS = 60;

function fakeServer(first: string | null) {
  let id = first;
  const load = vi.fn(() => Promise.resolve(id));
  return {
    load,
    serve: (next: string | null) => {
      id = next;
    },
  };
}

afterEach(async () => {
  await cleanup();
});

describe('useNewerBuild (EAX-10)', () => {
  it('is false for the same build and true once the server serves another', async () => {
    const server = fakeServer(OLD);
    const source: BuildSource = { own: OLD, load: server.load };
    const hook = await renderHook(() => useNewerBuild(source, EVERY_MS));
    await expect.poll(() => server.load.mock.calls.length).toBeGreaterThan(1);
    expect(hook.result.current).toBe(false);
    server.serve(NEW);
    await expect.poll(() => hook.result.current).toBe(true);
  });

  it('keeps saying so when a later look finds no build, or a third one', async () => {
    const server = fakeServer(NEW);
    const source: BuildSource = { own: OLD, load: server.load };
    const hook = await renderHook(() => useNewerBuild(source, EVERY_MS));
    await expect.poll(() => hook.result.current).toBe(true);
    const looks = server.load.mock.calls.length;
    server.serve(null);
    await expect.poll(() => server.load.mock.calls.length).toBeGreaterThan(looks + 1);
    expect(hook.result.current).toBe(true);
    server.serve(NEWEST);
    await expect.poll(() => server.load.mock.calls.length).toBeGreaterThan(looks + 3);
    expect(hook.result.current).toBe(true);
  });

  it('keeps asking after a look that failed', async () => {
    let calls = 0;
    const load = vi.fn(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(NEW);
    });
    const hook = await renderHook(() => useNewerBuild({ own: OLD, load }, EVERY_MS));
    await expect.poll(() => hook.result.current).toBe(true);
  });

  it('looks at once when the portal meets an answer it cannot read, without waiting for the beat', async () => {
    const server = fakeServer(OLD);
    let suspect: () => void = () => undefined;
    const source: BuildSource = {
      own: OLD,
      load: server.load,
      onSuspect: (listener) => {
        suspect = listener;
        return () => undefined;
      },
    };
    // A beat far longer than the test: only the failure can bring the look.
    const hook = await renderHook(() => useNewerBuild(source, 60 * 60 * 1000));
    await expect.poll(() => server.load.mock.calls.length).toBeGreaterThan(0);
    await settle();
    expect(hook.result.current).toBe(false);
    const looked = server.load.mock.calls.length;
    server.serve(NEW);
    suspect();
    await expect.poll(() => hook.result.current).toBe(true);
    expect(server.load.mock.calls.length).toBeGreaterThan(looked);
  });

  it('stops listening for failures when it goes away', async () => {
    const server = fakeServer(OLD);
    const stop = vi.fn();
    const source: BuildSource = { own: OLD, load: server.load, onSuspect: () => stop };
    await renderHook(() => useNewerBuild(source, EVERY_MS));
    await cleanup();
    expect(stop).toHaveBeenCalled();
  });

  it('never looks when the page has no build id of its own', async () => {
    const server = fakeServer(NEW);
    const hook = await renderHook(() => useNewerBuild({ own: null, load: server.load }, EVERY_MS));
    await settle();
    await settle();
    expect(server.load).not.toHaveBeenCalled();
    expect(hook.result.current).toBe(false);
  });
});

/** A document of its own, with one `<meta name="tinnox-build">` when `content` is given. */
function pageWith(content: string | null): Document {
  const doc = document.implementation.createHTMLDocument('page');
  if (content !== null) {
    const meta = doc.createElement('meta');
    meta.setAttribute('name', 'tinnox-build');
    meta.setAttribute('content', content);
    doc.head.append(meta);
  }
  return doc;
}

describe('ownBuildId', () => {
  it('reads the meta element of a document, and ignores one that is not an id', () => {
    expect(ownBuildId(pageWith(OLD))).toBe(OLD);
    expect(ownBuildId(pageWith('x'))).toBeNull();
    expect(ownBuildId(pageWith(null))).toBeNull();
  });
});
