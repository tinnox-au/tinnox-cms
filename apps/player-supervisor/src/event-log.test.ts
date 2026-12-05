// The persistent log (event-log.ts): one line per event, with both times, bounded in size, and a
// failure that changes nothing but a line in the journal.
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EVENT_LOG_FILE, EVENT_LOG_PREVIOUS_FILE, EventLog } from './event-log.ts';
import { captureLog, type CapturedLog } from './state.test-support.ts';

let dir: string;
let journal: CapturedLog;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'supervisor-event-log-'));
  journal = captureLog();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const lines = async (name = EVENT_LOG_FILE) =>
  (await readFile(join(dir, name), 'utf8'))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe('the persistent log', () => {
  it('appends one line per event with the wall time and the monotonic time', async () => {
    let elapsed = 1_234.6;
    const log = new EventLog(dir, {
      log: journal.log,
      now: () => new Date('2026-12-02T03:04:05.000Z'),
      elapsed: () => elapsed,
    });
    await log.append('watchdog_started', { armed: false, time: 'forged', elapsedMs: -1 });
    elapsed = 61_000;
    await log.append('watchdog_silence', { sinceReportMs: 60_000 });
    await log.close();
    expect(await lines()).toEqual([
      {
        time: '2026-12-02T03:04:05.000Z',
        elapsedMs: 1235,
        event: 'watchdog_started',
        armed: false,
      },
      {
        time: '2026-12-02T03:04:05.000Z',
        elapsedMs: 61000,
        event: 'watchdog_silence',
        sinceReportMs: 60000,
      },
    ]);
    expect((await stat(join(dir, EVENT_LOG_FILE))).mode & 0o777).toBe(0o600);
    // A second log on the same directory (the next start) appends.
    const next = new EventLog(dir, { log: journal.log });
    await next.append('watchdog_started');
    await next.close();
    expect(await lines()).toHaveLength(3);
  });

  it('never holds more than twice its bound', async () => {
    const maxBytes = 1_000;
    const log = new EventLog(dir, { log: journal.log, maxBytes });
    for (let i = 0; i < 200; i += 1) await log.append('watchdog_browser_restart', { n: i });
    await log.close();
    expect((await readdir(dir)).sort()).toEqual([EVENT_LOG_FILE, EVENT_LOG_PREVIOUS_FILE]);
    expect((await stat(join(dir, EVENT_LOG_FILE))).size).toBeLessThanOrEqual(maxBytes);
    expect((await stat(join(dir, EVENT_LOG_PREVIOUS_FILE))).size).toBeLessThanOrEqual(maxBytes);
    // The newest lines are kept, in order, across the two files.
    const kept = [...(await lines(EVENT_LOG_PREVIOUS_FILE)), ...(await lines())].map((l) => l['n']);
    expect(kept.at(-1)).toBe(199);
    expect(kept).toEqual([...kept].sort((a, b) => Number(a) - Number(b)));
  });

  it('syncs the directory after the line that opens the file and after each rotation', async () => {
    const synced: { dir: string; lines: number }[] = [];
    const log = new EventLog(dir, {
      log: journal.log,
      maxBytes: 300,
      syncDirectory: async (path) => {
        synced.push({ dir: path, lines: (await lines()).length });
      },
    });
    await log.append('watchdog_started');
    await log.append('watchdog_silence');
    expect(synced).toEqual([{ dir, lines: 1 }]);
    for (let i = 0; i < 10; i += 1) await log.append('watchdog_browser_restart', { n: i });
    await log.close();
    const rotations = (await lines(EVENT_LOG_PREVIOUS_FILE)).length > 0;
    expect(rotations).toBe(true);
    // Each sync after a rotation comes once the new file holds its first line.
    expect(synced.length).toBeGreaterThan(1);
    expect(synced.slice(1).every((s) => s.dir === dir && s.lines === 1)).toBe(true);
    // The real directory sync works.
    const real = new EventLog(dir, { log: journal.log });
    await real.append('watchdog_stopped');
    await real.close();
    expect(journal.names()).toEqual([]);
  });

  it('starts a new file at the first line when an earlier start left one past the bound', async () => {
    const first = new EventLog(dir, { log: journal.log, maxBytes: 100_000 });
    for (let i = 0; i < 20; i += 1) await first.append('watchdog_silence', { n: i });
    await first.close();
    const next = new EventLog(dir, { log: journal.log, maxBytes: 500 });
    await next.append('watchdog_started');
    await next.close();
    expect((await lines()).map((l) => l['event'])).toEqual(['watchdog_started']);
    expect(await lines(EVENT_LOG_PREVIOUS_FILE)).toHaveLength(20);
  });

  it('rejects a line it cannot write, says so once in the journal, and recovers', async () => {
    // A directory where the file should be: refused even to root (CI may run as root).
    await mkdir(join(dir, EVENT_LOG_FILE, 'x'), { recursive: true });
    const log = new EventLog(dir, { log: journal.log });
    await expect(log.append('watchdog_silence')).rejects.toThrow();
    await expect(log.append('watchdog_browser_restart')).rejects.toThrow();
    expect(journal.names()).toEqual(['watchdog_log_failed']);
    expect(journal.events()[0]).toMatchObject({ code: 'EISDIR' });
    expect(journal.lines.join('')).not.toContain(dir);
    await rm(join(dir, EVENT_LOG_FILE), { recursive: true });
    await log.append('watchdog_rearmed');
    await log.close();
    expect(journal.names()).toEqual(['watchdog_log_failed', 'watchdog_log_recovered']);
    expect((await lines()).map((l) => l['event'])).toEqual(['watchdog_rearmed']);
  });

  it('keeps a log of another name beside the watchdog log, with its own journal events', async () => {
    const update = new EventLog(dir, { log: journal.log, name: 'update', maxBytes: 300 });
    const watchdog = new EventLog(dir, { log: journal.log });
    for (let i = 0; i < 10; i += 1) await update.append('update_failed', { n: i });
    await watchdog.append('watchdog_started');
    await update.close();
    await watchdog.close();
    expect((await readdir(dir)).sort()).toEqual(['update.log', 'update.log.1', EVENT_LOG_FILE]);
    expect((await lines()).map((l) => l['event'])).toEqual(['watchdog_started']);
    expect((await lines('update.log')).every((l) => l['event'] === 'update_failed')).toBe(true);

    await mkdir(join(dir, 'other.log', 'x'), { recursive: true });
    const other = new EventLog(dir, { log: journal.log, name: 'other' });
    await expect(other.append('other_event')).rejects.toThrow();
    expect(journal.names()).toEqual(['other_log_failed']);
    expect(() => new EventLog(dir, { log: journal.log, name: '../x' })).toThrow();
  });

  it('rejects a line after it is closed', async () => {
    const log = new EventLog(dir, { log: journal.log });
    await log.close();
    await expect(log.append('watchdog_silence')).rejects.toThrow();
  });
});
