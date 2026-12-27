/**
 * ENT-01's story (docs/acceptance-tests.md) for a person at a real screen: seven stops, each
 * announced here and ended by pressing Enter. The screen is any browser that opens the player's
 * address on this machine, http://localhost:5174: the bench Pi's through a tunnel, or a Chrome
 * window for a rehearsal. The person watches; this script moves the API's clock and does what the
 * licence, the staff tool and the portal do. It asserts only what it needs to go on: what the
 * player draws is asserted by tests/e2e/30-licence-hold.spec.ts, whose header explains the clock.
 *
 *   node --import tsx tests/bench/licence-hold.ts
 *
 * Not in the browser suite, and no Playwright config, because it needs a person: no workflow runs
 * it. It needs what that suite needs (tests/README.md), has its ports and its database, and
 * rebuilds that database, so neither may run beside the other. Left out here, and covered there:
 * the refused changes of step 2, the refused messages of step 5, one holding screen for another.
 *
 * Ctrl+C ends the run at the next question and cleans up. After a run that was killed, stop what
 * still listens on ports 5173, 5174 and 5177; the next run stops an API left on 4000 itself.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { chromium, type Browser } from '@playwright/test';
import globalSetup from '../e2e/global-setup.ts';
import globalTeardown from '../e2e/global-teardown.ts';
import { operatorSession, type OperatorSession } from '../e2e/support/contexts.ts';
import { clearMessage, sendMessage } from '../e2e/support/emergency.ts';
import { setOnlyLicence } from '../e2e/support/licence.ts';
import {
  ENDED_DAY,
  grantSeedLicence,
  HOLD,
  LAST_DAY,
  on,
  onlyMail,
  restartApiAt,
  setConfirmedContact,
  WORKING_HOURS,
} from '../e2e/support/licence-hold.ts';
import type { StatusView } from '../e2e/support/operator.ts';
import {
  MAILPIT_URL,
  PLAYER_URL,
  repoRoot,
  runDir,
  stopApi,
  waitFor,
} from '../e2e/support/stack.ts';
import { SECOND_ORG_ID } from '../e2e/support/web-fixtures.ts';
import playwrightConfig from '../playwright.config.ts';

const runId = randomUUID().slice(0, 8);
const CONTACT = `licence.contact.${runId}@example.com`;
const STAFF_ADDRESS = `licence.staff.${runId}@example.com`;
const byStaff = (ref: string): string[] => [
  '--request-ref',
  `bench-${ref}-${runId}`,
  '--executed-by',
  'bench-runner',
];

/** The test video and the previews' output, beside the browser suite's own run files. */
const benchDir = join(runDir, 'bench');

const input = createInterface({ input: process.stdin, output: process.stdout });
const inputEnded = new AbortController();
input.on('close', () => {
  inputEnded.abort();
});
const stop = (): void => {
  console.log('\nStopping: at the next question, within about 3 minutes, and then cleaning up.');
  input.close();
};
input.on('SIGINT', stop);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
/** Asks and waits for a line; throws once the input has ended or the run was told to stop. */
const ask = (question: string): Promise<string> =>
  input.question(`\n>>> ${question} `, { signal: inputEnded.signal });

let offsetMs = 0;
const simulatedNow = (): number => Date.now() + offsetMs;
function say(text: string): void {
  const clock = (at: number): string =>
    new Date(at).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', hourCycle: 'h23' });
  console.log(`[real ${clock(Date.now())} | simulated ${clock(simulatedNow())}] ${text}`);
}
const moveClockTo = async (instant: number | null): Promise<void> => {
  offsetMs = await restartApiAt(instant, STAFF_ADDRESS);
};

/**
 * The portal, the player and the map page as the browser suite serves them. They get no more of
 * this process's environment than they need: support/database.ts loaded the root .env into it.
 */
const previews: ChildProcess[] = [];
async function startPreviews(): Promise<void> {
  const servers = [playwrightConfig.webServer ?? []].flat();
  mkdirSync(benchDir, { recursive: true });
  const log = openSync(join(benchDir, 'previews.log'), 'w');
  for (const { command, env, url = '' } of servers) {
    if (await answers(url)) throw new Error(`something already answers at ${url}; stop it first`);
    previews.push(
      spawn(command, {
        shell: true,
        cwd: repoRoot,
        detached: true,
        stdio: ['ignore', log, log],
        env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', ...env },
      }),
    );
  }
  for (const { url = '' } of servers) await waitFor(url, () => answers(url), 180_000);
}

async function answers(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
}

/** A 10 second 1080p test pattern, made in the same ffmpeg image as the fixtures. */
function testVideo(): Buffer {
  const file = join(benchDir, 'pattern-1080p.mp4');
  if (!existsSync(file)) {
    const dockerfile = join(repoRoot, 'apps', 'api', 'test-fixtures', 'Dockerfile');
    const image = execFileSync('docker', ['build', '--quiet', '-'], {
      input: readFileSync(dockerfile),
      encoding: 'utf8',
    }).trim();
    // prettier-ignore
    execFileSync('docker', [
      'run', '--rm', '--network', 'none', '--user', `${String(process.getuid?.())}:${String(process.getgid?.())}`,
      '-v', `${benchDir}:/out`, image, '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=10',
      '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-b:v', '8M', '-movflags', '+faststart', '/out/unfinished.mp4',
    ]);
    renameSync(join(benchDir, 'unfinished.mp4'), file);
  }
  return readFileSync(file);
}

async function story(browser: Browser, owner: OperatorSession): Promise<void> {
  say('Setting up: the test video, the screen and the licence contact.');
  const video = await owner.api.uploadReady(`Bench hold ${runId}.mp4`, 'video/mp4', testVideo());
  /** How often a screen has asked the API for the test video's file in this run. */
  const videoRequests = (): number =>
    readFileSync(join(runDir, 'api.log'), 'utf8').split(`"path":"/player/media/${video.id}"`)
      .length - 1;
  const canvas = { width: 1920, height: 1080 };
  const { id: displayId } = await owner.api.createDisplay({ name: `Bench hold ${runId}`, canvas });
  const hours = await owner.api.patch(`/api/displays/${displayId}`, {
    workingHours: WORKING_HOURS,
    expectedWorkingHours: null,
  });
  if (hours.status() !== 200) throw new Error(`working hours: ${await hours.text()}`);
  const { id: playlistId } = await owner.api.createPlaylist(`Bench hold ${runId}`);
  await owner.api.savePlaylist(playlistId, `Bench hold ${runId}`, [
    { mediaId: video.id, durationMs: null, fit: 'contain' },
  ]);
  await setConfirmedContact(browser, CONTACT, STAFF_ADDRESS, [
    ...['--confirmed-with', `bench-${runId}`],
    ...byStaff('contact'),
  ]);

  const reports = (what: string, accept: (view: StatusView) => boolean): Promise<StatusView> =>
    owner.api.waitForStatus(displayId, what, accept, 180_000);
  /** Two new reports answered since the clock moved: only then does the player go by the new time. */
  const screenHasClock = async (): Promise<void> => {
    say('The clock is moved. Waiting for two reports from the screen, up to 3 minutes.');
    const { lastHeartbeatAt: before } = await owner.api.status(displayId);
    const seen = new Set<string>();
    await reports('two reports from the screen since the clock moved', ({ lastHeartbeatAt }) => {
      if (lastHeartbeatAt !== null && lastHeartbeatAt !== before) seen.add(lastHeartbeatAt);
      return seen.size >= 2;
    });
  };

  await stopApi();
  await setOnlyLicence(SECOND_ORG_ID, new Date(on(ENDED_DAY - 365, 0)), new Date(on(ENDED_DAY, 0)));
  await moveClockTo(on(LAST_DAY, 12));

  say(`STOP 1. Open ${PLAYER_URL} on the screen. It shows a pairing code.`);
  for (;;) {
    const code = (await ask('Type the pairing code:')).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const claimed = await owner.api.claim(displayId, code);
    if (claimed.status() === 200) break;
    say(`The server did not take that code (Ctrl+C ends the run): ${await claimed.text()}`);
  }
  await screenHasClock();
  const { publicationId } = await owner.api.publish(playlistId, displayId);
  await reports(
    'the screen to play the test video',
    (v) => v.active?.publicationId === publicationId,
  );
  say('The screen reports that it plays the test video.');
  await ask('Does it play smoothly? Enter for stop 2:');

  await moveClockTo(on(ENDED_DAY, 9));
  const mail = await onlyMail(CONTACT, 'Your TINNOX CMS licence has ended');
  say(
    `STOP 2. The e-mail that the licence has ended is in Mailpit (${MAILPIT_URL}). Nothing changes on the screen.\n\n${mail}`,
  );
  await ask('Have the camera ready for stops 3 and 4, which follow on their own. Enter to start:');

  // Moved again if the screen took so long to report that no minute is left before the hold.
  for (let tries = 1; tries === 1 || simulatedNow() > HOLD - 60_000; tries += 1) {
    if (tries > 3) throw new Error('the screen reports too slowly to be ready before 05:00');
    await moveClockTo(HOLD - 180_000);
    await screenHasClock();
  }
  say(
    'STOP 3. Start filming now. Until 05:00, one to three minutes away, nothing changes: the video still plays.',
  );
  await waitFor('05:00', () => Promise.resolve(simulatedNow() >= HOLD), 180_000, 50);
  say('STOP 4. It is 05:00. "Screen paused" comes within about 20 seconds, after the video ends.');
  // A held screen that shows the holding screen reports no publication as its active one.
  await reports(
    'the screen to show the holding screen',
    (v) => v.summary === 'held' && v.active === null,
  );
  const requestsBefore = videoRequests();
  await ask('Seen, with no flash between? Enter for stop 5:');

  await moveClockTo(on(-1, 15));
  await screenHasClock();
  say('STOP 5. It is 15:00, outside the working hours: fully black within about a minute.');
  await ask('Black? Enter for stop 6:');

  await moveClockTo(null);
  await screenHasClock();
  say('STOP 6. Real time, inside the hours: "Screen paused" comes back within about a minute.');
  await ask('Back? Enter to send the emergency message:');
  const sent = await sendMessage(owner.api, {
    heading: 'Leave the building',
    durationMinutes: 60,
    target: { scope: 'all' },
  });
  say(
    'The 60 minute emergency message is sent. Within about 20 seconds it covers the holding screen.',
  );
  await ask('Seen? Enter to clear it:');
  await clearMessage(owner.api, sent.id);
  await ask(
    'Is "Screen paused" back, within about 20 seconds? Start filming, then Enter for stop 7:',
  );

  const grantedAt = Date.now();
  grantSeedLicence(byStaff('renewal'));
  say('STOP 7. The licence is granted. The video is back within about 20 seconds.');
  await reports(
    'the screen to play its own video',
    (v) => v.active?.publicationId === publicationId,
  );
  const seconds = Math.round((Date.now() - grantedAt) / 1000);
  say(`The screen reports its own video, ${String(seconds)} seconds after the grant began.`);
  say(
    `Requests for the video's file: ${String(requestsBefore)} before the hold, ${String(videoRequests() - requestsBefore)} since; 0 since is right.`,
  );
  await ask('Did the video start with no flash and no pairing code? Enter to finish:');
  await moveClockTo(null);
  await onlyMail(CONTACT, 'Your TINNOX CMS licence has been renewed');
  say('The e-mail that the licence is renewed is in Mailpit. Done: all seven stops.');
}

let browser: Browser | undefined;
let keepSignedIn: NodeJS.Timeout | undefined;
let setUp = false;
try {
  say('Building and starting the portal, the player and the test server: a few minutes.');
  await startPreviews();
  setUp = true;
  await globalSetup();
  browser = await chromium.launch();
  const owner = await operatorSession(browser, 'secondOrgOperator', { fresh: true });
  // An idle session ends after 30 minutes, and nobody can sign in while the clock is moved.
  keepSignedIn = setInterval(() => void owner.api.session().catch(() => undefined), 120_000);
  await story(browser, owner);
} catch (error) {
  process.exitCode = 1;
  console.error(inputEnded.signal.aborted ? 'Stopped before the end.' : error);
} finally {
  say('Cleaning up, please wait.');
  clearInterval(keepSignedIn);
  input.close();
  await browser?.close();
  // Not after a refused start: the API and the sessions would be another run's.
  if (setUp) {
    await globalTeardown().catch((error: unknown) => {
      process.exitCode = 1;
      console.error(error);
    });
  }
  for (const { pid } of previews) {
    try {
      if (pid !== undefined) process.kill(-pid, 'SIGTERM');
    } catch {
      // It has ended already.
    }
  }
}
