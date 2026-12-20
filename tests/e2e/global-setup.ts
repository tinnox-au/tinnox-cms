import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareE2eDatabase } from './support/database.ts';
import {
  assertLoopbackStack,
  evidenceDir,
  fixturesDir,
  repoRoot,
  requireInfrastructure,
  startApi,
  stopApi,
} from './support/stack.ts';
import {
  FIRST_ORG_ID,
  setFeatureWithStaffTool,
  setWebPagesWithStaffTool,
  startWebFixtures,
  stopWebFixtures,
} from './support/web-fixtures.ts';

/**
 * Checks that every host and URL of the run is on this machine, then the containers; rebuilds
 * the E2E database, switches web pages on for the first organisation with the staff tool, makes
 * the sample media if needed, starts the web page fixtures over https and starts the API process.
 */
export default async function globalSetup(): Promise<void> {
  if (!existsSync(join(repoRoot, '.env'))) {
    throw new Error('.env is missing; run "npm run setup" first');
  }
  process.loadEnvFile(join(repoRoot, '.env'));
  // Before any process starts or any connection is made (EAX-09).
  await assertLoopbackStack();
  requireInfrastructure();
  // Stop an API left behind by an interrupted run before its database is rebuilt.
  await stopApi();
  await prepareE2eDatabase();
  // Web pages (CMS-18; docs/portal-v2/stage-c-web-pages.md section 7, "always on in test"): the
  // first organisation is switched on by the staff tool itself, as TINNOX staff do, so the tool
  // runs in every end-to-end run and its `org.feature_set` audit row exists. The second stays off.
  const switched = setWebPagesWithStaffTool(FIRST_ORG_ID, 'on', 'e2e-global-setup');
  if (!switched.includes('Web pages switched on for organisation')) {
    throw new Error(`the staff tool did not switch web pages on: ${switched}`);
  }
  // Wayfinding maps (CMS-116, W16): the first organisation is switched on the same way, so its
  // members see Apps › Wayfinding (26-wayfinding-portal.spec.ts, and the accessibility scans).
  const maps = setFeatureWithStaffTool('wayfinding', FIRST_ORG_ID, 'on', 'e2e-global-setup');
  if (!maps.includes('Wayfinding switched on for organisation')) {
    throw new Error(`the staff tool did not switch wayfinding on: ${maps}`);
  }
  if (
    !existsSync(join(fixturesDir, 'h264.mp4')) ||
    !existsSync(join(fixturesDir, 'landscape.jpg'))
  ) {
    execFileSync(
      process.execPath,
      [join(repoRoot, 'apps', 'api', 'test-fixtures', 'generate.mjs')],
      {
        stdio: 'inherit',
      },
    );
  }
  mkdirSync(evidenceDir, { recursive: true });
  await startWebFixtures();
  try {
    await startApi();
  } catch (error) {
    // A failed set-up may not reach global teardown: stop the fixture server here (it is safe twice).
    await stopWebFixtures();
    throw error;
  }
}
