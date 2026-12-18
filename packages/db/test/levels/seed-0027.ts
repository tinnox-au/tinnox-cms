// Level 0027, wayfinding maps: what the routes of the steps after it could have written by then.
// In 0013's first organisation, switched on for wayfinding: a map of its site with two published
// versions (the map shows the second) and a draft, a link that answers and a revoked one, a
// closure in force and a cleared one, and two days of opens; and a deleted map that had a
// published version and a link. In 0013's second organisation, which is not switched on: a map
// with a published version and a link, as an organisation whose wayfinding was switched off
// again holds them.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A, BEFORE_ALERTS_B } from './seed-0013.ts';

const L = '0027';

/** A link token in the shape the table takes: 43 base64url characters, fixed and low in entropy. */
const token = (name: string): string => `level-0027-${name}-`.padEnd(43, 'x');

/** A document and the public document derived from it, as the JSON text the rows keep. */
export const DOCUMENT = JSON.stringify({
  format: 2,
  name: 'Level 0027 campus',
  places: [
    { ref: 'gate-3', audience: 'public' },
    { ref: 'plant-room', audience: 'hidden' },
  ],
});
export const PUBLIC_DOCUMENT = JSON.stringify({
  format: 2,
  name: 'Level 0027 campus',
  places: [{ ref: 'gate-3', audience: 'public' }],
});

export const MAPS = {
  /** Published: its links answer. */
  campus: { id: id(L, 1), org: BEFORE_ALERTS_A.org, site: BEFORE_ALERTS_A.site },
  /** Deleted after it was published: its link answers no more. */
  deleted: { id: id(L, 2), org: BEFORE_ALERTS_A.org, site: null },
  /** Published in an organisation that is not switched on. */
  switchedOff: { id: id(L, 3), org: BEFORE_ALERTS_B.org, site: null },
} as const;

export const VERSIONS = {
  /** Published first, then replaced. */
  first: { id: id(L, 11), map: MAPS.campus.id, org: BEFORE_ALERTS_A.org, published: true },
  /** The one the campus map shows. */
  current: { id: id(L, 12), map: MAPS.campus.id, org: BEFORE_ALERTS_A.org, published: true },
  /** Imported and never published. */
  draft: { id: id(L, 13), map: MAPS.campus.id, org: BEFORE_ALERTS_A.org, published: false },
  ofDeleted: { id: id(L, 14), map: MAPS.deleted.id, org: BEFORE_ALERTS_A.org, published: true },
  ofSwitchedOff: {
    id: id(L, 15),
    map: MAPS.switchedOff.id,
    org: BEFORE_ALERTS_B.org,
    published: true,
  },
} as const;

export const LINKS = {
  /** The only one of the level that the public route finds. */
  gate: { id: id(L, 21), map: MAPS.campus.id, org: BEFORE_ALERTS_A.org, token: token('gate') },
  revoked: {
    id: id(L, 22),
    map: MAPS.campus.id,
    org: BEFORE_ALERTS_A.org,
    token: token('revoked'),
  },
  ofDeleted: {
    id: id(L, 23),
    map: MAPS.deleted.id,
    org: BEFORE_ALERTS_A.org,
    token: token('deleted'),
  },
  ofSwitchedOff: {
    id: id(L, 24),
    map: MAPS.switchedOff.id,
    org: BEFORE_ALERTS_B.org,
    token: token('off'),
  },
} as const;

export const CLOSURES = { inForce: id(L, 31), cleared: id(L, 32) } as const;

/** The days the gate link was opened on, and how often. */
export const OPENS = [
  { day: '2026-12-17', opens: 3 },
  { day: '2026-12-18', opens: 41 },
] as const;

export const WARNING_CODES = ['network_in_pieces', 'place_off_path'] as const;

async function seed(client: SqlClient): Promise<void> {
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  const owner = {
    [BEFORE_ALERTS_A.org]: BEFORE_ALERTS_A.owner,
    [BEFORE_ALERTS_B.org]: BEFORE_ALERTS_B.owner,
  };

  const map = (m: { id: string; org: string; site: string | null }, name: string) =>
    q(
      `INSERT INTO wayfinding_map (id, org_id, name, public_title, site_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [m.id, m.org, `Level 0027 ${name}`, `Level 0027 ${name} map`, m.site],
    );
  // Imported an hour ago by `importedBy`; a published one was published by the organisation's
  // Owner, `minutesAgo` minutes ago, with the sentence of the first release.
  const version = (
    v: { id: string; map: string; org: string; published: boolean },
    importedBy: string,
    minutesAgo: number,
    warnings: readonly string[] = [],
  ) =>
    q(
      `INSERT INTO wayfinding_map_version
         (id, org_id, map_id, document, checker_version, warning_codes, imported_by, imported_at,
          public_document, published_by, published_at, publish_confirmation)
       VALUES ($1, $2, $3, convert_to($4, 'UTF8'), 1, $5, $6, now() - interval '1 hour',
               convert_to($7, 'UTF8'), $8, now() - make_interval(mins => $9::int), $10)`,
      v.published
        ? [
            v.id,
            v.org,
            v.map,
            DOCUMENT,
            warnings,
            importedBy,
            PUBLIC_DOCUMENT,
            owner[v.org],
            minutesAgo,
            'public_and_safe_1',
          ]
        : [v.id, v.org, v.map, DOCUMENT, warnings, importedBy, null, null, null, null],
    );
  const publish = (m: { id: string }, v: { id: string }) =>
    q('UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [m.id, v.id]);
  const link = (
    l: { id: string; map: string; org: string; token: string },
    label: string,
    startRef: string | null,
  ) =>
    q(
      `INSERT INTO wayfinding_link (id, org_id, map_id, label, start_ref, token, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [l.id, l.org, l.map, label, startRef, l.token, owner[l.org]],
    );

  await inOrg(client, BEFORE_ALERTS_A.org, async () => {
    await q('UPDATE organization SET wayfinding_enabled = true WHERE id = $1', [
      BEFORE_ALERTS_A.org,
    ]);
    await map(MAPS.campus, 'campus');
    await version(VERSIONS.first, BEFORE_ALERTS_A.editor, 50);
    await version(VERSIONS.current, BEFORE_ALERTS_A.editor, 20, WARNING_CODES);
    await version(VERSIONS.draft, BEFORE_ALERTS_A.editor, 0);
    await publish(MAPS.campus, VERSIONS.current);
    await link(LINKS.gate, 'Gate 3 screen', 'gate-3');
    await link(LINKS.revoked, 'Old poster', null);
    await q('UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1', [
      LINKS.revoked.id,
      BEFORE_ALERTS_A.editor,
    ]);
    await q(
      `INSERT INTO wayfinding_closure
         (id, org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
       VALUES ($1, $2, $3, $4, $5, 'lift_out_of_service', now() - interval '1 day',
               now() + interval '30 days', $6)`,
      [
        CLOSURES.inForce,
        BEFORE_ALERTS_A.org,
        MAPS.campus.id,
        ['p-12', 'p-13'],
        ['lift-a'],
        BEFORE_ALERTS_A.editor,
      ],
    );
    await q(
      `INSERT INTO wayfinding_closure
         (id, org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by,
          created_at, cleared_at, cleared_by)
       VALUES ($1, $2, $3, $4, '{}', 'cleaning', now() - interval '2 days',
               now() + interval '2 days', $5, now() - interval '2 days',
               now() - interval '1 day', $6)`,
      [
        CLOSURES.cleared,
        BEFORE_ALERTS_A.org,
        MAPS.campus.id,
        ['p-20'],
        BEFORE_ALERTS_A.editor,
        BEFORE_ALERTS_A.owner,
      ],
    );
    for (const { day, opens } of OPENS) {
      await q(
        'INSERT INTO wayfinding_link_day (link_id, day, org_id, opens) VALUES ($1, $2, $3, $4)',
        [LINKS.gate.id, day, BEFORE_ALERTS_A.org, opens],
      );
    }

    await map(MAPS.deleted, 'old wing');
    await version(VERSIONS.ofDeleted, BEFORE_ALERTS_A.owner, 40);
    await publish(MAPS.deleted, VERSIONS.ofDeleted);
    await link(LINKS.ofDeleted, 'Old wing door', null);
    await q('UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [MAPS.deleted.id]);
  });

  await inOrg(client, BEFORE_ALERTS_B.org, async () => {
    await map(MAPS.switchedOff, 'depot');
    await version(VERSIONS.ofSwitchedOff, BEFORE_ALERTS_B.owner, 30);
    await publish(MAPS.switchedOff, VERSIONS.ofSwitchedOff);
    await link(LINKS.ofSwitchedOff, 'Depot gate', null);
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0013's first organisation, switched on for wayfinding: a map with two published versions and a draft, a link that answers and a revoked one, a closure in force and a cleared one, two days of opens, and a deleted map with a published version and a link; in 0013's second organisation, not switched on: a map with a published version and a link",
  seed,
};
