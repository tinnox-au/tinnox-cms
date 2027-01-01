import type { WayfindingPlaceEdit } from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inventedMap, wayfindingVersion } from '../features/wayfinding/wayfinding.test-support.ts';
import {
  CHECK_WITHIN_MS,
  draftChecker,
  outlineChecker,
  type DrawingJob,
} from './wayfindingDrawing.ts';
import { checkDraft, findingsOf, openVersion, type DraftFindings } from './wayfindingPlaces.ts';
import { WORKER_POLICY } from './workerPolicy.ts';

// Where and when a draft is checked, with a worker that answers when the test says so. What the
// real worker says is compared in wayfindingPlaces.test.ts, and a real browser starts the built
// one in ../worker.process.test.ts.

class SlowWorker {
  static all: SlowWorker[] = [];
  static refuses = false;
  readonly jobs: DrawingJob[] = [];
  ended = false;
  onmessage: ((event: { data: DraftFindings | readonly string[] }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly url: string;
  readonly options: WorkerOptions;
  constructor(url: string, options: WorkerOptions) {
    this.url = url;
    this.options = options;
    if (SlowWorker.refuses) throw new DOMException('refused by the policy', 'SecurityError');
    SlowWorker.all.push(this);
  }
  postMessage(job: DrawingJob) {
    this.jobs.push(job);
  }
  terminate() {
    this.ended = true;
  }
}

const opened = openVersion(wayfindingVersion(1), 1, inventedMap());
const newer = openVersion(wayfindingVersion(2), 2, inventedMap());
const uses = { apps: [], links: [] };
const rename = (to: string): WayfindingPlaceEdit[] => [{ edit: 'name', ref: 'kiosk', to }];
const answer = (message: string): DraftFindings => ({
  ok: true,
  effects: [{ key: 'one', tone: 'warning', message }],
  warnings: [],
});
const settled = () => vi.advanceTimersByTimeAsync(0);

const head = vi.fn<typeof fetch>();
const servedWith = (policy: string | null, status = 200) =>
  head.mockImplementation(() =>
    Promise.resolve(
      new Response(null, {
        status,
        headers: policy === null ? {} : { 'content-security-policy': policy },
      }),
    ),
  );

/** A checker, what it told each draft by its name, and a way to give it one. */
function started() {
  const checker = draftChecker();
  const told: [string, DraftFindings | null][] = [];
  const check = async (name: string, on = opened) => {
    checker.check({
      opened: on,
      edits: rename(name),
      uses,
      tell: (findings) => told.push([name, findings]),
    });
    await settled();
  };
  return { checker, told, check };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', SlowWorker);
  vi.stubGlobal('fetch', head);
  servedWith(WORKER_POLICY);
  SlowWorker.all = [];
  SlowWorker.refuses = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  head.mockReset();
});

describe('checking a draft in a worker', () => {
  it('sends a version once, then only the edits, and another version when it is opened', async () => {
    const { told, check } = started();
    for (const [name, on] of [
      ['One', opened],
      ['Two', opened],
      ['Three', newer],
    ] as const) {
      await check(name, on);
      SlowWorker.all[0]?.onmessage?.({ data: answer(name) });
    }
    expect(told).toEqual(['One', 'Two', 'Three'].map((name) => [name, answer(name)]));
    expect(SlowWorker.all).toHaveLength(1);
    expect(SlowWorker.all[0]?.url).toBe(head.mock.calls[0]?.[0]);
    expect(SlowWorker.all[0]?.options).toEqual({ type: 'module' });
    const jobs = SlowWorker.all[0]?.jobs ?? [];
    expect(jobs.map(({ base }) => base?.version.id ?? null)).toEqual([
      opened.version.id,
      null,
      newer.version.id,
    ]);
    expect(jobs.map(({ edits }) => edits)).toEqual(['One', 'Two', 'Three'].map(rename));
    // Asked once, of the worker's own file and without the member's cookie.
    expect(head).toHaveBeenCalledOnce();
    expect(head.mock.calls[0]?.[0]).toContain('wayfindingDrawing.worker');
    expect(head.mock.calls[0]?.[1]).toMatchObject({ method: 'HEAD', credentials: 'omit' });
  });

  it('says nothing of a draft that a newer one came after, and checks only the newest', async () => {
    const { told, check } = started();
    await check('One');
    await check('Two');
    await check('Three');
    const [worker] = SlowWorker.all;
    worker?.onmessage?.({ data: answer('One') });
    await settled();
    expect(told).toEqual([]);
    worker?.onmessage?.({ data: answer('Three') });
    expect(told).toEqual([['Three', answer('Three')]]);
    expect(worker?.jobs.map(({ edits }) => edits)).toEqual([rename('One'), rename('Three')]);
  });

  it('ends a check that takes too long and says that it could not be checked', async () => {
    const { told, check } = started();
    await check('One');
    await vi.advanceTimersByTimeAsync(CHECK_WITHIN_MS - 1);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toEqual([['One', null]]);
    expect(SlowWorker.all[0]?.ended).toBe(true);
    // Too late: it was on its way when the worker was ended.
    SlowWorker.all[0]?.onmessage?.({ data: answer('One') });
    expect(told).toHaveLength(1);
    // The next draft gets a worker of its own, with the version, and its whole time.
    await check('Two');
    expect(SlowWorker.all[1]?.jobs[0]?.base?.version.id).toBe(opened.version.id);
    await vi.advanceTimersByTimeAsync(CHECK_WITHIN_MS - 1);
    SlowWorker.all[0]?.onmessage?.({ data: answer('One') });
    SlowWorker.all[1]?.onmessage?.({ data: answer('Two') });
    expect(told.slice(1)).toEqual([['Two', answer('Two')]]);
  });

  it('goes on with the newest draft when the one before it takes too long', async () => {
    const { told, check } = started();
    await check('One');
    await check('Two');
    await vi.advanceTimersByTimeAsync(CHECK_WITHIN_MS);
    SlowWorker.all[1]?.onmessage?.({ data: answer('Two') });
    expect(told).toEqual([['Two', answer('Two')]]);
  });

  it('ends the worker and tells nothing more once it is stopped, and can start again', async () => {
    const { checker, told, check } = started();
    await check('One');
    await check('Two');
    checker.stop();
    expect(SlowWorker.all[0]?.ended).toBe(true);
    SlowWorker.all[0]?.onmessage?.({ data: answer('One') });
    await vi.advanceTimersByTimeAsync(CHECK_WITHIN_MS);
    expect(told).toEqual([]);
    expect(SlowWorker.all).toHaveLength(1);
    await check('Three');
    SlowWorker.all[1]?.onmessage?.({ data: answer('Three') });
    expect(told).toEqual([['Three', answer('Three')]]);
  });
});

describe('without a worker', () => {
  /** What the check says when it runs in the page. */
  const here = (name: string) => findingsOf(checkDraft(opened, rename(name), uses));

  it.each<[string, () => void]>([
    ['without a policy', () => servedWith(null)],
    ['with the page’s header alone', () => servedWith("frame-ancestors 'none'")],
    ['with one that lets it connect', () => servedWith(`${WORKER_POLICY}; connect-src *`)],
    ['as an error', () => servedWith(WORKER_POLICY, 404)],
    ['not at all', () => head.mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('starts none whose file comes %s, and checks in the page', async (_how, serve) => {
    serve();
    const { told, check } = started();
    await check('Help desk');
    await check('');
    expect(SlowWorker.all).toEqual([]);
    expect(told).toEqual([
      ['Help desk', here('Help desk')],
      ['', here('')],
    ]);
    expect(here('').ok).toBe(false);
  });

  it('starts none whose file is asked for and never answered, and checks in the page', async () => {
    head.mockImplementation(
      (_url, init) =>
        new Promise((_answer, refuse) => {
          init?.signal?.addEventListener('abort', () => {
            refuse(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    const { told, check } = started();
    await check('One');
    await check('');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toEqual([['', here('')]]);
    expect(SlowWorker.all).toEqual([]);
  });

  it('checks in the page when the browser refuses to start one', async () => {
    SlowWorker.refuses = true;
    const { told, check } = started();
    await check('');
    expect(told).toEqual([['', here('')]]);
  });

  it('checks in the page when it fails, and from then on', async () => {
    const { told, check } = started();
    await check('');
    SlowWorker.all[0]?.onerror?.();
    expect(told).toEqual([['', here('')]]);
    expect(SlowWorker.all[0]?.ended).toBe(true);
    await check('Help desk');
    expect(told[1]).toEqual(['Help desk', here('Help desk')]);
    expect(SlowWorker.all).toHaveLength(1);
  });

  it('says that it could not be checked when the check fails in the page too', async () => {
    servedWith(null);
    const { told, check } = started();
    await check('One', { ...opened, check: null } as never);
    expect(told).toEqual([['One', null]]);
  });
});

describe('asking what an outline changes', () => {
  it('has a worker of its own, and never tells an answer of another outline', async () => {
    const [draft, outline] = [started(), outlineChecker()];
    await draft.check('One');
    const told: [string, readonly string[] | null][] = [];
    const ask = async (ref: string) => {
      const tell = (notes: readonly string[] | null) => told.push([ref, notes]);
      outline.check({ opened, edits: [], next: rename(ref), ref, tell });
      await settled();
    };
    for (const ref of ['a', 'b', 'c']) await ask(ref);
    const [its, mine] = SlowWorker.all;
    expect(SlowWorker.all).toHaveLength(2);
    expect(mine?.jobs).toEqual([
      { base: expect.anything() as object, edits: [], next: rename('a'), ref: 'a' },
    ]);
    // Of the first nothing is told, since a newer one waits, and of the second nothing is asked.
    mine?.onmessage?.({ data: ['of a'] });
    await settled();
    expect(told).toEqual([]);
    expect(mine?.jobs[1]).toEqual({ base: null, edits: [], next: rename('c'), ref: 'c' });
    mine?.onmessage?.({ data: ['of c'] });
    expect(told).toEqual([['c', ['of c']]]);
    // Closed, it leaves the check of the draft alone.
    await ask('d');
    outline.stop();
    mine?.onmessage?.({ data: ['of d'] });
    expect([mine?.ended, its?.ended, told.length]).toEqual([true, false, 1]);
    its?.onmessage?.({ data: answer('One') });
    expect(draft.told).toEqual([['One', answer('One')]]);
  });

  it('is worked out in the page without a worker', async () => {
    servedWith(null);
    const tell = vi.fn();
    outlineChecker().check({ opened, edits: [], next: [], ref: 'nowhere', tell });
    await settled();
    expect(tell).toHaveBeenCalledExactlyOnceWith([]);
  });
});
