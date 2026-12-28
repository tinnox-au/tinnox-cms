import {
  HeartbeatV1Schema,
  HeartbeatV2Schema,
  HeartbeatV3Schema,
  HeartbeatV4Schema,
  type Heartbeat,
  type HeartbeatResponse,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorLog, PlayerFault, RevokedError, sanitiseMessage, toPlayerError } from './errors.ts';
import { DISPLAY_ID, makeAsset, makeManifest, MemoryStateStore } from './fakes.test-support.ts';
import { buildHeartbeat, HeartbeatLoop, type HeartbeatSnapshot } from './heartbeat.ts';
import { sleep } from './timing.ts';

const PUB = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6b';
/** The page's run (docs/licence-copied-players-design.md section 6.2). */
const RUN = '6c0e7d4b-1a2f-4c3d-8e9f-0a1b2c3d4e5f';

function snapshot(overrides: Partial<HeartbeatSnapshot> = {}): HeartbeatSnapshot {
  return {
    displayId: DISPLAY_ID,
    downloadedPublicationId: PUB,
    rendering: { publicationId: PUB, itemIndex: 2 },
    playerState: 'playing',
    staging: null,
    errors: [],
    version: 'player-web/test',
    storagePersisted: false,
    online: true,
    emergencyId: null,
    sound: 'muted',
    ...overrides,
  };
}

describe('buildHeartbeat', () => {
  it('produces a report the shared schema accepts', () => {
    const hb = buildHeartbeat(snapshot(), 42, '2026-11-14T03:00:00.000Z', 1, RUN);
    expect(HeartbeatV1Schema.safeParse(hb).success).toBe(true);
    expect(hb).toMatchObject({
      seq: 42,
      displayId: DISPLAY_ID,
      downloadedPublicationId: PUB,
      activePublicationId: PUB,
      activeItemIndex: 2,
      playerState: 'playing',
    });
  });

  it('never claims to be playing with nothing on screen', () => {
    const hb = buildHeartbeat(snapshot({ rendering: null }), 1, '2026-11-14T03:00:00.000Z', 1, RUN);
    expect(hb.playerState).toBe('idle');
    expect(hb.activePublicationId).toBeNull();
    expect(hb.activeItemIndex).toBeNull();
    // Downloaded and on-screen are reported independently.
    expect(hb.downloadedPublicationId).toBe(PUB);
  });

  it('reports the error state and an update in progress', async () => {
    const manifest = makeManifest([(await makeAsset(1)).asset]);
    const hb = buildHeartbeat(
      snapshot({
        rendering: null,
        playerState: 'error',
        staging: { manifest, phase: 'downloading', assetsDone: 0, assetsTotal: 1 },
      }),
      1,
      '2026-11-14T03:00:00.000Z',
      1,
      RUN,
    );
    expect(hb.playerState).toBe('error');
    expect(hb.staging).toEqual({
      publicationId: manifest.publicationId,
      phase: 'downloading',
      assetsDone: 0,
      assetsTotal: 1,
    });
  });
});

describe('error list', () => {
  const at = '2026-11-14T03:00:00.000Z';
  it('is bounded, newest first', () => {
    const log = new ErrorLog();
    for (let i = 0; i < 40; i += 1) {
      log.add({
        code: i % 2 === 0 ? 'network_error' : 'download_failed',
        message: `n${i}`,
        at,
        publicationId: null,
        assetId: null,
      });
    }
    expect(log.list()).toHaveLength(10);
    expect(log.list()[0]?.message).toBe('n39');
    expect(
      HeartbeatV1Schema.safeParse(buildHeartbeat(snapshot({ errors: log.list() }), 1, at, 1, RUN))
        .success,
    ).toBe(true);
  });

  it('collapses a repeating problem into one entry', () => {
    const log = new ErrorLog();
    for (let i = 0; i < 100; i += 1) {
      log.add({
        code: 'network_error',
        message: `attempt ${i}`,
        at,
        publicationId: null,
        assetId: null,
      });
    }
    expect(log.list()).toHaveLength(1);
    expect(log.list()[0]?.message).toBe('attempt 99');
  });

  it('never carries a URL, a signature or a token', () => {
    const token = 'k'.repeat(43);
    const text = sanitiseMessage(
      `GET http://localhost:4000/player/media/abc?exp=1&sig=${token} failed; bearer ${token}; blob:http://x/1`,
    );
    expect(text).not.toContain('http');
    expect(text).not.toContain('sig=');
    expect(text).not.toContain(token);
    expect(text).not.toContain('blob:');
    const error = toPlayerError(new Error(`fetch https://api.example/x?sig=${token}`), {
      at,
      publicationId: null,
    });
    expect(error.message).toBe('fetch [url]');
  });

  it('bounds the message length', () => {
    expect(sanitiseMessage('x '.repeat(1000)).length).toBeLessThanOrEqual(300);
  });

  it('maps faults and quota errors to protocol codes', () => {
    expect(
      toPlayerError(new PlayerFault('decode_failed', 'm', { assetId: 'a' }), {
        at,
        publicationId: 'p',
      }),
    ).toMatchObject({
      code: 'decode_failed',
      assetId: 'a',
      publicationId: 'p',
    });
    const quota = new Error('full');
    quota.name = 'QuotaExceededError';
    expect(toPlayerError(quota, { at, publicationId: null }).code).toBe('quota_exceeded');
    expect(toPlayerError('odd', { at, publicationId: null }).code).toBe('internal_error');
  });
});

describe('HeartbeatLoop', () => {
  let abort: AbortController;
  let state: MemoryStateStore;
  let sent: Heartbeat[];
  let failWith: Error | null;
  let current: HeartbeatSnapshot | null;
  let revoked: number;

  const response = (next = 15_000): HeartbeatResponse => ({
    accepted: true,
    ignoredReason: null,
    desiredPublicationId: PUB,
    serverTime: '2026-11-14T03:00:00.000Z',
    nextHeartbeatInMs: next,
  });

  function loop(): HeartbeatLoop {
    return new HeartbeatLoop({
      state,
      snapshot: async () => current,
      send: async (hb) => {
        if (failWith !== null) throw failWith;
        sent.push(hb);
        return response();
      },
      clock: { now: () => Date.now() },
      run: RUN,
      sleep,
      random: () => 0.5,
      signal: abort.signal,
      onRevoked: () => {
        revoked += 1;
      },
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T03:00:00.000Z'));
    abort = new AbortController();
    state = new MemoryStateStore();
    sent = [];
    failWith = null;
    current = snapshot();
    revoked = 0;
  });
  afterEach(() => {
    abort.abort();
    vi.useRealTimers();
  });

  it('sends at once, then every interval, with strictly increasing seq', async () => {
    loop().start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sent).toHaveLength(3);
    const seqs = sent.map((h) => h.seq);
    expect(seqs[1]!).toBeGreaterThan(seqs[0]!);
    expect(seqs[2]!).toBeGreaterThan(seqs[1]!);
  });

  it('keeps seq increasing across a restart and when the clock steps back', async () => {
    const a = await state.nextHeartbeatSeq(Date.now());
    const b = await state.nextHeartbeatSeq(Date.now());
    const c = await state.nextHeartbeatSeq(Date.now() - 3_600_000);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it('reports a state change soon, but not more often than the minimum gap', async () => {
    const l = loop();
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 20; i += 1) l.notifyChange();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(2);
  });

  it('queues nothing while offline and sends only the current state on reconnect', async () => {
    const l = loop();
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    failWith = new PlayerFault('network_error', 'heartbeat: server unreachable');
    // Ten minutes offline with many state changes.
    for (let i = 0; i < 60; i += 1) {
      current = snapshot({ rendering: { publicationId: PUB, itemIndex: i % 3 } });
      l.notifyChange();
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(sent).toHaveLength(1);
    expect(l.status.consecutiveFailures).toBeGreaterThan(3);
    failWith = null;
    current = snapshot({ rendering: { publicationId: PUB, itemIndex: 7 } });
    await vi.advanceTimersByTimeAsync(60_000);
    // Exactly the reports made after reconnecting; each shows the state at send time.
    const afterReconnect = sent.slice(1);
    expect(afterReconnect.length).toBeGreaterThanOrEqual(1);
    expect(afterReconnect.length).toBeLessThanOrEqual(5);
    expect(afterReconnect.every((h) => h.activeItemIndex === 7)).toBe(true);
    expect(l.status.consecutiveFailures).toBe(0);
  });

  it('backs off while the server is unreachable instead of retrying every change', async () => {
    let attempts = 0;
    const l = new HeartbeatLoop({
      state,
      snapshot: async () => current,
      send: async () => {
        attempts += 1;
        throw new PlayerFault('network_error', 'down');
      },
      clock: { now: () => Date.now() },
      run: RUN,
      sleep,
      random: () => 1,
      signal: abort.signal,
      onRevoked: () => undefined,
    });
    l.start();
    for (let i = 0; i < 600; i += 1) {
      l.notifyChange();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    // Ten minutes: at most one attempt per 5 s even with a change every second.
    expect(attempts).toBeLessThanOrEqual(121);
    expect(attempts).toBeGreaterThanOrEqual(10);
  });

  it('stops and signals revocation on 401', async () => {
    failWith = new RevokedError();
    loop().start();
    await vi.advanceTimersByTimeAsync(0);
    expect(revoked).toBe(1);
    failWith = null;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent).toHaveLength(0);
  });

  it('sends nothing when there is no registration to report for', async () => {
    current = null;
    loop().start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(0);
  });
});

describe('heartbeat versions 4, 3 and 2 and the fall-back one step at a time', () => {
  const MESSAGE_ID = '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61';
  let abort: AbortController;
  let state: MemoryStateStore;

  const reply = (): HeartbeatResponse => ({
    accepted: true,
    ignoredReason: null,
    desiredPublicationId: PUB,
    serverTime: '2026-11-14T03:00:00.000Z',
    nextHeartbeatInMs: 15_000,
  });

  /** A loop whose server answers each report with `answer`. */
  function loopWith(
    answer: (hb: Heartbeat) => HeartbeatResponse,
    extra: {
      current?: () => HeartbeatSnapshot;
      monotonic?: () => number;
      startVersion?: 1 | 2 | 3 | 4;
    } = {},
  ) {
    const sent: Heartbeat[] = [];
    const refused: string[] = [];
    const responses: { version: number; atMs: number }[] = [];
    const failures: string[] = [];
    const versions: number[] = [];
    const loop = new HeartbeatLoop({
      state,
      snapshot: async () => (extra.current ?? (() => snapshot()))(),
      send: async (hb) => {
        sent.push(hb);
        return answer(hb);
      },
      clock: { now: () => Date.now() },
      ...(extra.monotonic === undefined ? {} : { monotonic: { now: extra.monotonic } }),
      ...(extra.startVersion === undefined ? {} : { startVersion: extra.startVersion }),
      run: RUN,
      sleep,
      random: () => 0.5,
      signal: abort.signal,
      onRevoked: () => undefined,
      onResponse: (_response, sentInfo) => responses.push(sentInfo),
      onVersionRefused: (error) => refused.push(error.message),
      onVersion: (version) => versions.push(version),
      onSendFailure: (error) => failures.push(error.message),
    });
    return { loop, sent, refused, responses, failures, versions };
  }

  const status = (code: number, what = 'heartbeat'): PlayerFault =>
    new PlayerFault('network_error', `${what}: HTTP ${String(code)}`, { status: code });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T03:00:00.000Z'));
    abort = new AbortController();
    state = new MemoryStateStore();
  });
  afterEach(() => {
    abort.abort();
    vi.useRealTimers();
  });

  it('builds version 2 with the message on screen, and version 1 without the field', () => {
    const at = '2026-11-14T03:00:00.000Z';
    const v2 = buildHeartbeat(snapshot({ emergencyId: MESSAGE_ID }), 1, at, 2, RUN);
    expect(HeartbeatV2Schema.parse(v2)).toMatchObject({
      schemaVersion: 2,
      emergency: { id: MESSAGE_ID },
    });
    expect(buildHeartbeat(snapshot(), 1, at, 2, RUN)).toMatchObject({ emergency: null });
    const v1 = buildHeartbeat(snapshot({ emergencyId: MESSAGE_ID }), 1, at, 1, RUN);
    expect(HeartbeatV1Schema.parse(v1)).not.toHaveProperty('emergency');
  });

  it('builds version 3 with the run, and versions 2 and 1 without it', () => {
    const at = '2026-11-14T03:00:00.000Z';
    const v3 = buildHeartbeat(snapshot({ emergencyId: MESSAGE_ID }), 1, at, 3, RUN);
    expect(HeartbeatV3Schema.parse(v3)).toMatchObject({
      schemaVersion: 3,
      emergency: { id: MESSAGE_ID },
      run: RUN,
    });
    expect(buildHeartbeat(snapshot(), 1, at, 2, RUN)).not.toHaveProperty('run');
    expect(buildHeartbeat(snapshot(), 1, at, 1, RUN)).not.toHaveProperty('run');
  });

  it('builds version 4 with the sound, and the versions below it without', () => {
    const at = '2026-11-14T03:00:00.000Z';
    const v4 = buildHeartbeat(
      snapshot({ emergencyId: MESSAGE_ID, sound: 'blocked' }),
      1,
      at,
      4,
      RUN,
    );
    expect(HeartbeatV4Schema.parse(v4)).toMatchObject({
      schemaVersion: 4,
      emergency: { id: MESSAGE_ID },
      run: RUN,
      sound: 'blocked',
    });
    for (const version of [1, 2, 3] as const)
      expect(buildHeartbeat(snapshot(), 1, at, version, RUN)).not.toHaveProperty('sound');
  });

  it('sends version 4 from the start, with the same run in every report', async () => {
    const { loop, sent, responses } = loopWith(() => reply());
    loop.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.length).toBeGreaterThan(3);
    expect(sent.every((h) => h.schemaVersion === 4 && h.run === RUN)).toBe(true);
    expect(responses.every((r) => r.version === 4)).toBe(true);
    expect(loop.version).toBe(4);
  });

  it.each([
    [3, [4, 3]],
    [2, [4, 3, 2]],
    [1, [4, 3, 2, 1]],
  ])(
    'an API whose newest version is %d is reached step by step at once, each refusal said once, version 4 asked again once an hour and kept once taken',
    async (speaks, steps) => {
      let newest = speaks;
      const { loop, sent, refused, failures, versions } = loopWith((hb) => {
        if (hb.schemaVersion > newest) throw status(400);
        return reply();
      });
      const inV4 = () => sent.filter((h) => h.schemaVersion === 4).length;
      loop.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.map((h) => h.schemaVersion)).toEqual(steps);
      expect(versions).toEqual(steps.slice(1));
      expect(refused).toHaveLength(steps.length - 1);
      steps.slice(0, -1).forEach((version, i) => {
        expect(refused[i]).toContain(`refused version ${String(version)}`);
      });
      expect(refused.join(' ')).not.toContain(RUN);
      expect(failures).toEqual([]);
      expect(loop.version).toBe(speaks);
      await vi.advanceTimersByTimeAsync(59 * 60_000);
      expect(inV4()).toBe(1);
      // After the hour, one more try: refused again, said no more, and the same version stays.
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(inV4()).toBe(2);
      expect(refused).toHaveLength(steps.length - 1);
      expect(loop.version).toBe(speaks);
      // The API is updated: at the next hourly try the player is back on version 4 for good.
      newest = 4;
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(loop.version).toBe(4);
      expect(versions.at(-1)).toBe(4);
      const v4 = inV4();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(inV4()).toBeGreaterThan(v4 + 2);
    },
  );

  it('says that version 4 is gone although no older version gets an answer', async () => {
    const { loop, versions } = loopWith((hb) => {
      if (hb.schemaVersion === 4) throw status(400);
      throw status(503);
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(versions).toEqual([3]);
  });

  it('says that version 4 is gone at every refusal, not only at the first', async () => {
    let refuses = true;
    const { loop, versions } = loopWith((hb) => {
      if (hb.schemaVersion === 4 && refuses) throw status(400);
      return reply();
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    refuses = false;
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    refuses = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(versions).toEqual([3, 4, 3]);
  });

  it('from version 1, an API that gains version 2 is used, and version 4 is still asked for every hour', async () => {
    let newest = 1;
    const { loop, sent } = loopWith((hb) => {
      if (hb.schemaVersion > newest) throw status(400);
      return reply();
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.version).toBe(1);
    newest = 2;
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(loop.version).toBe(2);
    const v4 = sent.filter((h) => h.schemaVersion === 4).length;
    newest = 4;
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(sent.filter((h) => h.schemaVersion === 4).length).toBeGreaterThan(v4);
    expect(loop.version).toBe(4);
  });

  it('does not storm an API that refuses every version: one fall-back, then the ordinary backoff', async () => {
    const { loop, sent } = loopWith(() => {
      throw status(400);
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    for (const version of [4, 3, 2])
      expect(sent.filter((h) => h.schemaVersion === version)).toHaveLength(1);
    expect(sent.length).toBeLessThanOrEqual(30);
    expect(loop.status.consecutiveFailures).toBeGreaterThan(3);
  });

  it.each([
    ['a 500', status(500)],
    ['a 429', status(429)],
    ['no answer', new PlayerFault('network_error', 'heartbeat: server unreachable')],
  ])('keeps version 4 after %s: only a 400 means the API does not speak it', async (_n, error) => {
    let fail = true;
    const { loop, sent, refused } = loopWith(() => {
      if (fail) throw error;
      return reply();
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    fail = false;
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(refused).toEqual([]);
    expect(sent.every((h) => h.schemaVersion === 4)).toBe(true);
    expect(loop.version).toBe(4);
  });

  it('started in version 2, sends it and passes on the version and the monotonic time of sending', async () => {
    let mono = 50_000;
    const { loop, sent, responses } = loopWith(() => reply(), {
      monotonic: () => (mono += 7),
      startVersion: 2,
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((h) => h.schemaVersion)).toEqual([2]);
    expect(responses).toEqual([{ version: 2, atMs: 50_007 }]);
    expect(loop.version).toBe(2);
  });

  it('new player, old server: a 400 to version 2 is said once, asked again at once in version 1, and version 2 only once an hour', async () => {
    let speaksV2 = false;
    const { loop, sent, refused, responses, failures } = loopWith(
      (hb) => {
        if (hb.schemaVersion === 2 && !speaksV2) throw status(400);
        return reply();
      },
      { startVersion: 2 },
    );
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((h) => h.schemaVersion)).toEqual([2, 1]);
    expect(sent[1]!.seq).toBeGreaterThan(sent[0]!.seq);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('version 2');
    expect(failures).toEqual([]);
    expect(loop.status.consecutiveFailures).toBe(0);
    expect(responses.map((r) => r.version)).toEqual([1]);
    // Most of an hour later: every report since in version 1, at the ordinary interval.
    await vi.advanceTimersByTimeAsync(59 * 60_000);
    expect(sent.filter((h) => h.schemaVersion === 2)).toHaveLength(1);
    expect(sent.length).toBeGreaterThan(200);
    expect(sent.length).toBeLessThan(270);
    expect(loop.version).toBe(1);
    // After the hour, one more report in version 2: refused again, and said no more.
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(sent.filter((h) => h.schemaVersion === 2)).toHaveLength(2);
    expect(refused).toHaveLength(1);
    expect(loop.version).toBe(1);
    // The server is updated: at the next hourly try the player is back on version 2 for good.
    speaksV2 = true;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(loop.version).toBe(2);
    const v2 = sent.filter((h) => h.schemaVersion === 2).length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.filter((h) => h.schemaVersion === 2).length).toBeGreaterThan(v2 + 2);
    expect(sent.at(-1)?.schemaVersion).toBe(2);
  });

  it('does not storm a server that refuses both versions: one fall-back, then the ordinary backoff', async () => {
    const { loop, sent, refused } = loopWith(
      () => {
        throw status(400);
      },
      { startVersion: 2 },
    );
    loop.start();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent.filter((h) => h.schemaVersion === 2)).toHaveLength(1);
    expect(refused).toHaveLength(1);
    // Backoff from 5 s to 60 s: some tens of attempts in ten minutes, not hundreds.
    expect(sent.length).toBeLessThanOrEqual(30);
    expect(loop.status.consecutiveFailures).toBeGreaterThan(3);
  });

  it.each([
    ['a 500', status(500)],
    ['a 503', status(503)],
    ['a 429', status(429)],
    ['a 409', status(409)],
    ['no answer', new PlayerFault('network_error', 'heartbeat: server unreachable')],
    [
      'a reply that is not a version 2 reply',
      new PlayerFault('internal_error', 'heartbeat: unexpected response shape'),
    ],
  ])(
    'keeps version 2 after %s: only a 400 means the server does not speak it',
    async (_name, error) => {
      let fail = true;
      const { loop, sent, refused } = loopWith(
        () => {
          if (fail) throw error;
          return reply();
        },
        { startVersion: 2 },
      );
      loop.start();
      await vi.advanceTimersByTimeAsync(0);
      fail = false;
      await vi.advanceTimersByTimeAsync(11 * 60_000);
      expect(refused).toEqual([]);
      expect(sent.every((h) => h.schemaVersion === 2)).toBe(true);
      expect(loop.version).toBe(2);
    },
  );

  it('reports the message drawn at the moment of sending', async () => {
    let on: string | null = null;
    const { loop, sent } = loopWith(() => reply(), {
      current: () => snapshot({ emergencyId: on }),
      startVersion: 2,
    });
    loop.start();
    await vi.advanceTimersByTimeAsync(0);
    on = MESSAGE_ID;
    loop.notifyChange();
    await vi.advanceTimersByTimeAsync(2_000);
    on = null;
    loop.notifyChange();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent.map((h) => (h.schemaVersion === 2 ? h.emergency : 'v1'))).toEqual([
      null,
      { id: MESSAGE_ID },
      null,
    ]);
  });
});
