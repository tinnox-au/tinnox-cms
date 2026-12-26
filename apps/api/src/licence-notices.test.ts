/** What the API's loop logs of the licence notice job's runs (design section 5.2). */
import { sydneyHourOn } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { licenceRunLog, type LicenceNoticeResult } from './licence-notices.ts';

const quiet: LicenceNoticeResult = {
  skipped: false,
  refused: null,
  claimed: 0,
  sent: 0,
  closed: 0,
  links: 0,
  failed: 0,
  unfinished: [],
  listed: 0,
};
const DAY = '2028-07-03';
const at = (hour: number, days = 0): Date => new Date(sydneyHourOn(DAY, hour, days));

/** A log of runs, and the lines it wrote so far. */
function runs() {
  const lines: { level: string; line: object; msg: string }[] = [];
  const write = (level: string) => (line: object, msg: string) => lines.push({ level, line, msg });
  return { lines, log: licenceRunLog({ info: write('info'), warn: write('warn') }) };
}
const finished = (result: LicenceNoticeResult) => ({
  level: 'info',
  line: result,
  msg: 'licence notice job finished',
});

describe("the log of the licence notice job's runs", () => {
  it('writes the result once a Sydney day also when every count is 0', () => {
    const { lines, log } = runs();
    log(at(0), quiet);
    log(at(9), quiet);
    log(at(23), quiet);
    expect(lines).toEqual([finished(quiet)]);
    log(at(0, 1), quiet);
    expect(lines).toEqual([finished(quiet), finished(quiet)]);
  });

  it.each(['claimed', 'sent', 'closed', 'links', 'listed'] as const)(
    'writes every run whose `%s` is above 0, and that is the line of its day',
    (count) => {
      const { lines, log } = runs();
      const busy = { ...quiet, [count]: 1 };
      log(at(9), busy);
      log(at(10), busy);
      log(at(11), quiet);
      expect(lines).toEqual([finished(busy), finished(busy)]);
    },
  );

  it('takes no failed run for the line of the day: the next quiet run shows that it works again', () => {
    const { lines, log } = runs();
    const down = { ...quiet, refused: 'mail_unreachable' as const, failed: 1 };
    // The usual outage: the day already has its quiet line from just after midnight.
    log(at(0), quiet);
    log(at(10), down);
    log(at(11), down);
    log(at(12), quiet);
    log(at(13), quiet);
    expect(lines).toEqual([quiet, down, down, quiet].map(finished));
  });

  it('logs the next quiet run also after one that threw, whose error its runner logs', () => {
    const { lines, log } = runs();
    log(at(0), quiet);
    log(at(10), null);
    log(at(11), quiet);
    log(at(12), quiet);
    expect(lines).toEqual([quiet, quiet].map(finished));
  });

  it('takes no skipped run for the line of the day, and warns at every fifth in a row', () => {
    const { lines, log } = runs();
    const skip = (times: number) => {
      for (let n = 0; n < times; n += 1) log(at(1), { ...quiet, skipped: true });
    };
    const warning = (skippedInRow: number) => ({
      level: 'warn',
      line: { skippedInRow },
      msg: 'licence notice job keeps skipping: another runner holds the lock',
    });
    skip(4);
    expect(lines).toEqual([]);
    skip(6);
    expect(lines).toEqual([warning(5), warning(10)]);
    log(at(1), quiet);
    // The count starts again after a run that was not skipped.
    skip(5);
    expect(lines.slice(2)).toEqual([finished(quiet), warning(5)]);
  });
});
