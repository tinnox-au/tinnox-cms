// The handle of packages/db/src/tx.ts: a query that sends the statement on a pg client.
import type { Client } from './client.ts';

export interface OrgTx {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[] }>;
}

function handle(client: Client): OrgTx {
  return {
    query: (text: string, values?: readonly unknown[]) => client.query(text, values),
  };
}

export async function readOrg<T>(client: Client, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
  return fn(handle(client));
}
