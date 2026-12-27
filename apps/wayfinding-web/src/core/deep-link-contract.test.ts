import { readFileSync } from 'node:fs';
import {
  WAYFINDING_LINK_TOKEN_PATTERN,
  WAYFINDING_V2_LIMITS,
  wayfindingLinkAddress,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { deepLinkEvents } from './deep-link.ts';
import { DEEP_LINK_KEYS, MAX_FRAGMENT_LENGTH, parseFragment } from './fragment.ts';
import { INITIAL_SESSION, reduceSession } from './session.ts';
import { refOf, shoppingCentre } from './site.test-support.ts';

// The page's parser and docs/wayfinding-deep-links.md say the same thing. Step 3 (screens) and
// step 4 (the kiosk) make addresses by that document; a change to the parser that the document
// does not follow, or the other way round, fails here.

const DOC = readFileSync(
  new URL('../../../../docs/wayfinding-deep-links.md', import.meta.url),
  'utf8',
);
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_';

/** The text between a heading of the document and the next one. */
function section(heading: string): string {
  const start = DOC.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`the document has no section "${heading}"`);
  const rest = DOC.slice(start + 1);
  const next = rest.indexOf('\n## ', 4);
  return next < 0 ? rest : rest.slice(0, next);
}

/** The rows of the keys table: key, value, what the page does. */
function keyRows(): readonly (readonly string[])[] {
  return section('The fragment')
    .split('\n')
    .filter((line) => /^\| `/.test(line))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

describe('docs/wayfinding-deep-links.md and the parser', () => {
  it('lists every key the parser reads, in order, and no other', () => {
    expect(keyRows().map(([key]) => key?.replace(/`/g, ''))).toEqual([...DEEP_LINK_KEYS]);
  });

  it('gives the fragment’s length limit and the token’s shape as the parser has them', () => {
    expect(MAX_FRAGMENT_LENGTH).toBe(1024);
    expect(DOC).toContain(`${MAX_FRAGMENT_LENGTH} characters`);
    expect(WAYFINDING_LINK_TOKEN_PATTERN.source).toBe('^[A-Za-z0-9_-]{43}$');
    expect(keyRows()[0]?.[1]).toContain('exactly 43 characters');
    expect(DOC).toContain(
      `1 to ${WAYFINDING_V2_LIMITS.maxRefLength} letters, digits, dots, hyphens or underscores`,
    );
  });

  it('says what step-free takes: 1 or 0, as the parser takes them', () => {
    const row = keyRows().find(([key]) => key === '`step-free`');
    expect(row?.[1]).toBe('`1` or `0`.');
    expect(parseFragment('#step-free=1').stepFree).toBe(true);
    expect(parseFragment('#step-free=0').stepFree).toBe(false);
  });

  it('does with each key what the behaviour column says, by deepLinkEvents', () => {
    const centre = shoppingCentre();
    const loaded = reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked: centre });
    if (loaded.site === null) throw new Error('no site');
    const { site } = loaded;
    const desk = refOf(centre, 'Information Desk');
    const shop = refOf(centre, 'Delphine Dresses');
    const level = [...site.levelByKey.values()][0]?.ref ?? '';
    const events = (fragment: string, startRef: string | null = null) =>
      deepLinkEvents(site, parseFragment(fragment), startRef).map(({ type }) => type);
    const rows: Record<string, string> = Object.fromEntries(
      keyRows().map(([key, , does]) => [key ?? '', does ?? '']),
    );

    // from: starts the route there, and wins over the link's own starting place.
    expect(rows['`from`']).toMatch(/Starts the route there\. It wins over the link's own/);
    const [start] = deepLinkEvents(site, parseFragment(`#from=${desk}`), shop);
    expect(start).toEqual({ type: 'start_chosen', start: { kind: 'place', ref: desk } });
    // to: sets the destination, for a place a visitor can ask to go to.
    expect(rows['`to`']).toMatch(/Sets the destination/);
    expect(events(`#to=${shop}`)).toEqual(['destination_chosen']);
    // step-free: 1 chooses the route that avoids steps; 0 is the same as no key.
    expect(rows['`step-free`']).toMatch(/`1` chooses the route that avoids steps/);
    expect(rows['`step-free`']).toMatch(/`0` is the same as no key/);
    expect(events('#step-free=1')).toEqual(['mode_chosen']);
    expect(events('#step-free=0')).toEqual(events(''));
    // level: shows that level when the map opens.
    expect(rows['`level`']).toMatch(/Shows that level when the map opens/);
    expect(events(`#level=${level}`)).toEqual(['level_shown']);
    // The order the section gives: the start, the destination, the way of travelling, the level.
    expect(section('What the page does with what it does not know')).toMatch(
      /start \(`from`, else the link's place\), the destination \(`to`\), the way of travelling \(`step-free`\), the level \(`level`\)/,
    );
    expect(events(`#level=${level}&step-free=1&to=${shop}&from=${desk}`)).toEqual([
      'start_chosen',
      'destination_chosen',
      'mode_chosen',
      'level_shown',
    ]);
  });

  it('has an example address that the parser reads whole', () => {
    const example = /```\n(https:\/\/<map host>\/#[^\n]+)\n```/.exec(DOC)?.[1];
    expect(example).toBeDefined();
    const fragment = (example ?? '')
      .split('#')[1]
      ?.replace('<token>', TOKEN)
      .replace('<place>', 'shop-7')
      .replace('<place>', 'desk-1')
      .replace('<level>', 'L2');
    expect(fragment).toBeDefined();
    expect(parseFragment(fragment ?? '')).toEqual({
      hasLink: true,
      token: TOKEN,
      from: 'shop-7',
      to: 'desk-1',
      stepFree: true,
      level: 'L2',
    });
  });

  it('says the rules the parser keeps for what it does not know', () => {
    const rules = section('What the page does with what it does not know');
    expect(rules).toMatch(/unknown key.*ignored/);
    expect(rules).toMatch(/first one counts/);
    expect(rules).toMatch(/never written into the page as markup/);
    // …and the parser keeps them.
    expect(parseFragment(`#zoom=3&t=${TOKEN}`).token).toBe(TOKEN);
    expect(parseFragment(`#to=a&to=b`).to).toBe('a');
    expect(parseFragment('#to=<b>').to).toBeNull();
  });

  it('says the fragment goes nowhere', () => {
    expect(DOC).toMatch(/never sends the fragment to a server and never puts it in a referrer/);
    expect(DOC).toMatch(/posts the token alone/);
  });

  it('says what an address may hold of a visitor: the route they share, and never a position', () => {
    const making = section('Making an address');
    expect(making).toMatch(/the visitor pressed "Share this route"/);
    expect(making).toMatch(/never a position or any coordinate/);
    expect(making).toMatch(
      /the link's own starting place, else the map's one kiosk when it has exactly one, else it asks/,
    );
  });

  it('reads the address the operator side makes: a link address has the token in its fragment', () => {
    const address = wayfindingLinkAddress('https://map.example.test', TOKEN);
    const url = new URL(address);
    expect(url.search).toBe('');
    expect(parseFragment(url.hash)).toMatchObject({ hasLink: true, token: TOKEN });
    // And keys added after it, as a screen does, are read.
    expect(parseFragment(`${new URL(`${address}&from=desk-1`).hash}`)).toMatchObject({
      token: TOKEN,
      from: 'desk-1',
    });
  });
});
