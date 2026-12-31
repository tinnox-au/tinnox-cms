/**
 * Checks the draft of a map while the member goes on working: in a worker, so that a large map
 * does not stop the page (docs/wayfinding-map-drawing-design.md, step 4). Where the check runs is
 * decided here alone.
 */
import type { WayfindingDrawingEdit, WayfindingVersionDto } from '@tinnox/contracts';
import { servedWithWorkerPolicy } from '../api/servedBuild.ts';
import {
  checkDraft,
  findingsOf,
  outlineNotes,
  type DraftFindings,
  type DraftUses,
  type OpenedVersion,
} from './wayfindingPlaces.ts';
import workerUrl from './wayfindingDrawing.worker.ts?worker&url';

/** How long a check may take before its worker is ended. The slowest maps tried take 3 seconds. */
export const CHECK_WITHIN_MS = 30_000;

/** The full check of a draft. */
interface CheckQuestion {
  readonly edits: readonly WayfindingDrawingEdit[];
  readonly uses: DraftUses;
}
/** What the outline that `next` gives the room `ref` changes, against `edits` without it. */
interface OutlineQuestion {
  readonly edits: readonly WayfindingDrawingEdit[];
  readonly next: readonly WayfindingDrawingEdit[];
  readonly ref: string;
}

/** What the worker is sent: the version once, then only what is asked of it. */
export type DrawingJob = {
  readonly base: {
    readonly version: WayfindingVersionDto;
    readonly versionsSeen: number;
    readonly document: OpenedVersion['check']['checked']['map'];
  } | null;
} & (CheckQuestion | OutlineQuestion);

type Asked<Question, Answer> = Question & {
  readonly opened: OpenedVersion;
  /** Told what the check says, or null: it could not be checked. */
  readonly tell: (answer: Answer | null) => void;
};

export const draftChecker = () =>
  checker<CheckQuestion, DraftFindings>(({ opened, edits, uses }) =>
    findingsOf(checkDraft(opened, edits, uses)),
  );

/** A worker of its own: an outline that is being drawn never holds up the check of the draft. */
export const outlineChecker = () =>
  checker<OutlineQuestion, readonly string[]>(({ opened, edits, next, ref }) =>
    outlineNotes(opened, edits, next, ref),
  );

/**
 * One draft is checked at a time, and only the newest one waits: a draft that a newer one came
 * after is never told anything. So a worker gets one kind of question, and every answer is that of
 * the draft it runs on. Without a worker (it does not start, it fails, or its file came
 * without the workers' policy) the check runs in the page, as it did before there was one. One
 * that takes too long is ended and told as null, never as a check that found nothing.
 */
function checker<Question extends CheckQuestion | OutlineQuestion, Answer>(
  answerHere: (asked: Asked<Question, Answer>) => Answer,
) {
  type Draft = Asked<Question, Answer>;
  let served: Promise<boolean> | null = null;
  let worker: Worker | null = null;
  /** The version the worker has. */
  let holds: OpenedVersion | null = null;
  let running: Draft | null = null;
  let next: Draft | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const end = () => {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    holds = null;
  };
  const done = (findings: Answer | null) => {
    clearTimeout(timer);
    const draft = running;
    running = null;
    if (next === null) draft?.tell(findings);
    else void begin();
  };
  const inPage = (draft: Draft) => {
    let findings: Answer | null = null;
    try {
      if (next === null) findings = answerHere(draft);
    } catch {
      // Told as null: it could not be checked.
    }
    done(findings);
  };
  const withoutWorker = (draft: Draft) => {
    end();
    served = Promise.resolve(false);
    inPage(draft);
  };
  const start = (): Worker => {
    const started = new Worker(workerUrl, { type: 'module' });
    // Of a worker that was ended nothing counts any more, also what was on its way.
    started.onmessage = ({ data }: MessageEvent<Answer>) => {
      if (worker === started) done(data);
    };
    started.onerror = () => {
      if (worker === started && running !== null) withoutWorker(running);
    };
    return started;
  };
  const begin = async () => {
    const draft = next;
    if (draft === null) return;
    running = draft;
    next = null;
    const { opened, tell: _, ...question } = draft;
    served ??= servedWithWorkerPolicy(workerUrl);
    const usable = await served;
    if (running !== draft) return;
    if (!usable) {
      inPage(draft);
      return;
    }
    const { version, versionsSeen, check } = opened;
    try {
      worker ??= start();
      const base = holds === opened ? null : { version, versionsSeen, document: check.checked.map };
      worker.postMessage({ base, ...question });
      holds = opened;
    } catch {
      withoutWorker(draft);
      return;
    }
    timer = setTimeout(() => {
      end();
      done(null);
    }, CHECK_WITHIN_MS);
  };

  return {
    check(draft: Draft) {
      next = draft;
      if (running === null) void begin();
    },
    /** Ends the worker and forgets every draft; a later `check` starts another. */
    stop() {
      end();
      running = null;
      next = null;
    },
  };
}
