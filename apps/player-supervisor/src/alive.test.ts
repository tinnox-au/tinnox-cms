// The page's alive report (docs/linux-player-build-plan.md, step 9): POST /local/alive records
// the time and the coarse state, and GET /local/health shows them. The watchdog (step 12) hears of
// each accepted report, and of nothing else.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALIVE_PATH, HEALTH_PATH, HealthResponseSchema } from '@tinnox/player-state/alive-route';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aliveRoute, AliveTracker, type AliveReport } from './alive.ts';
import { startSupervisorServer, type RunningSupervisor } from './server.ts';
import { sameOriginHeaders } from './state-client.test-support.ts';
import { captureLog, type CapturedLog } from './state.test-support.ts';
import { request, type RawResponse } from './test-http.test-support.ts';

/** A wall clock and a monotonic clock the test moves by hand. */
function manualClocks(): { now: () => Date; elapsed: () => number; advance(ms: number): void } {
  let wall = Date.parse('2026-12-01T10:00:00.000Z');
  let monotonic = 5_000;
  return {
    now: () => new Date(wall),
    elapsed: () => monotonic,
    advance: (ms) => {
      wall += ms;
      monotonic += ms;
    },
  };
}

describe('the alive report', () => {
  let dir: string;
  let server: RunningSupervisor;
  let clocks: ReturnType<typeof manualClocks>;
  let captured: CapturedLog;
  /** The reports the watchdog heard of. */
  let heard: number;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'supervisor-alive-'));
    clocks = manualClocks();
    captured = captureLog();
    const alive = new AliveTracker(clocks);
    heard = 0;
    alive.onReport(() => {
      heard += 1;
    });
    server = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir: dir,
      log: captured.log,
      routes: [aliveRoute(alive, captured.log)],
      alive,
      closeGraceMs: 100,
    });
  });

  afterEach(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const report = (body: string, headers = sameOriginHeaders(server.port)): Promise<RawResponse> =>
    request(server.port, {
      method: 'POST',
      target: ALIVE_PATH,
      headers: [...headers, ['Content-Type', 'application/json']],
      body,
    });

  async function health(): Promise<unknown> {
    const response = await request(server.port, {
      target: HEALTH_PATH,
      headers: [['Host', `127.0.0.1:${server.port}`]],
    });
    expect(response.status).toBe(200);
    return HealthResponseSchema.parse(JSON.parse(response.body));
  }

  it('shows no report in the health answer until the page has sent one', async () => {
    expect(await health()).toEqual({ status: 'ok', alive: null });
  });

  it('records the time and the state, and the health answer shows how long ago', async () => {
    const response = await report('{"state":"playing"}');
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({});
    expect(await health()).toEqual({
      status: 'ok',
      alive: { state: 'playing', at: '2026-12-01T10:00:00.000Z', ageMs: 0 },
    });

    clocks.advance(12_345);
    expect(await health()).toEqual({
      status: 'ok',
      alive: { state: 'playing', at: '2026-12-01T10:00:00.000Z', ageMs: 12_345 },
    });

    expect((await report('{"state":"idle"}')).status).toBe(200);
    expect(await health()).toEqual({
      status: 'ok',
      alive: { state: 'idle', at: '2026-12-01T10:00:12.345Z', ageMs: 0 },
    });
  });

  it('logs the state when it changes, not every report', async () => {
    for (const state of ['pairing', 'pairing', 'idle', 'idle', 'playing']) {
      expect((await report(JSON.stringify({ state }))).status).toBe(200);
    }
    const states = captured
      .events()
      .filter((event) => event.event === 'player_state')
      .map((event) => event['state']);
    expect(states).toEqual(['pairing', 'idle', 'playing']);
  });

  it('keeps what a touch image’s page says of itself, with its time, and logs only a change', async () => {
    const page = { visible: true, focused: false, touchPoints: 10 };
    const send = async (more: object): Promise<void> => {
      expect((await report(JSON.stringify({ state: 'playing', ...more }))).status).toBe(200);
      clocks.advance(10_000);
    };
    // A page of an older build, or of an image without touch, says nothing of it.
    await send({});
    expect(await health()).not.toHaveProperty('page');
    await send({ page });
    await send({ page });
    await send({ page: { ...page, focused: true } });
    await send({ page: { ...page, focused: true, visible: false } });
    await send({ page: { ...page, focused: true, visible: false } });
    expect(await health()).toMatchObject({
      page: { visible: false, focused: true, touchPoints: 10, at: '2026-12-01T10:00:50.000Z' },
    });
    // A page that loads again says nothing until it has asked about the image.
    await send({});
    expect(await health()).toMatchObject({ page: { at: '2026-12-01T10:00:50.000Z' } });
    await send({ page: { ...page, focused: true, visible: false } });
    expect(
      captured
        .events()
        .filter(({ event }) => event === 'player_page')
        .map(({ visible, focused, touchPoints }) => [visible, focused, touchPoints]),
    ).toEqual([
      [true, false, 10],
      [true, true, 10],
      [false, true, 10],
    ]);
    // The watchdog hears of a report, whatever it says of the page.
    expect(heard).toBe(8);
  });

  it('logs a page whose facts keep changing at most 30 times an hour, and says which line is the last', async () => {
    const page = { visible: true, focused: false, touchPoints: 10 };
    const lines = () => captured.events().filter(({ event }) => event === 'player_page');
    // Two loads of the page that say different things, each every ten seconds: a change at
    // every report, for as long as both run.
    for (let n = 0; n < 360; n += 1) {
      await report(JSON.stringify({ state: 'playing', page: { ...page, visible: n % 2 === 0 } }));
      clocks.advance(10_000);
    }
    expect(lines()).toHaveLength(30);
    expect(lines().map(({ noMoreThisHour }) => noMoreThisHour === true)).toEqual([
      ...Array.from({ length: 29 }, () => false),
      true,
    ]);
    // What the page last said is kept all the same, and the next hour has its lines again.
    expect(await health()).toMatchObject({ page: { visible: false } });
    await report(JSON.stringify({ state: 'playing', page }));
    expect(lines()).toHaveLength(31);
  });

  it.each([
    ['not JSON', 'alive'],
    ['a state that is not a phase', '{"state":"dancing"}'],
    ['a field more', '{"state":"playing","registration":"x"}'],
    ['no state', '{}'],
    ['half of what a page says of itself', '{"state":"playing","page":{"visible":true}}'],
  ])('refuses %s and records nothing', async (_name, body) => {
    const response = await report(body);
    expect(response.status).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: 'invalid_request' });
    expect(await health()).toEqual({ status: 'ok', alive: null });
  });

  it('refuses a report without the header only the device’s own page can send', async () => {
    const withoutHeader = sameOriginHeaders(server.port).filter(
      ([name]) => name !== 'X-Tinnox-Local',
    );
    const response = await report('{"state":"playing"}', withoutHeader);
    expect(response.status).toBe(403);
    expect(await health()).toEqual({ status: 'ok', alive: null });
    expect(heard).toBe(0);
  });

  it('refuses a report from another origin', async () => {
    const response = await report('{"state":"playing"}', [
      ['Host', `127.0.0.1:${server.port}`],
      ['Origin', 'http://evil.example'],
      ['X-Tinnox-Local', '1'],
    ]);
    expect(response.status).toBe(403);
    expect(await health()).toEqual({ status: 'ok', alive: null });
    expect(heard).toBe(0);
  });

  it('refuses a body larger than a report needs', async () => {
    const response = await report(JSON.stringify({ state: 'playing', pad: 'x'.repeat(2_000) }));
    expect(response.status).toBe(413);
    expect(heard).toBe(0);
  });

  it('tells the watchdog of each accepted report, and of no refused one', async () => {
    expect((await report('{"state":"playing"}')).status).toBe(200);
    expect((await report('{"state":"playing"}')).status).toBe(200);
    expect((await report('{"state":"dancing"}')).status).toBe(400);
    expect((await report('not json')).status).toBe(400);
    expect(heard).toBe(2);
  });
});

describe('the alive report of a release (step 15)', () => {
  let dir: string;
  let server: RunningSupervisor;
  let captured: CapturedLog;
  let heard: number;
  let counted: AliveReport[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'supervisor-alive-'));
    captured = captureLog();
    const alive = new AliveTracker();
    heard = 0;
    counted = [];
    alive.onReport(() => {
      heard += 1;
    });
    server = await startSupervisorServer({
      host: '127.0.0.1',
      port: 0,
      bundleDir: dir,
      log: captured.log,
      routes: [
        aliveRoute(alive, captured.log, {
          sequence: 13,
          onReport: (one) => counted.push(one),
        }),
      ],
      alive,
      closeGraceMs: 100,
    });
  });

  afterEach(async () => {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const report = (body: unknown): Promise<RawResponse> =>
    request(server.port, {
      method: 'POST',
      target: ALIVE_PATH,
      headers: [...sameOriginHeaders(server.port), ['Content-Type', 'application/json']],
      body: JSON.stringify(body),
    });

  it('counts a report of its own sequence, with the idle reason', async () => {
    expect((await report({ state: 'playing', sequence: 13 })).status).toBe(200);
    expect((await report({ state: 'idle', sequence: 13, reason: 'nothing_due' })).status).toBe(200);
    expect(heard).toBe(2);
    expect(counted).toEqual([
      { state: 'playing', reason: null },
      { state: 'idle', reason: 'nothing_due' },
    ]);
  });

  it('answers 409 to a report of another sequence, or of none, and tells nobody', async () => {
    for (const body of [{ state: 'playing', sequence: 12 }, { state: 'playing' }]) {
      const response = await report(body);
      expect(response.status).toBe(409);
      expect(JSON.parse(response.body)).toEqual({ error: 'other_release' });
    }
    expect(heard).toBe(0);
    expect(counted).toEqual([]);
    // Logged once a run, with the sequence the page sent: a number, never the body.
    expect(captured.events().filter((e) => e.event === 'alive_other_release')).toEqual([
      expect.objectContaining({ sequence: 12 }),
    ]);
  });
});
