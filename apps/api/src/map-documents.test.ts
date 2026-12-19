import { describe, expect, it } from 'vitest';
import { PublicDocumentCache } from './map-documents.ts';

const VERSION_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VERSION_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VERSION_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const bytes = (length: number, fill: string): Buffer => Buffer.alloc(length, fill);

describe('PublicDocumentCache', () => {
  it('returns the very bytes it was given for a version, and nothing for another', () => {
    const cache = new PublicDocumentCache({ now: () => 0 });
    const document = Buffer.from('{"format":2,"name":"é"}');
    cache.put(VERSION_A, document);
    expect(cache.get(VERSION_A)).toBe(document);
    expect(cache.get(VERSION_B)).toBeUndefined();
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(document.length);
  });

  it('is bounded in bytes: the least recently opened goes first', () => {
    const cache = new PublicDocumentCache({ maxBytes: 100, now: () => 0 });
    cache.put(VERSION_A, bytes(40, 'a'));
    cache.put(VERSION_B, bytes(40, 'b'));
    // A was opened since B was kept, so B is the one to go.
    expect(cache.get(VERSION_A)).toBeDefined();
    cache.put(VERSION_C, bytes(40, 'c'));
    expect(cache.get(VERSION_B)).toBeUndefined();
    expect(cache.get(VERSION_A)).toBeDefined();
    expect(cache.get(VERSION_C)).toBeDefined();
    expect(cache.bytes).toBe(80);
    expect(cache.size).toBe(2);
  });

  it('does not keep a document larger than its whole budget, and drops nothing for it', () => {
    const cache = new PublicDocumentCache({ maxBytes: 100, now: () => 0 });
    cache.put(VERSION_A, bytes(60, 'a'));
    cache.put(VERSION_B, bytes(101, 'b'));
    expect(cache.get(VERSION_B)).toBeUndefined();
    expect(cache.get(VERSION_A)).toBeDefined();
    expect(cache.bytes).toBe(60);
    // A budget of nothing keeps nothing.
    const none = new PublicDocumentCache({ maxBytes: 0, now: () => 0 });
    none.put(VERSION_A, bytes(1, 'a'));
    expect(none.size).toBe(0);
  });

  it('forgets a document after its age, so the database is read again', () => {
    let now = 0;
    const cache = new PublicDocumentCache({ maxAgeMs: 1000, now: () => now });
    cache.put(VERSION_A, bytes(10, 'a'));
    now = 999;
    expect(cache.get(VERSION_A)).toBeDefined();
    // Being read does not make it younger.
    now = 1000;
    expect(cache.get(VERSION_A)).toBeUndefined();
    expect(cache.size).toBe(0);
    expect(cache.bytes).toBe(0);
  });

  it('keeps one document per version: a second put replaces the first and its bytes', () => {
    const cache = new PublicDocumentCache({ maxBytes: 100, now: () => 0 });
    cache.put(VERSION_A, bytes(70, 'a'));
    cache.put(VERSION_A, bytes(30, 'a'));
    expect(cache.bytes).toBe(30);
    expect(cache.size).toBe(1);
    expect(cache.get(VERSION_A)?.length).toBe(30);
  });
});
