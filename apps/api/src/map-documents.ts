/**
 * The public documents of published map versions, kept in memory by the public map route
 * (routes/map.ts; docs/wayfinding-plan.md section 6.3), so that a busy link costs one small
 * read at each open and not a read of a document of up to 8 MiB (review of step 2.3, M1).
 *
 * Why this is safe to keep. A version's public document is written once, at its publish, and
 * never changes (wayfinding_map_version_guard, migration 0027), and a version's id is its
 * primary key across every organisation. So the bytes kept under an id are the bytes the
 * database holds for it. The route never asks the cache which document to send: at every open
 * it first reads, under row-level security and inside the organisation the link's lookup
 * named, which version the link's map shows now, and only then takes that version's document
 * from here, or from the database when it is not held. A withdrawal, a new publish, a
 * revocation, a deletion or the organisation's switch therefore acts at the next open, as
 * before; nothing here can make a link answer.
 *
 * Bounded twice: by bytes (the least recently opened go first; a document larger than the
 * whole budget is not kept) and by age, so that a row changed by something other than the API
 * (a later migration's backfill, which must lift the guard to do it) is read again within
 * minutes even if the process is not restarted. In memory and per process.
 *
 * The player's file route (routes/player.ts) serves the same bytes to a screen whose publication
 * names the version, so it takes them from the same cache, by the same rule: first its own read
 * of what the signed address may have, then the document of that version.
 */
import type { AppContext } from './context.ts';

/** Eight documents of the largest size a version may have (WAYFINDING_V2_LIMITS.maxDocumentBytes). */
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_AGE_MS = 10 * 60 * 1000;

interface Held {
  readonly document: Buffer;
  readonly since: number;
}

export class PublicDocumentCache {
  readonly #maxBytes: number;
  readonly #maxAgeMs: number;
  readonly #now: () => number;
  /** In order of use: the first is the least recently opened. */
  readonly #held = new Map<string, Held>();
  #bytes = 0;

  constructor(options: {
    readonly maxBytes?: number;
    readonly maxAgeMs?: number;
    readonly now: () => number;
  }) {
    this.#maxBytes = Math.max(0, Math.floor(options.maxBytes ?? DEFAULT_MAX_BYTES));
    this.#maxAgeMs = Math.max(1, options.maxAgeMs ?? DEFAULT_MAX_AGE_MS);
    this.#now = options.now;
  }

  #drop(versionId: string, held: Held): void {
    this.#held.delete(versionId);
    this.#bytes -= held.document.length;
  }

  /** The document kept for this version, or undefined when none is, or it is too old. */
  get(versionId: string): Buffer | undefined {
    const held = this.#held.get(versionId);
    if (held === undefined) return undefined;
    if (this.#now() - held.since >= this.#maxAgeMs) {
      this.#drop(versionId, held);
      return undefined;
    }
    // Used now: last to go.
    this.#held.delete(versionId);
    this.#held.set(versionId, held);
    return held.document;
  }

  /** Keeps the document the database just returned for this version. */
  put(versionId: string, document: Buffer): void {
    const before = this.#held.get(versionId);
    if (before !== undefined) this.#drop(versionId, before);
    if (document.length > this.#maxBytes) return;
    while (this.#bytes + document.length > this.#maxBytes) {
      const oldest = this.#held.entries().next();
      if (oldest.done === true) break;
      this.#drop(oldest.value[0], oldest.value[1]);
    }
    this.#held.set(versionId, { document, since: this.#now() });
    this.#bytes += document.length;
  }

  /** Bytes and versions held now. */
  get bytes(): number {
    return this.#bytes;
  }
  get size(): number {
    return this.#held.size;
  }
}

const caches = new WeakMap<AppContext, PublicDocumentCache>();

/** The one cache of an application, by its clock: the public open and the player's file route share it. */
export function publicDocumentsOf(ctx: AppContext): PublicDocumentCache {
  let cache = caches.get(ctx);
  if (cache === undefined) {
    cache = new PublicDocumentCache({ now: () => ctx.now().getTime() });
    caches.set(ctx, cache);
  }
  return cache;
}
