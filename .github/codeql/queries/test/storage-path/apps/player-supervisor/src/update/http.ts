// The updater's GET and body reader, as apps/player-supervisor/src/update/http.ts has them.
export interface HttpAnswer {
  readonly status: number;
  readonly body: AsyncIterable<Uint8Array>;
}

export async function httpGet(url: URL): Promise<HttpAnswer> {
  const response = await fetch(url);
  return { status: response.status, body: response.body ?? [] };
}

export async function readBody(answer: HttpAnswer, maxBytes: number): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of answer.body) {
    total += chunk.length;
    if (total > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
