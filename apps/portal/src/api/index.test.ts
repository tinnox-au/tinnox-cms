/**
 * The link between the API client and the session provider: what the client meets reaches the
 * listeners. Every other test replaces this module, so without this one it could be lost unseen,
 * and a licence refusal would leave the banner and the hidden controls behind.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionFor } from '../session/session.test-support.tsx';
import { api, apiClient, onForbidden, onLicenceRefused } from './index.ts';

const PLAYLIST = '44444444-4444-4444-8444-444444444444';

/** Signed in as an Owner; every write is refused with `code`. */
function serve(status: number, code: string) {
  vi.stubGlobal('fetch', (path: string) =>
    Promise.resolve(
      path.endsWith('/api/session')
        ? Response.json(sessionFor('owner'))
        : Response.json({ error: { code, message: 'Refused.' } }, { status }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a refusal reaches the session provider', () => {
  it('by the licence, with its code', async () => {
    serve(409, 'licence_required');
    const heard = vi.fn();
    const stop = onLicenceRefused(heard);
    await apiClient.loadSession();
    await expect(api.deletePlaylist(PLAYLIST)).rejects.toMatchObject({ code: 'licence_required' });
    expect(heard.mock.calls).toEqual([['licence_required']]);
    stop();
    await expect(api.deletePlaylist(PLAYLIST)).rejects.toMatchObject({ code: 'licence_required' });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('by role', async () => {
    serve(403, 'forbidden');
    const heard = vi.fn();
    const stop = onForbidden(heard);
    await apiClient.loadSession();
    await expect(api.deletePlaylist(PLAYLIST)).rejects.toMatchObject({ code: 'forbidden' });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });
});
