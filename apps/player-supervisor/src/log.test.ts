import { describe, expect, it } from 'vitest';
import { createLog } from './log.ts';

describe('createLog', () => {
  it('writes one JSON object per line, whose time and event no field can replace', () => {
    const lines: string[] = [];
    const log = createLog(
      (line) => lines.push(line),
      () => new Date('2026-12-01T00:00:00.000Z'),
    );
    log('request', { status: 200, time: 'forged', event: 'forged' });
    log('stopped');
    expect(lines).toEqual([
      '{"time":"2026-12-01T00:00:00.000Z","event":"request","status":200}\n',
      '{"time":"2026-12-01T00:00:00.000Z","event":"stopped"}\n',
    ]);
  });
});
