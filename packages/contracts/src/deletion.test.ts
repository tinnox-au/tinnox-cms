import { describe, expect, it } from 'vitest';
import { filesResultLine, parseFilesResultLine, type FilesResult } from './deletion.ts';

const RESULT: FilesResult = {
  host: 'db.example.internal',
  orgId: '0a1b2c3d-0000-4000-8000-000000000001',
  requestRef: 'DEL-7',
  removed: 12,
  absent: true,
  oldSharedEntries: 0,
  at: '2027-05-01T02:03:04.567Z',
};
const LINE =
  'org-files-delete host=db.example.internal org=0a1b2c3d-0000-4000-8000-000000000001 case=DEL-7 removed=12 folder=absent old-shared=0 at=2027-05-01T02:03:04.567Z';

describe('the line the server prints about the media folder (design section 8)', () => {
  it('is one line, and reads back as it was', () => {
    expect(filesResultLine(RESULT)).toBe(LINE);
    expect(parseFilesResultLine(LINE)).toEqual(RESULT);
    expect(parseFilesResultLine(`  ${LINE}\n`)).toEqual(RESULT);
    const present = { ...RESULT, absent: false, oldSharedEntries: 3 };
    expect(parseFilesResultLine(filesResultLine(present))).toEqual(present);
  });

  it.each([
    ['nothing', ''],
    ['a part of it', LINE.slice(0, -30)],
    ['two of them', `${LINE} ${LINE}`],
    ['more behind it', `${LINE} ok`],
    ['another command', LINE.replace('org-files-delete', 'org-delete')],
    ['a folder it does not know', LINE.replace('folder=absent', 'folder=gone')],
    ['a count that is none', LINE.replace('removed=12', 'removed=-1')],
    ['a case that is none', LINE.replace('DEL-7', 'REQ-7')],
    ['an id in capitals', LINE.replace('0a1b2c3d', '0A1B2C3D')],
    ['a day that does not exist', LINE.replace('2027-05-01', '2027-02-30')],
  ])('is refused when it is %s', (_what, line) => {
    expect(parseFilesResultLine(line)).toBeNull();
  });
});
