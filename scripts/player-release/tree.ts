// A release tree as the builder and the signer read it: its files, held to the format's limits,
// and the supervisor's imports. The device checks the same tree again at every start
// (tree-check.ts); these checks only say early, with a path and a limit, what it would refuse.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import ts from 'typescript';
import {
  MAX_RELEASE_BYTES,
  MAX_RELEASE_FILES,
  RELEASE_FILE,
  REQUIRED_FILES,
  releasePathSegments,
  type ReleaseFile,
} from '@tinnox/player-supervisor/update/release';
import { sha256Hex, ToolError } from './common.ts';

/** The directories at the top of a release, beside release.json. */
const TOP_DIRECTORIES = ['bundle', 'supervisor'];

/**
 * Every file of the release tree at `dir`, with its size and SHA-256, sorted by path. Only
 * regular files and directories pass, and no directory may be empty: the device refuses anything
 * else. release.json at the top is not one of the files.
 */
export async function listReleaseFiles(dir: string): Promise<ReleaseFile[]> {
  const files: ReleaseFile[] = [];
  for (const name of (await readdir(dir)).sort()) {
    if (name === RELEASE_FILE && (await lstat(join(dir, name))).isFile()) continue;
    if (!TOP_DIRECTORIES.includes(name) || !(await lstat(join(dir, name))).isDirectory()) {
      throw new ToolError(
        `${name} is at the top of the release; only bundle/, supervisor/ and ${RELEASE_FILE} may be`,
      );
    }
    await walk(dir, name, files);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return files;
}

async function walk(root: string, path: string, files: ReleaseFile[]): Promise<void> {
  const names = await readdir(join(root, path));
  if (names.length === 0) {
    throw new ToolError(`${path}/ is empty; the device refuses a directory no file needs`);
  }
  for (const name of names) {
    const child = `${path}/${name}`;
    const info = await lstat(join(root, child));
    if (info.isDirectory()) {
      await walk(root, child, files);
    } else if (info.isFile()) {
      if (releasePathSegments(child) === null) {
        throw new ToolError(
          `${child} breaks the path rule: each segment starts with a letter, a digit or _ and holds only letters, digits and ._@+~-, at most 16 segments and 512 characters`,
        );
      }
      const bytes = await readFile(join(root, child));
      files.push({ path: child, bytes: bytes.length, sha256: sha256Hex(bytes) });
    } else {
      throw new ToolError(`${child} is a link or a special file; a release holds only files`);
    }
  }
}

/** Refuses a list of files the device would refuse, naming the limit. */
export function checkLimits(files: readonly ReleaseFile[]): void {
  if (files.length > MAX_RELEASE_FILES) {
    throw new ToolError(
      `the release holds ${files.length} files; the limit is ${MAX_RELEASE_FILES} (MAX_RELEASE_FILES)`,
    );
  }
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  if (total > MAX_RELEASE_BYTES) {
    throw new ToolError(
      `the release holds ${total} bytes; the limit is ${MAX_RELEASE_BYTES} (MAX_RELEASE_BYTES, 64 MiB)`,
    );
  }
  const folded = new Map<string, string>();
  const directories = new Set<string>();
  for (const { path } of files) {
    const lower = path.toLowerCase();
    const other = folded.get(lower);
    if (other !== undefined) {
      throw new ToolError(`${path} and ${other} differ only in case; the device refuses both`);
    }
    folded.set(lower, path);
    const segments = lower.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      directories.add(segments.slice(0, depth).join('/'));
    }
  }
  for (const [lower, path] of folded) {
    if (directories.has(lower)) throw new ToolError(`${path} is both a file and a directory`);
  }
  for (const path of REQUIRED_FILES) {
    const found = folded.get(path);
    if (found === undefined) throw new ToolError(`the release has no ${path}`);
    if (found !== path) {
      throw new ToolError(
        `the release has ${found}; the device starts only ${path}, in these letters`,
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The supervisor's imports (section 2): plain JavaScript that loads only its own files and Node's
// built-ins, so Node looks nowhere outside the release.

/** The functions a bundle loads a module with besides `import` (esbuild names its shim so). */
const REQUIRE_NAMES = new Set(['require', '__require']);

/**
 * The Node releases are built for: the oldest Node of any image that may take them, as
 * <major>.<minor>. Images run the official arm64 build pinned in
 * infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin (24.23.0; DEC-41); a test holds
 * this in the pin's major and at most its version. Moving the pin does not move this: raising it
 * makes every image with an older Node reject every later release (`requires_unmet`). The one
 * place the version is written here: the release's `requires.node`, the esbuild target
 * (build.ts) and the list below all follow it.
 */
export const IMAGE_NODE = '24.23';

/**
 * The built-ins of the image's Node (IMAGE_NODE), written out because the build host may run
 * another Node, whose list can be longer: a module the host has and the image does not would pass
 * the build and fail on the device. This is `require('node:module').builtinModules` of the pinned
 * binary itself (node-v24.23.0-linux-arm64, run on Debian 13 on 8 December 2026), each name with
 * `node:` in front; that list ends with the four modules that exist only with the scheme (node:sea,
 * node:sqlite, node:test, node:test/reporters). `for` names the Node the list was written for: a
 * change of IMAGE_NODE without a new list is refused (imageNodeBuiltins).
 */
const IMAGE_NODE_BUILTINS: { readonly for: string; readonly names: ReadonlySet<string> } = {
  for: '24.23',
  names: new Set(
    `_http_agent _http_client _http_common _http_incoming _http_outgoing _http_server
   _stream_duplex _stream_passthrough _stream_readable _stream_transform _stream_wrap
   _stream_writable _tls_common _tls_wrap assert assert/strict async_hooks buffer child_process
   cluster console constants crypto dgram diagnostics_channel dns dns/promises domain events fs
   fs/promises http http2 https inspector inspector/promises module net os path path/posix
   path/win32 perf_hooks process punycode querystring readline readline/promises repl stream
   stream/consumers stream/promises stream/web string_decoder sys timers timers/promises tls
   trace_events tty url util util/types v8 vm wasi worker_threads zlib sea sqlite test
   test/reporters`
      .split(/\s+/)
      .map((name) => `node:${name.trim()}`),
  ),
};

/** The built-ins of `node`, which must be the Node the list was written for. */
export function imageNodeBuiltins(node: string = IMAGE_NODE): ReadonlySet<string> {
  if (node !== IMAGE_NODE_BUILTINS.for) {
    throw new ToolError(
      `the list of Node built-ins is for Node ${IMAGE_NODE_BUILTINS.for}, and the image's Node is ${node}: write the list for that Node (scripts/player-release/tree.ts)`,
    );
  }
  return IMAGE_NODE_BUILTINS.names;
}

/**
 * Built-ins the supervisor may not load: createRequire reads node_modules, which a release does
 * not have; a worker starts code from a path or a string; vm runs a string as code.
 */
const REFUSED_BUILTINS = new Set(['node:module', 'node:worker_threads', 'node:vm']);

/**
 * Names refused wherever they appear (a call, a property, an import binding, a string index):
 * each reaches code that is not a file of the release. getBuiltinModule loads node:module past the
 * import check; eval runs a string; Worker and fork start a script from a path; dlopen loads a
 * native library.
 */
const REFUSED_NAMES = new Set(['getBuiltinModule', 'eval', 'Worker', 'fork', 'dlopen']);

/** Why `specifier`, loaded from `file`, is refused; null when it may be loaded. */
function specifierProblem(
  specifier: string,
  file: string,
  files: ReadonlySet<string>,
): string | null {
  if (specifier.startsWith('node:')) {
    if (REFUSED_BUILTINS.has(specifier)) return 'is refused: it loads code from outside';
    return imageNodeBuiltins().has(specifier) ? null : `is not a built-in of Node ${IMAGE_NODE}`;
  }
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const target = posix.normalize(posix.join(posix.dirname(file), specifier));
    return target.startsWith('supervisor/') && files.has(target)
      ? null
      : 'is not a file of supervisor/ in this release';
  }
  return 'is neither a node: built-in nor a file of supervisor/';
}

/** `node` without the parentheses around it. */
function unwrapped(node: ts.Expression): ts.Expression {
  let inner = node;
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

/**
 * The problems of one JavaScript file of `supervisor/`: every static import, re-export, dynamic
 * import and require call must name a `node:` built-in of the image's Node or a file of `supervisor/`
 * in the release, as a string literal. `require` may only be called by its own name (not held in
 * a variable, nor called as `(0, require)(...)`); the names of REFUSED_NAMES, and `Function`
 * called or constructed by its own name or as a property, are refused. Parsed, so a comment or a
 * string that only mentions an import is not one. What it cannot see: a function reached under
 * another name (`const F = Function`, which zod's compiled parsers use), or a property named at
 * run time. `allowedNames` lifts the refusal of those names of REFUSED_NAMES: the image's own
 * bundles pass `fork` when nothing in them can reach child_process.fork (image.ts).
 */
// shortcut: Function reached under another name passes the check, because the supervisor's zod
// compiles its parsers that way; turn on zod's jitless mode, then refuse every Function.
export function importProblems(
  file: string,
  text: string,
  files: ReadonlySet<string>,
  allowedNames: ReadonlySet<string> = new Set(),
): string[] {
  const refusedName = (name: string): boolean => REFUSED_NAMES.has(name) && !allowedNames.has(name);
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const problems: string[] = [];
  const report = (node: ts.Node, what: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`${file}:${line + 1}: ${what}`);
  };
  const judge = (node: ts.Node, how: string, specifier: ts.Node | undefined): void => {
    if (specifier === undefined || !ts.isStringLiteralLike(specifier)) {
      report(node, `${how} of a name that is not a string literal`);
      return;
    }
    const problem = specifierProblem(specifier.text, file, files);
    if (problem !== null) report(node, `${how} '${specifier.text}' ${problem}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      judge(node, 'import', node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      judge(node, 'export from', node.moduleSpecifier);
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = unwrapped(node.expression);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        judge(node, 'import()', node.arguments?.[0]);
      } else if (
        (ts.isIdentifier(callee) && callee.text === 'Function') ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === 'Function')
      ) {
        report(node, 'Function() makes code from a string; it is refused');
      }
    } else if (ts.isIdentifier(node)) {
      const { parent } = node;
      if (refusedName(node.text)) {
        report(
          node,
          `'${node.text}' is refused: it reaches code that is not a file of the release`,
        );
      } else if (REQUIRE_NAMES.has(node.text)) {
        // Only `require('...')` itself: the declaration of esbuild's shim, and any other use,
        // would let a call through a name the check does not follow.
        if (ts.isCallExpression(parent) && parent.expression === node) {
          judge(parent, `${node.text}()`, parent.arguments[0]);
        } else if (!(ts.isPropertyAccessExpression(parent) && parent.name === node)) {
          report(node, `'${node.text}' is used other than as a direct call; it is refused`);
        }
      }
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      refusedName(node.argumentExpression.text)
    ) {
      report(
        node,
        `'${node.argumentExpression.text}' is refused: it reaches code that is not a file of the release`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}

/** Refuses a release whose supervisor loads anything but its own files and Node's built-ins. */
export async function checkSupervisorImports(
  dir: string,
  files: readonly ReleaseFile[],
): Promise<void> {
  const paths = new Set(files.map((file) => file.path));
  const problems: string[] = [];
  for (const path of paths) {
    if (!path.startsWith('supervisor/') || !/\.(js|mjs|cjs)$/.test(path)) continue;
    problems.push(...importProblems(path, await readFile(join(dir, path), 'utf8'), paths));
  }
  if (problems.length > 0) {
    throw new ToolError(
      `the supervisor loads what a release does not hold:\n  ${problems.join('\n  ')}`,
    );
  }
}
