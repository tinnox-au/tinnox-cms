// A clock the test moves and a child that is no process, for the tests that drive the Launcher class
// itself (launcher.test.ts, decision-search.launcher.test.ts).
import type { StartPlan } from '../update/selection.ts';
import type { SpawnedChild } from './child.ts';
import type { Clock } from './launcher.ts';

export class ManualClock implements Clock {
  private time = 0;
  private readonly timers = new Set<{ at: number; run: () => void }>();

  now(): number {
    return this.time;
  }

  after(ms: number, run: () => void): () => void {
    const timer = { at: this.time + ms, run };
    this.timers.add(timer);
    return () => this.timers.delete(timer);
  }

  /** When the next timer falls due, or null when none waits. */
  nextDue(): number | null {
    const times = [...this.timers].map((t) => t.at);
    return times.length === 0 ? null : Math.min(...times);
  }

  /** Moves the time on, running each timer that falls due, in order. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      const due = [...this.timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.timers.delete(due);
      this.time = due.at;
      due.run();
    }
    this.time = end;
  }
}

export class FakeChild implements SpawnedChild {
  readonly signals: string[] = [];
  private listener: ((code: number | null, signal: string | null) => void) | null = null;
  private ended = false;
  readonly plan: StartPlan;
  readonly env: Record<string, string>;
  /** Exit at SIGTERM, as the supervisor does; a hung child does not. */
  stopsOnSigterm = true;
  /** Not even SIGKILL ends it: a process stuck in the kernel on a failing card. */
  unkillable = false;
  /** The launcher's clock when it was started. */
  startedAt = 0;

  constructor(plan: StartPlan, env: Record<string, string>) {
    this.plan = plan;
    this.env = env;
  }

  kill(signal: 'SIGTERM' | 'SIGKILL'): void {
    this.signals.push(signal);
    if (this.unkillable) return;
    if (signal === 'SIGKILL' || this.stopsOnSigterm) this.exit(null, signal);
  }

  onExit(listener: (code: number | null, signal: string | null) => void): void {
    this.listener = listener;
  }

  exit(code: number | null, signal: string | null = null): void {
    if (this.ended) return;
    this.ended = true;
    queueMicrotask(() => this.listener?.(code, signal));
  }
}
