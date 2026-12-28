// The server never fetches or resolves an address (CMS-18; docs/portal-v2/stage-c-web-pages.md
// section 4.3, threat W12; control B7, "no URL import"). A member gives a web page's address and
// the API stores it as text: the screen loads it, never the server.
//
// What holds that is the outbound rule of eslint.config.js (DEC-13, DEC-15; OUTBOUND_SOURCES,
// OUTBOUND_CLIENTS, NO_OUTBOUND_GLOBALS, outboundSyntax), which `npm run lint` runs and
// scripts/lib/banned-patterns-lint.test.ts proves on fixture paths. This file is the second
// reading, written apart from the lint configuration and run by scripts/lib/server-no-fetch.test.ts
// over the real source of the API and the media worker (`npm test`):
//   - `outboundFindings`: the outbound request APIs a file uses, read from its syntax tree, so
//     the tree is held even if a lint block loses a glob;
//   - `disabledOutboundRules`: an inline eslint-disable that switches the outbound rule off;
//   - `SERVER_DEPENDENCIES`: every runtime dependency of the server workspaces, each with what it
//     reaches, so a new one (an HTTP client under a name no list knows) is a decision, not a line
//     of package.json nobody read.
//
// What neither reading sees is listed where the test says it (NOT_SEEN), and in the design note's
// section 9.3.
import ts from 'typescript';
import { loadSpecifiers } from './load-specifiers.ts';

/**
 * The source the server runs: the API and the media worker (design section 4.3), and the data
 * fetcher (CMS-3, DEC-57), the one process that does fetch, through one file.
 */
export const NO_FETCH_SOURCES = [
  'apps/api/src',
  'apps/media-worker/src',
  'apps/data-fetcher/src',
] as const;

/**
 * The data fetcher's transport: the one file of the server's source that opens a connection to
 * a host outside (docs/portal-v2/stage-c-outside-data-apps.md section 5.4), and the names of
 * Node's network modules it may take. Nothing else of those modules, no other network module,
 * no client package and no global: the rest of this reading holds for it as for every file.
 */
export const DATA_FETCHER_TRANSPORT = 'apps/data-fetcher/src/transport.ts';
export const TRANSPORT_NAMES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'dns/promises': ['Resolver'],
  https: ['request'],
  net: ['connect', 'isIP'],
  tls: ['connect'],
});

/**
 * The files that hold an outbound client, and the one package each may load: the identity
 * provider's (discovery, token exchange, logout: DEC-13), SMTP (DEC-37) and Stripe's (billing
 * only: DEC-13's exception, CMS-100). The first two connect to a host of the deployment's own
 * settings, Stripe's to the host its library holds, and none to an address a member gave.
 */
export const REVIEWED_CLIENTS: Readonly<Record<string, string>> = Object.freeze({
  'apps/api/src/auth/oidc.ts': 'openid-client',
  'apps/api/src/mail.ts': 'nodemailer',
  'apps/api/src/billing/stripe.ts': 'stripe',
});

/** Node's modules that open a connection or ask a resolver. `net` is judged by name below. */
const NETWORK_BUILTINS = new Set(['dgram', 'dns', 'http', 'http2', 'https', 'tls', 'net']);
/** From node:net, what only parses a string. */
const NET_PARSERS = new Set(['isIP', 'isIPv4', 'isIPv6']);
/** HTTP, socket and cloud clients by package name; SERVER_DEPENDENCIES holds the ones installed. */
const CLIENT_PACKAGE =
  /^(undici|axios|got|ky|node-fetch|cross-fetch|isomorphic-fetch|superagent|needle|request|ws|socket\.io-client|aws-sdk|googleapis|openid-client|nodemailer|stripe|@(aws-sdk|smithy|google-cloud|azure|sendgrid)\/[^/]+)(\/|$)/;
/** The globals that send a request, and the names the global object goes by. */
const NETWORK_GLOBALS = new Set(['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']);
const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'self', 'window']);

/** `node:https` and `https` are `https`; `dns/promises` is `dns`. Null for anything else. */
function builtinOf(specifier: string): string | null {
  const name = (specifier.startsWith('node:') ? specifier.slice(5) : specifier).split('/')[0] ?? '';
  return NETWORK_BUILTINS.has(name) ? name : null;
}

/** What only starts a process: the API never does; the worker runs with no network. */
const isChildProcess = (specifier: string): boolean => /^(node:)?child_process$/.test(specifier);

interface Load {
  readonly specifier: string;
  /** The names taken, or null for the whole module (a namespace, a default, a side effect). */
  readonly names: readonly string[] | null;
  readonly typeOnly: boolean;
}

/** Every module a file names: static imports and re-exports, import-equals, import() and require(). */
function loadsOf(path: string, text: string): Load[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const loads: Load[] = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      const bindings = clause?.namedBindings;
      const named =
        bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : null;
      // A type-only import opens no connection; so does one whose every name is `type X`.
      const typeOnly =
        clause?.isTypeOnly === true ||
        (clause !== undefined &&
          clause.name === undefined &&
          named !== null &&
          named.length > 0 &&
          named.every((element) => element.isTypeOnly));
      loads.push({
        specifier: statement.moduleSpecifier.text,
        names:
          clause !== undefined && clause.name === undefined && named !== null
            ? named
                .filter((element) => !element.isTypeOnly)
                .map((element) => (element.propertyName ?? element.name).text)
            : null,
        typeOnly,
      });
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      loads.push({
        specifier: statement.moduleSpecifier.text,
        names: null,
        typeOnly: statement.isTypeOnly,
      });
    } else if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      ts.isStringLiteral(statement.moduleReference.expression)
    ) {
      loads.push({
        specifier: statement.moduleReference.expression.text,
        names: null,
        typeOnly: statement.isTypeOnly,
      });
    }
  }
  for (const specifier of loadSpecifiers(path, text)) {
    loads.push({ specifier, names: null, typeOnly: false });
  }
  return loads;
}

/** An expression without its casts and parentheses: `(globalThis as G)` is `globalThis`. */
function unwrapped(expression: ts.Expression): ts.Expression {
  let inner = expression;
  while (ts.isAsExpression(inner) || ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

/**
 * Whether an identifier is a use of the name itself: not the name of a property (`x.fetch`,
 * `{ fetch: f }`, a key of a binding pattern), of a declaration (a parameter or a method called
 * `fetch`), or of an import or export specifier, which the module rules judge.
 */
function isReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (ts.isBindingElement(parent)) return parent.initializer === node;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false;
  if (
    (ts.isParameter(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent)) &&
    parent.name === node
  ) {
    return false;
  }
  if (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent)) return false;
  return true;
}

/**
 * The outbound request APIs `text` uses, as sentences; empty when it uses none. `path` is the
 * file's repository path: it decides which reviewed client the file may load, and whether it may
 * start a process (the media worker, whose container has no network).
 */
export function outboundFindings(path: string, text: string): string[] {
  const findings: string[] = [];
  const ownClient = Object.hasOwn(REVIEWED_CLIENTS, path) ? REVIEWED_CLIENTS[path] : undefined;
  const worker = path.startsWith('apps/media-worker/');
  for (const load of loadsOf(path, text)) {
    if (load.typeOnly) continue;
    const builtin = builtinOf(load.specifier);
    const transportNames =
      path === DATA_FETCHER_TRANSPORT && builtin !== null
        ? TRANSPORT_NAMES[load.specifier.replace(/^node:/, '')]
        : undefined;
    if (transportNames !== undefined) {
      const names = load.names;
      if (names === null || !names.every((name) => transportNames.includes(name))) {
        findings.push(`loads ${load.specifier} for more than ${transportNames.join(' and ')}`);
      }
    } else if (builtin === 'net') {
      const names = load.names;
      if (names === null || !names.every((name) => NET_PARSERS.has(name))) {
        findings.push(`loads ${load.specifier} for more than isIP, isIPv4 and isIPv6`);
      }
    } else if (builtin !== null) {
      findings.push(`loads the network module ${load.specifier}`);
    } else if (CLIENT_PACKAGE.test(load.specifier)) {
      const name = load.specifier.split('/')[0];
      if (name !== ownClient) findings.push(`loads the client ${load.specifier}`);
    } else if (isChildProcess(load.specifier) && !worker) {
      findings.push(`loads ${load.specifier}: only the media worker starts a process`);
    }
  }

  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const visit = (node: ts.Node): void => {
    // fetch(url), new WebSocket(url), and every other mention of the bare name: an alias
    // (const get = fetch), fetch.call(...), .then(fetch). A property of that name on another
    // object (repository.fetch, { fetch: load }) is not the global.
    if (ts.isIdentifier(node) && NETWORK_GLOBALS.has(node.text) && isReference(node)) {
      findings.push(`uses the global ${node.text}`);
    }
    // globalThis[name]: a member of the global object the reader cannot read.
    if (ts.isElementAccessExpression(node) && !ts.isStringLiteralLike(node.argumentExpression)) {
      const object = unwrapped(node.expression);
      if (ts.isIdentifier(object) && GLOBAL_OBJECTS.has(object.text)) {
        findings.push(`takes a computed member from ${object.text}`);
      }
    }
    // createRequire: a require of its own, whose argument no reader follows.
    if (ts.isIdentifier(node) && node.text === 'createRequire' && isReference(node)) {
      findings.push('makes a require with createRequire');
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      (node.arguments[0] === undefined || !ts.isStringLiteralLike(node.arguments[0]))
    ) {
      findings.push('loads a module by a computed require()');
    }
    // globalThis.fetch, global['fetch'], self.WebSocket.
    if (ts.isPropertyAccessExpression(node) && NETWORK_GLOBALS.has(node.name.text)) {
      const object = unwrapped(node.expression);
      if (ts.isIdentifier(object) && GLOBAL_OBJECTS.has(object.text)) {
        findings.push(`takes ${node.name.text} from ${object.text}`);
      }
    }
    if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      NETWORK_GLOBALS.has(node.argumentExpression.text)
    ) {
      const object = unwrapped(node.expression);
      if (ts.isIdentifier(object) && GLOBAL_OBJECTS.has(object.text)) {
        findings.push(`takes ${node.argumentExpression.text} from ${object.text}`);
      }
    }
    // const { fetch } = globalThis.
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined
    ) {
      let from: ts.Expression = node.initializer;
      while (ts.isAsExpression(from) || ts.isParenthesizedExpression(from)) from = from.expression;
      if (ts.isIdentifier(from) && GLOBAL_OBJECTS.has(from.text)) {
        for (const element of node.name.elements) {
          const key = element.propertyName ?? element.name;
          if (
            (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) &&
            NETWORK_GLOBALS.has(key.text)
          ) {
            findings.push(`takes ${key.text} from ${from.text}`);
          }
        }
      }
    }
    // An import() the readers cannot read, and Node's internal bindings.
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      !ts.isStringLiteralLike(node.arguments[0])
    ) {
      findings.push('loads a module by a computed import()');
    }
    if (
      ts.isCallExpression(node) &&
      (ts.isPropertyAccessExpression(node.expression) ||
        ts.isElementAccessExpression(node.expression)) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'process'
    ) {
      const member = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : ts.isStringLiteralLike(node.expression.argumentExpression)
          ? node.expression.argumentExpression.text
          : '';
      if (member === 'binding' || member === '_linkedBinding' || member === 'getBuiltinModule') {
        findings.push(`calls process.${member}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

/** The lint rules that hold the outbound rule: an inline disable of one switches it off. */
export const OUTBOUND_LINT_RULES = [
  'no-restricted-imports',
  'no-restricted-globals',
  'no-restricted-syntax',
] as const;

/**
 * The inline eslint-disable comments of `text` that switch an outbound rule off: one that names
 * a rule of OUTBOUND_LINT_RULES, or names none and so disables every rule. Returns what each
 * names ("every rule" for a bare one). A disable of another rule is nobody's business here.
 */
export function disabledOutboundRules(text: string): string[] {
  const found: string[] = [];
  const directive = /eslint-disable(?:-next-line|-line)?(?![\w-])([^\n*]*)/g;
  for (const match of text.matchAll(directive)) {
    // The rules come before any ` -- reason`.
    const named = (match[1] ?? '').split(' -- ')[0]?.trim() ?? '';
    if (named === '') {
      found.push('every rule');
      continue;
    }
    for (const rule of named.split(',').map((name) => name.trim())) {
      if ((OUTBOUND_LINT_RULES as readonly string[]).includes(rule)) found.push(rule);
    }
  }
  return found;
}

/** What a runtime dependency of the server reaches. */
export type Reach =
  /** Makes no connection: parsing, logging, validation, image decoding. */
  | 'nothing'
  /** Serves the API's own listener; it accepts connections and opens none. */
  | 'listens'
  /** PostgreSQL, at the host of DATABASE_URL: the API's own database. */
  | 'database'
  /** A reviewed outbound client, loaded only in its file of REVIEWED_CLIENTS. */
  | 'client'
  /** A workspace of this repository, whose own dependencies are judged in its own row. */
  | 'workspace';

/**
 * Every runtime dependency of the API, the media worker and the packages they bundle, with what
 * it reaches. The test compares this with each package.json, so adding a dependency fails until
 * it is judged here: can it be made to fetch an address a member gave?
 */
export const SERVER_DEPENDENCIES: Readonly<Record<string, Readonly<Record<string, Reach>>>> = {
  'apps/api': {
    '@fastify/cookie': 'listens',
    '@fastify/cors': 'listens',
    '@fastify/helmet': 'listens',
    '@fastify/multipart': 'listens',
    '@fastify/rate-limit': 'listens',
    '@tinnox/contracts': 'workspace',
    '@tinnox/db': 'workspace',
    '@tinnox/delivery': 'workspace',
    '@tinnox/domain': 'workspace',
    '@tinnox/storage': 'workspace',
    fastify: 'listens',
    nodemailer: 'client',
    'openid-client': 'client',
    pino: 'nothing',
    stripe: 'client',
    zod: 'nothing',
  },
  'apps/media-worker': {
    '@tinnox/contracts': 'workspace',
    'file-type': 'nothing',
    sharp: 'nothing',
    zod: 'nothing',
  },
  // No package of its own: its transport is Node's own modules (DATA_FETCHER_TRANSPORT).
  'apps/data-fetcher': { '@tinnox/contracts': 'workspace' },
  'packages/db': { '@tinnox/contracts': 'workspace', pg: 'database' },
  'packages/storage': {},
  'packages/delivery': { '@tinnox/contracts': 'workspace', '@tinnox/domain': 'workspace' },
  'packages/domain': { '@tinnox/contracts': 'workspace' },
  'packages/contracts': { zod: 'nothing' },
};
