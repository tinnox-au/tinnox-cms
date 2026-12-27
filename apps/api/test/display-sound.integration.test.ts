/**
 * The sound setting of a screen (CMS-242; docs/sound-on-screens-design.md sections 1 and 7):
 * PATCH /api/displays/:id/sound and POST /api/displays/:id/mute. Who may send them, what another
 * organisation gets, the read-only rule and the rollback without an audit row are the cases of
 * these two routes in the tests that run over every route (roles-matrix, cross-org, licence-gate,
 * audit-failure and commit-outcome).
 */
import type { DisplayDto, DisplaySound } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditEvents,
  createDisplay,
  createOrg,
  expectError,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

describe('the sound setting of a screen', () => {
  let t: TestApp;
  let org: TestOrg;
  let owner: Operator;

  beforeAll(async () => {
    t = await startTestApp();
    org = await createOrg('Screen sound');
    owner = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  const screen = async (name: string): Promise<string> =>
    (await createDisplay(owner, org, name)).id;
  const patch = (id: string, json: unknown): Promise<Response> =>
    owner.fetch(`/api/displays/${id}/sound`, { method: 'PATCH', json });
  const mute = (id: string): Promise<Response> =>
    owner.fetch(`/api/displays/${id}/mute`, { method: 'POST' });
  async function answered(request: Promise<Response>): Promise<DisplayDto> {
    const response = await request;
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as DisplayDto;
  }
  const read = (id: string): Promise<DisplayDto> => answered(owner.fetch(`/api/displays/${id}`));
  /** The sound rows of one screen, newest first. */
  const rows = async (id: string) =>
    (await auditEvents(owner, '&category=display')).filter(
      (e) => e.action === 'display.sound' && e.objectId === id,
    );

  it('is muted at a volume of 50 for a new screen', async () => {
    const id = await screen('New screen');
    expect((await read(id)).sound).toEqual<DisplaySound>({ muted: true, volume: 50 });
  });

  it('changes the part a patch names, keeps the other, and records the setting after each change', async () => {
    const id = await screen('Changed screen');
    const before = await read(id);
    const steps: [unknown, DisplaySound][] = [
      [{ volume: 30 }, { muted: true, volume: 30 }],
      [{ muted: false }, { muted: false, volume: 30 }],
      [
        { muted: true, volume: 100 },
        { muted: true, volume: 100 },
      ],
      [
        { muted: false, volume: 0 },
        { muted: false, volume: 0 },
      ],
    ];
    for (const [change, sound] of steps) {
      expect((await answered(patch(id, change))).sound).toEqual(sound);
    }
    // Nothing else of the screen moved.
    const after = await read(id);
    expect({ ...after, sound: before.sound, updatedAt: before.updatedAt }).toEqual(before);
    expect((await rows(id)).map((e) => [e.result, e.detail])).toEqual(
      steps.map(([, sound]) => ['success', sound]).reverse(),
    );
  });

  it('mutes with one request, and the volume is still there when the sound is turned on again', async () => {
    const id = await screen('Muted screen');
    await answered(patch(id, { muted: false, volume: 70 }));
    expect((await answered(mute(id))).sound).toEqual({ muted: true, volume: 70 });
    expect((await answered(patch(id, { muted: false }))).sound).toEqual({
      muted: false,
      volume: 70,
    });
    expect((await rows(id)).map((e) => e.detail)).toEqual([
      { muted: false, volume: 70 },
      { muted: true, volume: 70 },
      { muted: false, volume: 70 },
    ]);
  });

  it('writes nothing, and no audit row, when the setting is already as asked for', async () => {
    const id = await screen('Unchanged screen');
    const before = await read(id);
    expect(await answered(mute(id))).toEqual(before);
    expect(await answered(patch(id, { muted: true, volume: 50 }))).toEqual(before);
    expect(await rows(id)).toEqual([]);
  });

  it('refuses a change that names nothing or a volume outside 0 to 100', async () => {
    const id = await screen('Refused screen');
    for (const json of [{}, { volume: 101 }, { volume: -1 }, { volume: 1.5 }, { loud: true }]) {
      await expectError(await patch(id, json), 'validation_failed');
    }
    expect((await read(id)).sound).toEqual({ muted: true, volume: 50 });
  });

  it('is not changed through the general patch of a screen', async () => {
    const id = await screen('Patched screen');
    const answer = await owner.fetch(`/api/displays/${id}`, {
      method: 'PATCH',
      json: { sound: { muted: false, volume: 100 } },
    });
    await expectError(answer, 'validation_failed');
  });

  it('stays muted when a volume is saved at the same moment as the mute', async () => {
    const id = await screen('Raced screen');
    for (let round = 1; round <= 6; round += 1) {
      await answered(patch(id, { muted: false, volume: 90 }));
      await Promise.all([answered(mute(id)), answered(patch(id, { volume: round }))]);
      expect((await read(id)).sound, `round ${String(round)}`).toEqual({
        muted: true,
        volume: round,
      });
    }
  });

  it('answers 404 for a deleted screen', async () => {
    const id = await screen('Deleted screen');
    expect((await owner.fetch(`/api/displays/${id}`, { method: 'DELETE' })).status).toBe(204);
    await expectError(await mute(id), 'not_found');
    await expectError(await patch(id, { muted: false }), 'not_found');
  });
});
