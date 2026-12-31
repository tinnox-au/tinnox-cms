/**
 * The start of a deletion beside what a customer may be doing at that moment: an upload, the check
 * of an uploaded file, a pairing and a sign-in (docs/customer-deletion-design.md sections 4 and
 * 13). Each side is held at a statement of its own, so both orders really happen. Afterwards no
 * row, no file and no live player is left.
 */
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { waitForLockWaiters } from '@tinnox/db/testing';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DELETED } from '../../scripts/lib/org-delete-tables.ts';
import {
  administrator,
  caseOf,
  countsOf,
  deletionRows,
  endLicences,
  filesCommand,
  HOST,
  orgDelete,
  person,
  snapshot,
  startNow,
} from './org-delete.test-support.ts';
import {
  actAsWorker,
  createDisplay,
  createOrg,
  faultHarness,
  migratorUrl,
  newPairing,
  pairPlayer,
  pngBytes,
  pollPairing,
  signIn,
  startTestApp,
  uploadBytes,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const faults = faultHarness();
let t: TestApp;
let pool: MigratorPool;
let admin: pg.Client;

beforeAll(async () => {
  t = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await admin.end();
  await pool.end();
  await t.close();
});

interface Customer extends TestOrg {
  readonly name: string;
  readonly owner: Operator;
}

async function customer(name: string): Promise<Customer> {
  const org = await createOrg(name);
  return { ...org, name, owner: await signIn(t, org) };
}

const verdict = (jobId: string) =>
  ({
    schemaVersion: 1,
    jobId,
    outcome: 'accepted',
    kind: 'image',
    mimeType: 'image/png',
    width: 32,
    height: 16,
    durationMs: null,
    codec: null,
  }) as const;

/** Runs the deletion to its end with the real file command, and looks for anything left. */
async function finishes(org: Customer): Promise<void> {
  const line = async (): Promise<string> => {
    const { output } = await filesCommand(t, org);
    // The tool compares the host with that of its own connection: here a stand-in.
    return output.replace(/host=\S+/, `host=${HOST}`);
  };
  await orgDelete(pool, person(org), 'run', ...caseOf(org), '--files-result', await line());
  const { rows } = await admin.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM membership WHERE org_id = $1',
    [org.orgId],
  );
  await orgDelete(
    pool,
    person(org),
    'run',
    ...caseOf(org),
    '--accounts-handled',
    String(rows[0]?.n),
  );
  const done = await orgDelete(
    pool,
    person(org),
    'run',
    ...caseOf(org),
    '--files-result',
    await line(),
  );
  expect(done[0]).toMatch(/^DATABASE DONE/);
  const counts = countsOf(await snapshot(admin, org.orgId));
  expect(DELETED.filter((table) => (counts[table] ?? 0) > 0)).toEqual([]);
  expect(await readdir(join(t.mediaRoot, 'objects'))).not.toContain(org.orgId);
  for (const folder of [
    join(t.mediaRoot, '.tmp'),
    join(t.jobsDir, 'inbox'),
    join(t.jobsDir, 'outbox'),
  ]) {
    expect(await readdir(folder)).toEqual([]);
  }
}

describe('an upload beside the start', () => {
  it('that commits first is seen: the start is refused and nothing of it stays', async () => {
    const org = await customer('Upload first');
    // The upload has read its member and an active licence, and has written nothing yet.
    const hold = faults.hold((text) => text.includes('INSERT INTO media AS m'));
    const uploading = uploadBytes(org.owner, await pngBytes());
    const holder = await hold.reached;
    await endLicences(admin, org);
    const starting = startNow(pool, org).then(
      () => 'started',
      (error: unknown) => (error as Error).message,
    );
    // It waits for the member row of the upload.
    await waitForLockWaiters(admin, holder, 1, 'the start behind the upload', {
      waiter: starting,
    });
    hold.release();
    const upload = await uploading;
    expect(upload.status).toBe(201);
    expect(await starting).toBe('1 media item is still being checked: wait until it is done');
    expect(await deletionRows(admin, org.orgId)).toEqual([]);

    // The pipeline finishes it as for any customer; then the start and the whole deletion pass.
    const { media } = (await upload.json()) as { media: { id: string } };
    await actAsWorker(t, verdict(media.id));
    await t.ctx.media.tick();
    expect(await readdir(join(t.mediaRoot, 'objects', org.orgId))).not.toEqual([]);
    await startNow(pool, org);
    await finishes(org);
  });

  it('that comes second is refused and leaves no row and no file', async () => {
    const org = await customer('Upload second');
    // The whole body is received before the transaction begins: held there until the start is done.
    const hold = faults.hold((text) => /FROM membership/.test(text) && text.includes('FOR SHARE'));
    const uploading = uploadBytes(org.owner, await pngBytes());
    await hold.reached;
    await endLicences(admin, org);
    await startNow(pool, org);
    hold.release();
    expect((await uploading).status).toBe(401);
    const { rows } = await admin.query('SELECT 1 FROM media WHERE org_id = $1', [org.orgId]);
    expect(rows).toEqual([]);
    await finishes(org);
  });
});

describe('a file check beside the start', () => {
  it('blocks the start until it is committed, and its file goes with the folder', async () => {
    const org = await customer('Check');
    const upload = await uploadBytes(org.owner, await pngBytes());
    const { media } = (await upload.json()) as { media: { id: string } };
    await endLicences(admin, org);
    await actAsWorker(t, verdict(media.id));
    // The file already lies in the customer's folder; its row still says "processing".
    const hold = faults.hold((text) => /UPDATE media\s+SET status = 'ready'/.test(text));
    const checking = t.ctx.media.tick();
    await hold.reached;
    expect(await readdir(join(t.mediaRoot, 'objects', org.orgId))).not.toEqual([]);
    await expect(startNow(pool, org)).rejects.toThrow(/still being checked/);
    hold.release();
    await checking;
    await startNow(pool, org);
    await finishes(org);
  });
});

describe('a pairing beside the start', () => {
  it('that completes first is revoked by the start', async () => {
    const org = await customer('Pairing first');
    const display = await createDisplay(org.owner, org);
    const pairing = await newPairing(t);
    await org.owner.fetch(`/api/displays/${display.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    await endLicences(admin, org);
    let completed = false;
    const hold = faults.hold((text) => {
      if (text.includes('sec.pairing_complete')) completed = true;
      return completed && text === 'COMMIT';
    });
    const polling = pollPairing(t, pairing);
    const holder = await hold.reached;
    const starting = startNow(pool, org);
    await waitForLockWaiters(admin, holder, 1, 'the start behind the pairing', {
      waiter: starting,
    });
    hold.release();
    const { deviceToken } = (await (await polling).json()) as { deviceToken: string };
    expect(deviceToken).toEqual(expect.any(String));
    await starting;
    const answer = await fetch(`${t.url}/player/manifest`, {
      headers: { authorization: `Bearer ${deviceToken}` },
    });
    expect(answer.status).toBe(401);
    await finishes(org);
  });

  it('that was claimed before never completes after the start', async () => {
    const org = await customer('Pairing second');
    const display = await createDisplay(org.owner, org);
    const pairing = await newPairing(t);
    await org.owner.fetch(`/api/displays/${display.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    await endLicences(admin, org);
    await startNow(pool, org);
    const answer = (await (await pollPairing(t, pairing)).json()) as { deviceToken?: string };
    expect(answer.deviceToken).toBeUndefined();
    const { rows } = await admin.query('SELECT 1 FROM player_registration WHERE org_id = $1', [
      org.orgId,
    ]);
    expect(rows).toEqual([]);
    await finishes(org);
  });

  it('a paired player and a claim that is on its way are both shut out', async () => {
    const org = await customer('Claim second');
    const paired = await createDisplay(org.owner, org, 'Paired');
    const player = await pairPlayer(t, org.owner, paired.id);
    const display = await createDisplay(org.owner, org, 'To claim');
    const pairing = await newPairing(t);
    const hold = faults.hold((text) => /FROM membership/.test(text) && text.includes('FOR SHARE'));
    const claiming = org.owner.fetch(`/api/displays/${display.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    await hold.reached;
    await endLicences(admin, org);
    await startNow(pool, org);
    hold.release();
    expect((await claiming).status).toBe(401);
    const answer = await fetch(`${t.url}/player/manifest`, { headers: player.headers });
    expect(answer.status).toBe(401);
    await finishes(org);
  });
});

describe('a sign-in beside the start', () => {
  it('leaves no session, whichever came first', async () => {
    const org = await customer('Sign-in');
    await endLicences(admin, org);
    await startNow(pool, org);
    await expect(signIn(t, org)).rejects.toThrow(/could not sign in/);
    expect((await org.owner.fetch('/api/displays')).status).toBe(401);
    await finishes(org);
  });
});
