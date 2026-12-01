// The files of the player bundle. A request path names a file inside the bundle directory or
// nothing: no directory is listed, no dot file is served, and no path leaves the directory,
// whether by `..`, by an encoded dot or slash, by an absolute path or through a symbolic link.
import { constants as fsConstants } from 'node:fs';
import { open, realpath, type FileHandle } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { isLocalPath } from './guard.ts';

/**
 * One decoded path segment of a bundle file: it starts with a letter, a digit or `_`, so `.`,
 * `..` and dot files never match, and it holds no slash, backslash, colon or control character.
 */
const FILE_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._@+~-]*$/;

/** The page served for `/`. */
export const INDEX_FILE = 'index.html';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/** The Content-Type of a bundle file; a type the table does not know is sent as bytes. */
export function contentTypeOf(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The segments of the bundle file a request path names, decoded, or null when it names none.
 * `/` names INDEX_FILE. A path under the supervisor's own prefix names none, whatever the bundle
 * holds there.
 */
export function bundleSegments(path: string): string[] | null {
  if (!path.startsWith('/') || isLocalPath(path)) return null;
  if (path === '/') return [INDEX_FILE];
  const segments: string[] = [];
  for (const raw of path.slice(1).split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!FILE_SEGMENT.test(decoded)) return null;
    segments.push(decoded);
  }
  // Decoding could have made `/local/...` out of an encoded first segment, and a file system that
  // ignores case would serve `local/` for `/LOCAL/`.
  if (isLocalPath(`/${segments.join('/')}`.toLowerCase())) return null;
  return segments;
}

export interface BundleFile {
  readonly handle: FileHandle;
  readonly size: number;
  readonly contentType: string;
}

/**
 * Opens the bundle file a request path names, or returns null. The bundle directory is resolved
 * on each call, so it may be a link that a later step swaps to a new bundle. The file's own path
 * must resolve to itself, so no link anywhere inside the bundle is followed, and it is opened with
 * O_NOFOLLOW and must be a regular file. O_NONBLOCK makes the open of a named pipe return at once
 * instead of waiting for a writer (and holding a thread of the file system's pool); it changes
 * nothing for a regular file. A hard link to a file outside the bundle is not seen: it is the
 * file itself, and only someone who can write to the bundle directory can make one.
 */
export async function openBundleFile(bundleDir: string, path: string): Promise<BundleFile | null> {
  const segments = bundleSegments(path);
  if (segments === null) return null;
  let root: string;
  let resolved: string;
  const candidate = (base: string) => join(base, ...segments);
  try {
    root = await realpath(bundleDir);
    resolved = await realpath(candidate(root));
  } catch {
    return null;
  }
  if (resolved !== candidate(root) || !resolved.startsWith(root + sep)) return null;
  let handle: FileHandle;
  try {
    handle = await open(
      resolved,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
  } catch {
    return null;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      await handle.close();
      return null;
    }
    return { handle, size: info.size, contentType: contentTypeOf(resolved) };
  } catch {
    await handle.close();
    return null;
  }
}
