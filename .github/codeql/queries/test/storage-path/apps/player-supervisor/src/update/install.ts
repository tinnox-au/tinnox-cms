// Release directories named by a network answer: each marked reported or not.
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { httpGet, readBody } from './http.ts';
import { moveInto } from './move.ts';

const HASH = /^[0-9a-f]{64}$/;

export async function install(pointer: URL, releases: string, temp: string): Promise<void> {
  const bytes = await readBody(await httpGet(pointer), 4096);
  if (bytes === null) return;
  const hint = JSON.parse(bytes.toString('utf8')) as { name: string; sha256: string };
  // Reported, in move.ts: a name from the answer, through a helper in another module.
  await moveInto(temp, releases, hint.name);
  if (!HASH.test(hint.sha256)) return;
  // Not reported: a hash the whole pattern checked.
  await rename(temp, join(releases, hint.sha256));
}
