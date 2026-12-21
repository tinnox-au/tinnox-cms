// The worker's own arguments, as inspect.ts and document.ts write them: none is reported.
declare function fileTypeFromFile(path: string): Promise<{ mime: string } | undefined>;
import { runTool } from './tool.ts';

const FFPROBE = '/usr/bin/ffprobe';

export async function inspect(path: string, maxPages: number): Promise<void> {
  const detected = await fileTypeFromFile(path);
  if (detected?.mime === 'video/mp4') {
    // Not reported: the worker's options and the job's file.
    await runTool(FFPROBE, ['-v', 'error', '-show_streams', '-i', `file:${path}`], 1024);
    return;
  }
  // Not reported: the page limit comes from the job, not the file.
  const info = await runTool('/usr/bin/pdfinfo', ['-f', '1', '-l', String(maxPages), path], 1024);
  if (info.kind !== 'ok') return;
  const pages = Number(/Pages:\s+(\d+)/.exec(info.stdout.toString('latin1'))?.[1] ?? 0);
  for (let n = 1; n <= pages; n += 1) {
    // Not reported: a page number the worker counts, bounded by what pdfinfo read.
    await runTool('/usr/bin/pdftoppm', ['-f', String(n), '-l', String(n), path], 1024);
  }
}
