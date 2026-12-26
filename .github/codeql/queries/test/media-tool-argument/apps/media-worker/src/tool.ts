// The worker's runner of the image's parsers, as apps/media-worker/src/tool.ts has it.
import { spawn } from 'node:child_process';

export type ToolRun = { kind: 'ok'; stdout: Buffer } | { kind: 'failed' };

export function runTool(file: string, args: readonly string[], cap: number): Promise<ToolRun> {
  return new Promise((resolve) => {
    const tool = spawn(file, args, { stdio: ['inherit', 'pipe', 'pipe'], env: {}, cwd: '/' });
    const out: Buffer[] = [];
    tool.stdout.on('data', (chunk: Buffer) => {
      if (out.length < cap) out.push(chunk);
    });
    tool.on('close', (code) => {
      resolve(code === 0 ? { kind: 'ok', stdout: Buffer.concat(out) } : { kind: 'failed' });
    });
  });
}
