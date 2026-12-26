// Level 0031, the Directory app: in 0013's first organisation, a directory of 100 rows, which is
// more than the 4,096 bytes every other type's settings may take.
import { id, inOrg, type Seeder, type SqlClient } from './sql.ts';
import { BEFORE_ALERTS_A } from './seed-0013.ts';

const L = '0031';

export const DIRECTORY = {
  app: id(L, 1),
  org: BEFORE_ALERTS_A.org,
  /** As DirectorySettingsSchema of packages/contracts takes them at this level. */
  settings: {
    title: 'Level 0031 tenants',
    columns: [
      { kind: 'arrow', header: '' },
      { kind: 'text', header: 'Tenant' },
      { kind: 'text', header: 'Level' },
    ],
    rows: Array.from({ length: 100 }, (_, i) => [
      i % 2 === 0 ? 'left' : 'up-right',
      `Level 0031 tenant ${String(i + 1).padStart(3, '0')}`,
      `Level ${String((i % 12) + 1)}`,
    ]),
    sort: 'manual',
    textColour: '#ffffff',
    backgroundColour: '#101820',
    titleBarColour: '#0b3d91',
    titleTextColour: '#ffffff',
    headerRowColour: '#1c2a38',
    headerTextColour: '#d0d7de',
    rowStripeColour: '#16212c',
    rowSlots: 12,
    textSize: 'auto',
    pageSeconds: 10,
  },
} as const;

async function seed(client: SqlClient): Promise<void> {
  await inOrg(client, DIRECTORY.org, async () => {
    await client.query(
      `INSERT INTO app (id, org_id, type, name, settings)
       VALUES ($1, $2, 'directory', 'Level 0031 lobby directory', $3)`,
      [DIRECTORY.app, DIRECTORY.org, JSON.stringify(DIRECTORY.settings)],
    );
  });
}

export const seeder: Seeder = {
  level: L,
  plants:
    "in 0013's first organisation: a Directory app of three columns and 100 rows, whose settings are over 4,096 bytes",
  seed,
};
