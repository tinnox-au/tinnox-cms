/**
 * The full check of a map that is being edited, off the page (docs/wayfinding-map-drawing-design.md,
 * step 4). It holds the version opened, gets the draft's edits, and answers with what
 * `checkDraft` says of them, or `outlineNotes` of an outline drawn on them. lib/wayfindingDrawing.ts starts it, and is told by the worker's
 * `error` event when something is thrown here.
 */
import type { DrawingJob } from './wayfindingDrawing.ts';
import {
  checkDraft,
  findingsOf,
  openVersion,
  outlineNotes,
  type OpenedVersion,
} from './wayfindingPlaces.ts';

let opened: OpenedVersion | null = null;

self.onmessage = ({ data }: MessageEvent<DrawingJob>) => {
  const { base, edits } = data;
  if (base !== null) opened = openVersion(base.version, base.versionsSeen, base.document);
  if (opened === null) throw new Error('No version was sent to check the edits on.');
  self.postMessage(
    'next' in data
      ? outlineNotes(opened, edits, data.next, data.ref)
      : findingsOf(checkDraft(opened, edits, data.uses)),
  );
};
