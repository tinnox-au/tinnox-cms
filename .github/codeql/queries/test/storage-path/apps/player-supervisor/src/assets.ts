// Files of the device's media directory, named by a request: each marked reported or not.
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

const SHA256 = /^[0-9a-f]{64}$/;

export function serve(mediaDir: string): void {
  createServer(async (request) => {
    const name = String(request.headers['x-asset-name']);
    // Reported: a name from the request instead of the file's hash.
    await writeFile(join(mediaDir, name), 'bytes');
    const sha256 = String(request.headers['x-sha256']);
    if (!SHA256.test(sha256)) return;
    // Not reported: a hash the whole pattern checked.
    await writeFile(join(mediaDir, `${sha256}.jpg`), 'bytes');
  });
}
