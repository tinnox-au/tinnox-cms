// The device build's stores against the same contracts as the browser's IndexedDB and Cache
// Storage stores and the supervisor's own files (docs/linux-player-build-plan.md, step 9): the
// player's DeviceStateStore and DeviceAssetStore, through LocalTransport and the global fetch, talk
// to a real supervisor process on a free port. A restart in the contract is a restart of that
// process on the same data directory, as after a power cut.
import { get, type IncomingHttpHeaders } from 'node:http';
import {
  blobOf,
  CONTRACT_ORG_A,
  CONTRACT_ORG_B,
  CONTRACT_REGISTRATION_A,
  CONTRACT_REGISTRATION_B,
  contractAsset,
  describeAssetStoreContract,
  describeStateStoreContract,
} from '@tinnox/player-state/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DeviceAssetStore } from './device-asset-store.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LocalTransport } from './local-transport.ts';
import {
  makeSupervisorHome,
  type SupervisorHome,
  type SupervisorProcess,
} from './supervisor-process.test-support.ts';

// Each test starts a supervisor process and restarts it: slow on a loaded machine, never stuck.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describeStateStoreContract('DeviceStateStore (a real supervisor process)', async () => {
  const home = await makeSupervisorHome();
  let running: SupervisorProcess | null = null;
  return {
    open: async () => {
      running ??= await home.start();
      return new DeviceStateStore(new LocalTransport(running.origin));
    },
    close: async () => {
      await running?.stop();
      running = null;
    },
    dispose: async () => {
      await running?.stop();
      running = null;
      await home.remove();
    },
  };
});

describeAssetStoreContract('DeviceAssetStore (a real supervisor process)', async () => {
  const home = await makeSupervisorHome();
  let running: SupervisorProcess | null = null;
  return {
    open: async (orgId, registrationId) => {
      running ??= await home.start();
      return new DeviceAssetStore(new LocalTransport(running.origin), orgId, registrationId);
    },
    close: async () => {
      await running?.stop();
      running = null;
    },
    dispose: async () => {
      await running?.stop();
      running = null;
      await home.remove();
    },
  };
});

// What the contract above cannot say: the address DeviceAssetStore opens for a <video> or <img>
// element is one the real supervisor serves to such an element, in ranges, and to nothing else.
describe('DeviceAssetStore.openUrl against a real supervisor process', () => {
  let home: SupervisorHome;
  let running: SupervisorProcess;

  beforeAll(async () => {
    home = await makeSupervisorHome();
    running = await home.start();
  });
  afterAll(async () => {
    await running.stop();
    await home.remove();
  });

  /** A GET as Chromium sends it for an element of the page, or with `headers` instead. */
  const load = (url: string, headers: Record<string, string>) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        get(url, { headers }, (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks),
            });
          });
        }).on('error', reject);
      },
    );
  const element = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'video' };

  it('serves the stored bytes to a media element, whole or one range, and to no other caller', async () => {
    const store = new DeviceAssetStore(
      new LocalTransport(running.origin),
      CONTRACT_ORG_A,
      CONTRACT_REGISTRATION_A,
    );
    const asset = await contractAsset(1, 200_000, 'video/mp4');
    expect(await store.openUrl(asset.sha256)).toBeNull();
    await store.put(asset.sha256, asset.mediaType, blobOf(asset));
    const opened = await store.openUrl(asset.sha256);
    if (opened === null) throw new Error('the stored asset was not opened');
    expect(opened.bytes).toBe(asset.bytes.length);

    const whole = await load(opened.url, element);
    expect(whole.status).toBe(200);
    expect(whole.body).toEqual(Buffer.from(asset.bytes));
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(whole.headers['cache-control']).toBe('no-store');

    const part = await load(opened.url, { ...element, Range: 'bytes=150000-' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 150000-199999/200000');
    expect(part.body).toEqual(Buffer.from(asset.bytes.subarray(150_000)));

    // Without the browser's word that the request is the page's own element: refused.
    expect((await load(opened.url, {})).status).toBe(403);
    expect((await load(opened.url, { ...element, 'Sec-Fetch-Site': 'cross-site' })).status).toBe(
      403,
    );
    expect((await load(opened.url, { 'X-Tinnox-Local': '1' })).status).toBe(403);

    // The store of another registration has no such address to give.
    const other = new DeviceAssetStore(
      new LocalTransport(running.origin),
      CONTRACT_ORG_B,
      CONTRACT_REGISTRATION_B,
    );
    expect(await other.openUrl(asset.sha256)).toBeNull();
    opened.release();
  });
});
