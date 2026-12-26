/**
 * The runbook's query for the hold days of parked screens (docs/security/
 * operations-and-release-checklist.md section 7.4), which staff run by hand: over random licence
 * histories it gives the day of the code's rule (parkedHoldFromOf, design section 6.10). The query
 * is read from the runbook, so neither can change without the other.
 *
 * Each history is written and rolled back to a savepoint, as the migrator, in one organisation of
 * its own. D11: every run draws a fresh seed.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parkedHoldFromOf, sydneyDateOf, sydneyHourOn } from '@tinnox/domain';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { asMigratorIn, createOrg, fixtureLicenceNumber } from './support.ts';

const RUNBOOK = new URL('../../docs/security/operations-and-release-checklist.md', import.meta.url);

/** An instant: Sydney days before today, and the hour there. */
type When = readonly [daysAgo: number, hour: number];
interface History {
  readonly licences: readonly { readonly from: When; readonly to: When }[];
  /** When each screen's `parked` e-mail was handed over; null: not yet. */
  readonly sent: readonly (When | null)[];
}
const hour = fc.constantFrom(0, 0, 0, 4, 5, 6, 15);
const history: fc.Arbitrary<History> = fc.record({
  licences: fc.array(
    fc
      .tuple(fc.integer({ min: -20, max: 120 }), hour, fc.integer({ min: 0, max: 40 }), hour)
      .map(([ago, from, days, to]) => ({
        from: [ago, from] as const,
        // Not before the start; at it, a void licence.
        to: [ago - days, days === 0 ? Math.max(from, to) : to] as const,
      })),
    { minLength: 1, maxLength: 8 },
  ),
  sent: fc.array(fc.option(fc.tuple(fc.integer({ min: 1, max: 120 }), hour)), {
    minLength: 3,
    maxLength: 3,
  }),
});
/** Sent 60 days ago, so held from 05:00 on the 29th day ago, unless the period without moves it. */
const lapsedAt = (to: When, from: When = [20, 0]): [History] => [
  {
    licences: [
      { from: [100, 0], to },
      { from, to: [-20, 0] },
    ],
    sent: [[60, 15], null, null],
  },
];
const EXAMPLES: [History][] = [
  lapsedAt([29, 0]),
  lapsedAt([29, 4]),
  lapsedAt([29, 5]),
  lapsedAt([48, 0], [27, 0]),
  // A void licence is no licence, so there is no period without one before the first.
  [
    {
      licences: [
        { from: [70, 0], to: [70, 0] },
        { from: [50, 0], to: [-20, 0] },
      ],
      sent: [[60, 15], null, null],
    },
  ],
];

it("the runbook's query gives each parked screen the hold day of the code", async () => {
  const query = /^WITH cover AS[\s\S]*?ORDER BY n\.about;$/m.exec(readFileSync(RUNBOOK, 'utf8'));
  const sql = query?.[0].slice(0, -1);
  expect(sql).toBeDefined();
  const org = await createOrg('Hold day query', { tryOut: true });
  const displays = [randomUUID(), randomUUID(), randomUUID()];
  await asMigratorIn(org.orgId, async (client) => {
    for (const id of displays) {
      await client.query(
        `INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height)
         VALUES ($1, $2, $3, 'Hold day query', 1920, 1080)`,
        [id, org.orgId, org.siteId],
      );
    }
    // A closed row, which the query leaves out.
    await client.query(
      `INSERT INTO licence_notice
         (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts, sent_at,
          recipients, closed_at)
       VALUES ($1, 'parked', $2, now() - interval '1 year', now(), now(), 1, now(), 1, now())`,
      [org.orgId, displays[0]],
    );
    const clock = await client.query<{ now: Date }>('SELECT now() AS now');
    const now = clock.rows[0]?.now.getTime() ?? Number.NaN;
    const today = sydneyDateOf(now);
    const at = ([daysAgo, h]: When) => sydneyHourOn(today, h, -daysAgo);
    await fc.assert(
      fc.asyncProperty(history, async ({ licences, sent }) => {
        await client.query('SAVEPOINT history');
        const grants = licences.map(({ from, to }) => ({
          screens: 1,
          startsAt: at(from),
          endsAt: at(to),
          trial: false,
        }));
        for (const { startsAt, endsAt } of grants) {
          await client.query(
            `INSERT INTO licence_grant
               (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
                created_by)
             VALUES ($1, $2, 'custom', 1, $3, $4, 'contract', $2, 'api-test')`,
            [org.orgId, fixtureLicenceNumber(), new Date(startsAt), new Date(endsAt)],
          );
        }
        const expected = new Map<string, string | null>();
        for (const [i, when] of sent.entries()) {
          const id = displays[i] ?? '';
          const sentAt = when === null ? null : at(when);
          await client.query(
            `INSERT INTO licence_notice
               (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts,
                sent_at, recipients)
             VALUES ($1, 'parked', $2, $3, $3, $3, 1, $4, $5)`,
            [
              org.orgId,
              id,
              new Date(sentAt ?? now),
              sentAt === null ? null : new Date(sentAt),
              sentAt === null ? null : 1,
            ],
          );
          expected.set(
            id,
            sentAt === null ? null : sydneyDateOf(parkedHoldFromOf(grants, sentAt, now)),
          );
        }
        const { rows } = await client.query<{ display_id: string; hold_day: string | null }>(
          `SELECT display_id, hold_day::text FROM (${sql ?? ''}) runbook`,
        );
        await client.query('ROLLBACK TO SAVEPOINT history');
        expect(rows).toHaveLength(displays.length);
        expect(new Map(rows.map((row) => [row.display_id, row.hold_day]))).toEqual(expected);
      }),
      { numRuns: 60, examples: EXAMPLES },
    );
  });
});
