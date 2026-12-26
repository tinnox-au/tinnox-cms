// Request data and the statements given to a handle's query: each marked reported or not.
import { createServer } from 'node:http';
import type { Client } from '../../../../packages/db/src/client.ts';
import { joinSql, sql, sqlParameter, type SqlFragment } from '../../../../packages/db/src/sql.ts';
import { readOrg } from '../../../../packages/db/src/tx.ts';
import { orderBy, rowsWhere } from '../lib/forge.ts';

declare const client: Client;
const ORDERS: Record<string, SqlFragment> = { name: sql`name`, created: sql`created_at` };

createServer(async (request) => {
  const sort = String(request.headers['x-sort']);
  const id = String(request.headers['x-id']);
  await readOrg(client, async (tx) => {
    // Reported: a forged fragment from another module.
    await tx.query(sql`SELECT id FROM media ORDER BY ${orderBy(sort)}`);
    // Reported, in forge.ts: the query bound and handed to a helper in another module.
    await rowsWhere(tx.query.bind(tx), id);
    // Reported: called through call.
    await tx.query.call(tx, `SELECT id FROM media WHERE id = '${id}'`);
    // Reported: a forged part among the conditions.
    await tx.query(
      sql`SELECT id FROM media WHERE ${joinSql([sql`TRUE`, orderBy(id)], sql` AND `)}`,
    );
    // Not reported: the value is a parameter.
    await tx.query('SELECT id FROM media WHERE id = $1', [id]);
    const values: unknown[] = [];
    // Not reported: a placeholder numbered by the parameter list.
    await tx.query(sql`SELECT id FROM media WHERE id = ${sqlParameter(values.push(id))}`, values);
    // Not reported: one of two fixed fragments, chosen by the value.
    await tx.query(sql`SELECT id FROM media ORDER BY ${sort === 'name' ? sql`name` : sql`id`}`);
    // Not reported: a fixed fragment looked up by the value.
    await tx.query(sql`SELECT id FROM media ORDER BY ${ORDERS[sort] ?? sql`id`}`);
  });
});
