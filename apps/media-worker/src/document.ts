/**
 * A PDF's pages as images (CMS-17, docs/portal-v2/stage-c-documents.md section 4.1 steps 2 to
 * 4). Runs only in a job's child. `pdfinfo` says how many pages there are and how large each
 * is; `pdftoppm` renders one page at a time to its standard output, nothing to disk; `sharp`
 * brings the longer side to exactly DOCUMENT_PAGE.longSidePx and encodes the page as JPEG at
 * quality 90 with full chroma, with a thumbnail. Each page leaves through `sink` as soon as it
 * is made, so the child holds a page or two at a time.
 *
 * The functions that read pdfinfo's and pdftoppm's output are pure and exported for their
 * tests.
 */
import {
  DOCUMENT_PAGE,
  documentPageFileName,
  documentPageThumbFileName,
  type MediaErrorCode,
  type MediaJobPage,
} from '@tinnox/contracts';
import sharp from 'sharp';
import { runTool } from './tool.ts';

const PDFINFO = '/usr/bin/pdfinfo';
const PDFTOPPM = '/usr/bin/pdftoppm';
const PDFINFO_OUTPUT_CAP_BYTES = 256 * 1024;
/** pdftoppm may round a side up by a pixel or two; a page far over the render size is refused. */
const MAX_RENDERED_SIDE_PX = DOCUMENT_PAGE.longSidePx + 16;
const PPM_OUTPUT_CAP_BYTES = MAX_RENDERED_SIDE_PX * MAX_RENDERED_SIDE_PX * 3 + 64;
/** As an image's thumbnail (inspect.ts). */
const THUMB_SIDE_PX = 480;

export interface PdfInfo {
  readonly pages: number;
  /** Width and height in points of the pages pdfinfo was asked about, from page 1. */
  readonly sizes: readonly { readonly width: number; readonly height: number }[];
}

/**
 * Reads `pdfinfo -f 1 -l N`. The document's own text (its title and the like) is printed before
 * the "Pages:" line and may hold line breaks, so only the last "Pages:" line and what follows
 * it are read: nothing the document's author wrote comes after it.
 */
export function parsePdfInfo(stdout: string): PdfInfo | null {
  const lines = stdout.split('\n');
  const at = lines.findLastIndex((line) => /^Pages:\s+[0-9]{1,9}$/.test(line));
  if (at === -1) return null;
  const pages = Number(/[0-9]+$/.exec(lines[at] ?? '')?.[0]);
  const sizes: { width: number; height: number }[] = [];
  for (const line of lines.slice(at + 1)) {
    const match =
      /^Page\s+([0-9]{1,9}) size:\s+([0-9.]+(?:e[+-]?[0-9]+)?) x ([0-9.]+(?:e[+-]?[0-9]+)?) pts/.exec(
        line,
      );
    if (match === null) continue;
    if (Number(match[1]) !== sizes.length + 1) return null;
    const width = Number(match[2]);
    const height = Number(match[3]);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    sizes.push({ width, height });
  }
  return { pages, sizes };
}

/**
 * The size of a page's image: the longer side DOCUMENT_PAGE.longSidePx, the shorter in
 * proportion. Null when the shorter side would be under DOCUMENT_PAGE.minSidePx (an extreme
 * strip) or the page has no size.
 */
export function pageImageSize(
  width: number,
  height: number,
): { readonly width: number; readonly height: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const long = DOCUMENT_PAGE.longSidePx;
  const short = Math.round((Math.min(width, height) / Math.max(width, height)) * long);
  if (short < DOCUMENT_PAGE.minSidePx) return null;
  return width >= height ? { width: long, height: short } : { width: short, height: long };
}

export interface Ppm {
  readonly width: number;
  readonly height: number;
  /** width x height x 3 bytes, red green blue. */
  readonly pixels: Buffer;
}

/** Reads the binary colour PPM ("P6") pdftoppm prints: one image, 8 bits a channel. */
export function parsePpm(bytes: Buffer): Ppm | null {
  const header = /^P6\n([0-9]{1,5}) ([0-9]{1,5})\n255\n/.exec(
    bytes.subarray(0, 32).toString('latin1'),
  );
  if (header === null) return null;
  const width = Number(header[1]);
  const height = Number(header[2]);
  if (width < 1 || height < 1 || width > MAX_RENDERED_SIDE_PX || height > MAX_RENDERED_SIDE_PX) {
    return null;
  }
  const pixels = bytes.subarray(header[0].length);
  if (pixels.length !== width * height * 3) return null;
  return { width, height, pixels };
}

export type DocumentInspection =
  | {
      readonly outcome: 'accepted';
      readonly kind: 'document';
      readonly mimeType: 'application/pdf';
      /** Page 1's. */
      readonly width: number;
      readonly height: number;
      readonly pageCount: number;
      readonly pages: readonly MediaJobPage[];
    }
  | {
      readonly outcome: 'rejected';
      readonly errorCode: MediaErrorCode;
      readonly errorDetail: string | null;
    };

/** Takes each page as it is made, in order from page 1. */
export interface DocumentSink {
  page(jpeg: Buffer, thumbnail: Buffer): Promise<void>;
}

function rejected(
  errorCode: MediaErrorCode,
  errorDetail: string | null = null,
): DocumentInspection {
  return { outcome: 'rejected', errorCode, errorDetail };
}

async function encodePage(
  ppm: Ppm,
): Promise<{ jpeg: Buffer; thumbnail: Buffer; width: number; height: number } | null> {
  const size = pageImageSize(ppm.width, ppm.height);
  if (size === null) return null;
  const raw = { raw: { width: ppm.width, height: ppm.height, channels: 3 as const } };
  // `fill`: both sides are given, and they keep the page's shape to within a pixel.
  const jpeg = await sharp(ppm.pixels, raw)
    .resize({ width: size.width, height: size.height, fit: 'fill' })
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer();
  const thumbnail = await sharp(ppm.pixels, raw)
    .resize({ width: THUMB_SIDE_PX, height: THUMB_SIDE_PX, fit: 'inside' })
    .jpeg({ quality: 75 })
    .toBuffer();
  return { jpeg, thumbnail, ...size };
}

/** `path` is the job's file; it never contains user input (inspect.ts). */
export async function renderDocument(
  path: string,
  maxDocumentPages: number,
  sink: DocumentSink,
): Promise<DocumentInspection> {
  const info = await runTool(
    PDFINFO,
    ['-f', '1', '-l', String(maxDocumentPages), path],
    PDFINFO_OUTPUT_CAP_BYTES,
  );
  if (info.kind === 'unusable') return rejected('document_render_failed');
  if (info.kind === 'failed') {
    // A PDF that needs a password to open. One that opens without and only forbids printing or
    // copying is not encrypted for this purpose: pdfinfo reads it, and so does pdftoppm.
    if (info.stderr.includes('Incorrect password')) return rejected('document_encrypted');
    return rejected('corrupt');
  }
  const parsed = parsePdfInfo(info.stdout.toString('latin1'));
  if (parsed === null || parsed.pages < 1) return rejected('corrupt');
  if (parsed.pages > maxDocumentPages) {
    return rejected(
      'document_too_many_pages',
      `${parsed.pages} pages; the limit is ${maxDocumentPages}`,
    );
  }
  if (parsed.sizes.length !== parsed.pages) return rejected('document_render_failed');
  for (const [index, size] of parsed.sizes.entries()) {
    if (pageImageSize(size.width, size.height) === null) {
      return rejected('document_render_failed', `page ${index + 1} is too narrow to show`);
    }
  }

  const pages: MediaJobPage[] = [];
  for (let n = 1; n <= parsed.pages; n += 1) {
    const page = String(n);
    const render = await runTool(
      PDFTOPPM,
      [
        '-f',
        page,
        '-l',
        page,
        // The page as a reader shows it: its crop box, which is also the size pdfinfo reports
        // and the strip rule above judged. Without this pdftoppm renders the media box, and
        // what the author cropped away (bleed, printer's marks, a hidden margin) would show.
        '-cropbox',
        '-scale-to',
        String(DOCUMENT_PAGE.longSidePx),
        '-aa',
        'yes',
        '-aaVector',
        'yes',
        path,
      ],
      PPM_OUTPUT_CAP_BYTES,
    );
    const failed = rejected('document_render_failed', `page ${n} could not be converted`);
    if (render.kind !== 'ok') return failed;
    const ppm = parsePpm(render.stdout);
    if (ppm === null) return failed;
    let encoded;
    try {
      encoded = await encodePage(ppm);
    } catch {
      return failed;
    }
    if (encoded === null || encoded.jpeg.length > DOCUMENT_PAGE.maxBytes) return failed;
    if (encoded.thumbnail.length > DOCUMENT_PAGE.maxThumbBytes) return failed;
    await sink.page(encoded.jpeg, encoded.thumbnail);
    pages.push({
      fileName: documentPageFileName(n),
      width: encoded.width,
      height: encoded.height,
      bytes: encoded.jpeg.length,
      thumbFileName: documentPageThumbFileName(n),
      thumbBytes: encoded.thumbnail.length,
    });
  }
  const first = pages[0];
  if (first === undefined) return rejected('document_render_failed');
  return {
    outcome: 'accepted',
    kind: 'document',
    mimeType: 'application/pdf',
    width: first.width,
    height: first.height,
    pageCount: pages.length,
    pages,
  };
}
