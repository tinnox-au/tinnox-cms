// The updater's requests, each marked reported or not.
import { fromAnswer } from './helper.ts';
import { httpGet, readBody, urlUnder } from './http.ts';

const CONFIGURED = 'https://files.example.test/releases';

export async function check(): Promise<void> {
  // Not reported: the configured base.
  const answer = await httpGet(urlUnder(CONFIGURED, ['pointer.json']));
  const bytes = await readBody(answer);
  const hint = JSON.parse(bytes.toString('utf8')) as { host: string; file: string };
  // Reported, in helper.ts: a destination from the answer, through a helper in another module.
  await fromAnswer(hint.host);
  // Reported: the answer as the base.
  await httpGet(urlUnder(hint.host, ['release.json']));
  // Not reported: the answer as a path segment under the configured base.
  await httpGet(urlUnder(CONFIGURED, [hint.file]));
}
