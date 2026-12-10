import { MANIFEST_MEDIA_TYPES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { playerAssetType } from './serve.ts';

describe('playerAssetType (the device media route, GET /player/media/:assetId)', () => {
  it("serves only the manifest's types", () => {
    for (const type of MANIFEST_MEDIA_TYPES) expect(playerAssetType(type)).toBe(type);
  });

  it('refuses a PDF, a library type no manifest carries (CMS-17), and anything else', () => {
    expect(playerAssetType('application/pdf')).toBeNull();
    for (const stored of [null, undefined, '', 'image/svg+xml', 'IMAGE/PNG']) {
      expect(playerAssetType(stored)).toBeNull();
    }
  });
});
