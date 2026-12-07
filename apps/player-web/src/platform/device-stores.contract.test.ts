// The device build's stores against the same contracts as the browser's IndexedDB and Cache
// Storage stores and the supervisor's own files (docs/linux-player-build-plan.md, step 9): the
// player's DeviceStateStore and DeviceAssetStore, through LocalTransport and the global fetch, talk
// to a real supervisor process on a free port. A restart in the contract is a restart of that
// process on the same data directory, as after a power cut.
import { readdir } from 'node:fs/promises';
import { get, type IncomingHttpHeaders } from 'node:http';
import { join } from 'node:path';
import { assetStoreName } from '@tinnox/player-state/asset-routes';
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
import { AbortedError, PlayerFault } from '../core/errors.ts';
import type { FetchLike } from './api.ts';
import { DeviceAssetStore } from './device-asset-store.ts';
import { DeviceStateStore } from './device-state-store.ts';
import { LocalFault, LocalTransport } from './local-transport.ts';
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

// What the contract cannot say either: a download reaches the real supervisor in parts, as plain
// bytes, and the supervisor keeps it only whole and with the SHA-256 it was sent as. The page
// never makes a blob of it (board cards CMS-62 and CMS-59).
describe('DeviceAssetStore.receive against a real supervisor process', () => {
  const PART = 64 * 1024;
  let home: SupervisorHome;
  let running: SupervisorProcess;
  /** Every request the store made: its method, its path and query, and its body. */
  let sent: { method: string; target: string; body: unknown }[];
  let store: DeviceAssetStore;
  const never = new AbortController().signal;

  const recording: FetchLike = (input, init) => {
    sent.push({
      method: init?.method ?? 'GET',
      target: String(input).replace(running.origin, ''),
      body: init?.body ?? null,
    });
    return fetch(input, init);
  };

  beforeAll(async () => {
    home = await makeSupervisorHome();
    running = await home.start();
  });
  afterAll(async () => {
    await running.stop();
    await home.remove();
  });

  const open = (): DeviceAssetStore => {
    sent = [];
    store = new DeviceAssetStore(
      new LocalTransport(running.origin, recording),
      CONTRACT_ORG_A,
      CONTRACT_REGISTRATION_A,
      PART,
    );
    return store;
  };
  /** The names in the store's directory on the supervisor's disk. */
  const onDisk = async (): Promise<string[]> => {
    const dir = join(
      home.dataDir,
      'media',
      assetStoreName(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A),
    );
    try {
      return (await readdir(dir)).sort();
    } catch {
      return [];
    }
  };
  const parts = () => sent.filter((request) => request.method === 'PUT');
  const bytesOfStored = async (sha256: string): Promise<Uint8Array> =>
    new Uint8Array((await (await store.getBlob(sha256))?.arrayBuffer()) ?? new ArrayBuffer(0));
  /** `bytes` as a download hands them over: chunks of `size`, each its own array. */
  const chunksOf = (bytes: Uint8Array, size: number): Uint8Array<ArrayBuffer>[] => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.slice(at, at + size));
    return chunks;
  };

  it('sends a download on in parts of plain bytes, in order, and the supervisor keeps it whole', async () => {
    const asset = await contractAsset(21, 200_000, 'video/mp4');
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      never,
    );
    // Nothing is asked of the supervisor before the first part is full.
    for (const chunk of chunksOf(asset.bytes, 10_000).slice(0, 6)) await intake.write(chunk);
    expect(parts()).toHaveLength(0);
    for (const chunk of chunksOf(asset.bytes, 10_000).slice(6)) await intake.write(chunk);
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
    await intake.finish();

    const path = `/local/assets/stores/${assetStoreName(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A)}/${asset.sha256}/parts`;
    expect(parts().map((request) => request.target)).toEqual([
      `${path}?bytes=200000&offset=0`,
      `${path}?bytes=200000&offset=${PART}`,
      `${path}?bytes=200000&offset=${2 * PART}`,
      `${path}?bytes=200000&offset=${3 * PART}`,
    ]);
    // Plain bytes, never a blob, and never more than a part.
    for (const request of parts()) {
      expect(request.body).toBeInstanceOf(Uint8Array);
      expect((request.body as Uint8Array).byteLength).toBeLessThanOrEqual(PART);
    }
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(true);
    expect(await bytesOfStored(asset.sha256)).toEqual(asset.bytes);
    expect(await onDisk()).toEqual([`${asset.sha256}.mp4`]);
    // Kept: there is nothing to drop, and abandon asks for nothing.
    const before = sent.length;
    await intake.abandon();
    expect(sent).toHaveLength(before);
  });

  it('splits a chunk larger than a part, and stores an asset of a whole number of parts by its last part', async () => {
    const asset = await contractAsset(22, 2 * PART, 'image/png');
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      never,
    );
    await intake.write(asset.bytes.slice());
    expect(parts()).toHaveLength(2);
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(true);
    await intake.finish();
    expect(parts()).toHaveLength(2);
    expect(await bytesOfStored(asset.sha256)).toEqual(asset.bytes);
  });

  it('answers bytes of another SHA-256 than the asset\u2019s with integrity_mismatch, and nothing is kept', async () => {
    const asset = await contractAsset(23, 100_000, 'video/mp4');
    const corrupt = asset.bytes.slice();
    corrupt[70_000] = (corrupt[70_000] ?? 0) ^ 1;
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      never,
    );
    await intake.write(corrupt);
    const failure = await intake.finish().then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(PlayerFault);
    expect((failure as PlayerFault).code).toBe('integrity_mismatch');
    await intake.abandon();
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
    expect(await onDisk()).not.toContain(`${asset.sha256}.mp4`);
    expect((await onDisk()).filter((name) => name.startsWith('.partial-'))).toEqual([]);
  });

  it('begins anew after a restart: the bytes written before are not part of the asset', async () => {
    const asset = await contractAsset(24, 150_000, 'video/mp4');
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      never,
    );
    await intake.write(new Uint8Array(100_000).fill(7));
    intake.restart();
    for (const chunk of chunksOf(asset.bytes, 50_000)) await intake.write(chunk);
    await intake.finish();
    expect(parts().map((request) => request.target.split('offset=')[1])).toEqual([
      '0',
      '0',
      String(PART),
      String(2 * PART),
    ]);
    expect(await bytesOfStored(asset.sha256)).toEqual(asset.bytes);
  });

  it('has the supervisor drop what it holds of an abandoned download, and asks nothing when no part was sent', async () => {
    const asset = await contractAsset(25, 150_000, 'video/mp4');
    const about = { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length };
    const untouched = open().receive(about, never);
    await untouched.write(asset.bytes.slice(0, 1000));
    await untouched.abandon();
    expect(sent).toEqual([]);

    const intake = open().receive(about, never);
    await intake.write(asset.bytes.slice(0, 100_000));
    expect((await onDisk()).filter((name) => name.startsWith('.partial-'))).toHaveLength(1);
    await intake.abandon();
    expect(sent.at(-1)?.method).toBe('DELETE');
    expect((await onDisk()).filter((name) => name.startsWith('.partial-'))).toEqual([]);
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
  });

  it('does not report an asset kept when fewer bytes were written than it has', async () => {
    const asset = await contractAsset(26, 150_000, 'video/mp4');
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      never,
    );
    await intake.write(asset.bytes.slice(0, 100_000));
    await expect(intake.finish()).rejects.toBeInstanceOf(LocalFault);
    await intake.abandon();
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
  });

  it('fails a download whose supervisor restarted in the middle, as a storage error', async () => {
    const asset = await contractAsset(27, 150_000, 'video/mp4');
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      never,
    );
    await intake.write(asset.bytes.slice(0, 100_000));
    const port = running.port;
    await running.stop();
    running = await home.start(port);
    const failure = await intake.write(asset.bytes.slice(100_000)).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LocalFault);
    expect((failure as LocalFault).code).toBe('storage_error');
    await intake.abandon();
    // The start removed what the stopped process left.
    expect((await onDisk()).filter((name) => name.startsWith('.partial-'))).toEqual([]);
  });

  it('stops at once when the download is aborted', async () => {
    const asset = await contractAsset(28, 150_000, 'video/mp4');
    const abort = new AbortController();
    const intake = open().receive(
      { sha256: asset.sha256, mediaType: asset.mediaType, bytes: asset.bytes.length },
      abort.signal,
    );
    abort.abort();
    await expect(intake.write(asset.bytes.slice(0, 100_000))).rejects.toBeInstanceOf(AbortedError);
    await intake.abandon();
    expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
  });
});
