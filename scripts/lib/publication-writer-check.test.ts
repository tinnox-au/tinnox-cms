// The one writer of a publication (CMS-203; docs/portal-v2/schedule-layouts.md section 5.3): the
// rule over literal text, then over every tracked file of the repository.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './env.ts';
import { isScanned } from './pointer-writer-check.ts';
import {
  PUBLICATION_WRITER,
  publicationInserts,
  publicationWriterProblems,
} from './publication-writer-check.ts';

// Put together here, so a reader of this file sees what the scan sees.
const TABLE = 'publication';
const INSERT = `INSERT INTO ${TABLE}`;

describe('publicationInserts', () => {
  it.each([
    ['the statement of createPublication', `${INSERT} (id, org_id) VALUES ($1, app_org_id())`],
    ['one with no column list', `${INSERT} SELECT * FROM old_publication`],
    ['the schema named', `INSERT INTO public.${TABLE} (id) VALUES ($1)`],
    ['a quoted table name', `INSERT INTO "${TABLE}" (id) VALUES ($1)`],
    ['a quoted schema', `INSERT INTO "public"."${TABLE}" (id) VALUES ($1)`],
    ['spaces around the dot', `INSERT INTO public . ${TABLE} (id) VALUES ($1)`],
    ['lower case and a line break', `insert into\n  ${TABLE} (id) values ($1)`],
    [
      'a MERGE',
      `MERGE INTO ${TABLE} p USING x ON false WHEN NOT MATCHED THEN INSERT VALUES (x.id)`,
    ],
  ])('finds %s', (_what, statement) => {
    expect(publicationInserts(`\n${statement};`)).toEqual([2]);
  });

  it.each([
    ['its file rows', `INSERT INTO ${TABLE}_asset (publication_id) VALUES ($1)`],
    ['its map rows', `INSERT INTO ${TABLE}_map_asset (publication_id) VALUES ($1)`],
    ['a read', `SELECT * FROM ${TABLE} WHERE id = $1`],
    ['a grant', `GRANT SELECT, INSERT ON ${TABLE} TO tinnox_app`],
  ])('leaves %s alone', (_what, statement) => {
    expect(publicationInserts(`${statement};`)).toEqual([]);
  });
});

describe('publicationWriterProblems', () => {
  const text = `\n\nawait tx.query(\`${INSERT} (id) VALUES ($1)\`, [id]);`;

  it(`allows the statement in ${PUBLICATION_WRITER} only`, () => {
    expect(publicationWriterProblems([{ path: PUBLICATION_WRITER, text }])).toEqual([]);
  });

  it('names the file, the line and the one writer to use instead', () => {
    expect(publicationWriterProblems([{ path: 'apps/api/src/routes/displays.ts', text }])).toEqual([
      `apps/api/src/routes/displays.ts:3: this statement writes a publication. Only createPublication in ${PUBLICATION_WRITER} does: it refuses a manifest version that is switched off and one that is too large, and writes the files and the screen's pointer with it (docs/portal-v2/schedule-layouts.md section 5.3). Reach it through publish or push (POST /api/playlists/:id/publish, POST /api/push).`,
    ]);
  });

  it.each([
    'db/migrations/0039_copy_publications.sql',
    'scripts/seed.ts',
    'packages/db/src/testing.ts',
    'scripts/backup-restore-check.sh',
  ])('flags a migration, the seed and the other tools: %s', (path) => {
    expect(publicationWriterProblems([{ path, text }])).toHaveLength(1);
  });

  it.each(['apps/api/test/support.ts', 'apps/api/src/publishing.test.ts', 'docs/notes.md'])(
    'leaves test code and prose alone: %s',
    (path) => {
      expect(publicationWriterProblems([{ path, text }])).toEqual([]);
    },
  );
});

describe('the repository', () => {
  // Tracked files and new files that are not ignored, as check:docs lists them.
  const files = spawnSync(
    'git',
    ['-C', repoRoot, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { encoding: 'utf8' },
  )
    .stdout.split('\0')
    .filter((path) => path !== '' && isScanned(path) && existsSync(join(repoRoot, path)))
    .map((path) => ({ path, text: readFileSync(join(repoRoot, path), 'utf8') }));

  it('writes a publication in publishing.ts only', () => {
    expect(publicationWriterProblems(files)).toEqual([]);
  });

  it('writes it there with one statement, which the refusal in createPublication stands before', () => {
    const writer = files.find(({ path }) => path === PUBLICATION_WRITER)?.text ?? '';
    expect(publicationInserts(writer)).toHaveLength(1);
  });
});
