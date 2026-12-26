import { PLAYBACK_CSV_BOM, PLAYBACK_CSV_CONTENT_TYPE } from '@tinnox/contracts';
import { saveFile } from '../../lib/saveFile.ts';

const BOM_BYTES = [0xef, 0xbb, 0xbf] as const;

/**
 * Hands a CSV file the API sent to the browser's download. The bytes are kept as sent; a file
 * that does not start with the byte-order mark gets one, since Excel reads the names by it
 * (section 7.4 of docs/portal-v2/stage-c-playback-report.md). Its own module so the page's tests
 * can see what would be saved without a real download.
 */
export async function saveCsv(fileName: string, file: Blob): Promise<void> {
  const head = new Uint8Array(await file.slice(0, BOM_BYTES.length).arrayBuffer());
  const marked = BOM_BYTES.every((byte, index) => head[index] === byte);
  const body = new Blob(marked ? [file] : [PLAYBACK_CSV_BOM, file], {
    type: PLAYBACK_CSV_CONTENT_TYPE,
  });
  saveFile(fileName, body);
}
