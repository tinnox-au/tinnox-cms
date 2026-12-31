/**
 * The full check of a map that is being edited, off the page (docs/wayfinding-map-drawing-design.md,
 * step 4). It holds the version opened, gets the draft's edits, and answers with what
 * `checkDraft` says of them. lib/wayfindingDrawing.ts starts it, and is told by the worker's
 * `error` event when something is thrown here.
 */
import type { DrawingJob } from './wayfindingDrawing.ts';
import { checkDraft, findingsOf, openVersion, type OpenedVersion } from './wayfindingPlaces.ts';

let opened: OpenedVersion | null = null;

self.onmessage = ({ data: { base, edits, uses } }: MessageEvent<DrawingJob>) => {
  if (base !== null) opened = openVersion(base.version, base.versionsSeen, base.document);
  if (opened === null) throw new Error('No version was sent to check the edits on.');
  self.postMessage(findingsOf(checkDraft(opened, edits, uses)));
};
