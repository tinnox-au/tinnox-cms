/**
 * The document work of the wayfinding import and publish (./wayfinding-documents.ts), run here
 * in-process; the routes run it in a worker (./wayfinding-check.ts), which
 * apps/api/test/wayfinding.integration.test.ts goes through.
 */
import { WAYFINDING_IMPORT_MAX_DEPTH } from '@tinnox/contracts';
import { WAYFINDING_V2_CHECKER_VERSION } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  checkClosureText,
  checkImportText,
  derivePublicText,
  jsonDepth,
} from './wayfinding-documents.ts';
import { wayfindingTestMap } from '../test/support.ts';

const FIRST = { compared: null, closures: [], now: 0 };

describe('jsonDepth', () => {
  it('counts arrays and objects, and nothing inside a string', () => {
    expect(jsonDepth('1', 16)).toBe(0);
    expect(jsonDepth('{"a":[1,{"b":[]}]}', 16)).toBe(4);
    expect(jsonDepth('{"a":"[[[[{{{{"}', 16)).toBe(1);
    expect(jsonDepth('{"a":"\\"[[[["}', 16)).toBe(1);
    expect(jsonDepth('{"a\\\\":[[]]}', 16)).toBe(3);
  });

  it('stops counting past the limit', () => {
    expect(jsonDepth('['.repeat(1_000_000), 16)).toBe(17);
  });
});

describe('checkImportText', () => {
  it('gives back the normalised document, the checker version and each warning code once', () => {
    const result = checkImportText(JSON.stringify(wayfindingTestMap(), null, 2));
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.checkerVersion).toBe(WAYFINDING_V2_CHECKER_VERSION);
    expect(result.warningCodes).toEqual(['profile_has_no_paths']);
    // No white space of the upload is kept: the stored text is the checked map's own.
    expect(result.document).not.toContain('\n');
    expect(JSON.parse(result.document)).toMatchObject({ format: 2 });
    // Checking the stored text again gives the same text.
    const again = checkImportText(result.document);
    expect(again.ok && again.document).toBe(result.document);
  });

  it('[B27.5] refuses text that is not JSON, nests too deeply, or is not a checked map', () => {
    expect(checkImportText('{"format":2,')).toEqual({ ok: false, reason: 'not_json' });
    const deep = `${'['.repeat(WAYFINDING_IMPORT_MAX_DEPTH + 1)}${']'.repeat(WAYFINDING_IMPORT_MAX_DEPTH + 1)}`;
    expect(checkImportText(deep)).toEqual({ ok: false, reason: 'too_deep' });
    const refused = checkImportText('{"format":2}');
    expect(refused.ok).toBe(false);
    if (refused.ok || refused.reason !== 'faults') throw new Error('expected faults');
    expect(refused.faults.length).toBeGreaterThan(0);
    for (const fault of refused.faults) expect(fault.message).toMatch(/\(not_a_document\)$/);
  });
});

describe('derivePublicText', () => {
  it('[B27.1] leaves the hidden features out', () => {
    const imported = checkImportText(JSON.stringify(wayfindingTestMap()));
    if (!imported.ok) throw new Error('the test map is a checked map');
    const result = derivePublicText(imported.document, FIRST);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(imported.document).toContain('"store"');
    expect(result.publicDocument).not.toContain('"store"');
    expect(result.publicDocument).not.toContain('"hidden"');
    expect(result.publicDocument).toContain('"desk"');
    expect(result.publicPlaceKeys).toEqual(['entry', 'desk']);
  });

  it('says which public paths stand as visitors have them now, and none it cannot compare', () => {
    const publish = (map: unknown, published: string | null, live = true) => {
      const imported = checkImportText(JSON.stringify(map));
      if (!imported.ok) throw new Error('the test map is a checked map');
      const result = derivePublicText(imported.document, {
        ...FIRST,
        compared: published === null ? null : { document: published, live },
      });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return result;
    };
    const map = wayfindingTestMap();
    const { publicDocument } = publish(map, null);
    // A hidden path is not among them, nor one with no reference.
    expect(publish(map, publicDocument).sameWays).toEqual({ paths: ['corridor'], connectors: [] });
    const none = { paths: [], connectors: [] };
    for (const published of [null, '{"format":2}', '{']) {
      expect(publish(map, published).sameWays).toEqual(none);
    }
    // Withdrawn, visitors have none of it: no closure closes anything whole.
    expect(publish(map, publicDocument, false).sameWays).toEqual(none);
    const renamed: unknown = JSON.parse(JSON.stringify(map).replaceAll('"corridor"', '"hall"'));
    expect(publish(renamed, publicDocument).sameWays).toEqual(none);
  });

  it('says what the member has to confirm, also against a map that is withdrawn', () => {
    const imported = checkImportText(JSON.stringify(wayfindingTestMap()));
    if (!imported.ok) throw new Error('the test map is a checked map');
    const asks = (compared: { document: string; live: boolean } | null) => {
      const result = derivePublicText(imported.document, { ...FIRST, compared });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return result;
    };
    const { publicDocument, asks: first } = asks(null);
    expect(first).toMatchObject({ walks: ['corridor'], walksWithoutRef: 0, emergency: [] });
    // One that today's checker does not pass says nothing of what visitors had: all is new.
    expect(asks({ document: '{"format":2}', live: true }).asks).toEqual(first);
    for (const live of [true, false]) {
      expect(asks({ document: publicDocument, live }).asks.walks).toEqual([]);
    }
  });

  it('refuses a stored document the checker no longer passes', () => {
    expect(derivePublicText('{"format":2}', FIRST).ok).toBe(false);
  });
});

describe('checkClosureText', () => {
  const published = (): string => {
    const imported = checkImportText(JSON.stringify(wayfindingTestMap()));
    if (!imported.ok) throw new Error('the test map is a checked map');
    const derived = derivePublicText(imported.document, FIRST);
    if (!derived.ok) throw new Error('the test map has a public part');
    return derived.publicDocument;
  };
  const closure = { startRefs: [], alsoClosed: { paths: [], connectors: [] } };

  it('gives the references as the public document writes them, and what they cut off', () => {
    const result = checkClosureText(published(), {
      ...closure,
      pathRefs: ['CORRIDOR'],
      connectorRefs: [],
    });
    expect(result).toMatchObject({ ok: true, pathRefs: ['corridor'], connectorRefs: [] });
    if (!result.ok || result.effect === null) throw new Error('the test map has an entrance');
    expect(result.effect.losses[0]).toMatchObject({ profile: 'walk', cutOff: ['desk'] });
  });

  it('[B27.9] refuses a hidden path like one that never was, by its place in the request', () => {
    expect(
      checkClosureText(published(), {
        ...closure,
        pathRefs: ['corridor', 'store-way', 'never-drawn'],
        connectorRefs: ['no-lift'],
      }),
    ).toEqual({ ok: false, reason: 'not_on_map', paths: [1, 2], connectors: [0] });
  });

  it('refuses a stored document the checker no longer passes', () => {
    const refused = checkClosureText('{"format":2}', {
      ...closure,
      pathRefs: ['corridor'],
      connectorRefs: [],
    });
    expect(refused).toMatchObject({ ok: false, reason: 'faults' });
  });
});
