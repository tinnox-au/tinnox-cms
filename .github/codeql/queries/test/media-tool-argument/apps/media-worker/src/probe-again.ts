// What a parser read from the customer's file, put in a tool's arguments: each marked reported or not.
declare function fileTypeFromFile(path: string): Promise<{ ext: string } | undefined>;
declare function sharp(path: string): { metadata(): Promise<{ format?: string }> };
import { argumentsFor, probeWith } from './with-codec.ts';
import { runTool } from './tool.ts';

export async function probeAgain(path: string): Promise<void> {
  const first = await runTool('/usr/bin/ffprobe', ['-of', 'json', '-show_streams', path], 1024);
  if (first.kind !== 'ok') return;
  const probe = JSON.parse(first.stdout.toString('utf8')) as { streams: { codec_name: string }[] };
  const codec = probe.streams[0]?.codec_name ?? '';
  // Reported, in with-codec.ts: a codec name the file declared, through a helper in another module.
  await probeWith(codec, path);
  // Reported: the same, in a list another module builds.
  await runTool('/usr/bin/ffprobe', argumentsFor(codec, path), 1024);
  const detected = await fileTypeFromFile(path);
  // Reported: the detected type's extension as ffmpeg's input format.
  await runTool('/usr/bin/ffmpeg', ['-f', detected?.ext ?? 'mp4', '-i', path], 1024);
  const meta = await sharp(path).metadata();
  const args = ['-v', 'error'];
  args.push(meta.format ?? 'jpeg');
  // Reported: what sharp read, pushed onto the list.
  await runTool('/usr/bin/ffprobe', args, 1024);
}
