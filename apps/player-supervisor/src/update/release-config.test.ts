import { describe, expect, it } from 'vitest';
import { baseOf } from './http.ts';
import {
  fileBaseOf,
  readReleaseConfig,
  RELEASE_CONFIG_PATH,
  releaseConfigBytes,
} from './release-config.ts';

const file = (text: string) => Buffer.from(text, 'utf8');

describe('fileBaseOf', () => {
  it.each([
    ['https://files.example.test', 'https://files.example.test'],
    ['https://files.example.test/', 'https://files.example.test'],
    ['https://files.example.test/releases//', 'https://files.example.test/releases'],
    ['https://Files.Example.TEST:8443/a', 'https://files.example.test:8443/a'],
    ['http://127.0.0.1:9000/host', 'http://127.0.0.1:9000/host'],
    ['http://localhost:9000', 'http://localhost:9000'],
    ['http://[::1]:9000', 'http://[::1]:9000'],
  ])('takes %s as %s, as the download does', (value, base) => {
    expect(fileBaseOf(value)).toBe(base);
    expect(baseOf(value)).toBe(base);
  });

  it.each([
    'http://files.example.test',
    'https://files.example.test/?x=1',
    'https://files.example.test/#top',
    'https://user@files.example.test',
    'https://user:pass@files.example.test',
    'ftp://files.example.test',
    'files.example.test',
    '',
  ])('refuses %s', (value) => {
    expect(fileBaseOf(value)).toBeNull();
  });
});

describe('readReleaseConfig', () => {
  it('reads what releaseConfigBytes writes, in supervisor/', () => {
    expect(RELEASE_CONFIG_PATH).toBe('supervisor/release-config.json');
    const bytes = releaseConfigBytes('https://files.example.test/player');
    expect(bytes?.toString('utf8')).toBe('{"fileBase":"https://files.example.test/player"}\n');
    expect(readReleaseConfig(bytes ?? Buffer.alloc(0))).toBe('https://files.example.test/player');
  });

  it('writes nothing for a base that is not in its one form', () => {
    expect(releaseConfigBytes('https://files.example.test/')).toBeNull();
    expect(releaseConfigBytes('http://files.example.test')).toBeNull();
  });

  it.each([
    ['no line feed', '{"fileBase":"https://files.example.test"}'],
    ['a space', '{ "fileBase":"https://files.example.test"}\n'],
    ['another field', '{"fileBase":"https://files.example.test","x":1}\n'],
    [
      'the key twice',
      '{"fileBase":"https://other.example.test","fileBase":"https://files.example.test"}\n',
    ],
    ['an escape', '{"fileBase":"https:\\/\\/files.example.test"}\n'],
    ['a trailing slash', '{"fileBase":"https://files.example.test/"}\n'],
    ['plain http', '{"fileBase":"http://files.example.test"}\n'],
    ['a query', '{"fileBase":"https://files.example.test?x"}\n'],
    ['not a string', '{"fileBase":1}\n'],
    ['a list', '["https://files.example.test"]\n'],
    ['not JSON', 'fileBase=https://files.example.test\n'],
  ])('refuses %s', (_, text) => {
    expect(readReleaseConfig(file(text))).toBeNull();
  });

  it('refuses bytes that are not UTF-8, and a file over 4 KiB before parsing', () => {
    expect(readReleaseConfig(Buffer.from([0x7b, 0xff, 0x7d, 0x0a]))).toBeNull();
    const long = `{"fileBase":"https://files.example.test/${'a'.repeat(4096)}"}\n`;
    expect(readReleaseConfig(file(long))).toBeNull();
  });
});
