import type { Limits } from '@tinnox/contracts';
import { formatBytes } from './format.ts';

/**
 * Where one file of the queue stands. `failed`: the server refused it, nothing was stored.
 * `unconfirmed`: its answer was lost (UTX-04, D21), so the server may have stored it; it is never
 * counted as not uploaded, and the queue does not send it again by itself.
 */
export type UploadStatus =
  'queued' | 'uploading' | 'done' | 'failed' | 'unconfirmed' | 'cancelled' | 'rejected';

export interface UploadEntry {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly status: UploadStatus;
  readonly loaded: number;
  /** For `rejected`: why the portal did not send the file. */
  readonly localMessage: string | null;
  /** For `failed` and `unconfirmed`: the error from the API or the network. */
  readonly error: unknown;
}

/**
 * Checks that can be made without reading the file. The file type is deliberately
 * not judged here: the server decides from the content, never from the name.
 */
export function preflightMessage(
  file: { readonly size: number },
  limits: Pick<Limits, 'maxUploadBytes'>,
): string | null {
  if (file.size === 0) return 'The file is empty.';
  if (file.size > limits.maxUploadBytes) {
    return `The file is ${formatBytes(file.size)}; the upload limit is ${formatBytes(limits.maxUploadBytes)}.`;
  }
  return null;
}

export function newEntry(
  id: string,
  file: { readonly name: string; readonly size: number },
  limits: Pick<Limits, 'maxUploadBytes'>,
): UploadEntry {
  const localMessage = preflightMessage(file, limits);
  return {
    id,
    name: file.name,
    size: file.size,
    status: localMessage === null ? 'queued' : 'rejected',
    loaded: 0,
    localMessage,
    error: null,
  };
}

/**
 * The next entry to send: the first queued one, and only when nothing is in flight. Only a
 * queued entry is ever sent, so an entry that ended (refused, unconfirmed, cancelled) goes again
 * only when the person queues it again (`retry`): the queue never re-sends one by itself (D21).
 */
export function nextToStart(entries: readonly UploadEntry[]): UploadEntry | null {
  if (entries.some((entry) => entry.status === 'uploading')) return null;
  return entries.find((entry) => entry.status === 'queued') ?? null;
}

export function patchEntry(
  entries: readonly UploadEntry[],
  id: string,
  change: Partial<Omit<UploadEntry, 'id'>>,
): UploadEntry[] {
  return entries.map((entry) => (entry.id === id ? { ...entry, ...change } : entry));
}

export function isFinished(entry: UploadEntry): boolean {
  return entry.status !== 'queued' && entry.status !== 'uploading';
}
