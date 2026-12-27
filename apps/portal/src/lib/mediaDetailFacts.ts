import {
  MEDIA_ERROR_MESSAGES,
  type MediaDto,
  type MediaErrorCode,
  type MediaMimeType,
  type MediaUsageResponse,
} from '@tinnox/contracts';
import { formatDurationMs } from './format.ts';
import { guidanceLine, type Guided } from './guidance.ts';
import { countLabel } from './listView.ts';
import { formatClock, mediaKindLabel } from './mediaName.ts';

/**
 * How the media details page words the facts about a file, its failure and where it is
 * used. Pure functions, no DOM.
 */

const FORMAT_LABELS: { readonly [K in MediaMimeType]: string } = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'video/mp4': 'MP4',
  'application/pdf': 'PDF',
};

/** "JPEG", "PNG" or "MP4"; null while the type is not known (processing or failed media). */
export function mediaFormatLabel(mimeType: MediaMimeType | null): string | null {
  return mimeType === null ? null : FORMAT_LABELS[mimeType];
}

/** "Image (PNG)", or "Image" while the format is not known. */
export function mediaKindFact(media: Pick<MediaDto, 'kind' | 'mimeType'>): string {
  const format = mediaFormatLabel(media.mimeType);
  const kind = mediaKindLabel(media.kind);
  return format === null ? kind : `${kind} (${format})`;
}

const CODEC_LABELS: Readonly<Record<string, string>> = { h264: 'H.264' };

/** The codec as people write it ("H.264"); an unknown codec is shown as the worker reported it. */
export function codecLabel(codec: string | null): string | null {
  if (codec === null) return null;
  const reported = codec.trim();
  if (reported === '') return null;
  return CODEC_LABELS[reported.toLowerCase()] ?? reported;
}

/** A video's length as a clock reading and in words: "0:12 (12 s)". Null when not known. */
export function videoLengthFact(durationMs: number | null): string | null {
  if (durationMs === null) return null;
  const clock = formatClock(durationMs);
  return clock === null ? null : `${clock} (${formatDurationMs(durationMs)})`;
}

/** The first characters of a hash followed by an ellipsis; a short value is shown whole. */
export function shortHash(hash: string, length = 12): string {
  return hash.length <= length ? hash : `${hash.slice(0, length)}…`;
}

/**
 * What went wrong, without what to do about it: the first sentence of each shared message
 * (MEDIA_ERROR_MESSAGES), for a role that cannot upload or change media.
 */
export const MEDIA_ERROR_FACTS: { readonly [K in MediaErrorCode]: string } = {
  unrecognised_type: 'The file content is not a recognised image or video.',
  type_mismatch: 'The file content does not match its declared type.',
  unsupported_type: 'This file type is not supported.',
  unsupported_codec: 'The video codec is not supported.',
  unsupported_pixel_format: 'The video pixel format is not supported.',
  no_video_stream: 'The MP4 file contains no video stream.',
  corrupt: 'The file is damaged or incomplete and could not be read.',
  image_too_large: 'The image dimensions exceed the allowed size.',
  video_resolution_too_large: 'The video resolution exceeds the allowed size.',
  video_too_long: 'The video is longer than the allowed duration.',
  file_too_large: 'The file is larger than the upload limit.',
  empty_file: 'The file is empty.',
  inspection_timeout: 'The file took too long to inspect and was rejected.',
  inspection_failed: 'The file could not be inspected.',
  inspection_unavailable: 'The server could not check this file when it was uploaded.',
  document_encrypted: 'This PDF is protected with a password.',
  document_too_many_pages: 'This PDF has too many pages.',
  document_render_failed: 'A page of this PDF could not be converted.',
  document_too_large_for_quota:
    'The pages of this PDF would take the organisation over its storage limit.',
};

/**
 * Each failure as `{ fact, action }` (SCR-19): `MEDIA_ERROR_FACTS` for the fact, and for the
 * action what the shared message (MEDIA_ERROR_MESSAGES) says after it. The shared message is the
 * single source of the whole text, so the action is cut from it; a message that does not begin
 * with its fact stops the module from loading, and mediaDetailFacts.test.ts names which.
 */
function guidedFailure(code: MediaErrorCode): Guided {
  const fact = MEDIA_ERROR_FACTS[code];
  const message = MEDIA_ERROR_MESSAGES[code];
  // A message that is only the fact has nothing to take away from a role that cannot act.
  if (message === fact) return { fact };
  if (!message.startsWith(`${fact} `)) {
    throw new Error(`The shared message of ${code} does not begin with its fact (SCR-19)`);
  }
  return { fact, action: message.slice(fact.length + 1) };
}

export const MEDIA_ERROR_GUIDANCE: { readonly [K in MediaErrorCode]: Guided } = {
  unrecognised_type: guidedFailure('unrecognised_type'),
  type_mismatch: guidedFailure('type_mismatch'),
  unsupported_type: guidedFailure('unsupported_type'),
  unsupported_codec: guidedFailure('unsupported_codec'),
  unsupported_pixel_format: guidedFailure('unsupported_pixel_format'),
  no_video_stream: guidedFailure('no_video_stream'),
  corrupt: guidedFailure('corrupt'),
  image_too_large: guidedFailure('image_too_large'),
  video_resolution_too_large: guidedFailure('video_resolution_too_large'),
  video_too_long: guidedFailure('video_too_long'),
  file_too_large: guidedFailure('file_too_large'),
  empty_file: guidedFailure('empty_file'),
  inspection_timeout: guidedFailure('inspection_timeout'),
  inspection_failed: guidedFailure('inspection_failed'),
  inspection_unavailable: guidedFailure('inspection_unavailable'),
  document_encrypted: guidedFailure('document_encrypted'),
  document_too_many_pages: guidedFailure('document_too_many_pages'),
  document_render_failed: guidedFailure('document_render_failed'),
  document_too_large_for_quota: guidedFailure('document_too_large_for_quota'),
};

/**
 * Why a failed file was rejected, in words: the shared message (what went wrong and what to do
 * about it), or with `readOnly` only what went wrong.
 */
export function mediaFailureMessage(errorCode: MediaErrorCode | null, readOnly = false): string {
  if (errorCode === null) return 'The file was rejected. No reason was recorded.';
  return guidanceLine(MEDIA_ERROR_GUIDANCE[errorCode], !readOnly);
}

export interface MediaFailureText {
  /** What went wrong and, unless read-only, what to do about it (`mediaFailureMessage`). */
  readonly message: string;
  /** The machine-readable reason, shown as text; null when none was recorded. */
  readonly code: string | null;
  /** What the checker added, if anything. */
  readonly detail: string | null;
}

/** Why a failed file was rejected, worded as M0 words it; `readOnly` drops what to do next. */
export function mediaFailureText(
  media: Pick<MediaDto, 'errorCode' | 'errorDetail'>,
  readOnly = false,
): MediaFailureText {
  return {
    message: mediaFailureMessage(media.errorCode, readOnly),
    code: media.errorCode,
    detail: media.errorDetail,
  };
}

/**
 * Where a file is used, in a few words: "In 2 playlists · Pushed to 1 screen". "Pushed to"
 * is what the API reports: the screens whose last push contains the file, whatever was
 * edited since. It says nothing about what a player is showing.
 */
export function usageSummary(usage: MediaUsageResponse): string {
  const playlists = usage.playlists.length;
  const screens = usage.displays.length;
  const webPages = usage.webPages?.length ?? 0;
  if (playlists === 0 && screens === 0 && webPages === 0) return 'Not used yet';
  const parts: string[] = [];
  if (playlists > 0) parts.push(`In ${countLabel(playlists, 'playlist')}`);
  if (webPages > 0) parts.push(`Fallback image of ${countLabel(webPages, 'web page')}`);
  if (screens > 0) parts.push(`Pushed to ${countLabel(screens, 'screen')}`);
  return parts.join(' · ');
}

/**
 * What the delete confirmation says about use, before the server decides. The server refuses
 * while a playlist holds the file, or while a web page falls back to the image (`media_in_use`,
 * CMS-18); screens keep what they were last given.
 */
export function deleteConsequence(usage: MediaUsageResponse | null): string {
  if (usage === null) {
    return 'If a playlist still uses the file, or a web page falls back to it, the server refuses the deletion.';
  }
  const playlists = usage.playlists.length;
  const webPages = usage.webPages?.length ?? 0;
  const inPlaylists =
    playlists === 0
      ? null
      : `It is in ${countLabel(playlists, 'playlist')}, so the server will refuse the deletion until it is removed from ${playlists === 1 ? 'that playlist' : 'those playlists'}.`;
  const theWebPages = webPages === 1 ? 'that web page has' : 'those web pages have';
  const fallback =
    webPages === 0
      ? null
      : inPlaylists === null
        ? `It is the fallback image of ${countLabel(webPages, 'web page')}, so the server will refuse the deletion until ${theWebPages} another fallback image.`
        : `It is also the fallback image of ${countLabel(webPages, 'web page')}, which ${webPages === 1 ? 'needs' : 'need'} another fallback image first.`;
  if (inPlaylists === null && fallback === null) return 'No playlist uses it.';
  return [inPlaylists, fallback].filter((part) => part !== null).join(' ');
}
