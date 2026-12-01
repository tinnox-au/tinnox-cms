import fc from 'fast-check';
import type { HeartbeatV1 } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_RETRY_AFTER_MS } from '../core/retry-after.ts';
import { sleep } from '../core/timing.ts';
import { PlayerHttpApi, type FetchLike } from './api.ts';
import {
  earlyStartsWithoutGate,
  expectedHoldMs,
  gateCaseArb,
  GATE_ROUTES,
  headerOf,
  jumpsDuringHold,
  OK_ANSWER,
  UNREADABLE_RETRY_AFTER,
  type GateRoute,
} from './api.test-support.ts';

// Adoption plan step 43 (FCX-06), and D11: every run draws a fresh seed, and a failure prints the
// seed and the shrunk counterexample. A counterexample is committed below as a plain example test
// with its fix, never as a seed or path.

const ORIGIN = 'http://api.test';
const TOKEN = 'T'.repeat(43);
const PUB = '3b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a6b';
const START = Date.parse('2026-11-14T03:00:00.000Z');

/**
 * Moves the wall clock alone (Date) by `ms`. Under Vitest's fake timers, setSystemTime leaves the
 * timers and performance.now() where they are: the elapsed time the gate keeps its holds on.
 */
function jumpWallClock(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

function routeOf(url: string, method: string | undefined): GateRoute {
  const path = new URL(url).pathname;
  if (path === '/player/heartbeat') return 'heartbeat';
  if (path === '/player/manifest') return 'manifest';
  if (path === '/player/media-urls') return 'mediaUrls';
  if (path.startsWith('/player/media/')) return 'media';
  if (path === '/player/pairing' && method === 'POST') return 'pairing';
  if (path.startsWith('/player/pairing/')) return 'pairingPoll';
  throw new Error(`unexpected request ${method ?? 'GET'} ${path}`);
}

describe('Retry-After gate generators: self-checks', () => {
  it('a readable Retry-After asks for a wait within the bound, an unreadable one for none', () => {
    fc.assert(
      fc.property(gateCaseArb, (c) => {
        for (const answer of c.answers) {
          const header = headerOf(answer.retryAfter, START);
          const hold = expectedHoldMs(answer.retryAfter, START);
          expect(hold).toBeGreaterThanOrEqual(0);
          expect(hold).toBeLessThanOrEqual(MAX_RETRY_AFTER_MS);
          if (answer.retryAfter.kind === 'date')
            expect(Number.isNaN(Date.parse(header ?? ''))).toBe(false);
          if (answer.retryAfter.kind === 'unreadable') {
            expect(UNREADABLE_RETRY_AFTER).toContain(header);
            expect(hold).toBe(0);
          }
        }
      }),
    );
  });

  it('makes cases where the wall clock jumps back or forward while a route is held (TST-5)', () => {
    const cases = fc.sample(gateCaseArb, 400);
    const jumping = cases.filter((c) => jumpsDuringHold(c, START) > 0);
    // Not vacuous: a gate that kept its holds on the wall clock would be caught by a share of runs.
    expect(jumping.length).toBeGreaterThan(cases.length / 5);
    const jumps = jumping.flatMap((c) => c.steps.filter((step) => step.kind === 'jump'));
    expect(jumps.some((step) => step.ms < 0)).toBe(true);
    expect(jumps.some((step) => step.ms > 0)).toBe(true);
  });

  it('a jump moves the wall clock without the timers or the elapsed time (TST-5)', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(START);
      const elapsed = performance.now();
      let fired = false;
      setTimeout(() => {
        fired = true;
      }, 1_000);
      jumpWallClock(3_600_000);
      expect(Date.now()).toBe(START + 3_600_000);
      expect(performance.now()).toBe(elapsed);
      await vi.advanceTimersByTimeAsync(999);
      expect(fired).toBe(false);
      jumpWallClock(-7_200_000);
      expect(Date.now()).toBe(START - 3_600_000 + 999);
      await vi.advanceTimersByTimeAsync(1);
      expect(fired).toBe(true);
      expect(performance.now()).toBe(elapsed + 1_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('makes cases where a transport that ignored Retry-After would start a request too early', () => {
    const cases = fc.sample(gateCaseArb, 400);
    const catching = cases.filter((c) => earlyStartsWithoutGate(c, START) > 0);
    // Not vacuous: a good share of runs can catch a transport that ignores the header, and the
    // rest still call while nothing holds.
    expect(catching.length).toBeGreaterThan(cases.length / 5);
    expect(catching.length).toBeLessThan(cases.length);
  });
});

describe('[B9.2] PlayerHttpApi: properties (FCX-06, step 43)', { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('no request starts before the Retry-After of its route or waits past it, for any answers, callers and wall clock jumps', async () => {
    await fc.assert(
      fc.asyncProperty(gateCaseArb, async (c) => {
        vi.useFakeTimers();
        vi.setSystemTime(START);
        try {
          // The oracle keeps each hold in elapsed time (performance.now(), which a jump does not
          // move) and reads an HTTP-date against the wall clock of the answer (SEC-3).
          const t0 = performance.now();
          const early: string[] = [];
          const late: string[] = [];
          const notBefore = new Map<GateRoute, number>();
          const waiting = new Map<GateRoute, number>();
          let next = 0;
          const send: FetchLike = async (url, init) => {
            const at = performance.now();
            const wall = Date.now();
            const route = routeOf(url, init?.method);
            waiting.set(route, (waiting.get(route) ?? 0) - 1);
            const due = notBefore.get(route) ?? Number.NEGATIVE_INFINITY;
            if (at < due)
              early.push(`${route} started at +${at - t0} ms, held until +${due - t0} ms`);
            const answer = c.answers[next] ?? OK_ANSWER;
            next += 1;
            notBefore.set(route, Math.max(due, at + expectedHoldMs(answer.retryAfter, wall)));
            const header = headerOf(answer.retryAfter, wall);
            return new Response(answer.status === 204 ? null : '{}', {
              status: answer.status,
              headers: header === null ? {} : { 'retry-after': header },
            });
          };
          const client = new PlayerHttpApi(ORIGIN, send, {
            clock: { now: () => Date.now() },
            sleep,
          });
          const device = client.forDevice(TOKEN);
          const signal = new AbortController().signal;
          const calls: Record<GateRoute, () => Promise<unknown>> = {
            heartbeat: () => device.heartbeat({} as HeartbeatV1),
            manifest: () => device.fetchManifest(null),
            mediaUrls: () => device.requestMediaUrls(PUB, [PUB]),
            media: () =>
              device.fetchMedia(`${ORIGIN}/player/media/${PUB}?sig=x`, null, signal).then((r) => {
                r.cancel();
              }),
            pairing: () => client.createPairing(),
            pairingPoll: () => client.pollPairing(PUB, 'p'.repeat(43)),
          };
          expect(Object.keys(calls).sort()).toEqual([...GATE_ROUTES].sort());

          // A call still waiting at the gate once its route's hold is over waits past the bound.
          const checkNoneLate = (): void => {
            const now = performance.now();
            for (const [route, count] of waiting) {
              const due = notBefore.get(route) ?? Number.NEGATIVE_INFINITY;
              if (count > 0 && due <= now)
                late.push(`${route} still waiting at +${now - t0} ms, held until +${due - t0} ms`);
            }
          };
          let pending = 0;
          for (const step of c.steps) {
            if (step.kind === 'advance') {
              await vi.advanceTimersByTimeAsync(step.ms);
            } else if (step.kind === 'jump') {
              jumpWallClock(step.ms);
              await vi.advanceTimersByTimeAsync(0);
            } else {
              pending += 1;
              waiting.set(step.route, (waiting.get(step.route) ?? 0) + 1);
              void calls[step.route]()
                .catch(() => undefined)
                .finally(() => {
                  pending -= 1;
                });
              await vi.advanceTimersByTimeAsync(0);
            }
            checkNoneLate();
          }
          // Every call is let through in the end: each answer holds its route for the cap at most.
          for (let round = 0; pending > 0 && round < 64; round += 1) {
            await vi.advanceTimersByTimeAsync(MAX_RETRY_AFTER_MS);
            checkNoneLate();
          }
          expect(early).toEqual([]);
          expect(late).toEqual([]);
          expect(pending).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      }),
    );
  });
});
