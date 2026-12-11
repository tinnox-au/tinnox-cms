import { describe, expect, it } from 'vitest';
import { pageImageSize, parsePdfInfo, parsePpm } from './document.ts';

const INFO = `Title:           Notices
Producer:        somebody
Custom Metadata: no
Form:            none
JavaScript:      no
Pages:           3
Encrypted:       no
Page    1 size:  595 x 842 pts (A4)
Page    1 rot:   0
Page    2 size:  842 x 595 pts (A4)
Page    2 rot:   0
Page    3 size:  612.5 x 792 pts
Page    3 rot:   90
File size:       390 bytes
Optimized:       no
PDF version:     1.4
`;

describe('reading pdfinfo', () => {
  it('takes the page count and each page’s size in points', () => {
    expect(parsePdfInfo(INFO)).toEqual({
      pages: 3,
      sizes: [
        { width: 595, height: 842 },
        { width: 842, height: 595 },
        { width: 612.5, height: 792 },
      ],
    });
  });

  it('reads only what follows the last "Pages:" line, so a title cannot speak for the file', () => {
    // A title with line breaks: the author's "Pages: 1" and a page of their own come first.
    const forged = `Title:           x\nPages:           1\nPage    1 size:  10 x 10 pts\nEncrypted:       no\n${INFO.replace(/^Title.*\n/, '')}`;
    expect(parsePdfInfo(forged)?.pages).toBe(3);
    expect(parsePdfInfo(forged)?.sizes[0]).toEqual({ width: 595, height: 842 });
  });

  it('lists fewer sizes than pages when the file has more pages than were asked about', () => {
    const long = INFO.replace('Pages:           3', 'Pages:           51');
    const parsed = parsePdfInfo(long);
    expect(parsed?.pages).toBe(51);
    expect(parsed?.sizes).toHaveLength(3);
  });

  it.each([
    ['no page count', INFO.replace(/^Pages:.*\n/m, '')],
    [
      'a page count that is not a number',
      INFO.replace('Pages:           3', 'Pages:           many'),
    ],
    ['sizes out of order', INFO.replace('Page    2 size', 'Page    7 size')],
    ['nothing', ''],
  ])('gives nothing for %s', (_name, text) => {
    expect(parsePdfInfo(text)).toBeNull();
  });
});

describe('the size of a page’s image', () => {
  it.each([
    ['A4 portrait', 595, 842, 2714, 3840],
    ['A4 landscape', 842, 595, 3840, 2714],
    ['a 16:9 slide', 960, 540, 3840, 2160],
    ['a square', 500, 500, 3840, 3840],
    ['what pdftoppm renders of a letter page, a pixel wide of exact', 2968, 3840, 2968, 3840],
    ['a page pdftoppm rendered one pixel too long', 2161, 3841, 2160, 3840],
    ['the narrowest page shown', 16, 3840, 16, 3840],
  ])('%s: longer side 3840', (_name, width, height, wantWidth, wantHeight) => {
    expect(pageImageSize(width, height)).toEqual({ width: wantWidth, height: wantHeight });
  });

  it.each([
    ['an extreme strip', 10_000, 20],
    ['an extreme strip, upright', 20, 10_000],
    ['a page just under the narrowest', 15.4, 3840],
    ['a page with no width', 0, 842],
    ['a page with a negative side', -595, 842],
    ['a page whose size is not a number', Number.NaN, 842],
  ])('%s is refused', (_name, width, height) => {
    expect(pageImageSize(width, height)).toBeNull();
  });
});

describe('reading pdftoppm’s image', () => {
  const ppm = (width: number, height: number, pixels: number): Buffer =>
    Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), Buffer.alloc(pixels)]);

  it('takes one binary colour image of the size its header says', () => {
    const parsed = parsePpm(ppm(4, 3, 36));
    expect(parsed).toMatchObject({ width: 4, height: 3 });
    expect(parsed?.pixels).toHaveLength(36);
  });

  it.each([
    ['fewer pixels than the header says', ppm(4, 3, 35)],
    ['more pixels than the header says (a second image)', ppm(4, 3, 72)],
    ['a side far over the render size', ppm(9000, 1, 27_000)],
    ['no size', ppm(0, 3, 0)],
    ['a grey image', Buffer.from('P5\n4 3\n255\n' + 'x'.repeat(12))],
    ['16 bits a channel', Buffer.concat([Buffer.from('P6\n4 3\n65535\n'), Buffer.alloc(72)])],
    ['an error message', Buffer.from('Syntax Error: Couldn’t read page')],
    ['nothing', Buffer.alloc(0)],
  ])('refuses %s', (_name, bytes) => {
    expect(parsePpm(bytes)).toBeNull();
  });
});
