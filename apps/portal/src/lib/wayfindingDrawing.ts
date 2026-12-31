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
  type DraftFindings,
  type DraftUses,
  type OpenedVersion,
} from './wayfindingPlaces.ts';
import workerUrl from './wayfindingDrawing.worker.ts?worker&url';

/** How long a check may take before its worker is ended. The slowest maps tried take 3 seconds. */
export const CHECK_WITHIN_MS = 30_000;

/** What the worker is sent: the version once, then only the edits of each draft on it. */
export interface DrawingJob {
  readonly base: {
    readonly version: WayfindingVersionDto;
    readonly versionsSeen: number;
    readonly document: OpenedVersion['check']['checked']['map'];
  } | null;
  readonly edits: readonly WayfindingDrawingEdit[];
  readonly uses: DraftUses;
}

interface Draft {
  readonly opened: OpenedVersion;
  readonly edits: readonly WayfindingDrawingEdit[];
  readonly uses: DraftUses;
  /** Told what the check says, or null: it could not be checked. */
  readonly tell: (findings: DraftFindings | null) => void;
}

/**
 * One draft is checked at a time, and only the newest one waits: a draft that a newer one came
 * after is never told anything. Without a worker (it does not start, it fails, or its file came
 * without the workers' policy) the check runs in the page, as it did before there was one. One
 * that takes too long is ended and told as null, never as a check that found nothing.
 */
export function draftChecker() {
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
  const done = (findings: DraftFindings | null) => {
    clearTimeout(timer);
    const draft = running;
    running = null;
    if (next === null) draft?.tell(findings);
    else void begin();
  };
  const inPage = ({ opened, edits, uses }: Draft) => {
    let findings: DraftFindings | null = null;
    try {
      if (next === null) findings = findingsOf(checkDraft(opened, edits, uses));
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
    started.onmessage = ({ data }: MessageEvent<DraftFindings>) => {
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
    served ??= servedWithWorkerPolicy(workerUrl);
    const usable = await served;
    if (running !== draft) return;
    if (!usable) {
      inPage(draft);
      return;
    }
    const { opened, edits, uses } = draft;
    const { version, versionsSeen, check } = opened;
    try {
      worker ??= start();
      const base = holds === opened ? null : { version, versionsSeen, document: check.checked.map };
      worker.postMessage({ base, edits, uses } satisfies DrawingJob);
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
