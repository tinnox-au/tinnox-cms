import { describe, expect, it } from 'vitest';
import { DEEP_LINK_KEYS, MAX_FRAGMENT_LENGTH, parseFragment } from './fragment.ts';

// The address fragment of the page. docs/wayfinding-deep-links.md is the contract;
// deep-link-contract.test.ts holds it to this parser.

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';
const NONE = {
  hasLink: false,
  token: null,
  from: null,
  to: null,
  stepFree: null,
  level: null,
};

describe('parseFragment: what it reads', () => {
  it('is no link at all for an empty fragment, with or without the #', () => {
    expect(TOKEN).toHaveLength(43);
    expect(parseFragment('')).toEqual(NONE);
    expect(parseFragment('#')).toEqual(NONE);
  });

  it('reads the token alone', () => {
    expect(parseFragment(`#t=${TOKEN}`)).toEqual({ ...NONE, hasLink: true, token: TOKEN });
    expect(parseFragment(`t=${TOKEN}`)).toEqual({ ...NONE, hasLink: true, token: TOKEN });
  });

  it('reads every key', () => {
    expect(parseFragment(`#t=${TOKEN}&from=Door.1&to=shop_7&step-free=1&level=L2`)).toEqual({
      hasLink: true,
      token: TOKEN,
      from: 'Door.1',
      to: 'shop_7',
      stepFree: true,
      level: 'L2',
    });
  });

  it('reads the keys in any order, and percent-escapes in a value', () => {
    expect(parseFragment(`#level=%4C2&step-free=0&to=a%2Db&t=${TOKEN}`)).toEqual({
      hasLink: true,
      token: TOKEN,
      from: null,
      to: 'a-b',
      stepFree: false,
      level: 'L2',
    });
  });

  it('lists the keys the contract names, and no others', () => {
    expect([...DEEP_LINK_KEYS]).toEqual(['t', 'from', 'to', 'step-free', 'level']);
  });
});

describe('parseFragment: what it does not know', () => {
  it('ignores an unknown key and still applies the known ones', () => {
    expect(parseFragment(`#utm=1&t=${TOKEN}&zoom=18&to=shop`)).toEqual({
      ...NONE,
      hasLink: true,
      token: TOKEN,
      to: 'shop',
    });
  });

  it('matches keys exactly: capitals and look-alikes are other keys', () => {
    expect(parseFragment(`#T=${TOKEN}&From=a&stepfree=1&step_free=1&Level=1`)).toEqual(NONE);
  });

  it('counts the first of a repeated key, and a bad first leaves the key absent', () => {
    expect(parseFragment(`#t=${TOKEN}&t=${'z'.repeat(43)}&to=a&to=b`)).toMatchObject({
      token: TOKEN,
      to: 'a',
    });
    expect(parseFragment(`#to=a b&to=good&step-free=2&step-free=1`)).toMatchObject({
      to: null,
      stepFree: null,
    });
  });

  it('is a link, with no token, when `t` has no token in it', () => {
    for (const bad of [
      '',
      'short',
      `${TOKEN}x`,
      TOKEN.slice(1),
      `${TOKEN.slice(1)}+`,
      `${TOKEN.slice(1)}=`,
    ]) {
      expect(parseFragment(`#t=${bad}`)).toEqual({ ...NONE, hasLink: true });
    }
    expect(parseFragment('#t')).toEqual({ ...NONE, hasLink: true });
    // The token's percent-escapes are decoded first: an escaped token of the right shape is one.
    expect(parseFragment(`#t=${TOKEN.replace('a', '%61')}`)).toMatchObject({ token: TOKEN });
  });

  it('drops a reference that is not one, and keeps the other keys', () => {
    const link = parseFragment(
      `#t=${TOKEN}&from=${'a'.repeat(65)}&to=-start&level=a%20b&step-free=1`,
    );
    expect(link).toEqual({ ...NONE, hasLink: true, token: TOKEN, stepFree: true });
    expect(parseFragment(`#from=${'a'.repeat(64)}`).from).toBe('a'.repeat(64));
  });

  it('drops a value with a bad percent escape, and keeps the others', () => {
    expect(parseFragment(`#to=%E0%A4%A&level=L1&t=${TOKEN}`)).toEqual({
      ...NONE,
      hasLink: true,
      token: TOKEN,
      level: 'L1',
    });
  });

  it('takes only 1 and 0 for step-free', () => {
    const value = (text: string) => parseFragment(`#step-free=${text}`).stepFree;
    expect(value('1')).toBe(true);
    expect(value('0')).toBe(false);
    for (const other of ['', 'true', 'yes', 'on', '2', '01', '1 ', '-1']) {
      expect(value(other)).toBeNull();
    }
  });

  it('reads a fragment over the limit as a link with nothing in it', () => {
    const long = `#t=${TOKEN}&to=${'a'.repeat(MAX_FRAGMENT_LENGTH)}`;
    expect(parseFragment(long)).toEqual({ ...NONE, hasLink: true });
    const exactly = `t=${TOKEN}&x=${'a'.repeat(MAX_FRAGMENT_LENGTH - 2 - 43 - 3)}`;
    expect(exactly).toHaveLength(MAX_FRAGMENT_LENGTH);
    expect(parseFragment(exactly)).toMatchObject({ hasLink: true, token: TOKEN });
  });
});

describe('parseFragment: a value that looks like markup is never kept', () => {
  const MARKUP = [
    '<img src=x onerror=alert(1)>',
    '%3Cscript%3Ealert(1)%3C/script%3E',
    '"><svg/onload=alert(1)>',
    "javascript:alert('x')",
    '&lt;b&gt;',
    '{{7*7}}',
    '../../etc/passwd',
    'a%00b',
  ];
  it.each(MARKUP)('keeps nothing of %s in any key', (text) => {
    const link = parseFragment(
      `#t=${text}&from=${text}&to=${text}&level=${text}&step-free=${text}`,
    );
    expect(link).toEqual({ ...NONE, hasLink: true });
    // Whatever the page reads is a token, a reference or a flag: no text of the address is kept.
    expect(Object.values(link).filter((value) => typeof value === 'string')).toEqual([]);
  });
});
