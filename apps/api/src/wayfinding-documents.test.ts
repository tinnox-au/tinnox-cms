/**
 * The document work of the wayfinding import and publish (./wayfinding-documents.ts), run here
 * in-process; the routes run it in a worker (./wayfinding-check.ts), which
 * apps/api/test/wayfinding.integration.test.ts goes through.
 */
import { WAYFINDING_IMPORT_MAX_DEPTH } from '@tinnox/contracts';
import { WAYFINDING_V2_CHECKER_VERSION } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { checkImportText, derivePublicText, jsonDepth } from './wayfinding-documents.ts';
import { wayfindingTestMap } from '../test/support.ts';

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
    const result = derivePublicText(imported.document);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(imported.document).toContain('"store"');
    expect(result.publicDocument).not.toContain('"store"');
    expect(result.publicDocument).not.toContain('"hidden"');
    expect(result.publicDocument).toContain('"desk"');
    expect(result.publicPlaceKeys).toEqual(['entry', 'desk']);
  });

  it('refuses a stored document the checker no longer passes', () => {
    expect(derivePublicText('{"format":2}').ok).toBe(false);
  });
});
