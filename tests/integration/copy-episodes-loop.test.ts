/**
 * The API's own runs of the copy_episodes job (apps/api/src/main.ts;
 * docs/licence-copied-players-design.md section 6.4). The real process, with no mail server: the
 * loops of the alerts and of the notices send nothing then, and this one must record all the same.
 * The job itself is held by apps/api/test/copy-episodes.integration.test.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiEnvironment,
  createDisplay,
  createOrg,
  developmentEnv,
  freePort,
  openCopyEpisode,
  pairPlayer,
  runApiUntil,
  signIn,
  startTestApp,
  type TestApp,
} from './support.ts';

describe('the copy_episodes loop of the API', () => {
  let t: TestApp;
  let folder: string;
  beforeAll(async () => {
    t = await startTestApp();
    folder = await mkdtemp(join(tmpdir(), 'tinnox-copies-main-'));
  });
  afterAll(async () => {
    await t.close();
    await rm(folder, { recursive: true, force: true });
  });

  it('[B26.9] records an episode in an API process that has no mail server', async () => {
    const org = await createOrg('Copy episodes loop');
    const owner = await signIn(t, org);
    const display = await createDisplay(owner, org, 'Copied, no mail server');
    const player = await pairPlayer(t, owner, display.id);
    await openCopyEpisode(t, org, display.id, player.registrationId, t.ctx.now());
    const databaseUrl = process.env['TEST_DATABASE_URL'] ?? '';
    expect(databaseUrl).not.toBe('');
    const result = await runApiUntil(
      [`"displayId":"${display.id}"`, 'copies of one player were seen'],
      {
        ...apiEnvironment(developmentEnv()),
        NODE_ENV: 'development',
        LOG_LEVEL: 'info',
        DATABASE_URL: databaseUrl,
        API_PORT: String(await freePort()),
        MEDIA_ROOT: join(folder, 'media'),
        MEDIA_JOBS_DIR: join(folder, 'jobs'),
        SMTP_HOST: '',
      },
    );
    expect(result.code).toBe(0);
    const { rows } = await withOrg(
      t.testSql('reads the audit rows of the screen'),
      org.orgId,
      (tx) =>
        tx.query(
          `SELECT detail FROM audit_event
           WHERE action = 'org.licence_copies_seen' AND object_id = $1`,
          [display.id],
        ),
    );
    expect(rows).toEqual([{ detail: { staff: 0 } }]);
  }, 60_000);
});
