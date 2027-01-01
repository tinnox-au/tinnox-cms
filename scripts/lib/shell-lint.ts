import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { splitAtLinks } from './docs-check.ts';

// Include files with a shell suffix even if their shebang is missing. For extensionless
// scripts match the interpreter itself, never a mention of a shell later in a script.
const SHEBANG =
  /^#![ \t]*(?:\S*\/)?(?:env[ \t]+(?:-S[ \t]+)?)?(?:(?:ba|da|a|k|mk|z)?sh|bats)(?:\s|$)/;

/** Give Docker only copies of the scripts, never the checkout or its generated settings. */
export function stageShellScripts(root: string, destination: string): string[] {
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'infra', 'scripts'],
    { cwd: root, encoding: 'utf8' },
  );
  const { plain } = splitAtLinks(
    listed.split('\0').filter(Boolean),
    (path) => lstatSync(join(root, path), { throwIfNoEntry: false })?.isSymbolicLink() === true,
  );
  const scripts: string[] = [];
  for (const path of plain) {
    if (/(^|\/)\.env(\.|$)/.test(path) || path.startsWith('infra/.generated/')) continue;
    // Remove this exclusion when the image shrink (CMS-164) has landed. Its branches
    // overlap the image recipe. The device app builder is independent of those changes.
    const image = 'infra/player-image/';
    if (path.startsWith(image) && path !== image + 'build-device-app.sh') continue;

    const source = join(root, path);
    if (!lstatSync(source, { throwIfNoEntry: false })?.isFile()) continue;
    const content = readFileSync(source);
    if (
      !/\.(?:(?:ba|da|a|k|mk|z)?sh|bats)$/.test(path) &&
      !SHEBANG.test(content.toString('utf8', 0, 256))
    )
      continue;
    // A directive before the first command applies to the entire file. ShellCheck
    // reports a clean file even if such a directive turned off every diagnostic.
    for (const line of content.toString('utf8').split('\n')) {
      if (/^\s*#\s*shellcheck\s+[^#]*\bdisable=/.test(line))
        throw new Error(`${path}: file-wide ShellCheck disables are not allowed.`);
      if (line.trim() && !line.trimStart().startsWith('#')) break;
    }
    const target = join(destination, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    scripts.push(path);
  }
  return scripts;
}

// ShellCheck's checkstyle output includes a <file> even when a script is clean. The
// pinned version writes punctuation such as "-" as decimal character references.
export function checkedScripts(
  paths: readonly string[],
  status: number | null,
  log: string,
): boolean {
  if (status !== 0 || paths.length === 0 || !log.trimEnd().endsWith('</checkstyle>')) return false;
  const completed = Array.from(log.matchAll(/^<file name='([^']+)' >\n<\/file>$/gm), (match) =>
    match[1]?.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code))),
  );
  return completed.length === paths.length && paths.every((path) => completed.includes(path));
}
