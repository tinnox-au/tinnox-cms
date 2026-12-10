// CU-02: the job directory is a contract between two uids (the API and this worker), and the
// mode a file gets there must not depend on the container's umask: writeFile's `mode` is
// reduced by it, so each helper here sets the mode again with chmod. Every file the worker
// writes in the job directory goes through this file, and tinnox/exchange-files refuses a
// `mode` option or a direct write anywhere else in apps/media-worker/src. The API has its own
// copy (apps/api/src/media/exchange-file.ts): the two cannot share code.
import { chmod, mkdir, mkdtemp, rename, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What the API needs to read a file: the worker writes, everybody reads. */
export const EXCHANGE_FILE_MODE = 0o644;
/**
 * A folder the worker makes in the job directory (a document's pages, CMS-17). The API must be
 * able to list it, open its files and, once it has stored them, remove them: the folder is the
 * worker's, so only write permission for everybody lets another uid empty it. Only the API's
 * and the worker's containers mount the job directory, and a job's confined child can write
 * nowhere.
 */
export const EXCHANGE_DIR_MODE = 0o777;

/** Temp file, explicit mode, then rename: the API sees either no file or a complete one. */
export async function publishExchangeFile(
  tempPath: string,
  finalPath: string,
  data: string | Buffer,
): Promise<void> {
  await writeFile(tempPath, data, { mode: EXCHANGE_FILE_MODE, flag: 'w' });
  await chmod(tempPath, EXCHANGE_FILE_MODE);
  await rename(tempPath, finalPath);
}

/**
 * A file written in place, with no rename (the attempt marker and the liveness file). The
 * mode is set only when this call creates the file, as writeFile's own `mode` is: a file that
 * is already there keeps its mode, and may belong to another uid, whose file chmod refuses
 * on Linux (EPERM) even when the file is writable.
 */
export async function writeExchangeFile(path: string, data: string | Buffer): Promise<void> {
  const existed = await stat(path).then(
    () => true,
    () => false,
  );
  await writeFile(path, data, { mode: EXCHANGE_FILE_MODE, flag: 'w' });
  if (!existed) await chmod(path, EXCHANGE_FILE_MODE);
}

/** A new folder in the job directory (a document's pages, CMS-17). Fails when it exists. */
export async function makeExchangeDir(path: string): Promise<void> {
  await mkdir(path, { mode: EXCHANGE_DIR_MODE });
  await chmod(path, EXCHANGE_DIR_MODE);
}

/** A new file inside such a folder. Fails when it exists: no page is written twice. */
export async function writeNewExchangeFile(path: string, data: Buffer): Promise<void> {
  await writeFile(path, data, { mode: EXCHANGE_FILE_MODE, flag: 'wx' });
  await chmod(path, EXCHANGE_FILE_MODE);
}

/**
 * Not the job directory: a private folder under the container's /tmp for the start-up
 * self-test's own files (selftest.ts), and a file in it. They are written here because this is
 * the one file of the worker that may write (tinnox/exchange-files).
 */
export async function makeScratchDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

export async function writeScratchFile(path: string, data: string | Buffer): Promise<void> {
  await writeFile(path, data, { mode: 0o600, flag: 'wx' });
}

export async function makeScratchSubdir(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 });
}
