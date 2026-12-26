/**
 * `saveCsv`, not mocked: what the browser is handed for a download of the playback report
 * (CMS-16): the file's bytes with exactly one byte-order mark, under the given name, and its
 * object address revoked only after `SAVE_FILE_REVOKE_MS`.
 */
import { PLAYBACK_CSV_CONTENT_TYPE } from '@tinnox/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAVE_FILE_REVOKE_MS } from '../../lib/saveFile.ts';
import { saveCsv } from './saveCsv.ts';

const BOM = [0xef, 0xbb, 0xbf];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function bytesOf(blob: Blob): Promise<number[]> {
  return [...new Uint8Array(await blob.arrayBuffer())];
}

/** Calls saveCsv with the browser's download stubbed out; returns what it was handed. */
async function save(file: Blob) {
  const handed: Blob[] = [];
  const clicked: { href: string; download: string }[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((object) => {
    if (object instanceof Blob) handed.push(object);
    return 'blob:playback-test';
  });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push({ href: this.getAttribute('href') ?? '', download: this.download });
  });
  vi.useFakeTimers();
  await saveCsv('playback-summary-2026-12-01-to-2026-12-07.csv', file);
  return { handed, clicked, revoke };
}

describe('saveCsv', () => {
  it('keeps the bytes of a file that has its byte-order mark, and names the download', async () => {
    const file = new Blob([new Uint8Array([...BOM, 0x61, 0x2c, 0x62, 0x0d, 0x0a])]);
    const { handed, clicked } = await save(file);
    expect(handed).toHaveLength(1);
    expect(await bytesOf(handed[0] ?? new Blob())).toEqual([...BOM, 0x61, 0x2c, 0x62, 0x0d, 0x0a]);
    expect(handed[0]?.type).toBe(PLAYBACK_CSV_CONTENT_TYPE);
    expect(clicked).toEqual([
      { href: 'blob:playback-test', download: 'playback-summary-2026-12-01-to-2026-12-07.csv' },
    ]);
    // The link is gone again.
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('puts the byte-order mark on a file that lacks it, once', async () => {
    const { handed } = await save(new Blob(['a,b\r\n']));
    expect(await bytesOf(handed[0] ?? new Blob())).toEqual([...BOM, 0x61, 0x2c, 0x62, 0x0d, 0x0a]);
  });

  it('revokes the address only after several seconds', async () => {
    const { revoke } = await save(new Blob(['x']));
    vi.advanceTimersByTime(SAVE_FILE_REVOKE_MS - 1);
    expect(revoke).not.toHaveBeenCalled();
    expect(SAVE_FILE_REVOKE_MS).toBeGreaterThanOrEqual(5000);
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith('blob:playback-test');
  });
});
