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

  it('makes cases where a transport that ignored Retry-After would start a request too early', () => {
    const cases = fc.sample(gateCaseArb, 400);
    const catching = cases.filter((c) => earlyStartsWithoutGate(c, START) > 0);
    // Not vacuous: a good share of runs can catch a transport that ignores the header, and the
    // rest still call while nothing holds.
    expect(catching.length).toBeGreaterThan(cases.length / 5);
    expect(catching.length).toBeLessThan(cases.length);
  });
});

describe('PlayerHttpApi: properties (FCX-06, step 43)', { timeout: 30_000 }, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('no request starts before the Retry-After of its route, for any answers, callers and clock', async () => {
    await fc.assert(
      fc.asyncProperty(gateCaseArb, async (c) => {
        vi.useFakeTimers();
        vi.setSystemTime(START);
        try {
          const early: string[] = [];
          const notBefore = new Map<GateRoute, number>();
          let next = 0;
          const send: FetchLike = async (url, init) => {
            const at = Date.now();
            const route = routeOf(url, init?.method);
            const due = notBefore.get(route) ?? Number.NEGATIVE_INFINITY;
            if (at < due)
              early.push(`${route} started at +${at - START} ms, held until +${due - START} ms`);
            const answer = c.answers[next] ?? OK_ANSWER;
            next += 1;
            notBefore.set(route, Math.max(due, at + expectedHoldMs(answer.retryAfter, at)));
            const header = headerOf(answer.retryAfter, at);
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

          let pending = 0;
          for (const step of c.steps) {
            if (step.kind === 'advance') {
              await vi.advanceTimersByTimeAsync(step.ms);
              continue;
            }
            pending += 1;
            void calls[step.route]()
              .catch(() => undefined)
              .finally(() => {
                pending -= 1;
              });
            await vi.advanceTimersByTimeAsync(0);
          }
          // Every call is let through in the end: each answer holds its route for the cap at most.
          for (let round = 0; pending > 0 && round < 64; round += 1) {
            await vi.advanceTimersByTimeAsync(MAX_RETRY_AFTER_MS);
          }
          expect(early).toEqual([]);
          expect(pending).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      }),
    );
  });
});
