// PUT and GET /local/closures/:registrationId (@tinnox/player-state/closures-route): the page
// leaves here what was closed at the server's last answer, and asks for it when it starts. Kept,
// and cleared with the registration, by the state store (file-state-store.ts), in memory only.
import {
  closuresPath,
  KEPT_CLOSURES_MAX_BYTES,
  KeptClosuresSchema,
  type KeptClosures,
} from '@tinnox/player-state/closures-route';
import { STATE_INVALID_REQUEST } from '@tinnox/player-state/state-routes';
import type { LocalRoute } from './routes.ts';

interface ClosuresMemory {
  keepClosures(registrationId: string, closures: KeptClosures): Promise<boolean>;
  keptClosures(registrationId: string): Promise<KeptClosures | null>;
}

const PATH = closuresPath(':registrationId');

export function closuresRoutes(store: PromiseLike<ClosuresMemory>): LocalRoute[] {
  return [
    {
      method: 'PUT',
      path: PATH,
      name: 'closures_keep',
      // After every answer of the server, about once a minute.
      routine: true,
      body: { kind: 'buffered', maxBytes: KEPT_CLOSURES_MAX_BYTES },
      handle: async ({ params, body }) => {
        let json: unknown;
        try {
          json = JSON.parse(String(body));
        } catch {
          json = null;
        }
        const closures = KeptClosuresSchema.safeParse(json);
        if (!closures.success) return { status: 400, json: { error: STATE_INVALID_REQUEST } };
        const kept = await (
          await store
        ).keepClosures(params['registrationId'] ?? '', closures.data);
        return kept
          ? { status: 200, json: {} }
          : { status: 409, json: { error: 'other_registration' } };
      },
    },
    {
      method: 'GET',
      path: PATH,
      name: 'closures_read',
      body: { kind: 'none' },
      handle: async ({ params }) => ({
        status: 200,
        json: { closures: await (await store).keptClosures(params['registrationId'] ?? '') },
      }),
    },
  ];
}
