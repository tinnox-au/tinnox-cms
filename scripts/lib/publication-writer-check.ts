// One writer of a publication (CMS-203; docs/portal-v2/schedule-layouts.md section 5.3).
// createPublication in apps/api/src/publishing.ts refuses to store a manifest of version 8 or 9
// while its switch is off (MANIFEST_V8_ENABLED, MANIFEST_V9_ENABLED), and one that is too large. A
// second writer would skip both, and nothing would fail: this scan refuses one. Read by scripts/lib/publication-writer-check.test.ts
// over every tracked file.
//
// It reads the files the pointer scan reads (isScanned of ./pointer-writer-check.ts: TypeScript,
// JavaScript, shell and SQL, never test code) and finds each INSERT or MERGE whose target is the
// table itself, not publication_asset or publication_map_asset. It reads text, not code: a comment
// that spells the statement out is flagged too. It cannot see a table name built at run time, a
// comment between the words, a COPY into the table, or a write through a view or a renamed
// table. Nor these spellings: quotes escaped with a backslash inside a string, a quoted name with
// no space before it (INTO"publication"), a database name before the schema, and U&"...".
import { isScanned, writesOn } from './pointer-writer-check.ts';

/** The one file that may insert a publication. */
export const PUBLICATION_WRITER = 'apps/api/src/publishing.ts';

// The table's name is a word of its own here, so this file holds no statement the scan would find.
const WRITE = writesOn('publication', String.raw`INSERT\s+INTO|MERGE\s+INTO`);

/** The 1-based line of every statement in `text` that inserts into publication. Pure. */
export function publicationInserts(text: string): number[] {
  return [...text.matchAll(WRITE)].map((match) => text.slice(0, match.index).split('\n').length);
}

/** One problem per insert outside PUBLICATION_WRITER. Pure. */
export function publicationWriterProblems(
  files: readonly { readonly path: string; readonly text: string }[],
): string[] {
  return files.flatMap(({ path, text }) =>
    path === PUBLICATION_WRITER || !isScanned(path)
      ? []
      : publicationInserts(text).map(
          (line) =>
            `${path}:${String(line)}: this statement writes a publication. Only createPublication in ${PUBLICATION_WRITER} does: it refuses a manifest version that is switched off and one that is too large, and writes the files and the screen's pointer with it (docs/portal-v2/schedule-layouts.md section 5.3). Reach it through publish or push (POST /api/playlists/:id/publish, POST /api/push).`,
        ),
  );
}
