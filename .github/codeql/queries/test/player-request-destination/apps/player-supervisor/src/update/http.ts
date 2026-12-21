// The updater's GET, as the query knows it (apps/player-supervisor/src/update/http.ts): it keys on
// these names, not on what the bodies do.
export interface Answer {
  readonly body: Uint8Array;
}

export async function httpGet(url: URL): Promise<Answer> {
  const response = await fetch(url, { redirect: 'manual' });
  return { body: new Uint8Array(await response.arrayBuffer()) };
}

export async function readBody(answer: Answer): Promise<Buffer> {
  return Buffer.from(answer.body);
}

export function urlUnder(base: string, segments: readonly string[]): URL {
  return new URL(`${base}/${segments.join('/')}`);
}
