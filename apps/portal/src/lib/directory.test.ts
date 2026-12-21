import type { AppContent, DirectorySettings } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { defaultContent } from './apps.ts';
import { pushIssueText } from './screenStatusPush.ts';
import {
  directoryFitNote,
  directoryTimeHint,
  importSummaryLines,
  sortDirectoryRows,
  sortedForSave,
  type DirectoryColumn,
  type DirectorySort,
} from './directory.ts';

const NEW_DIRECTORY = defaultContent('directory', 0);
if (NEW_DIRECTORY.type !== 'directory') throw new Error('not a directory');
/** Level and tenant, as a new directory has them. */
const SETTINGS: DirectorySettings = NEW_DIRECTORY.settings;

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

describe('sortedForSave', () => {
  const directory = (sort: DirectorySort, rows: string[][]): AppContent => ({
    type: 'directory',
    settings: { ...SETTINGS, sort, rows },
  });

  it('sorts the rows a sort orders, keeping each row itself', () => {
    const acme = ['1', 'Acme'];
    const zeta = ['2', 'Zeta'];
    const saved = sortedForSave(directory('a-z', [zeta, acme]));
    expect(saved.type === 'directory' && saved.settings.rows).toEqual([acme, zeta]);
    expect(saved.type === 'directory' && saved.settings.rows[0]).toBe(acme);
  });

  it('returns content already in order, manual order and other types as they are', () => {
    const sorted = directory('a-z', [
      ['1', 'Acme'],
      ['2', 'Zeta'],
    ]);
    const manual = directory('manual', [
      ['2', 'Zeta'],
      ['1', 'Acme'],
    ]);
    const clock = defaultContent('clock', 0);
    expect(sortedForSave(sorted)).toBe(sorted);
    expect(sortedForSave(manual)).toBe(manual);
    expect(sortedForSave(clock)).toBe(clock);
  });
});

describe('the preview notes', () => {
  it('names the rows drawn smaller or cut, by their tenant, else their number', () => {
    const settings = {
      ...SETTINGS,
      rows: [
        ['1', 'Acme'],
        ['2', ' '],
        ['3', 'Zeta'],
      ],
    };
    expect(directoryFitNote(settings, 'Portrait 1080 × 1920', [], [])).toBeNull();
    expect(directoryFitNote(settings, 'Portrait 1080 × 1920', [0, 1], [])).toBe(
      'On Portrait 1080 × 1920, 2 names are drawn smaller to fit: Acme, Row 2.',
    );
    expect(directoryFitNote(settings, 'Square 1080 × 1080', [0], [2])).toBe(
      'On Square 1080 × 1080, 1 name is drawn smaller to fit: Acme. 1 name is cut short: Zeta.',
    );
  });

  it('gives the count and the first five names of a long list', () => {
    const rows = Array.from({ length: 12 }, (_, at) => [String(at), `Tenant ${String(at + 1)}`]);
    expect(
      directoryFitNote(
        { ...SETTINGS, rows },
        'Square 1080 × 1080',
        rows.map((_, at) => at),
        [],
      ),
    ).toBe(
      'On Square 1080 × 1080, 12 names are drawn smaller to fit, including Tenant 1, Tenant 2, Tenant 3, Tenant 4, Tenant 5.',
    );
  });

  it('says what a paste or import does and what to fix before saving (plan 5.3)', () => {
    const none = {
      added: 0,
      replaced: 0,
      unreadArrows: 0,
      columnsLeftOut: 0,
      longCells: [],
      badCharacterCells: [],
      longHeaders: [],
    };
    expect(importSummaryLines({ ...none, added: 18, replaced: 3 }, 0)).toEqual([
      'This adds 18 rows and replaces 3 rows.',
    ]);
    expect(
      importSummaryLines(
        {
          added: 0,
          replaced: 1,
          unreadArrows: 2,
          columnsLeftOut: 1,
          longCells: [{ row: 0, column: 1, length: 90 }],
          badCharacterCells: [
            { row: 0, column: 0 },
            { row: 0, column: 1 },
          ],
          longHeaders: [{ index: 0, length: 41 }],
        },
        4,
      ),
    ).toEqual([
      'This replaces 1 row.',
      'The 4 rows after them stay as they are.',
      '1 column past the last column of the table is left out.',
      '2 arrow cells name no arrow and are left as None.',
      '1 cell is over 80 characters: shorten it before saving.',
      '1 header is over 40 characters: shorten it before saving.',
      '2 cells hold hidden or broken characters a save refuses: remove them before saving.',
    ]);
  });

  it('says how long the pages take on the shape (plan 5.5)', () => {
    expect(directoryTimeHint('Portrait 1080 × 1920', 2, 10)).toBe(
      'On Portrait 1080 × 1920: 2 pages, 20 seconds. Give the playlist item that long to show every page.',
    );
  });
});

describe('a directory refused at publish (DIRECTORY_APPS_ENABLED off)', () => {
  it('says in plain words that screens cannot show one yet', () => {
    expect(pushIssueText({ code: 'directory_not_enabled', message: 'server' })).toBe(
      'Directories cannot be shown on screens yet: they are not switched on until the players are updated.',
    );
  });
});
