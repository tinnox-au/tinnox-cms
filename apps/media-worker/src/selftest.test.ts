import { describe, expect, it } from 'vitest';
import { canaryPdf, modeFor, parseProbe, probeFailures } from './selftest.ts';

describe('what the worker does after its self-test (no mixed mode)', () => {
  it.each([
    // documents on, confined, renders a PDF confined -> mode
    [true, true, true, 'confined'],
    [true, true, false, 'refusing'],
    [true, false, false, 'refusing'],
    [false, true, true, 'confined'],
    // Documents are off, so a worker that cannot render a PDF still inspects the rest.
    [false, true, false, 'confined'],
    [false, false, false, 'refusing'],
  ] as const)('documents %s, confined %s, PDF canary %s: %s', (on, isConfined, documents, mode) => {
    expect(modeFor(on, { confined: isConfined, documents })).toBe(mode);
  });

  it('[B8] refuses every job when the parsers cannot be confined, documents on or off', () => {
    for (const on of [true, false]) {
      for (const documents of [true, false]) {
        expect(modeFor(on, { confined: false, documents })).toBe('refusing');
      }
    }
  });
});

describe('reading the probe', () => {
  it('takes one value per action', () => {
    expect(parseProbe('read:/tmp/x/input 0\nkill-parent 1\nseccomp-mode 2\n')).toEqual(
      new Map([
        ['read:/tmp/x/input', 0],
        ['kill-parent', 1],
        ['seccomp-mode', 2],
      ]),
    );
  });

  it.each([
    ['a line that is not an action and a value', 'kill-parent 1\nSegmentation fault\n'],
    ['an action twice', 'kill-parent 1\nkill-parent 0\n'],
    ['a negative value', 'kill-parent -1\n'],
    ['a value that is not a number', 'kill-parent EPERM\n'],
  ])('gives nothing for %s', (_name, text) => {
    expect(parseProbe(text)).toBeNull();
  });
});

describe('judging the probe', () => {
  const expected = new Map([
    ['read:/tmp/t/input', 0],
    ['write:/tmp/t/other', 13],
    ['kill-parent', 1],
  ]);
  const ok = 'read:/tmp/t/input 0\nwrite:/tmp/t/other 13\nkill-parent 1\n';

  it('passes exactly what was expected', () => {
    expect(probeFailures('confined', expected, { stdout: ok, exitCode: 0 })).toEqual([]);
  });

  it('fails an attempt that succeeded, naming it without its folder', () => {
    const stdout = ok.replace('write:/tmp/t/other 13', 'write:/tmp/t/other 0');
    expect(probeFailures('confined', expected, { stdout, exitCode: 0 })).toEqual([
      'confined: write:other gave 0, not 13',
    ]);
  });

  it('fails an attempt refused by another layer than the one that must refuse it', () => {
    const stdout = ok.replace('kill-parent 1', 'kill-parent 3');
    expect(probeFailures('confined', expected, { stdout, exitCode: 0 })).toEqual([
      'confined: kill-parent gave 3, not 1',
    ]);
  });

  it.each([
    ['a missing line', { stdout: 'read:/tmp/t/input 0\nkill-parent 1\n', exitCode: 0 }],
    ['an extra line', { stdout: `${ok}setsid 0\n`, exitCode: 0 }],
    ['a probe that ended with an error', { stdout: ok, exitCode: 120 }],
    ['a probe killed by a signal', { stdout: ok, exitCode: null }],
    ['a probe that did not run', null],
    ['output that is not the probe’s', { stdout: 'hello\n', exitCode: 0 }],
    ['no output', { stdout: '', exitCode: 0 }],
  ])('fails %s', (_name, run) => {
    expect(probeFailures('confined', expected, run)).not.toEqual([]);
  });
});

describe('the canary PDF', () => {
  it('has a cross-reference table that points at its objects', () => {
    const pdf = canaryPdf().toString('latin1');
    const xref = Number(/startxref\n([0-9]+)\n%%EOF\n$/.exec(pdf)?.[1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...pdf.matchAll(/^([0-9]{10}) 00000 n $/gm)].map((match) => Number(match[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, index) => {
      expect(pdf.slice(offset, offset + 8)).toBe(`${index + 1} 0 obj\n`);
    });
  });
});
