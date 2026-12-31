// When a screen asks what is closed, and what it then says (CMS-168): the loop on scripted time,
// with the server's answers the test's own (docs/wayfinding-kiosk-closures-design.md 3 and 5.2).
import type { PlayerClosuresResponse, WayfindingPathsNotice } from '@tinnox/contracts';
import type { WayfindingHeardClosures } from '@tinnox/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapClosures, type ClosuresMemory } from './closures.ts';
import { PlayerFault, RevokedError } from './errors.ts';
import { monotonicClock, sleep } from './timing.ts';

const [MAP, OTHER] = ['map-1', 'map-2'];
const NOTHING = { paths: [], connectors: [] };
const HALL = { paths: ['hall'], connectors: [] };
const LIFT = { paths: [], connectors: ['lift'] };

type Answer = PlayerClosuresResponse | Error;
const answer = (closed: WayfindingHeardClosures = NOTHING, kept = true, assetId = MAP) =>
  ({ maps: [{ assetId, kept, ...closed }] }) as PlayerClosuresResponse;
const fault = (status?: number, retryAfterMs: number | null = null) =>
  new PlayerFault('network_error', 'no answer', {
    ...(status === undefined ? {} : { status }),
    retryAfterMs,
  });

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The clock of the player's timers, in whole ms: the scripted one starts at a fraction. */
const ms = () => Math.round(monotonicClock.now());

/** A player whose content holds `maps`, before a server that gives `answers`, the last for ever. */
function rig(
  answers: (Answer | (() => Promise<Answer>))[],
  maps: string[] = [MAP],
  memory: ClosuresMemory | null = null,
) {
  const abort = new AbortController();
  const start = ms();
  const seconds = () => (ms() - start) / 1000;
  /** When each question was asked, in seconds from the start. */
  const asked: number[] = [];
  /** What a test may change while the loop runs. */
  const world = {
    maps: maps as string[] | null,
    online: true,
    random: 0.5,
    onRevoked: vi.fn<() => void>(),
  };
  const closures = new MapClosures({
    ask: async () => {
      asked.push(seconds());
      const next = answers.length > 1 ? answers.shift() : answers[0];
      const given = typeof next === 'function' ? await next() : next;
      if (given instanceof Error) throw given;
      return given!;
    },
    maps: () =>
      world.maps === null ? Promise.reject(new Error('storage')) : Promise.resolve(world.maps),
    online: () => world.online,
    clock: {
      now: ms,
      every: (gap, run) => {
        const timer = setInterval(run, gap);
        return () => {
          clearInterval(timer);
        };
      },
    },
    sleep,
    random: () => world.random,
    memory,
    signal: abort.signal,
    onRevoked: () => {
      world.onRevoked();
    },
  });
  closures.start();
  return Object.assign(world, {
    abort,
    asked,
    closures,
    /** A map drawn on the screen, with what it hears and when. */
    draw: (assetId = MAP) => {
      const heard: [number, WayfindingHeardClosures, WayfindingPathsNotice | null][] = [];
      const leave = closures.watch(assetId, (closed, notice) => {
        heard.push([seconds(), closed, notice]);
      });
      return {
        heard,
        leave,
        /** What it draws now. */
        get now() {
          return heard.at(-1)?.slice(1);
        },
      };
    },
    pass: (s: number) => vi.advanceTimersByTimeAsync(s * 1000),
  });
}
/** An answer that takes `s` seconds. */
const after = (s: number, given: Answer) => () =>
  new Promise<Answer>((resolve) => setTimeout(resolve, s * 1000, given));

describe('when a screen asks what is closed', () => {
  it('asks at the start, then every minute, give or take 20 %', async () => {
    const at = rig([answer()]);
    await at.pass(60);
    expect(at.asked).toEqual([0, 60]);
    at.random = 0;
    await at.pass(60);
    expect(at.asked).toEqual([0, 60, 120]);
    await at.pass(48);
    at.random = 1;
    expect(at.asked.at(-1)).toBe(168);
    await at.pass(48 + 72);
    expect(at.asked.slice(4)).toEqual([216, 288]);
  });

  it('asks nothing while no content holds a map, and at once when some does', async () => {
    const at = rig([answer()], []);
    await at.pass(200);
    expect(at.asked).toEqual([]);
    at.maps = [MAP];
    at.closures.wake();
    await at.pass(0);
    expect(at.asked).toEqual([200]);
  });

  it('asks for a map that is still drawn when the new content has none', async () => {
    const at = rig([answer()], []);
    const { leave } = at.draw();
    at.closures.wake();
    await at.pass(60);
    expect(at.asked.length).toBeGreaterThan(0);
    // One of two zones that draw it goes: it is still drawn.
    at.draw().leave();
    const before = at.asked.length;
    await at.pass(120);
    expect(at.asked.length).toBeGreaterThan(before);
    leave();
    const { length } = at.asked;
    await at.pass(600);
    expect(at.asked).toHaveLength(length);
  });

  it('asks at once when it is woken, but never twice within 5 seconds', async () => {
    const at = rig([answer()]);
    await at.pass(30);
    at.closures.wake();
    await at.pass(1);
    at.closures.wake();
    at.closures.wake();
    await at.pass(60);
    expect(at.asked).toEqual([0, 30, 35]);
  });

  it('asks one question at a time, and again after one during which it was woken', async () => {
    const at = rig([after(8, answer()), answer()]);
    await at.pass(1);
    at.closures.wake();
    await at.pass(6);
    expect(at.asked).toEqual([0]);
    await at.pass(1);
    expect(at.asked).toEqual([0, 8]);
    await at.pass(59);
    expect(at.asked).toEqual([0, 8]);
  });

  it.each([
    ['no network', fault()],
    ['no such route', fault(404)],
    ['too many questions', fault(429)],
    ['a fault of the server', fault(500)],
    ['what cannot be read', new PlayerFault('internal_error', 'unexpected response shape')],
    ['an answer without the map', answer(NOTHING, true, OTHER)],
    ['an answer without any map', { maps: [] }],
  ])('asks again at growing distances after %s, up to a minute', async (_, given) => {
    const at = rig([given]);
    await at.pass(5 + 10 + 20 + 40 + 60 + 60);
    expect(at.asked).toEqual([0, 5, 15, 35, 75, 135, 195]);
  });

  it('looks again soon when the store cannot say which maps there are', async () => {
    const at = rig([answer()]);
    at.maps = null;
    at.closures.wake();
    await at.pass(5);
    at.maps = [MAP];
    await at.pass(5);
    expect(at.asked).toEqual([0, 10]);
  });

  it('asks for the maps that are drawn while the store cannot say which there are', async () => {
    const at = rig([answer(), answer(HALL)]);
    const map = at.draw();
    await at.pass(1);
    at.maps = null;
    await at.pass(60);
    expect(at.asked).toEqual([0, 60]);
    expect(map.now).toEqual([HALL, 'some_closed']);
  });

  it('asks again soon after an answer that lacks one of its maps, also one it knew', async () => {
    const two = rig([answer(HALL)], [MAP, OTHER]);
    await two.pass(5);
    expect(two.asked).toEqual([0, 5]);
    const knew = rig([answer(HALL), { maps: [] }]);
    await knew.pass(65);
    expect(knew.asked).toEqual([0, 60, 65]);
  });

  it('counts the distance from the end of a question that failed', async () => {
    const at = rig([after(10, fault()), after(10, fault()), answer()]);
    await at.pass(35);
    expect(at.asked).toEqual([0, 15, 35]);
    await at.pass(60);
    expect(at.asked).toEqual([0, 15, 35, 95]);
  });

  it('begins the distances again when it is woken: the network may have come', async () => {
    const at = rig([fault()]);
    await at.pass(200);
    const before = at.asked.length;
    at.closures.wake();
    await at.pass(16);
    expect(at.asked.slice(before)).toEqual([200, 205, 215]);
  });

  it('waits as long as the server says', async () => {
    const at = rig([fault(429, 40_000), answer()]);
    await at.pass(39);
    expect(at.asked).toEqual([0]);
    await at.pass(1);
    expect(at.asked).toEqual([0, 40]);
    // Once, and not after every question from then on.
    await at.pass(10);
    at.closures.wake();
    await at.pass(1);
    expect(at.asked).toEqual([0, 40, 50]);
  });

  it('asks nothing more once the screen is revoked, and says so once', async () => {
    const at = rig([new RevokedError()]);
    await at.pass(600);
    expect(at.asked).toEqual([0]);
    expect(at.onRevoked).toHaveBeenCalledTimes(1);
  });

  it('asks nothing more after an unpairing, and hears no answer that comes after it', async () => {
    const at = rig([answer(), after(3, answer(HALL)), new RevokedError()]);
    const map = at.draw();
    await at.pass(61);
    at.abort.abort();
    await at.pass(30);
    expect(at.asked).toEqual([0, 60]);
    expect(map.now).toEqual([NOTHING, null]);
    // Nor is a revocation told that comes after it.
    const late = rig([after(3, new RevokedError())]);
    await late.pass(1);
    late.abort.abort();
    await late.pass(600);
    expect(late.asked).toEqual([0]);
    expect(late.onRevoked).not.toHaveBeenCalled();
  });
});

describe('what a map on the screen hears', () => {
  it('may not know before the first answer, and what is closed after it', async () => {
    const at = rig([after(2, answer(HALL)), answer()]);
    const map = at.draw();
    expect(map.now).toEqual([NOTHING, 'may_not_know']);
    await at.pass(3);
    expect(map.now).toEqual([HALL, 'some_closed']);
    // One that is drawn later begins with it.
    expect(at.draw().heard).toEqual([[3, HALL, 'some_closed']]);
    await at.pass(60);
    expect(map.now).toEqual([NOTHING, null]);
    expect(map.heard).toHaveLength(3);
  });

  it('says that some is closed for a lift too', async () => {
    const at = rig([answer(LIFT)]);
    const map = at.draw();
    await at.pass(1);
    expect(map.now).toEqual([LIFT, 'some_closed']);
  });

  it('gives each version of a map its own answer', async () => {
    const both = { maps: [...answer(HALL).maps, ...answer(LIFT, false, OTHER).maps] };
    const at = rig([both], [MAP, OTHER]);
    const [one, two, none] = [at.draw(MAP), at.draw(OTHER), at.draw('map-3')];
    await at.pass(1);
    expect(one.now).toEqual([HALL, 'some_closed']);
    expect(two.now).toEqual([LIFT, 'may_not_know']);
    expect(none.now).toEqual([NOTHING, 'may_not_know']);
  });

  it('may not know once the answer is over 2 minutes old, and keeps what was closed', async () => {
    const at = rig([answer(HALL), fault()]);
    const map = at.draw();
    await at.pass(120);
    expect(map.now).toEqual([HALL, 'some_closed']);
    await at.pass(1);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    await at.pass(3600);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    expect(map.heard).toHaveLength(3);
  });

  it('counts the 2 minutes from the question, not from its answer', async () => {
    const at = rig([after(9, answer(HALL)), fault()]);
    const map = at.draw();
    await at.pass(121);
    expect(map.now).toEqual([HALL, 'may_not_know']);
  });

  it.each([-1, 1])(
    'counts them on a timer that the device’s clock cannot move: %s day',
    async (days) => {
      const at = rig([answer(HALL), fault()]);
      const map = at.draw();
      await at.pass(60);
      vi.setSystemTime(Date.now() + days * 86_400_000);
      await at.pass(60);
      expect(map.now).toEqual([HALL, 'some_closed']);
      await at.pass(1);
      expect(map.now).toEqual([HALL, 'may_not_know']);
    },
  );

  it('may not know within a second of the network going, and knows again when it is back', async () => {
    const at = rig([answer(HALL)]);
    const map = at.draw();
    await at.pass(10);
    at.online = false;
    await at.pass(1);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    at.online = true;
    await at.pass(1);
    expect(map.now).toEqual([HALL, 'some_closed']);
  });

  it('may not know once the map is no longer kept, though 2 minutes have not passed', async () => {
    const at = rig([answer(HALL), answer(HALL, false)]);
    const map = at.draw();
    await at.pass(61);
    expect(map.now).toEqual([HALL, 'may_not_know']);
  });

  it('goes by the last answer that held the map when a later one does not', async () => {
    const at = rig([answer(HALL), { maps: [] }]);
    const map = at.draw();
    await at.pass(120);
    expect(map.now).toEqual([HALL, 'some_closed']);
    await at.pass(1);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    // Also for what plays without being drawn at that moment.
    map.leave();
    await at.pass(600);
    expect(at.draw().now).toEqual([HALL, 'may_not_know']);
  });

  it('forgets a map that nothing holds any more', async () => {
    const at = rig([answer(HALL), { maps: [] }], [MAP]);
    await at.pass(1);
    at.maps = [OTHER];
    await at.pass(60);
    expect(at.draw().now).toEqual([NOTHING, 'may_not_know']);
  });

  it('forgets nothing by an answer to a question from before other content came', async () => {
    const at = rig([answer(HALL), after(8, answer(NOTHING, true, OTHER)), fault()]);
    await at.pass(1);
    at.maps = [OTHER];
    at.closures.wake();
    await at.pass(5);
    // The map comes back while that question runs, and the next one fails.
    at.maps = [MAP];
    at.closures.wake();
    await at.pass(20);
    expect(at.draw().now).toEqual([HALL, 'some_closed']);
  });

  it('hears no two changes within a second, however fast the network comes and goes', async () => {
    const at = rig([answer(HALL), answer(LIFT)]);
    const map = at.draw();
    for (let n = 0; n < 1000; n += 1) {
      await at.pass(0.07);
      at.online = n % 3 !== 0;
      at.closures.wake();
    }
    const times = map.heard.map(([s]) => s);
    expect(times.length).toBeGreaterThan(20);
    for (const [n, s] of times.entries()) {
      if (n > 0) expect(s - times[n - 1]!).toBeGreaterThanOrEqual(0.999);
    }
  });

  it('is told nothing once it has gone, and leaves no timer', async () => {
    const at = rig([answer(HALL)]);
    await at.pass(1);
    const timers = vi.getTimerCount();
    const map = at.draw();
    map.leave();
    expect(vi.getTimerCount()).toBe(timers);
    at.online = false;
    await at.pass(5);
    expect(map.heard).toHaveLength(1);
  });
});

describe('what the device remembers for a page that starts again', () => {
  /** A memory that holds `held`, and what the page left in it. */
  function memoryOf(held: PlayerClosuresResponse | Error | null, ageMs = 0, s = 0) {
    const left: unknown[] = [];
    const signals: AbortSignal[] = [];
    const memory: ClosuresMemory = {
      read: async () => {
        if (s > 0) await sleep(s * 1000);
        if (held instanceof Error) throw held;
        return held === null ? null : { ...held, ageMs };
      },
      keep: async (maps, age, signal) => {
        left.push({ maps, ageMs: age() });
        signals.push(signal);
      },
    };
    return { memory, left, signals };
  }

  it('[B28.8] is drawn with no connection, and never as sure: not even a second after the answer', async () => {
    const at = rig([fault()], [MAP], memoryOf(answer(HALL), 1_000).memory);
    const map = at.draw();
    await at.pass(1);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    await at.pass(3600);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    expect(map.heard).toHaveLength(2);
  });

  it('[B28.8] is all that was closed on every map, and days later as well', async () => {
    // The second is not the published version, so the server is not sure of it.
    const both = { maps: [...answer(HALL).maps, ...answer(LIFT, false, OTHER).maps] };
    const at = rig([fault()], [MAP, OTHER], memoryOf(both, 60 * 3_600_000).memory);
    await at.pass(1);
    expect(at.draw(MAP).now).toEqual([HALL, 'may_not_know']);
    expect(at.draw(OTHER).now).toEqual([LIFT, 'may_not_know']);

    const { memory, left } = memoryOf(null);
    await rig([both], [MAP, OTHER], memory).pass(1);
    expect(left).toEqual([{ ...both, ageMs: 0 }]);
  });

  it('gives way to the server’s answer, also when it is read after that', async () => {
    const at = rig([after(2, answer(LIFT))], [MAP], memoryOf(answer(HALL)).memory);
    const map = at.draw();
    await at.pass(1);
    expect(map.now).toEqual([HALL, 'may_not_know']);
    await at.pass(2);
    expect(map.now).toEqual([LIFT, 'some_closed']);
  });

  it('[B28.8] changes nothing the server has said, however late it is read', async () => {
    // The server opened the hall. It said so at 0 seconds, and what is remembered comes at 4.
    const late = rig([answer(), fault()], [MAP], memoryOf(answer(HALL), 0, 4).memory);
    const drawn = late.draw();
    await late.pass(119);
    expect(drawn.now).toEqual([NOTHING, null]);
    // Its age is that of the server's answer: a second less than 2 minutes was fresh.
    await late.pass(3);
    expect(drawn.now).toEqual([NOTHING, 'may_not_know']);
    expect(drawn.heard).toHaveLength(3);

    // Also for a version that is not the published one, which the server is never sure of.
    const older = rig(
      [answer(NOTHING, false), fault()],
      [MAP],
      memoryOf(answer(HALL), 0, 4).memory,
    );
    await older.pass(9);
    expect(older.draw().now).toEqual([NOTHING, 'may_not_know']);

    // A map its answer left out has none yet: what is remembered of that one counts.
    const partly = rig(
      [answer(LIFT, true, OTHER)],
      [MAP, OTHER],
      memoryOf(answer(HALL), 0, 4).memory,
    );
    await partly.pass(5);
    expect(partly.draw(MAP).now).toEqual([HALL, 'may_not_know']);
    expect(partly.draw(OTHER).now).toEqual([LIFT, 'some_closed']);

    // Also when the content has dropped the map since, and the server says nothing of it.
    const dropped = rig(
      [answer(), answer(LIFT, true, OTHER)],
      [MAP],
      memoryOf(answer(HALL), 0, 8).memory,
    );
    await dropped.pass(1);
    dropped.maps = [OTHER];
    dropped.closures.wake();
    await dropped.pass(9);
    expect(dropped.asked).toEqual([0, 5]);
    expect(dropped.draw().now).toEqual([NOTHING, 'may_not_know']);
  });

  it('[B28.8] counts for its own version of a map only', async () => {
    const at = rig([fault()], [MAP], memoryOf(answer(HALL, true, OTHER)).memory);
    const map = at.draw();
    await at.pass(5);
    expect(map.now).toEqual([NOTHING, 'may_not_know']);
  });

  it('holds up no question, whether it answers late or not at all', async () => {
    for (const held of [answer(HALL), new Error('no supervisor')]) {
      const at = rig([answer(LIFT)], [MAP], memoryOf(held, 0, 9).memory);
      const map = at.draw();
      await at.pass(60);
      expect(at.asked).toEqual([0, 60]);
      expect(map.now).toEqual([LIFT, 'some_closed']);
    }
  });

  describe('when the read at the start fails', () => {
    /** A supervisor behind a slow write: the first `fails` reads are given up after 10 seconds. */
    function stuck(fails: number) {
      const { memory, left } = memoryOf(answer(HALL));
      const reads: number[] = [];
      const start = ms();
      const read = async () => {
        reads.push((ms() - start) / 1000);
        if (reads.length > fails) return memory.read();
        await sleep(10_000);
        throw new Error('timeout');
      };
      return { memory: { ...memory, read }, left, reads };
    }

    it('[B28.8] is read again, and no question waits for that', async () => {
      const { memory, reads } = stuck(2);
      const at = rig([fault()], [MAP], memory);
      const without = rig([fault()], [MAP]);
      const map = at.draw();
      await at.pass(29);
      expect(map.now).toEqual([NOTHING, 'may_not_know']);
      await at.pass(300);
      expect(map.now).toEqual([HALL, 'may_not_know']);
      expect(reads).toEqual([0, 15, 30]);
      expect(at.asked).toEqual(without.asked);
    });

    it('is not read again once the server has answered, whose answer is left at once', async () => {
      const { memory, left, reads } = stuck(1);
      const at = rig([after(12, answer(LIFT))], [MAP], memory);
      const map = at.draw();
      await at.pass(13);
      expect(left).toEqual([{ ...answer(LIFT), ageMs: 12_000 }]);
      await at.pass(40);
      expect(reads).toEqual([0]);
      expect(map.now).toEqual([LIFT, 'some_closed']);
    });

    it('is given up after five times, and with the registration', async () => {
      const always = stuck(Infinity);
      const offline = rig([fault()], [MAP], always.memory);
      await offline.pass(600);
      offline.abort.abort();
      expect(always.reads).toEqual([0, 15, 30, 45, 60]);

      const unpaired = stuck(1);
      const at = rig([fault()], [MAP], unpaired.memory);
      await at.pass(12);
      at.abort.abort();
      expect(vi.getTimerCount()).toBe(0);
      await at.pass(60);
      expect(unpaired.reads).toEqual([0]);
    });

    it('is asked for once where there is nothing', async () => {
      const read = vi.fn(() => Promise.resolve(null));
      await rig([fault()], [MAP], { ...memoryOf(null).memory, read }).pass(600);
      expect(read).toHaveBeenCalledOnce();
    });
  });

  it('[B28.8] is not taken once the screen is unpaired', async () => {
    const at = rig([fault()], [MAP], memoryOf(answer(HALL), 0, 2).memory);
    await at.pass(1);
    at.abort.abort();
    await at.pass(5);
    expect(at.draw().now).toEqual([NOTHING, 'may_not_know']);
  });

  it('[B28.8] is each answer of the server as it came, with the time since its question', async () => {
    const { memory, left, signals } = memoryOf(answer(HALL), 7_000);
    const at = rig([after(3, answer(LIFT)), fault(), { maps: [] }], [MAP], memory);
    await at.pass(2);
    // The clock of the device is set right meanwhile.
    vi.setSystemTime(Date.now() + 3_600_000);
    // What the page has read is not written back: it would come back younger the next time.
    expect(left).toEqual([]);
    await at.pass(61);
    expect(left).toEqual([{ ...answer(LIFT), ageMs: 3_000 }]);
    // The question at 63 seconds failed; the next one was answered.
    await at.pass(5);
    expect(left.slice(1)).toEqual([{ maps: [], ageMs: 0 }]);
    at.abort.abort();
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
  });

  it('[B28.8] is the next answer too after a read or a write that failed', async () => {
    const { memory, left } = memoryOf(new Error('starting'));
    let fails = true;
    const at = rig([answer(HALL), answer(LIFT)], [MAP], {
      read: memory.read,
      keep: async (...answered) => {
        await memory.keep(...answered);
        if (fails) throw new Error('no supervisor');
      },
    });
    await at.pass(1);
    expect(left).toEqual([{ ...answer(HALL), ageMs: 0 }]);
    fails = false;
    await at.pass(60);
    expect(left.slice(1)).toEqual([{ ...answer(LIFT), ageMs: 0 }]);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('no such address'))],
    ['never ends', () => new Promise<never>(() => undefined)],
  ])('goes on asking on time when a call to it %s', async (_name, call) => {
    for (const memory of [
      { read: call, keep: call },
      { read: () => Promise.resolve(null), keep: call },
    ]) {
      const at = rig([answer(HALL)], [MAP], memory);
      const map = at.draw();
      await at.pass(61);
      at.closures.wake();
      await at.pass(5);
      expect(at.asked).toEqual([0, 60, 65]);
      expect(map.now).toEqual([HALL, 'some_closed']);
      expect(at.onRevoked).not.toHaveBeenCalled();
    }
  });

  it('is asked one thing at a time, in the order of the answers', async () => {
    const calls: string[] = [];
    const memory: ClosuresMemory = {
      read: async () => {
        await sleep(7_000);
        calls.push('read');
        return null;
      },
      keep: async (maps, age) => {
        const ageMs = age();
        await sleep(2_000);
        calls.push(`${maps[0]!.paths.join()} ${ageMs}`);
      },
    };
    const at = rig([answer(HALL), answer(LIFT)], [MAP], memory);
    await at.pass(1);
    at.closures.wake();
    await at.pass(12);
    expect(at.asked).toEqual([0, 5]);
    // With the time since the question when it is sent, not when it was answered.
    expect(calls).toEqual(['read', 'hall 7000', ' 4000']);
  });
});
