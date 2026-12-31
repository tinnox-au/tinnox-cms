/**
 * The licence's refusals of upload, publish and push (docs/licence-phase-1-build-spec.md
 * sections 6.3 and 6.5; approval 10 of its section 10), through the API. The read-only gate
 * leaves these three to their routes (their rule is `route`), because each attempt is audited
 * whatever its result (AGENTS.md section 3):
 * - An upload of a try-out or locked organisation is refused with 409 licence_required and the
 *   read-only rule's sentence before its body is read, and again in the change that would write
 *   the row when the licence ends while the body streams, each time with one `media.upload`
 *   denied row, and no media row or received bytes are kept.
 * - A publish or a push is rejected for each screen with content, with `licence_required` as the
 *   one issue, after the screen (and the playlist) were found, and audited as a rejected
 *   publication: nothing is published. A repeat of a publication made under the same
 *   Idempotency-Key answers as before; a repeat of a rejection is decided again.
 * - Another organisation's id answers a try-out organisation's publish or push exactly as an id
 *   never issued (AGENTS.md section 2).
 *
 * The read-only rule of the other writes is licence-gate.test.ts; the screen limit of the pairing
 * claim is licence-claim.test.ts. Organisations are put in each state as TINNOX's staff tool would
 * leave them, by their licence rows written as the migrator.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  auditEvents,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  desiredPublicationId,
  expectError,
  fixtureLicenceNumber,
  imageItem,
  isRoleCheck,
  layoutZones,
  listDir,
  pngBytes,
  push,
  reachedBefore,
  readyImage,
  signIn,
  startTestApp,
  statementHolds,
  uploadBytes,
  type AuditEntry,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** What the customer reads (spec 6.5), written out: the API's own words would test themselves. */
const SAYS = {
  tryout: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
  locked: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
} as const;
type NotActive = keyof typeof SAYS;

const TWO_HOURS = 2 * 60 * 60 * 1000;

const holds = statementHolds();
let t: TestApp;

beforeAll(async () => {
  t = await startTestApp({}, 1000, { wrapPool: holds.wrapPool });
});
afterEach(() => {
  holds.disarmAll();
});
afterAll(async () => {
  await t.close();
});

/**
 * Arranging only: the organisation's licences as staff's tool leaves them, as the migrator. `void`
 * sets each end to its start, so none ever counted (try-out); `end` ends each an hour ago by the
 * database's clock (locked).
 */
async function moveLicences(org: TestOrg, to: 'void' | 'end'): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      to === 'void'
        ? 'UPDATE licence_grant SET ends_at = starts_at WHERE org_id = $1'
        : "UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1",
      [org.orgId],
    ),
  );
}

/** Arranging only: one more licence from `from` to `to`, SQL intervals from the database's now(). */
async function addLicence(
  org: TestOrg,
  from: string,
  to: string,
  reason: 'contract' | 'trial' = 'contract',
): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', $7, now() + $3::interval, now() + $4::interval,
               $6, $5, 'api-test')`,
      [
        org.orgId,
        fixtureLicenceNumber(),
        from,
        to,
        `content-${randomUUID()}`,
        reason,
        reason === 'trial' ? 5 : 10,
      ],
    ),
  );
}

/** An organisation in `state`, with its Owner signed in; licensed until moved, as `content` arranges. */
async function organisation(
  name: string,
  state: NotActive,
  content: (org: TestOrg, owner: Operator) => Promise<void> = () => Promise.resolve(),
): Promise<{ org: TestOrg; owner: Operator }> {
  const org = await createOrg(name);
  const owner = await signIn(t, org);
  await content(org, owner);
  await moveLicences(org, state === 'tryout' ? 'void' : 'end');
  return { org, owner };
}

/** How many media rows and publications the organisation has, read as the runtime role inside it. */
async function rowsOf(org: TestOrg): Promise<{ media: number; publications: number }> {
  return withOrg(t.pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<{ media: number; publications: number }>(
      `SELECT (SELECT count(*) FROM media)::int AS media,
              (SELECT count(*) FROM publication)::int AS publications`,
    );
    return rows[0] ?? { media: -1, publications: -1 };
  });
}

/** The received bytes the API keeps for the worker: a refused upload leaves none. */
function inbox(): Promise<string[]> {
  return listDir(join(t.jobsDir, 'inbox'));
}

/** The organisation's audit rows of `action` that are not a success, newest first. */
async function refusals(owner: Operator, action: string): Promise<Partial<AuditEntry>[]> {
  return (await auditEvents(owner))
    .filter((row) => row.action === action && row.result !== 'success')
    .map(({ result, objectType, objectId, detail }) => ({ result, objectType, objectId, detail }));
}

function publish(
  owner: Operator,
  playlistId: string,
  displayId: string,
  key: string = randomUUID(),
): Promise<Response> {
  return owner.fetch(`/api/playlists/${playlistId}/publish`, {
    method: 'POST',
    json: { displayId },
    headers: { 'idempotency-key': key },
  });
}

/** The one issue of a screen the licence refuses, at `path`. */
function licenceIssue(state: NotActive, path: 'playlist' | 'schedule' | 'layout'): unknown {
  return { path, message: SAYS[state], code: 'licence_required' };
}

/** The answer without its request id: what must not depend on the id. */
async function answerOf(response: Response): Promise<unknown> {
  const body = (await response.json()) as { error?: Record<string, unknown> };
  return {
    status: response.status,
    body: body.error === undefined ? body : { error: { ...body.error, requestId: null } },
  };
}

describe('the licence at an upload (licence spec 6.3)', () => {
  it.each(['tryout', 'locked'] as const)(
    '[B26.3] refuses an upload of a %s organisation before its body is read: 409 licence_required, one denied row, and no media row or received bytes',
    async (state) => {
      const { org, owner } = await organisation(`Licence upload, ${state}`, state);
      const kept = await inbox();

      const response = await uploadBytes(owner, await pngBytes());
      // The rest of the body is discarded and the connection closed, as for a full quota.
      expect(response.headers.get('connection')).toBe('close');
      expect((await expectError(response, 'licence_required')).message).toBe(SAYS[state]);

      expect(await refusals(owner, 'media.upload')).toEqual([
        {
          result: 'denied',
          objectType: 'media',
          objectId: null,
          detail: { reason: 'licence_required' },
        },
      ]);
      expect(await rowsOf(org)).toEqual({ media: 0, publications: 0 });
      expect(await inbox()).toEqual(kept);
    },
  );

  it('[B26.3] refuses an upload whose licence ends while its body streams, in the change that would write its row, and keeps no bytes', async () => {
    const org = await createOrg('Licence upload, ending meanwhile');
    const owner = await signIn(t, org);
    const kept = await inbox();
    const bytes = await pngBytes();

    // The body is read and stored by now: the change's first statement is held, and the licence
    // ended, between the check before the body and the one in the change.
    const held = holds.hold(isRoleCheck);
    const uploading = uploadBytes(owner, bytes);
    await reachedBefore(held, uploading, 'the upload');
    try {
      await moveLicences(org, 'end');
    } finally {
      held.release();
    }

    expect((await expectError(await uploading, 'licence_required')).message).toBe(SAYS.locked);
    // One row, from the change: the check before the body let it through.
    expect(await refusals(owner, 'media.upload')).toEqual([
      {
        result: 'denied',
        objectType: 'media',
        objectId: null,
        detail: { reason: 'licence_required', bytes: bytes.length },
      },
    ]);
    expect(await rowsOf(org)).toEqual({ media: 0, publications: 0 });
    // The received bytes were discarded once the refusal had committed: no orphan.
    expect(await inbox()).toEqual(kept);
  });

  it('refuses an upload whose licence ends by the API clock while its body streams, in the change that would write its row, and keeps no bytes', async () => {
    const org = await createOrg('Licence upload, clock passes the end', { tryOut: true });
    await addLicence(org, '-1 day', '1 hour');
    const owner = await signIn(t, org);
    const kept = await inbox();
    const bytes = await pngBytes();

    // The check before the body lets it through. The change's first statement is held while the
    // API's clock passes the licence's end, and the licence row is left as it is: only the
    // change's own check, by the API's clock, can refuse it.
    const held = holds.hold(isRoleCheck);
    const uploading = uploadBytes(owner, bytes);
    await reachedBefore(held, uploading, 'the upload');
    t.advanceClock(TWO_HOURS);
    try {
      held.release();
      expect((await expectError(await uploading, 'licence_required')).message).toBe(SAYS.locked);
    } finally {
      t.advanceClock(-TWO_HOURS);
    }

    expect(await refusals(owner, 'media.upload')).toEqual([
      {
        result: 'denied',
        objectType: 'media',
        objectId: null,
        detail: { reason: 'licence_required', bytes: bytes.length },
      },
    ]);
    expect(await rowsOf(org)).toEqual({ media: 0, publications: 0 });
    expect(await inbox()).toEqual(kept);
  });

  it("refuses with the trial's sentence an upload whose trial ends by the API clock while its body streams", async () => {
    const org = await createOrg('Licence upload, trial passes its end', { tryOut: true });
    await addLicence(org, '-1 day', '1 hour', 'trial');
    const owner = await signIn(t, org);
    const held = holds.hold(isRoleCheck);
    const uploading = uploadBytes(owner, await pngBytes());
    await reachedBefore(held, uploading, 'the upload');
    t.advanceClock(TWO_HOURS);
    try {
      held.release();
      // docs/licence-trials-design.md section 3.7, written out.
      expect((await expectError(await uploading, 'licence_required')).message).toBe(
        "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence.",
      );
    } finally {
      t.advanceClock(-TWO_HOURS);
    }
    expect(await rowsOf(org)).toEqual({ media: 0, publications: 0 });
  });
});

describe('the licence at publish and push (licence spec 6.3)', () => {
  it.each(['tryout', 'locked'] as const)(
    '[B26.3] rejects every screen with content that a %s organisation publishes or pushes to with licence_required alone, audits each attempt, and publishes nothing',
    async (state) => {
      let playlistId = '';
      let emptyPlaylistId = '';
      let scheduleId = '';
      let layoutId = '';
      const screens: Record<'published' | 'scheduled' | 'split' | 'blank' | 'blocked', string> = {
        published: '',
        scheduled: '',
        split: '',
        blank: '',
        blocked: '',
      };
      let published = '';
      const { org, owner } = await organisation(
        `Licence publish, ${state}`,
        state,
        async (licensed, o) => {
          const image = await readyImage(t, o);
          playlistId = await createPlaylist(o, 'Licence content', [imageItem(image.id)]);
          emptyPlaylistId = await createPlaylist(o, 'Licence nothing');
          for (const name of Object.keys(screens) as (keyof typeof screens)[]) {
            screens[name] = (await createDisplay(o, licensed, `Licence ${name}`)).id;
          }
          // Published while active, so up to date; then a schedule, a layout, nothing, and a
          // playlist the content rules block (it is empty).
          const first = await publish(o, playlistId, screens.published);
          expect(first.status).toBe(201);
          published = ((await first.json()) as { publicationId: string }).publicationId;
          scheduleId = (await createSchedule(o, 'Licence week', playlistId)).id;
          await assignSchedule(o, screens.scheduled, scheduleId);
          layoutId = (await createLayout(o, 'Licence split', layoutZones(playlistId, playlistId)))
            .id;
          await assignLayout(o, screens.split, layoutId);
          await assignPlaylist(o, screens.blocked, emptyPlaylistId);
        },
      );

      // Publish: the screen and the playlist are found, then the licence rejects it.
      const refused = await expectError(
        await publish(owner, playlistId, screens.blank),
        'publication_rejected',
      );
      expect(refused.message).toBe(SAYS[state]);
      expect(refused.details).toEqual([licenceIssue(state, 'playlist')]);
      // The licence is judged before the content: a playlist the content rules block (it is
      // empty) is rejected for the licence alone.
      const refusedEmpty = await expectError(
        await publish(owner, emptyPlaylistId, screens.blank),
        'publication_rejected',
      );
      expect(refusedEmpty.message).toBe(SAYS[state]);
      expect(refusedEmpty.details).toEqual([licenceIssue(state, 'playlist')]);

      // Push: every screen with content is rejected with the licence's issue alone, whether it
      // is up to date, never pushed or blocked by its content; a screen with nothing is skipped.
      const order = ['published', 'scheduled', 'split', 'blank', 'blocked'] as const;
      const pushed = await push(
        owner,
        order.map((name) => screens[name]),
      );
      expect(pushed.status).toBe(200);
      const rejected = (path: 'playlist' | 'schedule' | 'layout') => ({
        outcome: 'rejected',
        publicationId: null,
        issues: [licenceIssue(state, path)],
      });
      expect(await pushed.json()).toEqual({
        results: [
          { displayId: screens.published, ...rejected('playlist') },
          { displayId: screens.scheduled, ...rejected('schedule') },
          { displayId: screens.split, ...rejected('layout') },
          { displayId: screens.blank, outcome: 'skipped', publicationId: null, issues: [] },
          { displayId: screens.blocked, ...rejected('playlist') },
        ],
      });

      // Each attempt has its rejected publication.create row, as any rejection does.
      const reasons = ['licence_required'];
      const rows = await refusals(owner, 'publication.create');
      const expected = [
        {
          objectType: 'playlist',
          objectId: playlistId,
          detail: { displayId: screens.blank, reasons, via: 'publish' },
        },
        {
          objectType: 'playlist',
          objectId: emptyPlaylistId,
          detail: { displayId: screens.blank, reasons, via: 'publish' },
        },
        {
          objectType: 'playlist',
          objectId: playlistId,
          detail: { displayId: screens.published, reasons, via: 'push' },
        },
        {
          objectType: 'schedule',
          objectId: scheduleId,
          detail: { displayId: screens.scheduled, reasons, via: 'push' },
        },
        {
          objectType: 'layout',
          objectId: layoutId,
          detail: { displayId: screens.split, reasons, via: 'push' },
        },
        {
          objectType: 'playlist',
          objectId: emptyPlaylistId,
          detail: { displayId: screens.blocked, reasons, via: 'push' },
        },
      ].map((row) => ({ result: 'failure', ...row }));
      expect(rows).toHaveLength(expected.length);
      expect(rows).toEqual(expect.arrayContaining(expected));

      // Nothing was published: the one publication made while active is still the only one,
      // and still the published screen's.
      expect((await rowsOf(org)).publications).toBe(1);
      expect(await desiredPublicationId(owner, screens.published)).toBe(published);
      for (const name of ['scheduled', 'split', 'blank', 'blocked'] as const) {
        expect(await desiredPublicationId(owner, screens[name]), name).toBeNull();
      }
    },
  );

  it('gives the licence as the reason also where the push names something else than the screen has', async () => {
    let displayId = '';
    let other = '';
    const { owner } = await organisation('Licence named', 'locked', async (licensed, o) => {
      const image = await readyImage(t, o);
      displayId = (await createDisplay(o, licensed, 'Licence named')).id;
      other = await createPlaylist(o, 'Licence other', [imageItem(image.id)]);
      const has = await createPlaylist(o, 'Licence named', [imageItem(image.id)]);
      await assignPlaylist(o, displayId, has);
    });
    const contents = [{ displayId, kind: 'playlist', id: other }] as const;
    const pushed = await push(owner, [displayId], undefined, contents);
    const issues = [licenceIssue('locked', 'playlist')];
    expect(await pushed.json()).toEqual({
      results: [{ displayId, outcome: 'rejected', publicationId: null, issues }],
    });
  });

  it('answers a repeat of a publish and a push made while active exactly as before once the organisation is locked, and creates nothing', async () => {
    const org = await createOrg('Licence replay');
    const owner = await signIn(t, org);
    const image = await readyImage(t, owner);
    const playlistId = await createPlaylist(owner, 'Licence replay', [imageItem(image.id)]);
    const published = (await createDisplay(owner, org, 'Licence replay, published')).id;
    const pushedTo = (await createDisplay(owner, org, 'Licence replay, pushed')).id;
    await assignPlaylist(owner, pushedTo, playlistId);
    const publishKey = randomUUID();
    const pushKey = randomUUID();
    const first = await publish(owner, playlistId, published, publishKey);
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as Record<string, unknown>;
    const firstPush = await push(owner, [pushedTo], pushKey);
    expect(firstPush.status).toBe(200);
    const firstPushBody = (await firstPush.json()) as {
      results: { outcome: string; publicationId: string }[];
    };
    expect(firstPushBody.results[0]?.outcome).toBe('published');
    await moveLicences(org, 'end');
    const audited = (await auditEvents(owner)).length;

    const again = await publish(owner, playlistId, published, publishKey);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ ...firstBody, replayed: true });
    const pushedAgain = await push(owner, [pushedTo], pushKey);
    expect(pushedAgain.status).toBe(200);
    expect(await pushedAgain.json()).toEqual(firstPushBody);

    // Nothing new: no publication and no audit row (an idempotent replay writes none).
    expect((await rowsOf(org)).publications).toBe(2);
    expect((await auditEvents(owner)).length).toBe(audited);
    // A new key is refused: the organisation is locked indeed.
    await expectError(await publish(owner, playlistId, published), 'publication_rejected');
  });

  it('decides a repeat of a licence rejection again, as any rejection: it stored nothing under its key, so once the licence is renewed the same key publishes', async () => {
    let playlistId = '';
    let displayId = '';
    const { org, owner } = await organisation('Licence renewed', 'locked', async (o, op) => {
      const image = await readyImage(t, op);
      playlistId = await createPlaylist(op, 'Licence renewed', [imageItem(image.id)]);
      displayId = (await createDisplay(op, o, 'Licence renewed')).id;
      await assignPlaylist(op, displayId, playlistId);
    });
    const publishKey = randomUUID();
    const pushKey = randomUUID();
    await expectError(
      await publish(owner, playlistId, displayId, publishKey),
      'publication_rejected',
    );
    const refusedPush = (await (await push(owner, [displayId], pushKey)).json()) as {
      results: { outcome: string }[];
    };
    expect(refusedPush.results[0]?.outcome).toBe('rejected');

    await addLicence(org, '-1 hour', '30 days');
    const renewed = await publish(owner, playlistId, displayId, publishKey);
    expect(renewed.status).toBe(201);
    expect(((await renewed.json()) as { replayed: boolean }).replayed).toBe(false);
    const pushed = (await (await push(owner, [displayId], pushKey)).json()) as {
      results: { outcome: string }[];
    };
    // The publish above made the screen up to date.
    expect(pushed.results[0]?.outcome).toBe('unchanged');
    expect(await refusals(owner, 'publication.create')).toHaveLength(2);
  });

  it('judges by the API clock: a licence that ends while the organisation works refuses its upload, publish and push from then on', async () => {
    const org = await createOrg('Licence content, ending', { tryOut: true });
    await addLicence(org, '-1 day', '1 hour');
    const owner = await signIn(t, org);
    const image = await readyImage(t, owner);
    const playlistId = await createPlaylist(owner, 'Licence ending', [imageItem(image.id)]);
    const displayId = (await createDisplay(owner, org, 'Licence ending')).id;
    expect((await publish(owner, playlistId, displayId)).status).toBe(201);

    t.advanceClock(TWO_HOURS);
    try {
      const uploaded = await uploadBytes(owner, await pngBytes());
      // Refused before its body was read (the connection closed, and a row with no bytes): the
      // check before the body judges by the API's clock too, not only the one in the change.
      expect(uploaded.headers.get('connection')).toBe('close');
      const upload = await expectError(uploaded, 'licence_required');
      expect(upload.message).toBe(SAYS.locked);
      expect(await refusals(owner, 'media.upload')).toEqual([
        {
          result: 'denied',
          objectType: 'media',
          objectId: null,
          detail: { reason: 'licence_required' },
        },
      ]);
      const refused = await expectError(
        await publish(owner, playlistId, displayId),
        'publication_rejected',
      );
      expect(refused.details).toEqual([licenceIssue('locked', 'playlist')]);
      expect(await (await push(owner, [displayId])).json()).toEqual({
        results: [
          {
            displayId,
            outcome: 'rejected',
            publicationId: null,
            issues: [licenceIssue('locked', 'playlist')],
          },
        ],
      });
    } finally {
      t.advanceClock(-TWO_HOURS);
    }
    // readyImage throws unless the upload answers 201.
    await readyImage(t, owner);
    expect((await publish(owner, playlistId, displayId)).status).toBe(201);
  });
});

describe('another organisation’s id in a try-out organisation (AGENTS.md section 2)', () => {
  it('answers a publish or a push naming another organisation’s screen or playlist exactly as one naming an id never issued, and records nothing', async () => {
    const orgA = await createOrg('Licence isolation, A');
    const alice = await signIn(t, orgA);
    interface Ids {
      readonly displayId: string;
      readonly playlistId: string;
    }
    const theirs: Ids = {
      displayId: (await createDisplay(alice, orgA, 'Licence isolation, A')).id,
      playlistId: await createPlaylist(alice, 'Licence isolation, A'),
    };
    let ours: Ids = { displayId: '', playlistId: '' };
    const { owner: bob } = await organisation('Licence isolation, B', 'tryout', async (o, op) => {
      ours = {
        displayId: (await createDisplay(op, o, 'Licence isolation, B')).id,
        playlistId: await createPlaylist(op, 'Licence isolation, B'),
      };
    });
    const audited = (await auditEvents(bob)).length;
    const never: Ids = { displayId: randomUUID(), playlistId: randomUUID() };

    for (const [what, send] of [
      ['push of the screen', (x: Ids) => push(bob, [x.displayId])],
      ['push with an own screen', (x: Ids) => push(bob, [ours.displayId, x.displayId])],
      ['publish of the playlist', (x: Ids) => publish(bob, x.playlistId, ours.displayId)],
      ['publish to the screen', (x: Ids) => publish(bob, ours.playlistId, x.displayId)],
    ] as const) {
      const real = await answerOf(await send(theirs));
      expect(real, what).toEqual(await answerOf(await send(never)));
      expect((real as { status: number }).status, what).toBe(404);
    }
    // A 404 writes no row (D3), so nothing names the other organisation's ids.
    expect((await auditEvents(bob)).length).toBe(audited);
  });
});
