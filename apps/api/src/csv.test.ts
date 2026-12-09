import { PLAYBACK_CSV_FORMULA_PREFIXES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { csvLine, csvNumber, csvText } from './csv.ts';

describe('the CSV writer (CMS-16 section 7.3)', () => {
  it('quotes every text cell and doubles an inner quote', () => {
    expect(csvText('Lobby')).toBe('"Lobby"');
    expect(csvText('')).toBe('""');
    expect(csvText('Say "hi", then go')).toBe('"Say ""hi"", then go"');
    expect(csvText('two\r\nlines')).toBe('"two\r\nlines"');
  });

  it('[B9.3] prefixes a cell that starts like a formula with a single quote (section 6.2)', () => {
    for (const prefix of PLAYBACK_CSV_FORMULA_PREFIXES) {
      expect(csvText(`${prefix}1+1`)).toBe(`"'${prefix}1+1"`);
    }
    expect(csvText('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    // Only the first character counts.
    expect(csvText('a=1')).toBe('"a=1"');
    expect(csvText(' =1')).toBe('" =1"');
  });

  it('writes whole numbers bare and refuses anything else', () => {
    expect(csvNumber(0)).toBe('0');
    expect(csvNumber(300_000)).toBe('300000');
    expect(() => csvNumber(1.5)).toThrow();
    expect(() => csvNumber(Number.NaN)).toThrow();
  });

  it('ends a line with CRLF', () => {
    expect(csvLine(['a', 1, '-2'])).toBe('"a",1,"\'-2"\r\n');
  });
});
