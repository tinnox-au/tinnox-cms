import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from 'vitest-browser-react';
import { settle } from './heldReads.test-support.ts';
import {
  ownBuildId,
  SUSPECT_LOOK_GAP_MS,
  useNewerBuild,
  type BuildSource,
} from './useNewerBuild.ts';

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
    // No state to wait on (TST-4): an answer that is not newer sets nothing the hook shows.
    await settle();
    expect(hook.result.current).toBe(false);
    const looked = server.load.mock.calls.length;
    server.serve(NEW);
    suspect();
    await expect.poll(() => hook.result.current).toBe(true);
    expect(server.load.mock.calls.length).toBeGreaterThan(looked);
  });

  it('looks once a minute at most for a run of unreadable answers (BEH-3)', async () => {
    // An API outage: the edge's error page answers every request, and each is an unreadable
    // answer. Only the first of a run within SUSPECT_LOOK_GAP_MS may bring a look at the page.
    let now = Date.parse('2026-11-30T09:00:00.000Z');
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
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
      // A beat far longer than the test: only the failures can bring a look.
      await renderHook(() => useNewerBuild(source, 60 * 60 * 1000));
      await expect.poll(() => server.load.mock.calls.length).toBeGreaterThan(0);
      // No state to wait on (TST-4): the hook's look has no output besides its calls, which are counted.
      await settle();
      const mounted = server.load.mock.calls.length;
      for (let failure = 0; failure < 12; failure += 1) {
        suspect();
        now += 5_000;
        // No state to wait on (TST-4): a failure inside the minute is dropped, so nothing follows to wait for.
        await settle();
      }
      // Twelve failures 5 s apart: the first looked, the next eleven fell within the minute.
      expect(server.load).toHaveBeenCalledTimes(mounted + 1);
      suspect();
      await expect.poll(() => server.load.mock.calls.length).toBe(mounted + 2);
      now += SUSPECT_LOOK_GAP_MS - 1;
      suspect();
      // No state to wait on (TST-4): as above, for the failure at the edge of the minute.
      await settle();
      expect(server.load).toHaveBeenCalledTimes(mounted + 2);
    } finally {
      clock.mockRestore();
    }
  });

  it('looks for an unreadable answer after the computer set its clock back', async () => {
    let now = Date.parse('2026-11-30T09:00:00.000Z');
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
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
      // A beat far longer than the test: only the failures can bring a look.
      await renderHook(() => useNewerBuild(source, 60 * 60 * 1000));
      const mounted = server.load.mock.calls.length;
      suspect();
      expect(server.load).toHaveBeenCalledTimes(mounted + 1);
      // The clock was an hour fast at that look, and is corrected.
      now -= 3_600_000;
      suspect();
      expect(server.load).toHaveBeenCalledTimes(mounted + 2);
      // The minute counts again from the corrected time.
      now += SUSPECT_LOOK_GAP_MS - 1;
      suspect();
      expect(server.load).toHaveBeenCalledTimes(mounted + 2);
    } finally {
      clock.mockRestore();
    }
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
    // No state to wait on (TST-4): a page with no id never looks, so nothing could answer.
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
