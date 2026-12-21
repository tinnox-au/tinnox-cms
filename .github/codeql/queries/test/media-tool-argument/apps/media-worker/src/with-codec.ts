import { runTool } from './tool.ts';

// Reported: a codec name its caller took from the file, in an option slot.
export const probeWith = (codec: string, path: string) =>
  runTool('/usr/bin/ffprobe', ['-select_streams', codec, path], 1024);

export const argumentsFor = (codec: string, path: string): string[] => ['-codec', codec, path];
