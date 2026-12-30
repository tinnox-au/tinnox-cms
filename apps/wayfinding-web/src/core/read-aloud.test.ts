import { describe, expect, it } from 'vitest';
import { canContinue, localEnglishVoice, stepWords } from './read-aloud.ts';
import { INITIAL_SESSION, reduceSession, viewSession } from './session.ts';
import { at, checkedOf, fixAt, mapOf, place, road } from './site.test-support.ts';

describe('the phone’s English voice', () => {
  const other = { lang: 'en-GB', localService: true };
  const remote = { lang: 'en-AU', localService: false, default: true };

  it.each(['en-AU', 'en_AU', 'EN-au', 'eN_aU'])('prefers %s even to a default voice', (lang) => {
    const australian = { lang, localService: true };
    expect(localEnglishVoice([remote, other, australian])).toBe(australian);
  });

  it.each(['en', 'EN_us', 'en-NZ'])('can use %s but never a remote default', (lang) => {
    const local = { lang, localService: true };
    expect(localEnglishVoice([remote, local])).toBe(local);
  });

  it('requires an explicit true and an English language tag', () => {
    expect(localEnglishVoice([])).toBeNull();
    expect(localEnglishVoice([remote])).toBeNull();
    expect(localEnglishVoice([{ lang: 'en-AU' }])).toBeNull();
    expect(localEnglishVoice([{ lang: 'fr-AU', localService: true }])).toBeNull();
    expect(localEnglishVoice([{ lang: 'eng', localService: true }])).toBeNull();
  });
});

describe('the words left to read when the route changes', () => {
  const step = (text: string, needsMap = false) => ({ text, needsMap });
  const words = ['Set off.', 'Turn left.', 'Turn right.', 'Arrive.'];
  const steps = words.map((text) => step(text));

  it('compares the line about the map as part of the step', () => {
    const uncertain = step('Turn left.', true);
    expect(stepWords(uncertain)).toBe(
      'Turn left. This step cannot say which way to go: look at the map.',
    );
    expect(canContinue(words, 0, [step('Go.'), uncertain, ...steps.slice(2)])).toBe(false);
    expect(canContinue(words, 0, [step('Go.', true), ...steps.slice(1)])).toBe(true);
  });

  it('allows a different first step only with exactly the same steps after it', () => {
    expect(canContinue(words, 0, [step('Go.'), ...steps.slice(1)])).toBe(true);
    expect(canContinue(words, 0, [step('Go.'), step('Wait.'), ...steps.slice(1)])).toBe(false);
    expect(canContinue(words, 0, steps.slice(1))).toBe(false);
    expect(canContinue(words, 0, [...steps, step('Wait.')])).toBe(false);
  });

  it('checks the words being read as well as every word after them, up to the end', () => {
    expect(canContinue(words, 2, steps.slice(2))).toBe(true);
    expect(canContinue(words, 2, [step('Go.'), ...steps])).toBe(true);
    expect(canContinue(words, 2, [step('Turn left.'), step('Arrive.')])).toBe(false);
    expect(canContinue(words, 2, [...steps.slice(0, 3), step('Go.')])).toBe(false);
    expect(canContinue(words, 2, [...steps, step('Go.')])).toBe(false);
    expect(canContinue(words, 2, steps.slice(3))).toBe(false);
  });

  it('keeps two turns with equal words apart as GPS passes the first of them', () => {
    const path = road([
      at(0, 0),
      at(80, 0),
      at(80, 80),
      at(160, 80),
      at(160, 160),
      at(240, 160),
      at(240, 240),
      at(320, 240),
    ]);
    const checked = checkedOf(
      mapOf(
        [{ ...path, properties: { ...path.properties, modes: 'both' } }],
        [place('Finish', 'dock', at(320, 240))],
      ),
    );
    const loaded = reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked });
    const from = reduceSession(loaded, { type: 'start_chosen', start: { kind: 'gps' } });
    const trip = reduceSession(from, { type: 'destination_chosen', ref: 'finish' });
    const before = reduceSession(trip, { type: 'fix_received', fix: fixAt(4, 0, 1) });
    const after = reduceSession(before, { type: 'fix_received', fix: fixAt(100, 80, 2) });
    const original = viewSession(before, 1).steps.map(stepWords);
    const now = viewSession(after, 2).steps;
    expect(original[1]).toBe(original[3]);
    expect(now.map(stepWords).slice(1)).toEqual(original.slice(3));
    expect(canContinue(original, 1, now)).toBe(false);
    expect(canContinue(original, 3, now)).toBe(true);
  });
});
