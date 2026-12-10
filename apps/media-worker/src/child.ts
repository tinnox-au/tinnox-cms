/**
 * One job's child: the only process of the worker that reads what a customer sent (CMS-17,
 * docs/portal-v2/stage-c-documents.md sections 4.1 and 5.2). The parent (main.ts) starts one
 * per job through tinnox-confine, which has confined it before this file is read: it can open
 * the job's file and the image's programs, write nowhere, and signal nothing but its own
 * group. It runs every parser of the job (inspect.ts) and sends what they made to the parent
 * as frames on its standard output (frames.ts): a document's pages and thumbnails as they are
 * made, an image's thumbnail, then one result. It has no other way out.
 *
 *   node child.ts '<ChildJob as JSON>'
 *
 * Nothing here is trusted by the parent, which checks every frame (collect.ts).
 */
import type { MediaJobResult } from '@tinnox/contracts';
import { ChildJobSchema, encodeFrame, type ChildResult, type FrameType } from './frames.ts';
import { inspectFile, type Inspection } from './inspect.ts';

function send(type: FrameType, payload?: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(encodeFrame(type, payload), (error) => {
      if (error === null || error === undefined) resolve();
      else reject(error);
    });
  });
}

function toResult(jobId: string, inspection: Inspection): MediaJobResult {
  if (inspection.outcome === 'rejected') {
    return {
      schemaVersion: 1,
      jobId,
      outcome: 'rejected',
      errorCode: inspection.errorCode,
      errorDetail: inspection.errorDetail === null ? null : inspection.errorDetail.slice(0, 500),
    };
  }
  if (inspection.kind === 'document') {
    return {
      schemaVersion: 1,
      jobId,
      outcome: 'accepted',
      kind: 'document',
      mimeType: inspection.mimeType,
      width: inspection.width,
      height: inspection.height,
      pageCount: inspection.pageCount,
      pages: [...inspection.pages],
    };
  }
  return {
    schemaVersion: 1,
    jobId,
    outcome: 'accepted',
    kind: inspection.kind,
    mimeType: inspection.mimeType,
    width: inspection.width,
    height: inspection.height,
    durationMs: inspection.durationMs,
    codec: inspection.codec,
  };
}

async function main(): Promise<void> {
  const job = ChildJobSchema.parse(JSON.parse(process.argv[2] ?? 'null'));
  let document = false;
  let inspection: Inspection;
  try {
    inspection = await inspectFile(job.path, job.limits, {
      enabled: job.documents,
      begin: async () => {
        document = true;
        await send('D');
      },
      sink: {
        page: async (jpeg, thumbnail) => {
          await send('P', jpeg);
          await send('T', thumbnail);
        },
      },
    });
  } catch {
    inspection = {
      outcome: 'rejected',
      errorCode: document ? 'document_render_failed' : 'inspection_failed',
      errorDetail: null,
    };
  }
  if (
    inspection.outcome === 'accepted' &&
    inspection.kind === 'image' &&
    inspection.thumbnail !== null
  ) {
    await send('T', inspection.thumbnail);
  }
  const message: ChildResult = {
    result: toResult(job.jobId, inspection),
    hasAudio:
      inspection.outcome === 'accepted' && inspection.kind === 'video' && inspection.hasAudio,
  };
  await send('R', Buffer.from(JSON.stringify(message), 'utf8'));
}

// Exit only once the last frame is written: the parent reads to the end of the stream.
main().then(
  () => process.exit(0),
  () => process.exit(1),
);
