import { describe, expect, it } from 'vitest';
import { manifestSizeIssues } from './manifest.ts';

/** The cap of `publication_manifest_shape` (db/migrations/0024_web_pages.sql:111), as a literal. */
const CAP = 1_048_576;

describe('manifestSizeIssues (CMS-142, decision Q11 a)', () => {
  it('accepts a manifest up to the database cap', () => {
    expect(manifestSizeIssues(CAP, 'playlist')).toEqual([]);
    expect(manifestSizeIssues(2_000, 'layout')).toEqual([]);
  });

  it('refuses one byte over with manifest_too_large at the path of what was published', () => {
    expect(manifestSizeIssues(CAP + 1, 'playlist')).toEqual([
      {
        index: null,
        code: 'manifest_too_large',
        path: 'playlist',
        message:
          'The playlist is too large to send to a screen: it makes a screen document of 1025 KB, and the most is 1024 KB. Remove some items: each app or web page item carries a full copy of its settings.',
      },
    ]);
    expect(manifestSizeIssues(1_500_000, 'schedule')).toEqual([
      {
        index: null,
        code: 'manifest_too_large',
        path: 'schedule',
        message:
          'The schedule is too large to send to a screen: it makes a screen document of 1465 KB, and the most is 1024 KB. Remove some items: each app or web page item carries a full copy of its settings.',
      },
    ]);
  });
});
