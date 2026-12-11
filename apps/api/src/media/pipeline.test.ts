import { randomUUID } from 'node:crypto';
import {
  ABSOLUTE,
  DOCUMENT_PAGE,
  documentPageFileName,
  documentPageThumbFileName,
  MediaJobResultSchema,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_RESULT_BYTES } from './pipeline.ts';

describe('the verdict size cap (CMS-17 step 2 hand-over)', () => {
  it('reads the widest document verdict the contract allows', () => {
    const pages = Array.from({ length: ABSOLUTE.maxDocumentPages }, (_, index) => ({
      fileName: documentPageFileName(index + 1),
      width: DOCUMENT_PAGE.longSidePx,
      height: DOCUMENT_PAGE.longSidePx,
      bytes: DOCUMENT_PAGE.maxBytes,
      thumbFileName: documentPageThumbFileName(index + 1),
      thumbBytes: DOCUMENT_PAGE.maxThumbBytes,
    }));
    const verdict = {
      schemaVersion: 1,
      jobId: randomUUID(),
      outcome: 'accepted',
      kind: 'document',
      mimeType: 'application/pdf',
      width: DOCUMENT_PAGE.longSidePx,
      height: DOCUMENT_PAGE.longSidePx,
      pageCount: ABSOLUTE.maxDocumentPages,
      pages,
    };
    expect(MediaJobResultSchema.safeParse(verdict).success).toBe(true);
    // As the worker writes it (compact), and with room for any spacing a writer might add.
    const compact = Buffer.byteLength(JSON.stringify(verdict));
    expect(compact).toBeGreaterThan(16 * 1024); // the cap this replaced was too small
    expect(Buffer.byteLength(JSON.stringify(verdict, null, 2))).toBeLessThan(MAX_RESULT_BYTES);
  });
});
