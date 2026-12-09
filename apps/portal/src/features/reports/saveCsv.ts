import { PLAYBACK_CSV_BOM, PLAYBACK_CSV_CONTENT_TYPE } from '@tinnox/contracts';

/**
 * Hands a CSV file the API sent to the browser's download. The file arrives as text, and
 * reading it as text drops its byte-order mark, so the mark is put back (Excel reads the names
 * by it, section 7.4 of docs/portal-v2/stage-c-playback-report.md). Its own module so the page's
 * tests can see what would be saved without a real download.
 */
export function saveCsv(fileName: string, text: string): void {
  const body = text.startsWith(PLAYBACK_CSV_BOM) ? text.slice(PLAYBACK_CSV_BOM.length) : text;
  const url = URL.createObjectURL(
    new Blob([PLAYBACK_CSV_BOM, body], { type: PLAYBACK_CSV_CONTENT_TYPE }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The click has started the download; the address is not needed after this task.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
