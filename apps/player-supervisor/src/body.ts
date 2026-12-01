// Request bodies, held to the policy of their route (BodyPolicy in routes.ts). Nothing here logs
// or keeps a body: it is counted, and handed to the route or refused.
import type { IncomingMessage } from 'node:http';
import { Transform, type Readable, type TransformCallback } from 'node:stream';

/** The body is larger than its route allows. server.ts answers 413. */
export class BodyTooLarge extends Error {
  override readonly name = 'BodyTooLarge';
  constructor() {
    super('the request body is larger than its route allows');
  }
}

/**
 * What the request says about its body: none (no Content-Length, or 0, and no
 * Transfer-Encoding), a declared length, or an unknown length (chunked). Node has already refused
 * a request with both headers, or with a Content-Length that is not a number.
 */
export type DeclaredBody =
  | { readonly kind: 'none' }
  | { readonly kind: 'length'; readonly bytes: number }
  | { readonly kind: 'unknown' };

export function declaredBody(req: IncomingMessage): DeclaredBody {
  if (req.headers['transfer-encoding'] !== undefined) return { kind: 'unknown' };
  const length = req.headers['content-length'];
  if (length === undefined) return { kind: 'none' };
  const bytes = Number(length);
  return bytes === 0 ? { kind: 'none' } : { kind: 'length', bytes };
}

/** Reads the whole body, up to maxBytes; rejects with BodyTooLarge past it. */
export async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of limitBody(req, maxBytes)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buffer.length;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, total);
}

/** The body as a stream that fails with BodyTooLarge once more than maxBytes have passed. */
export function limitBody(req: IncomingMessage, maxBytes: number): Readable {
  let total = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
      total += chunk.length;
      if (total > maxBytes) {
        done(new BodyTooLarge());
        return;
      }
      done(null, chunk);
    },
  });
  req.on('error', (error) => limit.destroy(error));
  // Stop reading; the answer (413, or the route's own) closes the connection.
  limit.on('error', () => {
    req.unpipe(limit);
    req.pause();
  });
  return req.pipe(limit);
}
