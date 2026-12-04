import { describe, expect, it } from 'vitest';
import { RELEASE_KIND } from '@tinnox/player-supervisor/update/release';
import { duplicateKey, encodeSignedFile, parseStrictJson, ToolError } from './common.ts';
import { newKey } from './release-tool.test-support.ts';

describe('duplicateKey', () => {
  it.each([
    ['{"a":1,"a":2}', 'a'],
    ['{"x":{"a":1,"b":2,"a":3}}', 'a'],
    ['{"a\\"":1,"a\\"":2}', 'a"'],
    ['{"\\u0061":1,"a":2}', 'a'],
    ['[{"a":1},{"a":2}]', null],
    ['{"a":"a","b":"a","c":["a","a"]}', null],
    ['{"a":[1,{"b":1}],"b":2}', null],
    ['{"a":{},"b":{"a":1}}', null],
  ])('%s gives %s', (text, expected) => {
    expect(duplicateKey(text)).toBe(expected);
  });

  it('refuses text that is not JSON', () => {
    expect(() => duplicateKey('{"a":1,}')).toThrow(SyntaxError);
  });
});

describe('parseStrictJson', () => {
  it('refuses a key twice, naming it', () => {
    expect(() => parseStrictJson('{"a":1,"a":2}', 'the manifest')).toThrow(
      new ToolError('the manifest holds the key "a" twice in one object'),
    );
  });

  it('refuses text that is not JSON', () => {
    expect(() => parseStrictJson('{', 'the spec')).toThrow(new ToolError('the spec is not JSON'));
  });

  it('reads JSON', () => {
    expect(parseStrictJson('{"a":[1]}', 'x')).toEqual({ a: [1] });
  });
});

describe('encodeSignedFile', () => {
  const body = Buffer.from('{"a":1}');

  it('writes two lines, each ended by a line feed', () => {
    const lines = encodeSignedFile(RELEASE_KIND, body, [newKey()]).toString('utf8').split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('{"a":1}');
    expect(lines[2]).toBe('');
  });

  it('refuses more than four keys, the same key twice, and a body of two lines', () => {
    const key = newKey();
    expect(() => encodeSignedFile(RELEASE_KIND, body, [1, 2, 3, 4, 5].map(newKey))).toThrow(
      /at most 4/,
    );
    expect(() => encodeSignedFile(RELEASE_KIND, body, [key, key])).toThrow(/twice/);
    expect(() => encodeSignedFile(RELEASE_KIND, Buffer.from('{}\n{}'), [])).toThrow(/one line/);
  });
});
