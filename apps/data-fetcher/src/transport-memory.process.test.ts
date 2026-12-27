// The body limit bounds memory, not only bytes (section 5.4 rule 8; threat O8): a body of the
// full limit in one-byte chunks is taken by a Node with a small heap. Kept as it arrived, such a
// body is a quarter of a million buffers, and that Node dies of it.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { makeCertificate } from './fixtures.test-support.ts';
import { WEATHER_ANSWER_MAX_BYTES } from './weather-api.ts';

const SCRIPT = fileURLToPath(new URL('./transport-memory.test-support.ts', import.meta.url));

describe('a body of one-byte chunks', () => {
  it('as long as the limit allows fits a heap of 24 MB', { timeout: 120_000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'tinnox-fetcher-memory-'));
    try {
      const certificate = makeCertificate('weather.test');
      writeFileSync(join(dir, 'key.pem'), certificate.key);
      writeFileSync(join(dir, 'cert.pem'), certificate.cert);
      const run = spawnSync(
        process.execPath,
        [
          '--disable-warning=ExperimentalWarning',
          '--max-old-space-size=24',
          SCRIPT,
          join(dir, 'key.pem'),
          join(dir, 'cert.pem'),
          String(WEATHER_ANSWER_MAX_BYTES),
        ],
        { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' }, timeout: 110_000 },
      );
      expect(run.stdout.trim()).toBe(`ok ${WEATHER_ANSWER_MAX_BYTES}`);
      expect(run.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
