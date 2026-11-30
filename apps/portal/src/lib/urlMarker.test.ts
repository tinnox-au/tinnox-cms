// UTX-05 (step 42a): consumeUrlMarker, consumeUrlFragment and leaveTo against a stand-in for the
// browser's window and a router whose navigations the test completes by hand. The same module
// against a real browser history and a real router is in urlMarker.router.test.tsx.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindMarkerRouter,
  consumeUrlFragment,
  consumeUrlMarker,
  leaveTo,
  type MarkerRouter,
} from './urlMarker.ts';

/** A stand-in for `window`: the address, the state of the entry and `history.replaceState`. */
function stubWindow(href: string) {
  const location = { href, assign: vi.fn() };
  const history = {
    state: { idx: 3 } as unknown,
    replaceState: vi.fn((state: unknown, _unused: string, url: URL) => {
      history.state = state;
      location.href = url.toString();
    }),
  };
  vi.stubGlobal('window', { location, history });
  return { location, history };
}

/**
 * A router that writes the address only when the test completes its navigation, as the real one
 * does when a navigation completes, not when it starts.
 */
function slowRouter(location: { href: string }) {
  const started: string[] = [];
  const finish: (() => void)[] = [];
  const router: MarkerRouter = {
    navigate: vi.fn((to: string) => {
      started.push(to);
      return new Promise<void>((resolve) => {
        finish.push(() => {
          location.href = new URL(to, location.href).toString();
          resolve();
        });
      });
    }),
  };
  return { router, started, finishAll: () => finish.splice(0).forEach((done) => done()) };
}

afterEach(() => {
  bindMarkerRouter(null);
  vi.unstubAllGlobals();
});

describe('consumeUrlMarker before a router exists (UTX-05)', () => {
  it('returns the value and removes only that parameter, keeping the entry state', () => {
    const { location, history } = stubWindow('https://cms.example/p?keep=1&mark=yes#top');
    expect(consumeUrlMarker('mark')).toBe('yes');
    expect(history.replaceState).toHaveBeenCalledTimes(1);
    expect(location.href).toBe('https://cms.example/p?keep=1#top');
    expect(history.state).toEqual({ idx: 3 });
  });

  it('reads the marker once: the second call finds nothing and writes nothing', () => {
    const { history } = stubWindow('https://cms.example/?mark=yes');
    expect(consumeUrlMarker('mark')).toBe('yes');
    expect(consumeUrlMarker('mark')).toBeNull();
    expect(history.replaceState).toHaveBeenCalledTimes(1);
  });

  it('leaves an address without the marker alone', () => {
    const { history } = stubWindow('https://cms.example/?other=1');
    expect(consumeUrlMarker('mark')).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it('with an expected value takes only that value and leaves any other in the address', () => {
    const { location, history } = stubWindow('https://cms.example/?state=abc123&code=xyz');
    expect(consumeUrlMarker('state', 'signed_out')).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(location.href).toBe('https://cms.example/?state=abc123&code=xyz');
    location.href = 'https://cms.example/?state=signed_out&code=xyz';
    expect(consumeUrlMarker('state', 'signed_out')).toBe('signed_out');
    expect(location.href).toBe('https://cms.example/?code=xyz');
  });
});

describe('consumeUrlFragment (UTX-05)', () => {
  it('returns the fragment and removes it, keeping the path and the query', () => {
    const { location, history } = stubWindow('https://cms.example/alerts/confirm?keep=1#tok-en_1');
    expect(consumeUrlFragment()).toBe('tok-en_1');
    expect(history.replaceState).toHaveBeenCalledTimes(1);
    expect(location.href).toBe('https://cms.example/alerts/confirm?keep=1');
    expect(consumeUrlFragment()).toBe('');
    expect(history.replaceState).toHaveBeenCalledTimes(1);
  });

  it('returns an empty string for an address with no fragment, and writes nothing', () => {
    const { history } = stubWindow('https://cms.example/alerts/confirm');
    expect(consumeUrlFragment()).toBe('');
    expect(history.replaceState).not.toHaveBeenCalled();
  });
});

describe('consumeUrlMarker through the router (UTX-05)', () => {
  it('replaces the entry through router.navigate, never by history.replaceState', () => {
    const { location, history } = stubWindow('https://cms.example/p?keep=1&mark=yes#top');
    const { router, started, finishAll } = slowRouter(location);
    bindMarkerRouter(router);
    expect(consumeUrlMarker('mark')).toBe('yes');
    expect(started).toEqual(['/p?keep=1#top']);
    expect(router.navigate).toHaveBeenCalledWith('/p?keep=1#top', {
      replace: true,
      preventScrollReset: true,
    });
    expect(history.replaceState).not.toHaveBeenCalled();
    finishAll();
    expect(location.href).toBe('https://cms.example/p?keep=1#top');
  });

  it('builds a second marker taken in the same task on the first, not on the address bar', async () => {
    const { location } = stubWindow('https://cms.example/?state=signed_out&authError=state&k=1');
    const { router, started, finishAll } = slowRouter(location);
    bindMarkerRouter(router);
    // The session load takes both, back to back, before the router has written either.
    expect(consumeUrlMarker('state', 'signed_out')).toBe('signed_out');
    expect(consumeUrlMarker('authError')).toBe('state');
    expect(started).toEqual(['/?authError=state&k=1', '/?k=1']);
    finishAll();
    await Promise.resolve();
    expect(location.href).toBe('https://cms.example/?k=1');
  });

  it('reads the address bar again once the router has finished', async () => {
    const { location } = stubWindow('https://cms.example/?mark=yes');
    const { router, finishAll } = slowRouter(location);
    bindMarkerRouter(router);
    expect(consumeUrlMarker('mark')).toBe('yes');
    finishAll();
    await Promise.resolve();
    await Promise.resolve();
    // The address now carries a new marker (a link followed in the same page).
    location.href = 'https://cms.example/?mark=again';
    expect(consumeUrlMarker('mark')).toBe('again');
  });

  it('removes the fragment through the router too', () => {
    const { location } = stubWindow('https://cms.example/alerts/confirm#token');
    const { router, started } = slowRouter(location);
    bindMarkerRouter(router);
    expect(consumeUrlFragment()).toBe('token');
    expect(started).toEqual(['/alerts/confirm']);
  });
});

describe('leaveTo', () => {
  it('loads an absolute http or https address as a new page', () => {
    const { location } = stubWindow('https://cms.example/');
    expect(leaveTo('https://idp.example/logout?state=signed_out')).toBe(true);
    expect(location.assign).toHaveBeenCalledWith('https://idp.example/logout?state=signed_out');
    expect(leaveTo('http://localhost:8080/realms/tinnox/logout')).toBe(true);
    expect(location.assign).toHaveBeenLastCalledWith('http://localhost:8080/realms/tinnox/logout');
  });

  it.each([
    ['a javascript: address', 'javascript:alert(document.domain)'],
    ['a javascript: address in capitals with spaces', ' JavaScript:alert(1)'],
    ['a data: address', 'data:text/html,<p>Sign in again</p>'],
    ['a scheme-relative address', '//idp.example/logout'],
    ['a relative address', '/signed-out'],
    ['a bare word', 'logout'],
    ['an empty address', ''],
    ['another scheme', 'ftp://idp.example/logout'],
  ])('stays for %s (SEC-4)', (_what, url) => {
    const { location } = stubWindow('https://cms.example/');
    expect(leaveTo(url)).toBe(false);
    expect(location.assign).not.toHaveBeenCalled();
  });
});
