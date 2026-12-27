/**
 * Inspects one quarantined file. Runs only in a job's child (child.ts), never in the worker's
 * parent, which loads no parser (CMS-17, docs/portal-v2/stage-c-documents.md section 5.2).
 * Decides the type from the content only (the worker never sees a file name or a declared
 * type), reads image metadata with sharp under a pixel limit, asks ffprobe about video and
 * renders a PDF's pages with poppler (document.ts), each through an argument array - never a
 * shell string - with an output cap. Accepted images also yield a small JPEG thumbnail from
 * the same decode. The job's time limit is the parent's: it ends the child and every tool the
 * child started.
 */
import { lstat } from 'node:fs/promises';
import {
  MANIFEST_MEDIA_TYPES,
  type ManifestMediaType,
  type MediaErrorCode,
  type MediaJobSpec,
} from '@tinnox/contracts';
import { fileTypeFromFile } from 'file-type';
import sharp from 'sharp';
import { renderDocument, type DocumentInspection, type DocumentSink } from './document.ts';
import { runTool } from './tool.ts';
import { judgeProbe, soundNotReadWhole, stopsInSound } from './video.ts';

export type Limits = MediaJobSpec['limits'];

export type FileInspection =
  | {
      readonly outcome: 'accepted';
      readonly kind: 'image' | 'video';
      readonly mimeType: ManifestMediaType;
      readonly width: number;
      readonly height: number;
      readonly durationMs: number | null;
      readonly codec: string | null;
      readonly hasAudio: boolean;
      /** JPEG, long side <= 480 px; null for video. */
      readonly thumbnail: Buffer | null;
    }
  | {
      readonly outcome: 'rejected';
      readonly errorCode: MediaErrorCode;
      readonly errorDetail: string | null;
    };
export type Inspection = FileInspection | DocumentInspection;

/** What inspecting a PDF needs: whether documents are on, and where the pages go. */
export interface DocumentOptions {
  /** MEDIA_DOCUMENTS_ENABLED. Off: a PDF is refused as `unsupported_type`, unrendered. */
  readonly enabled: boolean;
  /** Called once, before the first page, when the file is a PDF that will be rendered. */
  readonly begin: () => Promise<void>;
  readonly sink: DocumentSink;
}

const FFPROBE_OUTPUT_CAP_BYTES = 512 * 1024;

function rejected(errorCode: MediaErrorCode, errorDetail: string | null = null): FileInspection {
  return { outcome: 'rejected', errorCode, errorDetail };
}

/** The image and video types this worker inspects; a PDF takes its own path (inspectFile). */
function isSupportedMime(mime: string): mime is ManifestMediaType {
  return (MANIFEST_MEDIA_TYPES as readonly string[]).includes(mime);
}

sharp.cache(false);
sharp.concurrency(1);

async function inspectImage(
  path: string,
  mimeType: 'image/jpeg' | 'image/png',
  limits: Limits,
): Promise<FileInspection> {
  // limitInputPixels makes libvips refuse an image whose header declares more pixels
  // than allowed, before any pixel is decoded (decompression-bomb guard).
  const options = {
    limitInputPixels: limits.maxImagePixels,
    failOn: 'error' as const,
    sequentialRead: true,
    pages: 1,
  };
  let meta;
  try {
    meta = await sharp(path, options).metadata();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit/i.test(message)) return rejected('image_too_large');
    return rejected('corrupt');
  }
  const expected = mimeType === 'image/jpeg' ? 'jpeg' : 'png';
  if (meta.format !== expected) return rejected('type_mismatch');
  if (
    !Number.isInteger(meta.width) ||
    !Number.isInteger(meta.height) ||
    meta.width <= 0 ||
    meta.height <= 0
  ) {
    return rejected('corrupt');
  }
  if ((meta.pages ?? 1) > 1)
    return rejected('unsupported_type', 'Animated images are not supported.');
  // Browsers honour the EXIF orientation, so report the size as displayed.
  const turned = typeof meta.orientation === 'number' && meta.orientation >= 5;
  const width = turned ? meta.height : meta.width;
  const height = turned ? meta.width : meta.height;
  if (
    width > limits.maxImageSidePx ||
    height > limits.maxImageSidePx ||
    width * height > limits.maxImagePixels
  ) {
    return rejected(
      'image_too_large',
      `${width}x${height} pixels; the limit is ${limits.maxImageSidePx} per side`,
    );
  }
  // Decode the whole image once, streamed and scaled down: proves the data is intact
  // and gives the thumbnail. Upright as browsers show it; alpha on white for JPEG.
  let thumbnail;
  try {
    thumbnail = await sharp(path, options)
      .rotate()
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' })
      .jpeg({ quality: 75 })
      .toBuffer();
  } catch {
    return rejected('corrupt');
  }
  return {
    outcome: 'accepted',
    kind: 'image',
    mimeType,
    width,
    height,
    durationMs: null,
    codec: null,
    hasAudio: false,
    thumbnail,
  };
}

const FFPROBE = '/usr/bin/ffprobe';

/** What ffprobe says of the file; undefined when it gives up on it or says nothing usable. */
async function probe(path: string, ...options: string[]): Promise<unknown> {
  const run = await runTool(
    FFPROBE,
    [
      '-v',
      'error',
      '-hide_banner',
      // Local files only: a crafted file must not make ffprobe open anything else.
      '-protocol_whitelist',
      'file',
      // The MP4 reader only, named so that no other format is even tried on the content.
      '-format_whitelist',
      'mp4',
      '-f',
      'mp4',
      // The one decoder the image's ffprobe has (the Dockerfile's ffprobe stage). It names a track
      // in any other codec and goes on. A decoder added there is refused here, and with it every
      // file that needs it, until it is named here too.
      '-codec_whitelist',
      'h264',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      // Read every packet (no decoding), so cut-off media data is noticed.
      '-count_packets',
      ...options,
      '-i',
      `file:${path}`,
    ],
    FFPROBE_OUTPUT_CAP_BYTES,
  );
  if (run.kind !== 'ok') return undefined;
  try {
    return JSON.parse(run.stdout.toString('utf8'));
  } catch {
    return undefined;
  }
}

// shortcut: no video poster frames; add an ffmpeg one-frame decode when video tiles need a still.
async function inspectVideo(path: string, limits: Limits): Promise<FileInspection> {
  const json = await probe(path);
  if (json === undefined) return rejected('corrupt');
  const verdict = judgeProbe(json, limits);
  if (!verdict.ok) return rejected(verdict.code, verdict.detail);
  // A missing piece of sound can hide in how far ffprobe looks ahead. Looking less far for every
  // file would refuse a video whose picture starts later than its sound.
  const short = soundNotReadWhole(json);
  if (short.length > 0 && stopsInSound(await probe(path, '-analyzeduration', '1'), short)) {
    return rejected('corrupt', 'The video data is incomplete.');
  }
  return {
    outcome: 'accepted',
    kind: 'video',
    mimeType: 'video/mp4',
    width: verdict.width,
    height: verdict.height,
    durationMs: verdict.durationMs,
    codec: verdict.codec,
    hasAudio: verdict.hasAudio,
    thumbnail: null,
  };
}

/** `path` is chosen by the worker from a validated job id; it never contains user input. */
export async function inspectFile(
  path: string,
  limits: Limits,
  documents: DocumentOptions,
): Promise<Inspection> {
  let info;
  try {
    info = await lstat(path);
  } catch {
    return rejected('inspection_failed', 'The file to inspect is missing.');
  }
  if (!info.isFile())
    return rejected('inspection_failed', 'The job does not point at a regular file.');
  if (info.size === 0) return rejected('empty_file');
  if (info.size > limits.maxBytes) return rejected('file_too_large');

  // Magic bytes. Text, HTML, SVG and anything else without a known binary signature
  // yields no type at all.
  let detected;
  try {
    detected = await fileTypeFromFile(path);
  } catch {
    return rejected('corrupt');
  }
  if (detected === undefined) return rejected('unrecognised_type');
  const mime: string = detected.mime;
  if (mime === 'application/pdf' && documents.enabled) {
    await documents.begin();
    return renderDocument(path, limits.maxDocumentPages, documents.sink);
  }
  if (!isSupportedMime(mime)) {
    return rejected(
      'unsupported_type',
      `detected ${mime.replace(/[^a-z0-9/.+-]/gi, '?').slice(0, 60)}`,
    );
  }
  if (mime === 'video/mp4') return inspectVideo(path, limits);
  return inspectImage(path, mime, limits);
}
