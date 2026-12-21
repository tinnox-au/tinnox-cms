import { describe, expect, it } from 'vitest';
import { sortDirectoryRows, type DirectoryColumn } from './directory.ts';

const LEVEL_NAME: readonly DirectoryColumn[] = [
  { kind: 'arrow', header: '' },
  { kind: 'text', header: 'LVL' },
  { kind: 'text', header: 'TENANTS' },
];

describe('sortDirectoryRows', () => {
  const rows = [
    ['up', '12', 'Unit 12 Dental'],
    ['none', 'G', 'acme Pty Ltd'],
    ['left', '2', 'Unit 2 Cafe'],
    ['right', 'B1', 'Zenith Legal'],
  ];

  it('keeps the order with manual sort', () => {
    expect(sortDirectoryRows({ columns: LEVEL_NAME, rows, sort: 'manual' })).toBe(rows);
  });

  it('sorts A to Z by the last text column, numbers by value and case ignored', () => {
    expect(
      sortDirectoryRows({ columns: LEVEL_NAME, rows, sort: 'a-z' }).map((row) => row[2]),
    ).toEqual(['acme Pty Ltd', 'Unit 2 Cafe', 'Unit 12 Dental', 'Zenith Legal']);
  });

  it('sorts by level on the first text column that is not the last', () => {
    expect(
      sortDirectoryRows({ columns: LEVEL_NAME, rows, sort: 'level' }).map((row) => row[1]),
    ).toEqual(['2', '12', 'B1', 'G']);
  });

  it('puts rows with an empty sort cell last and keeps the order of equal rows', () => {
    const sorted = sortDirectoryRows({
      columns: LEVEL_NAME,
      rows: [
        ['none', '1', ''],
        ['none', '2', 'Beta'],
        ['none', '3', 'beta'],
        ['none', '4', '  '],
        ['none', '5', 'Alpha'],
      ],
      sort: 'a-z',
    });
    expect(sorted.map((row) => row[1])).toEqual(['5', '2', '3', '1', '4']);
  });

  it('leaves the order alone by level when there is one text column', () => {
    const one: readonly DirectoryColumn[] = [{ kind: 'text', header: 'Name' }];
    const names = [['b'], ['a']];
    expect(sortDirectoryRows({ columns: one, rows: names, sort: 'level' })).toBe(names);
  });
});
