export interface Client {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[] }>;
}
