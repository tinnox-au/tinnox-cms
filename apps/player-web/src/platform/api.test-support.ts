// fast-check generators for the Retry-After gate of the player's transport (FCX-06, adoption plan
// step 43), and the oracle the property checks against.
//
// Choosing a generator: a case is a script, not a set of loops. Its steps are calls to the six
// routes the player uses (what the heartbeat loop, the manifest poll, staging, a download and
// the pairing screens each end up calling, early or late), advances of time, and jumps of the
// wall clock alone, back or forward, as NTP makes on a device that started with the wrong time
// (SEC-3, TST-5): the timers and the elapsed time do not move with a jump. Its answers
// are given to the requests in the order they start, each a status with or without a
// Retry-After: delay-seconds, an HTTP-date, an unreadable value, or a value past the cap. The
// oracle reads a header with Date.parse and the stated bound (MAX_RETRY_AFTER_MS), not with the
// transport's parser. api.property.test.ts checks that the generator makes cases in which a
// transport that ignored Retry-After would start a request too early, and cases in which the wall
// clock jumps while a route is held, so the property cannot pass for want of such a case.
import fc from 'fast-check';
import { MAX_RETRY_AFTER_MS } from '../core/retry-after.ts';

export const GATE_ROUTES = [
  'heartbeat',
  'manifest',
  'mediaUrls',
  'media',
  'pairing',
  'pairingPoll',
] as const;
export type GateRoute = (typeof GATE_ROUTES)[number];

export type RetryAfterValue =
  | { readonly kind: 'none' }
  | { readonly kind: 'seconds'; readonly seconds: number }
  | { readonly kind: 'date'; readonly offsetSeconds: number }
  | { readonly kind: 'unreadable'; readonly text: string };

export interface GateAnswer {
  readonly status: 200 | 204 | 429 | 500 | 503;
  readonly retryAfter: RetryAfterValue;
}

export type GateStep =
  | { readonly kind: 'call'; readonly route: GateRoute }
  | { readonly kind: 'advance'; readonly ms: number }
  /** The wall clock alone moves by `ms`, back when negative; time and the timers do not. */
  | { readonly kind: 'jump'; readonly ms: number };

export interface GateCase {
  readonly steps: readonly GateStep[];
  /** Given to the requests in the order they start; past the end every answer is OK_ANSWER. */
  readonly answers: readonly GateAnswer[];
}

export const OK_ANSWER: GateAnswer = { status: 200, retryAfter: { kind: 'none' } };

export const UNREADABLE_RETRY_AFTER = ['', 'soon', '-5', '1.5', '12abc', 'Thu, 99 Foo 2026'];

const retryAfterArb: fc.Arbitrary<RetryAfterValue> = fc.oneof(
  { weight: 2, arbitrary: fc.constant({ kind: 'none' as const }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('seconds' as const),
      // Mostly short, as the API sends (2 for a lock wait); sometimes up to the cap, or far past it.
      seconds: fc.oneof(
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 900 }),
        fc.constant(99_999_999),
      ),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('date' as const),
      offsetSeconds: fc.integer({ min: -120, max: 900 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('unreadable' as const),
      text: fc.constantFrom(...UNREADABLE_RETRY_AFTER),
    }),
  },
);

const answerArb: fc.Arbitrary<GateAnswer> = fc.record({
  status: fc.constantFrom(200 as const, 204 as const, 429 as const, 500 as const, 503 as const),
  retryAfter: retryAfterArb,
});

const stepArb: fc.Arbitrary<GateStep> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('call' as const),
      route: fc.constantFrom(...GATE_ROUTES),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('advance' as const),
      ms: fc.oneof(fc.integer({ min: 0, max: 5_000 }), fc.integer({ min: 0, max: 700_000 })),
    }),
  },
);

// Jumps of the wall clock are laid over the calls and advances, not drawn among them, so the
// share of cases that catch a transport ignoring Retry-After stays what it was before them.
const jumpArb: fc.Arbitrary<GateStep> = fc.record({
  kind: fc.constant('jump' as const),
  // Within a hold (the review's 9 minutes back), past the cap, and a day either way.
  ms: fc.oneof(
    fc.integer({ min: -MAX_RETRY_AFTER_MS, max: MAX_RETRY_AFTER_MS }),
    fc.constant(-9 * 60_000),
    fc.integer({ min: -86_400_000, max: 86_400_000 }),
  ),
});

export const gateCaseArb: fc.Arbitrary<GateCase> = fc.record({
  steps: fc
    .tuple(
      fc.array(stepArb, { minLength: 1, maxLength: 30 }),
      fc.array(fc.tuple(fc.nat(), jumpArb), { maxLength: 4 }),
    )
    .map(([steps, jumps]) => {
      const merged = [...steps];
      for (const [at, jump] of jumps) merged.splice(at % (merged.length + 1), 0, jump);
      return merged;
    }),
  answers: fc.array(answerArb, { maxLength: 30 }),
});

/** The header an answer at clock time `at` carries, or null for none. */
export function headerOf(value: RetryAfterValue, at: number): string | null {
  switch (value.kind) {
    case 'none':
      return null;
    case 'seconds':
      return String(value.seconds);
    case 'date':
      return new Date(at + value.offsetSeconds * 1000).toUTCString();
    case 'unreadable':
      return value.text;
  }
}

/** How long, from `at`, the server asked the player to wait, within the stated bound. */
export function expectedHoldMs(value: RetryAfterValue, at: number): number {
  switch (value.kind) {
    case 'none':
    case 'unreadable':
      return 0;
    case 'seconds':
      return Math.min(value.seconds * 1000, MAX_RETRY_AFTER_MS);
    case 'date': {
      const header = headerOf(value, at);
      const when = header === null ? Number.NaN : Date.parse(header);
      return Math.min(Math.max(0, when - at), MAX_RETRY_AFTER_MS);
    }
  }
}

/**
 * How many requests of `c` would start before their route's Retry-After if the transport ignored
 * the header and sent each call at once. The generator's self-check: a case where this is 0
 * cannot catch a transport that ignores Retry-After.
 */
export function earlyStartsWithoutGate(c: GateCase, start: number): number {
  const notBefore = new Map<GateRoute, number>();
  let t = start;
  let next = 0;
  let early = 0;
  for (const step of c.steps) {
    if (step.kind === 'advance') {
      t += step.ms;
      continue;
    }
    // A wall clock jump changes no hold: holds are kept in elapsed time, which this model is.
    if (step.kind === 'jump') continue;
    const due = notBefore.get(step.route) ?? Number.NEGATIVE_INFINITY;
    if (t < due) early += 1;
    const answer = c.answers[next] ?? OK_ANSWER;
    next += 1;
    notBefore.set(step.route, Math.max(due, t + expectedHoldMs(answer.retryAfter, t)));
  }
  return early;
}

/**
 * How many steps of `c` move the wall clock while some route is held, if every call were sent at
 * once. The generator's self-check: a case where this is 0 cannot catch a gate that keeps its holds
 * on the wall clock, which a jump forward lets start early and a jump back keeps waiting (SEC-3).
 */
export function jumpsDuringHold(c: GateCase, start: number): number {
  const notBefore = new Map<GateRoute, number>();
  let t = start;
  let wall = start;
  let next = 0;
  let jumps = 0;
  for (const step of c.steps) {
    if (step.kind === 'advance') {
      t += step.ms;
      wall += step.ms;
    } else if (step.kind === 'jump') {
      wall += step.ms;
      if ([...notBefore.values()].some((due) => due > t)) jumps += 1;
    } else {
      const due = notBefore.get(step.route) ?? Number.NEGATIVE_INFINITY;
      const answer = c.answers[next] ?? OK_ANSWER;
      next += 1;
      notBefore.set(step.route, Math.max(due, t + expectedHoldMs(answer.retryAfter, wall)));
    }
  }
  return jumps;
}
