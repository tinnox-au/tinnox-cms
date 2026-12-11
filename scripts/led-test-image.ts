// Writes the wall-size test image of the LED install runbook (docs/led-install-runbook.md): a PNG
// of exactly the wall's pixel size, uploaded as ordinary media and published as a playlist to check
// the wall's crop:
//   npm run led-test-image -- <width> <height> [--out <file>]
// Exit 0 written, 2 usage error.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SizeError, USAGE, ledTestImage, parseSize, sizeTextScale } from './lib/led-test-image.ts';

/** Returns the exit code (no process.exit, so nothing written to a pipe is lost). */
function main(argv: readonly string[]): number {
  if (argv.includes('--help')) {
    console.log(USAGE);
    return 0;
  }
  try {
    const rest = [...argv];
    let out: string | undefined;
    const at = rest.indexOf('--out');
    if (at >= 0) {
      out = rest[at + 1];
      if (out === undefined || out === '') throw new SizeError('--out needs a file name.');
      rest.splice(at, 2);
    }
    const { width, height } = parseSize(rest);
    const path = resolve(out ?? `led-test-${width}x${height}.png`);
    writeFileSync(path, ledTestImage(width, height));
    console.log(`Wrote ${path} (${width}x${height})`);
    if (sizeTextScale(width, height) === 0) {
      console.log('The size text is left out: this wall is too small to hold it.');
    }
    return 0;
  } catch (error) {
    if (!(error instanceof SizeError)) throw error;
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
