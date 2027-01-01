/// <reference types="node" />
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { ManifestResponseSchema } from './player.ts';
import { ROUTE_RESPONSE_SCHEMAS } from './responses.ts';
import { PLAYER_PREFIX } from './routes.ts';

const RULE =
  'Never edit a pin. Give a changed answer a new protocol version or prove that every released reader tolerates the change. ' +
  'Replace pins only in the Zod upgrade that changes how they render. Leave all contracts unchanged. ' +
  'In the pull request body, explain the replacement and show that the parent commit passed the pin test with the previous Zod.';

// The contracts checked against the JSON the API sends. A device may keep its reader for years.
const singleAnswers = {
  'pairing-create-v1': 'POST /player/pairing',
  'pairing-poll-v1': 'GET /player/pairing/:id',
  'media-urls-v1': 'POST /player/media-urls',
  // Other files stream as bytes. The public map omits hours for 0.10.0 and 0.11.0.
  'media-map-v2': 'GET /player/media/:assetId',
  'update-v1': 'GET /player/update',
  'plays-v1': 'POST /player/plays',
  'closures-v1': 'GET /player/closures',
};
const heartbeatRoute = 'POST /player/heartbeat';
const manifestRoute = 'GET /player/manifest';
const exempt = {
  'DELETE /player/registration': 'Registration release returns 204 with no body.',
};

const reply = (route: string) => ROUTE_RESPONSE_SCHEMAS[route]?.success;
// In the order of the response union in responses.ts. Version 3 gets the version 2 reply.
const heartbeat = reply(heartbeatRoute);
const [v1, v2, v4] = heartbeat instanceof z.ZodUnion ? heartbeat.options : [];
// PlayerHttpApi ignores other fields on the envelope. parseManifest reads the document strictly.
const manifests = ManifestResponseSchema.shape.manifest.options;
const answers: Record<string, z.core.$ZodType | null | undefined> = {
  ...Object.fromEntries(Object.entries(singleAnswers).map(([name, route]) => [name, reply(route)])),
  'heartbeat-v1': v1,
  'heartbeat-v2': v2,
  'heartbeat-v4': v4,
  ...Object.fromEntries(
    manifests.map((schema) => [`manifest-v${schema.shape.schemaVersion.value}`, schema]),
  ),
};

const pinnedZod = { major: 4, minor: 6, patch: 7 };
const pins = {
  'pairing-create-v1': '03232994db838acc0767994effad159fda8c6f65542f9d4d7361f8b97cf95ce3',
  'pairing-poll-v1': 'beb09911e3e1356b0bf288b881ccc6e8c0f3d0d1e675f479026855f2d8991700',
  'manifest-v1': 'ed259e538468e357b9b48f23f35b07884423e83f08c1a9750094fd4a48e896d9',
  'manifest-v2': '7bcbdb986d6cca7b3475b6b68fa2baa4ee4dd0d180899c873f4dc44bf04d4433',
  'manifest-v3': '4ac20477c12646340ed1c907c99b9e44d6bcdd054624305a5716e0395e18cbca',
  'manifest-v4': '6291e886bff4d141b159b947ef8c7c3116a5feaf15b50ddc6e8ce8b3c22bc1c1',
  'manifest-v5': 'fd6b3ebfb7cdfc3d0291c0a95461796d0a986bf476b20ea9eb662c1fd4093a89',
  'manifest-v6': 'c161ac3419476f2d110735bf59cf3f7c6d9f3c5c6814b5d1a0ce6c91e913201c',
  'manifest-v7': 'a486b61573d8a8584982ccc2ca459294bce66880f613b1fadff95e3733ffc89d',
  'manifest-v8': 'df54a7dafc6f0220794d3f2bfdc44d58ae9493127737381f95529b9a18950976',
  'manifest-v9': '2f30820a060fc97687df605095ede591e4158c812e682a308cbde7a150ff36e7',
  'media-urls-v1': '7af7adc97e1041a885430a87ab67b50eff30e47e09e4872ab817a49ec751c0db',
  'media-map-v2': '348daf0879fb6f5ac2574f7cef5bc494fd92761ff715a1b286d75def2b8aabcf',
  'heartbeat-v1': '5c07146d87aa5c66ee251480c795f1b37defedd09f44f3a900e91ec1a5f8e7e8',
  'heartbeat-v2': '8400960dc859306aa04fc3f8a29d6181f6d3219361fe3561cabefff0bf4ef1ea',
  'heartbeat-v4': '380704ac9d370dcb621d0b6b1147ad6b1217332a93e1bd899f1b6c8247edb044',
  'update-v1': '0596b44960151b837e054b0bca97599e2c2abc4f7bc60874c6bed6571737ebea',
  'plays-v1': '75abfd082ef603c00a0f25a08c45b591c577102b011964b1b6b6945675f2ecbc',
  'closures-v1': '17ce8a5c468d214b00089a3053368d4926d24a5003f64f4cfd2ba5c50fc5aaaa',
};

it('every player route has a pinned answer or a reason for its exemption', () => {
  const routes = Object.keys(ROUTE_RESPONSE_SCHEMAS).filter((route) => {
    const path = route.slice(route.indexOf(' ') + 1);
    return path === PLAYER_PREFIX || path.startsWith(`${PLAYER_PREFIX}/`);
  });
  const pinned = [...Object.values(singleAnswers), heartbeatRoute, manifestRoute];
  const rule = 'Pin every strict answer and explain any exemption in wire-pins.test.ts.';
  expect([...pinned, ...Object.keys(exempt)].sort(), rule).toEqual(routes.sort());
  for (const [route, reason] of Object.entries(exempt)) {
    expect(reason.trim(), route).not.toBe('');
    expect(reply(route) === null, `${route} — ${reason}`).toBe(true);
  }
});

it('the pins cover every manifest version and heartbeat reply the API offers', () => {
  expect(reply(manifestRoute) === ManifestResponseSchema, RULE).toBe(true);
  expect(heartbeat instanceof z.ZodUnion && heartbeat.options.length, RULE).toBe(3);
  expect(Object.keys(answers).sort(), RULE).toEqual(Object.keys(pins).sort());
});

it('the pins record the Zod version used to check them', () => {
  const rule = `If all pins still match, update only pinnedZod. ${RULE}`;
  expect(z.core.version, rule).toEqual(pinnedZod);
});

it.each(Object.entries(pins))('the %s answer keeps its pinned schema', async (name, hash) => {
  const pin = await readFile(new URL(`./wire-pins/${name}.json`, import.meta.url), 'utf8');
  expect(createHash('sha256').update(pin).digest('hex'), RULE).toBe(hash);
  const schema = answers[name];
  if (!schema) throw new Error(`No contract for ${name}. ${RULE}`);
  // The wire JSON is the input to the reader, before transforms. Refinements need their own tests.
  expect(z.toJSONSchema(schema, { io: 'input' }), RULE).toStrictEqual(JSON.parse(pin));
});
