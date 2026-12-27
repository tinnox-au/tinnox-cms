import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The page's "About this map" panel (plan 6.4) and the draft text beside it
// (docs/wayfinding-privacy-draft.md).

const INDEX = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const DRAFT = readFileSync(
  new URL('../../../../docs/wayfinding-privacy-draft.md', import.meta.url),
  'utf8',
);
const APP = readFileSync(new URL('../app.ts', import.meta.url), 'utf8');

const squash = (text: string): string =>
  text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();

/** The panel's block in index.html, and its paragraphs as the visitor reads them. */
const PANEL = /<details id="about"([^>]*)>([\s\S]*?)<\/details>/.exec(INDEX);
const PARAGRAPHS = [...(PANEL?.[2] ?? '').matchAll(/<p>([\s\S]*?)<\/p>/g)].map(([, text]) =>
  squash(text ?? ''),
);

describe('the About panel', () => {
  it('is in the page, closed and hidden until a link’s map is shown', () => {
    expect(PANEL).not.toBeNull();
    expect(PANEL?.[1]).toContain('hidden');
    expect(PANEL?.[2]).toMatch(/<summary>\s*About this map\s*<\/summary>/);
    expect(APP).toContain("requireElement('about', HTMLDetailsElement)");
    expect(APP).toContain('about.hidden = false');
  });

  it('says the page never asks for a name, a password or a payment', () => {
    expect(PARAGRAPHS.join(' ')).toMatch(/never asks for your name, a password or a payment/);
  });

  it('says who published the map without naming an organisation the answer does not carry', () => {
    expect(PARAGRAPHS[0]).toMatch(
      /organisation that gave you this link or code published this map/,
    );
  });

  it('says the page keeps nothing: no cookie, no storage, no analytics', () => {
    const text = PARAGRAPHS.join(' ');
    expect(text).toMatch(/keeps nothing on your phone/);
    expect(text).toMatch(/no cookie/);
    expect(text).toMatch(/no storage/);
    expect(text).toMatch(/no analytics/);
  });

  it('says the network address is seen, and what is kept of it, as the server does', () => {
    const text = PARAGRAPHS.join(' ');
    expect(text).toMatch(/sees the network address your phone connects from/);
    expect(text).toMatch(/daily count with no address in it/);
    expect(text).toMatch(/If a link from your address does not open a map/);
    expect(text).toMatch(/scrambled form of that address/);
    expect(text).not.toMatch(/many links/);
    expect(text).not.toMatch(/does not learn who you are/);
  });

  it('says the browser’s history may keep the address, and sends the visitor to the address bar', () => {
    const text = PARAGRAPHS.join(' ');
    expect(text).toMatch(/browser's history may keep the address/);
    expect(text).toMatch(/look at your browser's address bar/);
    expect(text).not.toMatch(/at the address shown/);
  });

  it('says location is used only after a tap and never leaves the phone', () => {
    const text = PARAGRAPHS.join(' ');
    expect(text).toMatch(/only after you tap/);
    expect(text).toMatch(/Show my position/);
    expect(text).toMatch(/Use my position \(GPS\)/);
    expect(text).toMatch(/never sent anywhere/);
    expect(text).toMatch(/on your phone/);
  });

  it('says what a shared route holds, and that nothing else of the trip leaves the phone', () => {
    const text = PARAGRAPHS.join(' ');
    expect(text).toMatch(/where you are going stay on your phone, unless you share a route\./);
    expect(text).toMatch(
      /If you tap "Share this route", the address you share holds your destination, whether you asked to avoid steps and your starting place, unless that is your phone's position, so/,
    );
    expect(text).toMatch(/it never holds your phone's position/);
  });

  it('names the buttons the page has', () => {
    expect(INDEX).toContain('>Show my position<');
    expect(INDEX).toContain('>Share this route<');
    expect(APP).toContain("label: 'Use my position (GPS)'");
  });

  it('carries no mention of a draft or a lawyer: the marking is for the pull request and the document', () => {
    expect(PANEL?.[2]).not.toMatch(/draft|lawyer|legal advice/i);
  });

  it('has the page’s title, host and closure note, where the app looks for them', () => {
    for (const id of ['page-title', 'page-host', 'closure-note', 'about']) {
      expect(INDEX, id).toContain(`id="${id}"`);
    }
  });

  it('holds no script, link or form of its own', () => {
    expect(PANEL?.[2]).not.toMatch(/<(a|script|form|input|button|img)\b/i);
  });
});

describe('the draft text beside it', () => {
  it('is marked a draft for a lawyer’s read, at the top', () => {
    expect(DRAFT.slice(0, 600)).toMatch(
      /Draft for a lawyer's read before the first external customer/,
    );
  });

  it('holds the page’s text word for word', () => {
    expect(PARAGRAPHS).toHaveLength(5);
    const section = squash(
      DRAFT.slice(DRAFT.indexOf('## 2.'), DRAFT.indexOf('## 3.'))
        .split('\n')
        .filter((line) => line.startsWith('>'))
        .map((line) => line.replace(/^>\s?/, ''))
        .join(' '),
    );
    for (const paragraph of PARAGRAPHS) expect(section).toContain(paragraph);
  });

  it('has a paragraph for the privacy statement that says what the page says', () => {
    const paragraph = squash(DRAFT.slice(DRAFT.indexOf('## 1.'), DRAFT.indexOf('## 2.')));
    expect(paragraph).toMatch(/does not ask for your name/);
    expect(paragraph).toMatch(/sets no cookie/);
    expect(paragraph).toMatch(/not sent to TINNOX or to anyone else/);
    expect(paragraph).toMatch(/sees the network address your phone connects from/);
    expect(paragraph).toMatch(/up to ten minutes/);
    expect(paragraph).toMatch(/If a link from your address does not open a map/);
    expect(paragraph).toMatch(/at most two for one address in ten minutes/);
    expect(paragraph).toMatch(/scrambled \(keyed\) form of the address/);
    expect(paragraph).toMatch(/history may keep the address/);
    expect(paragraph).toMatch(/unless you share a route/);
    expect(paragraph).toMatch(/never holds your phone's position/);
  });
});
