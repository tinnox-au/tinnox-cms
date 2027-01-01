// The contract of StateStore (stores.ts), as one test suite that every implementation runs:
// IdbStateStore in the browser player and FileStateStore in the device's supervisor, the second
// also through the loopback routes (docs/linux-player-build-plan.md, step 7). A semantic the
// player relies on belongs here, so the two cannot drift.
//
// What the suite leaves to each implementation, on purpose:
// - the exact heartbeat numbers (the file store reserves a block and jumps after a restart);
// - whether a put of a record that does not match its schema is refused or stored and then read
//   as absent (only that a getter never returns it);
// - the order of two calls made without waiting for the first.
import {
  ManifestSchema,
  type Manifest,
  type ManifestAssetV1,
  type PlayerError,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ActiveVersionSchema,
  CLOCK_MAX_MS,
  CLOCK_MIN_MS,
  ClockRecordSchema,
  PairingRecordSchema,
  RegistrationRecordSchema,
  StagingRecordSchema,
  StoredErrorsSchema,
  type ClockRecord,
  type PairingRecord,
  type RegistrationRecord,
  type StagingRecord,
} from './records.ts';
import type { StateStore } from './stores.ts';

/** One place a StateStore keeps its state: a database name, a directory. */
export interface StateStorage {
  /** Opens a store on this storage. Called again after `close` to stand for a restart. */
  open(): Promise<StateStore>;
  /** Closes a store that `open` returned. */
  close(store: StateStore): Promise<void>;
  /** Removes the storage once its last store is closed. */
  dispose(): Promise<void>;
}

const ORG_A = '5c0f6a11-9d57-4a36-8a9e-2d1e4c7b3a03';
const ORG_B = '0a3e1f52-6c7d-4b18-9e2a-7f4d5c6b8a91';
const DISPLAY_A = '0b5d7c1e-3f0a-4c58-9a51-6f2f6f3d9a01';
const DISPLAY_B = 'c4b1f8a2-7d3e-4f6a-8b9c-1e2d3f4a5b6c';
const REGISTRATION_A = '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02';
const REGISTRATION_B = '9d2c4e6f-1a3b-4c5d-8e7f-0a1b2c3d4e5f';

/** A registration that matches RegistrationRecordSchema. */
export function contractRegistration(
  overrides: Partial<RegistrationRecord> = {},
): RegistrationRecord {
  return {
    registrationId: REGISTRATION_A,
    orgId: ORG_A,
    deviceToken: 'A'.repeat(43),
    display: {
      id: DISPLAY_A,
      // Not only ASCII: a store must give back the same text.
      name: 'Foyer – “Größe” 大堂',
      canvas: { width: 1920, height: 1080 },
      contentRect: { x: 0, y: 0, width: 1920, height: 540 },
    },
    pairedAt: '2026-11-14T00:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

function asset(n: number): ManifestAssetV1 {
  const hex = n.toString(16).padStart(2, '0');
  return {
    assetId: `a1b2c3d4-0000-4000-8000-0000000000${hex}`,
    mediaType: 'image/png',
    kind: 'image',
    bytes: 1000 + n,
    sha256: hex.repeat(32),
    durationMs: 5000,
    fit: 'contain',
    width: 640,
    height: 360,
  };
}

/** A version 1 manifest for `displayId`; `n` makes its publication and its asset different. */
export function contractManifest(n: number, displayId: string = DISPLAY_A): Manifest {
  return {
    schemaVersion: 1,
    publicationId: `b2c3d4e5-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`,
    displayId,
    createdAt: '2026-11-14T01:00:00.000Z',
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    muted: true,
    assets: [asset(n)],
  };
}

/** A version 4 manifest (a schedule with two playlists): nested lists, nulls and booleans. */
export function contractScheduledManifest(n: number): Manifest {
  const window = { availableFrom: null, availableUntil: null };
  return {
    schemaVersion: 4,
    publicationId: `c3d4e5f6-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`,
    displayId: DISPLAY_A,
    createdAt: '2026-11-14T01:00:00.000Z',
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    muted: true,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets: [
      { ...asset(n), ...window },
      { ...asset(n + 1), ...window },
    ],
    schedule: {
      playlists: [
        { count: 1, transition: 'cut', shuffle: false },
        { count: 1, transition: 'fade', shuffle: true },
      ],
      events: [
        {
          playlist: 1,
          days: [true, true, true, true, true, false, false],
          start: '22:00',
          end: '02:00',
        },
      ],
    },
  };
}

/**
 * A version 6 manifest (web pages, CMS-18; stored-state level 2 on the device): an image, and a
 * web item whose fallback image is that image.
 */
export function contractWebManifest(n: number): Manifest {
  const image = asset(n);
  return {
    schemaVersion: 6,
    publicationId: `d4e5f6a7-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`,
    displayId: DISPLAY_A,
    createdAt: '2026-11-14T01:00:00.000Z',
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    muted: true,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets: [
      { ...image, availableFrom: null, availableUntil: null },
      {
        kind: 'web',
        appId: 'e5f6a7b8-0000-4000-8000-000000000001',
        url: 'https://pages.example.com/board?site=1',
        pageWidthPx: 1920,
        durationMs: 60_000,
        fallback: {
          assetId: image.assetId,
          mediaType: 'image/png',
          bytes: image.bytes,
          sha256: image.sha256,
          fit: 'contain',
          width: image.width,
          height: image.height,
        },
        availableFrom: null,
        availableUntil: null,
      },
    ],
  };
}

/**
 * A version 7 manifest (maps, CMS-117; stored-state level 3 on the device): two maps that take
 * touch, one with the panel's size and height and one without, and a map that does not.
 */
export function contractTouchManifest(n: number): Manifest {
  const map = {
    kind: 'wayfinding',
    appId: 'e5f6a7b8-0000-4000-8000-000000000002',
    durationMs: 30_000,
    map: {
      assetId: 'e5f6a7b8-0000-4000-8000-000000000081',
      bytes: 2048,
      sha256: 'cd'.repeat(32),
    },
    hereRef: 'main-gate',
    facingDegrees: 90,
    categories: [],
    code: null,
  } as const;
  return {
    schemaVersion: 7,
    publicationId: `e5f6a7b8-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`,
    displayId: DISPLAY_A,
    createdAt: '2026-11-14T01:00:00.000Z',
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    muted: true,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets: [
      {
        ...map,
        categories: [],
        touch: { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 },
      },
      {
        ...map,
        categories: [],
        touch: { idleSeconds: 180, panelDiagonalMm: null, panelLowerEdgeMm: null },
      },
      { ...map, categories: [] },
    ],
  };
}

export function contractStaging(
  manifest: Manifest,
  overrides: Partial<StagingRecord> = {},
): StagingRecord {
  return {
    manifest,
    phase: 'downloading',
    assetsDone: 0,
    assetsTotal: manifest.assets.length,
    startedAt: '2026-11-14T03:01:00.000Z',
    ...overrides,
  };
}

export function contractPairing(overrides: Partial<PairingRecord> = {}): PairingRecord {
  return {
    pairingId: 'd4e5f6a7-0000-4000-8000-000000000001',
    code: '2345ABCD',
    pollingToken: 'p'.repeat(43),
    expiresAt: '2026-11-14T00:10:00.000Z',
    localExpiresAtMs: 1_800_000_600_000,
    pollIntervalMs: 2000,
    ...overrides,
  };
}

export function contractError(n: number): PlayerError {
  return {
    code: 'network_error',
    message: `problem ${n}`,
    at: '2026-11-14T03:00:00.000Z',
    publicationId: null,
    assetId: null,
  };
}

/** A clock record that matches ClockRecordSchema; `n` makes it different. */
export function contractClock(n = 0, overrides: Partial<ClockRecord> = {}): ClockRecord {
  return { floorMs: Date.UTC(2026, 10, 14, 3, 0, n), offsetMs: -1_250 + n, ...overrides };
}

const AT = '2026-11-14T03:02:00.000Z';
const LATER = '2026-11-14T04:00:00.000Z';

/** Calls a store with a value its types refuse, as a record from another build would arrive. */
const unchecked = <T>(value: unknown): T => value as T;

/**
 * Runs the contract against one implementation. `createStorage` gives each test its own, empty
 * storage.
 */
export function describeStateStoreContract(
  name: string,
  createStorage: () => Promise<StateStorage>,
): void {
  describe(`StateStore contract: ${name}`, () => {
    let storage: StateStorage;
    let store: StateStore;

    beforeEach(async () => {
      storage = await createStorage();
      store = await storage.open();
    });

    afterEach(async () => {
      await storage.close(store);
      await storage.dispose();
    });

    /** Closes the store and opens the same storage again, as a restart does. */
    async function restart(): Promise<void> {
      await storage.close(store);
      store = await storage.open();
    }

    /** A registered store with an active version and a staging record. */
    async function registeredAndPlaying(): Promise<void> {
      await store.replaceRegistration(contractRegistration());
      expect(await store.activate(REGISTRATION_A, contractManifest(1), AT)).toBe(true);
      await store.putStaging(contractStaging(contractManifest(2)));
    }

    it('uses records that match the shared schemas', () => {
      // A fixture that drifted from a schema would make the tests below prove nothing.
      expect(() => RegistrationRecordSchema.parse(contractRegistration())).not.toThrow();
      expect(() => ManifestSchema.parse(contractManifest(1))).not.toThrow();
      expect(() => ManifestSchema.parse(contractScheduledManifest(1))).not.toThrow();
      expect(() => ManifestSchema.parse(contractWebManifest(1))).not.toThrow();
      expect(() => StagingRecordSchema.parse(contractStaging(contractManifest(1)))).not.toThrow();
      expect(() => PairingRecordSchema.parse(contractPairing())).not.toThrow();
      expect(() => StoredErrorsSchema.parse([contractError(1)])).not.toThrow();
      expect(() => ClockRecordSchema.parse(contractClock())).not.toThrow();
      expect(() =>
        ActiveVersionSchema.parse({ manifest: contractManifest(1), activatedAt: AT }),
      ).not.toThrow();
    });

    it('starts empty', async () => {
      expect(await store.getRegistration()).toBeNull();
      expect(await store.getActive()).toBeNull();
      expect(await store.getStaging()).toBeNull();
      expect(await store.getPairing()).toBeNull();
      expect(await store.getErrors()).toEqual([]);
      // A store written before the clock record existed reads the same way: no clock.
      expect(await store.getClock()).toBeNull();
    });

    describe('the registration', () => {
      it('is stored whole, with its credential, and read back after a restart', async () => {
        const registration = contractRegistration();
        await store.replaceRegistration(registration);
        expect(await store.getRegistration()).toEqual(registration);
        await restart();
        expect(await store.getRegistration()).toEqual(registration);
      });

      it('removes every trace of the previous one when it is replaced', async () => {
        await registeredAndPlaying();
        await store.putPairing(contractPairing());
        await store.putErrors([contractError(1)]);
        await store.putClock(contractClock());
        const before = await store.nextHeartbeatSeq(1_800_000_000_000);

        const other = contractRegistration({
          registrationId: REGISTRATION_B,
          orgId: ORG_B,
          deviceToken: 'B'.repeat(43),
        });
        await store.replaceRegistration(other);

        expect(await store.getRegistration()).toEqual(other);
        expect(await store.getActive()).toBeNull();
        expect(await store.getStaging()).toBeNull();
        expect(await store.getPairing()).toBeNull();
        expect(await store.getErrors()).toEqual([]);
        // The clock is the device's, not the registration's.
        expect(await store.getClock()).toEqual(contractClock());
        // The heartbeat sequence starts again: nothing of the old one holds the new one up.
        const after = await store.nextHeartbeatSeq(5);
        expect(after).toBeLessThan(before);

        await restart();
        expect(await store.getRegistration()).toEqual(other);
        expect(await store.getActive()).toBeNull();
        expect(await store.getStaging()).toBeNull();
        expect(await store.getPairing()).toBeNull();
        expect(await store.getErrors()).toEqual([]);
        expect(await store.getClock()).toEqual(contractClock());
      });

      it('refuses a record that does not match its schema, and changes nothing', async () => {
        await registeredAndPlaying();
        const invalid = unchecked<RegistrationRecord>({
          ...contractRegistration({ registrationId: REGISTRATION_B }),
          deviceToken: 'too short',
        });
        await expect(store.replaceRegistration(invalid)).rejects.toThrow();
        expect(await store.getRegistration()).toEqual(contractRegistration());
        expect((await store.getActive())?.manifest).toEqual(contractManifest(1));
        expect((await store.getStaging())?.manifest).toEqual(contractManifest(2));
      });
    });

    describe('revocation', () => {
      it('drops the credential, both versions and the pairing session, and says when', async () => {
        await registeredAndPlaying();
        await store.putPairing(contractPairing());
        await store.markRevoked(LATER);

        const expected = contractRegistration({ deviceToken: null, revokedAt: LATER });
        expect(await store.getRegistration()).toEqual(expected);
        expect(await store.getActive()).toBeNull();
        expect(await store.getStaging()).toBeNull();
        expect(await store.getPairing()).toBeNull();

        await restart();
        expect(await store.getRegistration()).toEqual(expected);
        expect(await store.getActive()).toBeNull();
      });

      it('keeps the errors, the heartbeat sequence and the clock', async () => {
        await store.replaceRegistration(contractRegistration());
        await store.putErrors([contractError(1)]);
        await store.putClock(contractClock());
        const before = await store.nextHeartbeatSeq(1_800_000_000_000);
        await store.markRevoked(LATER);
        expect(await store.getErrors()).toEqual([contractError(1)]);
        expect(await store.getClock()).toEqual(contractClock());
        expect(await store.nextHeartbeatSeq(5)).toBeGreaterThan(before);
      });

      it('keeps the first time and clears staging when the registration is revoked again', async () => {
        await store.replaceRegistration(contractRegistration());
        await store.markRevoked(AT);
        await store.putStaging(contractStaging(contractManifest(1)));
        await store.markRevoked(LATER);
        expect((await store.getRegistration())?.revokedAt).toBe(AT);
        expect(await store.getStaging()).toBeNull();
      });

      it('leaves a store with no registration without one, and still drops the pairing session', async () => {
        await store.putPairing(contractPairing());
        await store.markRevoked(LATER);
        expect(await store.getRegistration()).toBeNull();
        expect(await store.getPairing()).toBeNull();
      });
    });

    describe('the staging record', () => {
      it('is stored, replaced, read back after a restart and removed', async () => {
        await store.replaceRegistration(contractRegistration());
        const first = contractStaging(contractScheduledManifest(1));
        await store.putStaging(first);
        expect(await store.getStaging()).toEqual(first);

        const second = contractStaging(contractManifest(2), {
          phase: 'failed',
          assetsDone: 1,
        });
        await store.putStaging(second);
        expect(await store.getStaging()).toEqual(second);
        await restart();
        expect(await store.getStaging()).toEqual(second);

        await store.clearStaging();
        expect(await store.getStaging()).toBeNull();
        // Removing what is not there is not an error.
        await store.clearStaging();
        await restart();
        expect(await store.getStaging()).toBeNull();
      });

      it('leaves the registration and the active version alone', async () => {
        await registeredAndPlaying();
        await store.putStaging(contractStaging(contractManifest(3)));
        await store.clearStaging();
        expect(await store.getRegistration()).toEqual(contractRegistration());
        expect((await store.getActive())?.manifest).toEqual(contractManifest(1));
      });
    });

    describe('activation', () => {
      it('writes the active version and removes the staging record together', async () => {
        await store.replaceRegistration(contractRegistration());
        const manifest = contractScheduledManifest(1);
        await store.putStaging(contractStaging(manifest, { phase: 'ready', assetsDone: 2 }));

        expect(await store.activate(REGISTRATION_A, manifest, AT)).toBe(true);
        expect(await store.getActive()).toEqual({ manifest, activatedAt: AT });
        expect(await store.getStaging()).toBeNull();

        await restart();
        expect(await store.getActive()).toEqual({ manifest, activatedAt: AT });
        expect(await store.getStaging()).toBeNull();
      });

      it('replaces the version that was active', async () => {
        await registeredAndPlaying();
        expect(await store.activate(REGISTRATION_A, contractManifest(2), LATER)).toBe(true);
        expect(await store.getActive()).toEqual({
          manifest: contractManifest(2),
          activatedAt: LATER,
        });
        expect(await store.getStaging()).toBeNull();
      });

      it('keeps a manifest of version 6, with its web item, active and staged, across a restart', async () => {
        // Every store keeps it: the browser's, and since release 0.9.0 the device's (0.8.0's
        // supervisor read such a record and refused to write one, design 7.3).
        const manifest = contractWebManifest(1);
        const staging = contractStaging(contractWebManifest(2));
        await store.replaceRegistration(contractRegistration());
        expect(await store.activate(REGISTRATION_A, manifest, AT)).toBe(true);
        await store.putStaging(staging);
        await restart();
        expect(await store.getActive()).toEqual({ manifest, activatedAt: AT });
        expect(await store.getStaging()).toEqual(staging);
      });

      it('keeps a manifest of version 7, with maps that take touch and one that does not, active and staged, across a restart', async () => {
        // Every store keeps it: the browser's, and since release 0.11.0 the device's (0.10.0's
        // supervisor read such a record and refused to write one, design 7.3).
        const manifest = contractTouchManifest(1);
        const staging = contractStaging(contractTouchManifest(2));
        await store.replaceRegistration(contractRegistration());
        expect(await store.activate(REGISTRATION_A, manifest, AT)).toBe(true);
        await store.putStaging(staging);
        await restart();
        expect(await store.getActive()).toEqual({ manifest, activatedAt: AT });
        expect(await store.getStaging()).toEqual(staging);
      });

      it('is refused with no registration, and stores nothing', async () => {
        expect(await store.activate(REGISTRATION_A, contractManifest(1), AT)).toBe(false);
        expect(await store.getActive()).toBeNull();
      });

      it('is refused for another registration or another display, changing nothing', async () => {
        await registeredAndPlaying();
        const staging = await store.getStaging();

        expect(await store.activate(REGISTRATION_B, contractManifest(2), LATER)).toBe(false);
        expect(await store.activate(REGISTRATION_A, contractManifest(2, DISPLAY_B), LATER)).toBe(
          false,
        );

        expect(await store.getActive()).toEqual({ manifest: contractManifest(1), activatedAt: AT });
        expect(await store.getStaging()).toEqual(staging);
        await restart();
        expect(await store.getActive()).toEqual({ manifest: contractManifest(1), activatedAt: AT });
        expect(await store.getStaging()).toEqual(staging);
      });

      it('is refused once the registration is revoked', async () => {
        await registeredAndPlaying();
        await store.markRevoked(LATER);
        expect(await store.activate(REGISTRATION_A, contractManifest(2), LATER)).toBe(false);
        expect(await store.getActive()).toBeNull();
      });
    });

    describe('the heartbeat sequence', () => {
      it('gives whole numbers, never less than the clock it is given', async () => {
        const first = await store.nextHeartbeatSeq(1_800_000_000_000.75);
        expect(Number.isSafeInteger(first)).toBe(true);
        expect(first).toBeGreaterThanOrEqual(1_800_000_000_000);
        const later = await store.nextHeartbeatSeq(1_800_000_090_000);
        expect(later).toBeGreaterThanOrEqual(1_800_000_090_000);
      });

      it('increases while the clock stands still and when it goes backwards', async () => {
        const a = await store.nextHeartbeatSeq(1_800_000_000_000);
        const b = await store.nextHeartbeatSeq(1_800_000_000_000);
        const c = await store.nextHeartbeatSeq(1_700_000_000_000);
        const d = await store.nextHeartbeatSeq(0);
        expect(b).toBeGreaterThan(a);
        expect(c).toBeGreaterThan(b);
        expect(d).toBeGreaterThan(c);
      });

      it('increases across restarts, whatever the clock says afterwards', async () => {
        const seen: number[] = [];
        seen.push(await store.nextHeartbeatSeq(1_800_000_000_000));
        seen.push(await store.nextHeartbeatSeq(1_800_000_015_000));
        await restart();
        seen.push(await store.nextHeartbeatSeq(1_700_000_000_000));
        seen.push(await store.nextHeartbeatSeq(1_700_000_000_000));
        await restart();
        await restart();
        seen.push(await store.nextHeartbeatSeq(1_800_000_030_000));
        seen.push(await store.nextHeartbeatSeq(1));
        for (let at = 1; at < seen.length; at += 1) {
          expect(seen[at]).toBeGreaterThan(seen[at - 1] ?? Infinity);
        }
      });

      it('gives calls made at the same time different numbers', async () => {
        const numbers = await Promise.all(
          Array.from({ length: 12 }, () => store.nextHeartbeatSeq(1_800_000_000_000)),
        );
        expect(new Set(numbers).size).toBe(numbers.length);
        expect(await store.nextHeartbeatSeq(1_800_000_000_000)).toBeGreaterThan(
          Math.max(...numbers),
        );
      });

      it('starts with a small clock too', async () => {
        const first = await store.nextHeartbeatSeq(0);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(await store.nextHeartbeatSeq(0)).toBeGreaterThan(first);
      });
    });

    describe('the stored errors', () => {
      it('are stored as a list, replaced as a list, and read back after a restart', async () => {
        await store.putErrors([contractError(1), contractError(2)]);
        expect(await store.getErrors()).toEqual([contractError(1), contractError(2)]);
        await store.putErrors([contractError(3)]);
        expect(await store.getErrors()).toEqual([contractError(3)]);
        await restart();
        expect(await store.getErrors()).toEqual([contractError(3)]);
        await store.putErrors([]);
        expect(await store.getErrors()).toEqual([]);
      });
    });

    describe('the pairing session', () => {
      it('is stored, replaced, read back after a restart and removed', async () => {
        await store.putPairing(contractPairing());
        expect(await store.getPairing()).toEqual(contractPairing());
        const next = contractPairing({ code: 'WXYZ2345', pollIntervalMs: 5000 });
        await store.putPairing(next);
        await restart();
        expect(await store.getPairing()).toEqual(next);

        await store.clearPairing();
        expect(await store.getPairing()).toBeNull();
        await store.clearPairing();
        await restart();
        expect(await store.getPairing()).toBeNull();
      });

      it('leaves every other record alone', async () => {
        await registeredAndPlaying();
        await store.putErrors([contractError(1)]);
        await store.putPairing(contractPairing());
        await store.clearPairing();
        expect(await store.getRegistration()).toEqual(contractRegistration());
        expect((await store.getActive())?.manifest).toEqual(contractManifest(1));
        expect((await store.getStaging())?.manifest).toEqual(contractManifest(2));
        expect(await store.getErrors()).toEqual([contractError(1)]);
      });
    });

    describe('the clock', () => {
      it('is stored, replaced and read back after a restart', async () => {
        await store.putClock(contractClock(1));
        expect(await store.getClock()).toEqual(contractClock(1));
        // The store keeps what it is given, a floor earlier than the one before included: the
        // player decides whether its clock may go back (apps/player-web/src/core/clock.ts).
        const earlier = contractClock(0, { floorMs: CLOCK_MIN_MS, offsetMs: 0 });
        await store.putClock(earlier);
        await restart();
        expect(await store.getClock()).toEqual(earlier);
        const extremes = { floorMs: CLOCK_MAX_MS, offsetMs: -CLOCK_MAX_MS };
        await store.putClock(extremes);
        await restart();
        expect(await store.getClock()).toEqual(extremes);
      });

      it('leaves every other record alone, and is left alone by them', async () => {
        await registeredAndPlaying();
        await store.putErrors([contractError(1)]);
        await store.putPairing(contractPairing());
        await store.putClock(contractClock(2));
        expect(await store.getRegistration()).toEqual(contractRegistration());
        expect((await store.getActive())?.manifest).toEqual(contractManifest(1));
        expect((await store.getStaging())?.manifest).toEqual(contractManifest(2));
        expect(await store.getPairing()).toEqual(contractPairing());
        expect(await store.getErrors()).toEqual([contractError(1)]);

        await store.nextHeartbeatSeq(1_800_000_000_000);
        await store.clearPairing();
        await store.putErrors([]);
        expect(await store.activate(REGISTRATION_A, contractManifest(3), LATER)).toBe(true);
        await store.clearStaging();
        expect(await store.getClock()).toEqual(contractClock(2));
      });

      it('refuses a record that does not match its schema, and changes nothing', async () => {
        await store.putClock(contractClock(3));
        const invalid: readonly unknown[] = [
          // Before any time a correct clock reads: what a device without a clock battery shows.
          { floorMs: Date.UTC(2001, 0, 1), offsetMs: 0 },
          { floorMs: CLOCK_MAX_MS + 1, offsetMs: 0 },
          { floorMs: Date.UTC(2026, 10, 14) + 0.5, offsetMs: 0 },
          { floorMs: Date.UTC(2026, 10, 14), offsetMs: CLOCK_MAX_MS + 1 },
          { floorMs: Date.UTC(2026, 10, 14), offsetMs: Number.NaN },
          { floorMs: '2026-11-14T00:00:00.000Z', offsetMs: 0 },
          { floorMs: Date.UTC(2026, 10, 14) },
          { ...contractClock(), extra: true },
        ];
        for (const record of invalid) {
          await expect(store.putClock(unchecked<ClockRecord>(record))).rejects.toThrow();
        }
        expect(await store.getClock()).toEqual(contractClock(3));
        await restart();
        expect(await store.getClock()).toEqual(contractClock(3));
      });
    });

    it('reads everything back together after a restart', async () => {
      await registeredAndPlaying();
      await store.putPairing(contractPairing());
      await store.putErrors([contractError(1)]);
      await store.putClock(contractClock());
      const seq = await store.nextHeartbeatSeq(1_800_000_000_000);
      await restart();
      expect(await store.getRegistration()).toEqual(contractRegistration());
      expect(await store.getActive()).toEqual({ manifest: contractManifest(1), activatedAt: AT });
      expect(await store.getStaging()).toEqual(contractStaging(contractManifest(2)));
      expect(await store.getPairing()).toEqual(contractPairing());
      expect(await store.getErrors()).toEqual([contractError(1)]);
      expect(await store.getClock()).toEqual(contractClock());
      expect(await store.nextHeartbeatSeq(1_800_000_000_000)).toBeGreaterThan(seq);
    });

    it('never hands back a record that does not match its schema', async () => {
      await store.replaceRegistration(contractRegistration());
      // Either the put is refused or the record reads as absent: each implementation says which.
      const staging = unchecked<StagingRecord>({
        ...contractStaging(contractManifest(1)),
        phase: 'unknown-phase',
      });
      await store.putStaging(staging).catch(() => undefined);
      expect(await store.getStaging()).not.toEqual(staging);

      const pairing = unchecked<PairingRecord>({ ...contractPairing(), code: 'lowercase' });
      await store.putPairing(pairing).catch(() => undefined);
      expect(await store.getPairing()).not.toEqual(pairing);

      const errors = unchecked<PlayerError[]>([{ ...contractError(1), code: 'not-a-code' }]);
      await store.putErrors(errors).catch(() => undefined);
      expect(await store.getErrors()).not.toEqual(errors);
    });
  });
}
