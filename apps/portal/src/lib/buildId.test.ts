import { describe, expect, it } from 'vitest';
import {
  BUILD_META_NAME,
  buildIdOfFiles,
  buildIdOfPage,
  isBuildId,
  isDifferentBuild,
} from './buildId.ts';

const FILES = ['assets/index-Ab12Cd34.js', 'assets/index-Ef56Gh78.css', 'assets/inter-latin.woff2'];

describe('the build id (EAX-10)', () => {
  it('is twelve hexadecimal digits, whatever the files', () => {
    expect(buildIdOfFiles(FILES)).toMatch(/^[0-9a-f]{12}$/);
    expect(buildIdOfFiles([])).toMatch(/^[0-9a-f]{12}$/);
  });

  it('does not depend on the order of the files or on source maps', () => {
    const reordered = [...FILES].reverse();
    expect(buildIdOfFiles(reordered)).toBe(buildIdOfFiles(FILES));
    expect(buildIdOfFiles([...FILES, 'assets/index-Ab12Cd34.js.map'])).toBe(buildIdOfFiles(FILES));
  });

  it('changes when a file changes its hash, is added or is removed', () => {
    const base = buildIdOfFiles(FILES);
    expect(buildIdOfFiles(['assets/index-Zz99Zz99.js', ...FILES.slice(1)])).not.toBe(base);
    expect(buildIdOfFiles([...FILES, 'assets/extra-1.js'])).not.toBe(base);
    expect(buildIdOfFiles(FILES.slice(1))).not.toBe(base);
  });

  it('is read from the meta element of a page, and only when it is an id', () => {
    const id = buildIdOfFiles(FILES);
    const page = `<html><head><meta charset="utf-8" /><meta name="${BUILD_META_NAME}" content="${id}"></head></html>`;
    expect(buildIdOfPage(page)).toBe(id);
    expect(buildIdOfPage(`<meta name="${BUILD_META_NAME}" content="${id}" />`)).toBe(id);
    expect(buildIdOfPage('<html><head></head><body>Bad gateway</body></html>')).toBeNull();
    expect(buildIdOfPage(`<meta name="${BUILD_META_NAME}" content="not-an-id">`)).toBeNull();
    expect(buildIdOfPage(`<meta name="${BUILD_META_NAME}" content="">`)).toBeNull();
    expect(isBuildId(id)).toBe(true);
    expect(isBuildId('ABCDEF012345')).toBe(false);
  });

  it('calls two different ids a different build, and never a missing one (RES-61)', () => {
    expect(isDifferentBuild('aaaaaaaaaaaa', 'bbbbbbbbbbbb')).toBe(true);
    expect(isDifferentBuild('aaaaaaaaaaaa', 'aaaaaaaaaaaa')).toBe(false);
    expect(isDifferentBuild(null, 'bbbbbbbbbbbb')).toBe(false);
    expect(isDifferentBuild('aaaaaaaaaaaa', null)).toBe(false);
    expect(isDifferentBuild(null, null)).toBe(false);
  });
});
