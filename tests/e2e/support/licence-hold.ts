/**
 * The days and the moves the two runs of ENT-01's story share: 30-licence-hold.spec.ts, which
 * watches the player itself, and tests/bench/licence-hold.ts, which stops for a person. Both use
 * the second organisation, and only the API's clock is simulated (the spec's header).
 */
import { expect, type Browser } from '@playwright/test';
import { sydneyDateOf, sydneyHourOn } from '@tinnox/domain';
import { staffTool } from './licence.ts';
import { MAILPIT_URL, PORTAL_URL, startApi, stopApi } from './stack.ts';
import { SECOND_ORG_ID } from './web-fixtures.ts';

/** The second organisation, as the staff tool names it (scripts/seed.ts stores it so). */
export const ORG = ['--org', SECOND_ORG_ID, '--org-name', 'Isolation Test Organisation'];

const TODAY = sydneyDateOf(Date.now());
/** An instant on the Sydney day `days` from today; every other instant of the story is one. */
export const on = (days: number, hour: number): number => sydneyHourOn(TODAY, hour, days);
/** The holding screens start: yesterday, 05:00. */
export const HOLD = on(-1, 5);
/** The day the `ended` e-mail goes, 31 days before the hold; the licence's last day is the one before. */
export const ENDED_DAY = -32;
export const LAST_DAY = ENDED_DAY - 1;

const sydneyText = (days: number, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('en-AU', { ...options, timeZone: 'Australia/Sydney' }).format(
    on(days, 12),
  );
/** "21 November 2026", the Sydney day `days` from today, as the portal writes it. */
export const dayText = (days: number): string => sydneyText(days, { dateStyle: 'long' });
/** "Saturday 21 November 2026", as the e-mails write it. */
export const mailDay = (days: number): string =>
  `${sydneyText(days, { weekday: 'long' })} ${dayText(days)}`;

/** Open all day, but until midday on the weekday of the hold day (Monday first). */
const HOLD_WEEKDAY = (new Date(`${sydneyDateOf(HOLD)}T00:00:00Z`).getUTCDay() + 6) % 7;
export const WORKING_HOURS = Array.from({ length: 7 }, (_, day) => ({
  start: '00:00',
  end: day === HOLD_WEEKDAY ? '12:00' : '24:00',
}));

/**
 * Restarts the API so that its clock reads `instant` now, or the real time when null, which is
 * also one run of the licence job. Returns how far that clock is from the real one.
 */
export async function restartApiAt(instant: number | null, staffAddress: string): Promise<number> {
  await stopApi();
  const offsetMs = instant === null ? 0 : instant - Date.now();
  await startApi({ offsetMs, settings: { LICENCE_STAFF_EMAILS: staffAddress } });
  return offsetMs;
}

/** The texts of the e-mails with `subject` that reached `address`, oldest first. */
export async function mailTo(address: string, subject: string): Promise<string[]> {
  const search = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}&limit=50`,
  );
  expect(search.status).toBe(200);
  const { messages } = (await search.json()) as { messages: { ID: string; Subject: string }[] };
  const texts: string[] = [];
  for (const { ID } of messages.filter((message) => message.Subject === subject).reverse()) {
    const full = await fetch(`${MAILPIT_URL}/api/v1/message/${ID}`);
    texts.push(((await full.json()) as { Text: string }).Text);
  }
  return texts;
}

export async function onlyMail(address: string, subject: string): Promise<string> {
  await expect
    .poll(async () => (await mailTo(address, subject)).length, {
      message: `one "${subject}" to ${address}`,
      timeout: 60_000,
    })
    .toBe(1);
  return (await mailTo(address, subject))[0] ?? '';
}

/**
 * Records `address` as the one licence contact and confirms it through the link the licence job
 * e-mails at its next run, here at the restart with the real clock.
 */
export async function setConfirmedContact(
  browser: Browser,
  address: string,
  staffAddress: string,
  byStaff: readonly string[],
): Promise<void> {
  staffTool(['licence-contact', ...ORG, '--set', address, ...byStaff]);
  await restartApiAt(null, staffAddress);
  const mail = await onlyMail(address, 'Confirm licence notices from TINNOX CMS');
  const link = /(\S+\/licence\/confirm#\S+)/.exec(mail)?.[1] ?? '';
  expect(link.startsWith(`${PORTAL_URL}/licence/confirm#`)).toBe(true);
  const contact = await browser.newContext();
  const page = await contact.newPage();
  await page.goto(link);
  await page.getByRole('button', { name: 'Confirm this address' }).click();
  await expect(page.getByText('Address confirmed', { exact: true })).toBeVisible();
  await contact.close();
}

/** The seed's licence of the second organisation again (scripts/seed.ts), from now. */
export function grantSeedLicence(byStaff: readonly string[]): void {
  staffTool([
    'licence-grant',
    ...ORG,
    ...['--plan', 'custom', '--screens', '100', '--until', '2036-06-30', '--reason', 'demo'],
    ...byStaff,
  ]);
}
