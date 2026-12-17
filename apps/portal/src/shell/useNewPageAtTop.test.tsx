/**
 * The shell starts a new page at its top and leaves a page where it is when the page writes its
 * own state into the address. The first tab change of a screen's page used to scroll to the top:
 * the rule ran again whenever the kind of navigation changed (a link's push, then the tab's
 * replace), not only when the page did.
 */
import { useEffect } from 'react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { useNewPageAtTop } from './useNewPageAtTop.ts';

type Router = ReturnType<typeof createMemoryRouter>;

/** The last location whose effects have run; the hook's effect runs before the one that sets it. */
let handledKey: string | null = null;

function Frame() {
  useNewPageAtTop();
  const { key } = useLocation();
  useEffect(() => {
    handledKey = key;
  }, [key]);
  return (
    <div style={{ blockSize: '4000px' }}>
      <Outlet />
    </div>
  );
}

async function open(at: string): Promise<Router> {
  const router = createMemoryRouter(
    [
      {
        element: <Frame />,
        children: [
          { path: '/screens', element: <p>Screens</p> },
          { path: '/screens/:id', element: <p>Screen</p> },
          { path: '/emergency', element: <p>Emergency</p> },
        ],
      },
    ],
    { initialEntries: [at] },
  );
  await render(<RouterProvider router={router} />);
  await expect.poll(() => handledKey).toBe(router.state.location.key);
  return router;
}

/** Waits until the navigation is rendered and its effects, the hook's among them, have run. */
async function shown(router: Router, navigation: Promise<void>): Promise<void> {
  await navigation;
  await expect.poll(() => handledKey).toBe(router.state.location.key);
}

/** Scrolls the page well down and returns where it is. */
async function scrollDown(): Promise<number> {
  window.scrollTo(0, 1500);
  await expect.poll(() => window.scrollY).toBeGreaterThan(1000);
  return window.scrollY;
}

afterEach(async () => {
  await cleanup();
  handledKey = null;
  window.scrollTo(0, 0);
});

describe('useNewPageAtTop', () => {
  it('keeps the position when the page replaces its own address, the first time too', async () => {
    const router = await open('/screens');
    await shown(router, router.navigate('/screens/1'));
    const at = await scrollDown();

    await shown(router, router.navigate('/screens/1?tab=pairing', { replace: true }));
    expect(window.scrollY).toBe(at);
    await shown(router, router.navigate('/screens/1?tab=tags', { replace: true }));
    expect(window.scrollY).toBe(at);
  });

  it('keeps the position on a page opened by address or reload, then given a tab', async () => {
    const router = await open('/screens/1');
    const at = await scrollDown();

    await shown(router, router.navigate('/screens/1?tab=canvas', { replace: true }));
    expect(window.scrollY).toBe(at);
  });

  it('starts another path at its top, by a link or by a replace', async () => {
    const router = await open('/screens/1');
    await scrollDown();
    await shown(router, router.navigate('/screens'));
    await expect.poll(() => window.scrollY).toBe(0);

    await scrollDown();
    await shown(router, router.navigate('/emergency', { replace: true }));
    await expect.poll(() => window.scrollY).toBe(0);
  });

  it('starts another view of the same path at its top when it adds a history entry', async () => {
    const router = await open('/emergency');
    await scrollDown();

    await shown(router, router.navigate('/emergency?message=1'));
    await expect.poll(() => window.scrollY).toBe(0);
  });

  it('leaves Back and Forward to the position the browser restores', async () => {
    const router = await open('/screens');
    await shown(router, router.navigate('/screens/1'));
    const at = await scrollDown();

    await shown(router, router.navigate(-1));
    expect(window.scrollY).toBe(at);
  });
});
