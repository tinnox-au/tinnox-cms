// What the device image takes from this repository besides its factory release
// (infra/player-image/README.md section 19; docs/linux-player-update-design.md, sections 2 and
// 15): the launcher (apps/player-supervisor/src/launcher/), the fetcher
// (apps/player-supervisor/src/fetcher/), and the image check (image-check.ts), which the
// image build runs as its build guard. Each is bundled by esbuild into one ES module for the
// image's Node (IMAGE_NODE of tree.ts), with the options the supervisor of a release is built
// with, then checked more strictly than that supervisor: it may load that Node's built-ins and
// nothing else, not even a file of its own, and it must start on the Node that runs this tool
// with no configuration and refuse as it should. The launcher and the fetcher are frozen into the
// image, so each must run from the read-only root with nothing beside it. The fetcher is the one
// program of the device that opens a connection to the network, so its bundle may load six
// built-ins and no other (FETCHER_MODULES): no child process, no socket or TLS module of its own,
// no file but its socket.
import { spawnSync } from 'node:child_process';
import { lstat, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { REPO_ROOT, SUPERVISOR_ESBUILD_FLAGS } from './build.ts';
import { ToolError } from './common.ts';
import { IMAGE_NODE, importProblems } from './tree.ts';

export const LAUNCHER_ENTRY = 'apps/player-supervisor/src/launcher/main.ts';
export const FETCHER_ENTRY = 'apps/player-supervisor/src/fetcher/main.ts';
export const IMAGE_CHECK_ENTRY = 'scripts/player-release/image-check-main.ts';

const ESBUILD = join(REPO_ROOT, 'node_modules', '.bin', 'esbuild');

/** What a bundle may take from some built-ins, as named imports only. */
export type NamedOnly = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The launcher's and the image check's (as eslint.config.js holds the launcher's sources): a
 * process is started with spawn alone, and the health check is one request.
 */
export const LAUNCHER_NAMED_ONLY: NamedOnly = new Map([
  ['node:child_process', new Set(['spawn'])],
  ['node:http', new Set(['request', 'get'])],
]);

/**
 * The fetcher's: a server for its socket and one request at a time, over http or https, and the
 * body handed on. It starts no process.
 */
export const FETCHER_NAMED_ONLY: NamedOnly = new Map([
  ['node:child_process', new Set<string>()],
  ['node:http', new Set(['createServer', 'request'])],
  ['node:https', new Set(['request'])],
  ['node:stream', new Set(['pipeline'])],
]);
/** Every module the fetcher's bundle may load: these, and nothing else of Node's. */
export const FETCHER_MODULES: ReadonlySet<string> = new Set([
  'node:fs/promises',
  'node:http',
  'node:https',
  'node:path',
  'node:process',
  'node:stream',
]);

/**
 * The problems of a bundle that must load the image Node's built-ins only, not even a file of its own:
 * the release's check (importProblems, with no file allowed), and from the modules of `named` no
 * namespace, no default and no name but those it lists, however the module is reached: an
 * import or an export-from gives those names only, and `import()`, `require()` or `export *` of
 * such a module is refused, since each gives the whole module
 * (docs/reviews/2026-12-05-step15/review-12.md, L3). With `modules`, any other module named by an
 * import, an export-from, `import()` or `require()` is refused too. The release's check refuses
 * the name `fork` anywhere; here it is let through when child_process gives the bundle spawn
 * alone, or nothing, because no `fork` can then reach child_process.fork, and the frozen
 * selection code names a method so.
 */
export function bundleImportProblems(
  name: string,
  text: string,
  named: NamedOnly = LAUNCHER_NAMED_ONLY,
  modules: ReadonlySet<string> | null = null,
): string[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const problems: string[] = [];
  let childProcessNamed = true;
  const lineOf = (node: ts.Node): number =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const refuse = (node: ts.Node, specifier: string, how: string): void => {
    const names = [...(named.get(specifier) ?? [])];
    const allowed = names.length === 0 ? 'nothing' : `${names.join(' and ')} only, by name`;
    problems.push(`${name}:${lineOf(node)}: ${how} '${specifier}' may give ${allowed}`);
    if (specifier === 'node:child_process') childProcessNamed = false;
  };
  const namedOnly = (specifier: string, names: readonly string[] | null): boolean => {
    const allowed = named.get(specifier);
    return allowed === undefined || (names !== null && names.every((n) => allowed.has(n)));
  };
  /** A module the bundle names at all: held to `modules` when there is such a list. */
  const loads = (node: ts.Node, specifier: string): void => {
    if (modules !== null && !modules.has(specifier)) {
      problems.push(`${name}:${lineOf(node)}: '${specifier}' is not a module this bundle may load`);
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      loads(node, node.moduleSpecifier.text);
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const names =
        clause !== undefined &&
        clause.name === undefined &&
        bindings !== undefined &&
        ts.isNamedImports(bindings)
          ? bindings.elements.map((element) => (element.propertyName ?? element.name).text)
          : null;
      if (!namedOnly(node.moduleSpecifier.text, names)) {
        refuse(node, node.moduleSpecifier.text, 'import');
      }
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      loads(node, node.moduleSpecifier.text);
      const clause = node.exportClause;
      const names =
        clause !== undefined && ts.isNamedExports(clause)
          ? clause.elements.map((element) => (element.propertyName ?? element.name).text)
          : null;
      if (!namedOnly(node.moduleSpecifier.text, names)) {
        refuse(node, node.moduleSpecifier.text, 'export from');
      }
    } else if (ts.isCallExpression(node)) {
      const [first] = node.arguments;
      const callee = node.expression;
      const how =
        callee.kind === ts.SyntaxKind.ImportKeyword
          ? 'import()'
          : ts.isIdentifier(callee) && (callee.text === 'require' || callee.text === '__require')
            ? `${callee.text}()`
            : null;
      if (how !== null && first !== undefined && ts.isStringLiteralLike(first)) {
        loads(node, first.text);
        if (named.has(first.text)) refuse(node, first.text, how);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const allowed = new Set(childProcessNamed ? ['fork'] : []);
  return [...problems, ...importProblems(name, text, new Set(), allowed)];
}

/**
 * Bundles `entry` (a path from the repository root) into `outFile`, which must not exist, and
 * checks its imports. The file is removed again when a check fails.
 */
async function bundle(
  entry: string,
  outFile: string,
  named: NamedOnly = LAUNCHER_NAMED_ONLY,
  modules: ReadonlySet<string> | null = null,
): Promise<string> {
  const out = resolve(outFile);
  const exists = await lstat(out).then(
    () => true,
    () => false,
  );
  if (exists) throw new ToolError(`${outFile} exists; give a new file`);
  if (
    !(await lstat(dirname(out)).then(
      (info) => info.isDirectory(),
      () => false,
    ))
  ) {
    throw new ToolError(`${dirname(outFile)} is not a directory`);
  }
  const run = spawnSync(ESBUILD, [entry, ...SUPERVISOR_ESBUILD_FLAGS, `--outfile=${out}`], {
    cwd: REPO_ROOT,
    env: { PATH: process.env['PATH'] ?? '' },
    encoding: 'utf8',
  });
  if (run.status !== 0) {
    await rm(out, { force: true });
    throw new ToolError(`esbuild could not bundle ${entry}: ${run.stderr}`);
  }
  const problems = bundleImportProblems(basename(out), await readFile(out, 'utf8'), named, modules);
  if (problems.length > 0) {
    await rm(out, { force: true });
    throw new ToolError(
      `${entry} loads what the image does not hold, Node ${IMAGE_NODE}'s built-ins aside:\n  ${problems.join('\n  ')}`,
    );
  }
  return out;
}

/** Runs a bundle with no configuration; true when its output holds `expected`. */
function startsAndRefuses(file: string, expected: string, status: number): boolean {
  const start = spawnSync(process.execPath, [file], {
    cwd: dirname(file),
    env: { PATH: process.env['PATH'] ?? '' },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return start.status === status && `${start.stdout}${start.stderr}`.includes(expected);
}

/**
 * The launcher for the image, at `/opt/tinnox/launcher/launcher.mjs` there. Started with no
 * configuration it must say `start_refused` and exit 1.
 */
export async function buildLauncher(outFile: string): Promise<string> {
  const out = await bundle(LAUNCHER_ENTRY, outFile);
  if (!startsAndRefuses(out, '"event":"start_refused"', 1)) {
    await rm(out, { force: true });
    throw new ToolError('the bundled launcher did not refuse an empty configuration');
  }
  return out;
}

/**
 * The fetcher for the image, at `/opt/tinnox/fetcher/fetcher.mjs` there. Started with no
 * configuration it must say `start_refused` and exit 1.
 */
export async function buildFetcher(outFile: string): Promise<string> {
  const out = await bundle(FETCHER_ENTRY, outFile, FETCHER_NAMED_ONLY, FETCHER_MODULES);
  if (!startsAndRefuses(out, '"event":"start_refused"', 1)) {
    await rm(out, { force: true });
    throw new ToolError('the bundled fetcher did not refuse an empty configuration');
  }
  return out;
}

/** The image check for the build guard. Started with no arguments it prints its usage. */
export async function buildImageCheck(outFile: string): Promise<string> {
  const out = await bundle(IMAGE_CHECK_ENTRY, outFile);
  if (!startsAndRefuses(out, 'usage: image-check', 64)) {
    await rm(out, { force: true });
    throw new ToolError('the bundled image check did not print its usage when called with nothing');
  }
  return out;
}
