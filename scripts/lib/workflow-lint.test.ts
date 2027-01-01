import { describe, expect, it } from 'vitest';
import { checkedWorkflows } from './workflow-lint.ts';

const collected = 'verbose: Collected 2 YAML files';
const first = 'verbose: Found total 0 errors in 1 ms for .github/workflows/ci.yml';
const second = 'verbose: Found total 0 errors in 12 ms for .github/workflows/other.yaml';
const complete = [collected, first, second].join('\n');

describe('check:workflows', () => {
  it('counts completed workflows of both extensions on success', () => {
    expect(checkedWorkflows(0, complete)).toBe(2);
    expect(checkedWorkflows(0, `verbose: Collected 1 YAML files\n${first}`)).toBe(1);
  });

  it('counts files when parallel checks interleave their log prefixes', () => {
    const interleaved = [collected, 'verbose: ' + first, second.replace('verbose: ', '')];
    expect(checkedWorkflows(0, interleaved.join('\n'))).toBe(2);
  });

  it('fails when actionlint completes every file but disables ShellCheck', () => {
    for (const reason of [' since shellcheck command name was empty', ': exec: file not found']) {
      expect(
        checkedWorkflows(0, `verbose: Rule "shellcheck" was disabled${reason}\n${complete}`),
      ).toBe(0);
    }
  });

  it('fails a lint error, a Docker failure or an interrupted run even with a complete log', () => {
    for (const status of [1, 125, null]) expect(checkedWorkflows(status, complete)).toBe(0);
  });

  it('fails a zero exit with no evidence, an empty directory or an incomplete scan', () => {
    for (const log of [
      '',
      'verbose: Collected 0 YAML files',
      first,
      collected,
      `${collected}\n${first}\n${first}`,
      complete.replace('0 errors', '1 errors'),
    ]) {
      expect(checkedWorkflows(0, log)).toBe(0);
    }
  });
});
