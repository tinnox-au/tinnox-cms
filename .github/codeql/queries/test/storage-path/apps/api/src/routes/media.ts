// Keys given to the API's object storage: each marked reported or not.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

interface ObjectStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  openRead(key: string): Promise<Uint8Array>;
}
declare const ctx: { storage: ObjectStorage };
declare function storedKeyOf(id: string): Promise<string>;

createServer(async (request) => {
  const orgId = 'a3c1c7e2-5b7e-4a39-9d55-0c2f1b6f2b11';
  const part = await request.file();
  // Reported: the upload's own name as the object's key.
  await ctx.storage.put(`${orgId}/${part.filename}`, new Uint8Array());
  // Reported: a key the request names.
  await ctx.storage.openRead(`${orgId}/${String(request.headers['x-object'])}`);
  // Not reported: a key the server generates.
  await ctx.storage.put(`${orgId}/${randomUUID()}`, new Uint8Array());
  // Not reported: the key stored with the row of the requested id.
  await ctx.storage.openRead(await storedKeyOf(String(request.headers['x-id'])));
});
