import { describe, expect, it } from 'vitest';
import { UsageError, parseInvocation } from './org-delete-args.ts';

const ORG = '0a1b2c3d-0000-4000-8000-000000000001';
const run = (...more: string[]): string[] => [
  '--org',
  ORG,
  '--request-ref',
  'DEL-7',
  '--executed-by',
  'sam.staff',
  ...more,
];
const LINE = `org-files-delete host=db org=${ORG} case=DEL-7 removed=1 folder=absent old-shared=0 at=2027-05-01T02:03:04.567Z`;

describe('the org-delete command line', () => {
  it('reads each mode with its own arguments', () => {
    const at = { orgId: ORG, requestRef: 'DEL-7', executedBy: 'sam.staff' };
    expect(parseInvocation(['plan', '--org', ORG])).toEqual({
      mode: 'plan',
      orgId: ORG,
      requestRef: null,
    });
    expect(parseInvocation(['notice', ...run()])).toEqual({ mode: 'notice', ...at });
    expect(parseInvocation(['withdraw-notice', ...run('--reason', 'sent-in-error')])).toEqual({
      mode: 'withdraw-notice',
      ...at,
      reason: 'sent-in-error',
    });
    expect(
      parseInvocation(['start', ...run('--approved-by', 'kim', '--basis', 'written_request')]),
    ).toEqual({
      mode: 'start',
      ...at,
      approvedBy: 'kim',
      basis: 'written_request',
      startedOn: null,
    });
    expect(
      parseInvocation([
        'start',
        ...run('--approved-by', 'kim', '--basis', 'restore'),
        '--started-on',
        '2027-05-01T02:03:04.567Z',
      ]),
    ).toMatchObject({ basis: 'restore', startedOn: Date.UTC(2027, 4, 1, 2, 3, 4, 567) });
    expect(parseInvocation(['accounts', ...run()])).toEqual({ mode: 'accounts', ...at });
    expect(parseInvocation(['run', ...run()])).toEqual({
      mode: 'run',
      ...at,
      files: null,
      accountsHandled: null,
    });
    expect(
      parseInvocation(['run', ...run('--files-result', LINE, '--accounts-handled', '0')]),
    ).toMatchObject({ files: { removed: 1, absent: true }, accountsHandled: 0 });
  });

  it.each([
    ['no mode', [], /name a mode/],
    ['an unknown mode', ['delete', ...run()], /unknown mode/],
    ['two modes', ['notice', 'start', ...run()], /one mode/],
    ['no organisation', ['plan'], /--org is required/],
    ['an id in capitals', ['plan', '--org', ORG.toUpperCase()], /lower-case UUID/],
    ['no case', ['notice', '--org', ORG, '--executed-by', 'sam'], /--request-ref is required/],
    ['a case that is none', ['plan', '--org', ORG, '--request-ref', 'REQ-7'], /DEL-/],
    ['no staff code', ['run', '--org', ORG, '--request-ref', 'DEL-7'], /--executed-by is required/],
    ['a name for a staff code', ['notice', ...run().slice(0, 5), 'Sam Staff'], /--executed-by/],
    ['no second person', ['start', ...run('--basis', 'notice')], /--approved-by is required/],
    [
      'the same second person',
      ['start', ...run('--basis', 'notice', '--approved-by', 'sam.staff')],
      /two different people/,
    ],
    ['no basis', ['start', ...run('--approved-by', 'kim')], /--basis/],
    ['a basis that is none', ['start', ...run('--approved-by', 'kim', '--basis', 'x')], /--basis/],
    [
      'a restore without its time',
      ['start', ...run('--approved-by', 'kim', '--basis', 'restore')],
      /--started-on/,
    ],
    [
      'a time on another basis',
      [
        'start',
        ...run('--approved-by', 'kim', '--basis', 'notice'),
        '--started-on',
        '2027-05-01T02:03:04.567Z',
      ],
      /--started-on/,
    ],
    [
      'a time that is a day',
      ['start', ...run('--approved-by', 'kim', '--basis', 'restore', '--started-on', '2027-05-01')],
      /--started-on/,
    ],
    ['no reason', ['withdraw-notice', ...run()], /--reason/],
    ['a line that is none', ['run', ...run('--files-result', 'done')], /--files-result/],
    ['a count that is none', ['run', ...run('--accounts-handled', 'all')], /--accounts-handled/],
    ['an argument of another mode', ['notice', ...run('--basis', 'notice')], /--basis/],
    ['the name', ['plan', '--org', ORG, '--org-name', 'Example'], /org-name/],
    ['a force option', ['run', ...run('--force')], /force/],
  ])('refuses %s', (_what, argv, message) => {
    expect(() => parseInvocation(argv)).toThrow(UsageError);
    expect(() => parseInvocation(argv)).toThrow(message);
  });
});
