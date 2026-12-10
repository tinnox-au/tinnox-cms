// PDF files written by hand for the media worker's tests and its timing measurement (CMS-17,
// docs/portal-v2/stage-c-documents.md sections 4.1 and 9, step 2): honest documents of three
// kinds (text, slides, photographs) and the crafted ones the worker must refuse or survive (a
// password, too many pages, an extreme strip, a decompression bomb, a broken file). No PDF
// library: the files are small enough to write object by object, and a test then knows exactly
// what is in them. Used by tests/integration/media-worker-documents.test.ts and
// scripts/measure-documents.ts.
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

interface PdfObject {
  /** The dictionary's entries, without the angle brackets; /Length is added for a stream. */
  readonly dict: string;
  readonly stream?: Buffer;
}

/** Encrypts each stream for object `n` (the standard handler's RC4, 40-bit). */
type StreamCipher = (n: number, data: Buffer) => Buffer;

class Pdf {
  readonly #objects: (PdfObject | null)[] = [];

  /** Takes the next object number, to be filled in with `set`. */
  reserve(): number {
    this.#objects.push(null);
    return this.#objects.length;
  }

  set(n: number, object: PdfObject): void {
    this.#objects[n - 1] = object;
  }

  add(object: PdfObject): number {
    const n = this.reserve();
    this.set(n, object);
    return n;
  }

  /** The file, with a cross-reference table. `root` is the catalog's number. */
  build(root: number, trailer = '', cipher: StreamCipher | null = null): Buffer {
    const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let length = parts[0]?.length ?? 0;
    const offsets: number[] = [];
    const push = (part: Buffer): void => {
      parts.push(part);
      length += part.length;
    };
    this.#objects.forEach((object, index) => {
      if (object === null) throw new Error(`object ${index + 1} was reserved and never set`);
      offsets.push(length);
      if (object.stream === undefined) {
        push(Buffer.from(`${index + 1} 0 obj\n<< ${object.dict} >>\nendobj\n`, 'latin1'));
        return;
      }
      const data = cipher === null ? object.stream : cipher(index + 1, object.stream);
      push(
        Buffer.from(
          `${index + 1} 0 obj\n<< ${object.dict} /Length ${data.length} >>\nstream\n`,
          'latin1',
        ),
      );
      push(data);
      push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    });
    const xref = length;
    const count = this.#objects.length + 1;
    let tail = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (const offset of offsets) tail += `${String(offset).padStart(10, '0')} 00000 n \n`;
    tail += `trailer\n<< /Size ${count} /Root ${root} 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`;
    push(Buffer.from(tail, 'latin1'));
    return Buffer.concat(parts);
  }
}

export interface PageDraft {
  /** In points (1/72 inch). */
  readonly width: number;
  readonly height: number;
  /** The page's content stream. /F1 is Helvetica and /F2 Helvetica-Bold, neither embedded. */
  readonly content: string;
  /** Image objects the content draws, by the name it uses for them (`/Im1 Do`). */
  readonly images?: Readonly<Record<string, PdfObject>>;
  /** The part of the page a reader shows, `[left bottom right top]`; the whole page when absent. */
  readonly cropBox?: readonly [number, number, number, number];
}

interface DocumentOptions {
  readonly trailer?: (pdf: Pdf) => string;
  readonly cipher?: StreamCipher;
}

/** A document of the pages given, each with its own content. */
export function pdfOf(pages: readonly PageDraft[], options: DocumentOptions = {}): Buffer {
  const pdf = new Pdf();
  const catalog = pdf.reserve();
  const tree = pdf.reserve();
  const regular = pdf.add({ dict: '/Type /Font /Subtype /Type1 /BaseFont /Helvetica' });
  const bold = pdf.add({ dict: '/Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold' });
  const kids: number[] = [];
  for (const page of pages) {
    const images = Object.entries(page.images ?? {}).map(
      ([name, object]) => `/${name} ${pdf.add(object)} 0 R`,
    );
    const content = pdf.add({ dict: '', stream: Buffer.from(page.content, 'latin1') });
    kids.push(
      pdf.add({
        dict:
          `/Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${page.width} ${page.height}] ` +
          (page.cropBox === undefined ? '' : `/CropBox [${page.cropBox.join(' ')}] `) +
          `/Contents ${content} 0 R /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> ` +
          `/XObject << ${images.join(' ')} >> >>`,
      }),
    );
  }
  pdf.set(tree, {
    dict: `/Type /Pages /Kids [${kids.map((n) => `${n} 0 R`).join(' ')}] /Count ${kids.length}`,
  });
  pdf.set(catalog, { dict: `/Type /Catalog /Pages ${tree} 0 R` });
  return pdf.build(catalog, options.trailer?.(pdf) ?? '', options.cipher ?? null);
}

const escapeText = (text: string): string => text.replace(/[\\()]/g, (c) => `\\${c}`);

const WORDS =
  'the screen shows each page of this document as an image for a set time then the next page follows and the last page returns to the first'.split(
    ' ',
  );
/** A line of ordinary words, different for each `seed`. */
function sentence(seed: number, words: number): string {
  let out = '';
  for (let i = 0; i < words; i += 1) out += `${WORDS[(seed * 7 + i * 13) % WORDS.length] ?? ''} `;
  return out.trim();
}

/** A4 portrait pages of body text under a heading: a report or a notice. */
export function textPdf(pageCount: number): Buffer {
  const pages: PageDraft[] = [];
  for (let n = 1; n <= pageCount; n += 1) {
    let content = `BT /F2 22 Tf 56 780 Td (${escapeText(`Section ${n}: notices for this week`)}) Tj ET\n`;
    content += 'BT /F1 11 Tf 15 TL 56 748 Td\n';
    for (let line = 0; line < 44; line += 1) {
      content += `(${escapeText(sentence(n * 100 + line, 13))}) Tj T*\n`;
    }
    content += `ET\nBT /F1 9 Tf 280 30 Td (Page ${n} of ${pageCount}) Tj ET\n`;
    pages.push({ width: 595, height: 842, content });
  }
  return pdfOf(pages);
}

/** 16:9 slides: a coloured ground, a title, bullets and some vector shapes. */
export function slidesPdf(pageCount: number): Buffer {
  const pages: PageDraft[] = [];
  for (let n = 1; n <= pageCount; n += 1) {
    const hue = (n * 37) % 100;
    let content = `0.${String(10 + (hue % 30)).padStart(2, '0')} 0.2 0.${String(40 + (hue % 50)).padStart(2, '0')} rg 0 0 960 540 re f\n`;
    // A fan of translucent-looking bars and a row of circles: fills that need anti-aliasing.
    for (let bar = 0; bar < 24; bar += 1) {
      content += `0.9 0.${String(50 + bar * 2).padStart(2, '0')} 0.2 rg ${520 + bar * 16} ${60 + ((bar * n) % 9) * 6} 10 ${80 + ((bar * 29 + n * 11) % 200)} re f\n`;
    }
    for (let dot = 0; dot < 12; dot += 1) {
      const x = 80 + dot * 34;
      const r = 12;
      const k = r * 0.5523;
      content +=
        `1 1 1 rg ${x + r} 90 m ${x + r} ${90 + k} ${x + k} ${90 + r} ${x} ${90 + r} c ` +
        `${x - k} ${90 + r} ${x - r} ${90 + k} ${x - r} 90 c ${x - r} ${90 - k} ${x - k} ${90 - r} ${x} ${90 - r} c ` +
        `${x + k} ${90 - r} ${x + r} ${90 - k} ${x + r} 90 c f\n`;
    }
    content += `1 1 1 rg BT /F2 44 Tf 60 440 Td (${escapeText(`Slide ${n}: what is on this term`)}) Tj ET\n`;
    content += 'BT /F1 24 Tf 34 TL 80 370 Td\n';
    for (let bullet = 0; bullet < 6; bullet += 1) {
      content += `(${escapeText(`- ${sentence(n * 10 + bullet, 7)}`)}) Tj T*\n`;
    }
    content += 'ET\n';
    pages.push({ width: 960, height: 540, content });
  }
  return pdfOf(pages);
}

/**
 * A4 landscape pages, each a full-bleed photograph (a JPEG, embedded as it is) with a caption:
 * a brochure. `photo(n)` gives page n's JPEG and its size in pixels.
 */
export function photoPdf(
  pageCount: number,
  photo: (n: number) => { readonly jpeg: Buffer; readonly width: number; readonly height: number },
): Buffer {
  const pages: PageDraft[] = [];
  for (let n = 1; n <= pageCount; n += 1) {
    const { jpeg, width, height } = photo(n);
    pages.push({
      width: 842,
      height: 595,
      content:
        `q 842 0 0 595 0 0 cm /Im1 Do Q\n` +
        `1 1 1 rg 0 0 842 60 re f\n0 0 0 rg BT /F2 20 Tf 40 24 Td (${escapeText(`Campus life, page ${n}`)}) Tj ET\n`,
      images: {
        Im1: {
          dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
          stream: jpeg,
        },
      },
    });
  }
  return pdfOf(pages);
}

/**
 * A square page of 2000 points, all red, cropped to an A4 portrait in its middle, which is
 * white: a reader shows a white A4 page, and the red around it is what the author cut away.
 */
export function croppedPdf(): Buffer {
  return pdfOf([
    {
      width: 2000,
      height: 2000,
      cropBox: [700, 580, 1295, 1422],
      content: '1 0 0 rg 0 0 2000 2000 re f\n1 1 1 rg 700 580 595 842 re f\n',
    },
  ]);
}

/** One page 10 000 points wide and 20 high: at the render size its shorter side is 8 px. */
export function stripPdf(): Buffer {
  return pdfOf([{ width: 10_000, height: 20, content: '0 0 1 rg 0 0 10000 20 re f\n' }]);
}

/**
 * A page that draws a grey image of `side` x `side` pixels, all black, `draws` times. The
 * image's data is a few hundred bytes in the file: run-length encoded (64 to 1) and deflated
 * twice. Every draw decodes it again, so rendering the page means producing
 * side x side x draws bytes. poppler refuses an image side above 32 767.
 */
export function bombPdf(side: number, draws: number): Buffer {
  const pixels = side * side;
  // Each pair "129 0" stands for 128 zero bytes.
  const runs = Buffer.alloc(Math.ceil(pixels / 128) * 2 + 1);
  for (let i = 0; i + 1 < runs.length; i += 2) runs[i] = 129;
  runs[runs.length - 1] = 128; // end of data
  const data = deflateSync(deflateSync(runs, { level: 9 }), { level: 9 });
  return pdfOf([
    {
      width: 595,
      height: 842,
      content: 'q 595 0 0 842 0 0 cm /Im1 Do Q\n'.repeat(draws),
      images: {
        Im1: {
          dict: `/Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter [/FlateDecode /FlateDecode /RunLengthDecode]`,
          stream: data,
        },
      },
    },
  ]);
}

/** A PDF header, then nothing a reader can use. */
export function brokenPdf(): Buffer {
  const noise = Buffer.alloc(4096);
  for (let i = 0; i < noise.length; i += 1) noise[i] = (i * 197 + 31) % 251;
  return Buffer.concat([Buffer.from('%PDF-1.7\n', 'latin1'), noise]);
}

/** A real document cut off in the middle of a page: its cross-reference table is gone. */
export function truncatedPdf(): Buffer {
  const whole = textPdf(3);
  return whole.subarray(0, Math.floor(whole.length * 0.4));
}

/* ---- the standard security handler, revision 2 (RC4, 40-bit): enough for two fixtures ---- */

const PASSWORD_PADDING = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex',
);

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + (s[i] ?? 0) + (key[i % key.length] ?? 0)) & 255;
    [s[i], s[j]] = [s[j] ?? 0, s[i] ?? 0];
  }
  const out = Buffer.alloc(data.length);
  let a = 0;
  let b = 0;
  for (let n = 0; n < data.length; n += 1) {
    a = (a + 1) & 255;
    b = (b + (s[a] ?? 0)) & 255;
    [s[a], s[b]] = [s[b] ?? 0, s[a] ?? 0];
    out[n] = (data[n] ?? 0) ^ (s[((s[a] ?? 0) + (s[b] ?? 0)) & 255] ?? 0);
  }
  return out;
}

const md5 = (...parts: Buffer[]): Buffer => createHash('md5').update(Buffer.concat(parts)).digest();
const padded = (password: string): Buffer =>
  Buffer.concat([Buffer.from(password, 'latin1'), PASSWORD_PADDING]).subarray(0, 32);

function encrypted(userPassword: string, ownerPassword: string, permissions: number): Buffer {
  const id = md5(Buffer.from('tinnox fixture'));
  const owner = rc4(md5(padded(ownerPassword)).subarray(0, 5), padded(userPassword));
  const p = Buffer.alloc(4);
  p.writeInt32LE(permissions);
  const key = md5(padded(userPassword), owner, p, id).subarray(0, 5);
  const user = rc4(key, PASSWORD_PADDING);
  const cipher: StreamCipher = (n, data) => {
    const object = Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0]);
    return rc4(md5(key, object).subarray(0, 10), data);
  };
  const hex = (bytes: Buffer): string => `<${bytes.toString('hex')}>`;
  const page: PageDraft = {
    width: 595,
    height: 842,
    content: 'BT /F2 30 Tf 56 760 Td (A protected document) Tj ET\n',
  };
  return pdfOf([page], {
    cipher,
    trailer: (pdf) => {
      const encrypt = pdf.add({
        dict: `/Filter /Standard /V 1 /R 2 /O ${hex(owner)} /U ${hex(user)} /P ${permissions}`,
      });
      return `/Encrypt ${encrypt} 0 R /ID [${hex(id)} ${hex(id)}]`;
    },
  });
}

/** Opens only with a password ("secret"): the worker has none, so it is `document_encrypted`. */
export function passwordPdf(): Buffer {
  return encrypted('secret', 'owner', -4);
}

/** Opens without a password but forbids printing and copying: accepted, as section 4.1 says. */
export function printLockedPdf(): Buffer {
  return encrypted('', 'owner', -64);
}
