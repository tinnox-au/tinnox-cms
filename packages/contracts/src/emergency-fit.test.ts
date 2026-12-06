/**
 * The fit table of stage-c-emergency.md section 9: before the length limits are frozen, a full
 * heading and body must fit. The design's provisional floors (heading 1/8, body 1/16 of the
 * short side) overflowed 16:9 and 9:16 in this model, and lowering the body limit barely helps
 * (the heading fills square panels), so step 1 kept the limits of 60 and 280 characters, added
 * a cap of two line breaks in the body, and set two floors (EMERGENCY_FIT):
 *  - the `*Min` floors, 1/10 and 1/20, above the Text app's: typical text fits at them on the
 *    three shapes the design names (the first table, pinned);
 *  - the `*Last` floors, 1/16 and 1/32, which the player shrinks to only when the text does
 *    not fit at the `*Min` ones: the full limits fit there on seven shapes, for every word
 *    length from 1 to 15 letters and a body in capitals (the sweep, which must pass).
 *
 * A model, not a measurement: step 5 fits real glyphs in the player and holds the same shapes
 * with a browser test. Its assumptions: average advance 0.7 em for capitals and 0.6 em for
 * mixed case (about 0.55 in a sans-serif); words of one length, wrapped greedily, so every line
 * wastes up to a word's width; line height 1.15 for the heading and 1.3 for the body; the
 * severity word on its own line at body size; one padding between blocks and on every side, as
 * the Text app; the body cut into equal paragraphs by its line breaks. Full-width scripts (CJK)
 * are not modelled: at the `*Last` floors they can still overflow, and are then clipped.
 * Wrapping is not monotonic in the number of breaks, so the sweep tries every count allowed.
 */
import { describe, expect, it } from 'vitest';
import {
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_BODY_MAX_LINE_BREAKS,
  EMERGENCY_FIT,
  EMERGENCY_HEADING_MAX_LENGTH,
} from './index.ts';

const LINE = { heading: 1.15, body: 1.3 };

interface Case {
  readonly breaks: number;
  readonly word: number;
  readonly headingEm: number;
  readonly bodyEm: number;
}

/** Lines a run of `chars` characters takes at `perLine` characters a line, greedy by word. */
function wrappedLines(chars: number, perLine: number, wordLength: number): number {
  if (chars <= 0) return 1;
  let lines = 1;
  let used = 0;
  let left = chars;
  while (left > 0) {
    const word = Math.min(wordLength, left);
    left -= word;
    const needed = used === 0 ? word : used + 1 + word;
    if (needed <= perLine) used = needed;
    else {
      lines += 1;
      used = word;
    }
    if (left > 0) left -= 1;
  }
  return lines;
}

/** Height the full message needs over the height there is, at the given floors. Fits when at most 1. */
function fill(
  width: number,
  height: number,
  { breaks, word, headingEm, bodyEm }: Case,
  heading: number,
  body: number,
): number {
  const short = Math.min(width, height);
  const pad = EMERGENCY_FIT.paddingFraction * short;
  const innerWidth = width - 2 * pad;
  const innerHeight = height - 2 * pad;
  const headingPx = heading * short;
  const bodyPx = body * short;
  const headingLines = wrappedLines(
    EMERGENCY_HEADING_MAX_LENGTH,
    Math.floor(innerWidth / (headingPx * headingEm)),
    word,
  );
  const perBodyLine = Math.floor(innerWidth / (bodyPx * bodyEm));
  const paragraph = Math.floor((EMERGENCY_BODY_MAX_LENGTH - breaks) / (breaks + 1));
  let bodyLines = 0;
  for (let i = 0; i <= breaks; i++) bodyLines += wrappedLines(paragraph, perBodyLine, word);
  const needed =
    bodyPx * LINE.body + // severity word
    pad +
    headingLines * headingPx * LINE.heading +
    pad +
    bodyLines * bodyPx * LINE.body;
  return needed / innerHeight;
}

const atMin = (w: number, h: number, c: Case) =>
  fill(w, h, c, EMERGENCY_FIT.headingMinFraction, EMERGENCY_FIT.bodyMinFraction);
const atLast = (w: number, h: number, c: Case) =>
  fill(w, h, c, EMERGENCY_FIT.headingLastFraction, EMERGENCY_FIT.bodyLastFraction);

const DESIGN_SHAPES = [
  { name: '16:9 landscape panel', width: 1920, height: 1080 },
  { name: '9:16 portrait panel', width: 1080, height: 1920 },
  { name: '6:1 LED band', width: 1920, height: 320 },
] as const;
const ALL_SHAPES = [
  ...DESIGN_SHAPES,
  { name: '16:10', width: 1920, height: 1200 },
  { name: '4:3', width: 1440, height: 1080 },
  { name: '3:4', width: 1080, height: 1440 },
  { name: '1:1', width: 1080, height: 1080 },
] as const;
const breakCounts = Array.from({ length: EMERGENCY_BODY_MAX_LINE_BREAKS + 1 }, (_, n) => n);

describe('fit table (section 9)', () => {
  it('fits typical text at the usual floors on the three shapes of the design', () => {
    const typical = { word: 9, headingEm: 0.7, bodyEm: 0.6 };
    const table = DESIGN_SHAPES.flatMap((shape) =>
      breakCounts.map((breaks) => ({
        shape: shape.name,
        breaks,
        fill: Math.round(atMin(shape.width, shape.height, { ...typical, breaks }) * 100) / 100,
      })),
    );
    for (const entry of table)
      expect(entry.fill, `${entry.shape}, ${String(entry.breaks)} breaks`).toBeLessThanOrEqual(1);
    // The table as frozen on 6 Dec 2026: a change of limit, floor or model shows here.
    expect(table).toEqual([
      { shape: '16:9 landscape panel', breaks: 0, fill: 0.96 },
      { shape: '16:9 landscape panel', breaks: 1, fill: 0.96 },
      { shape: '16:9 landscape panel', breaks: 2, fill: 0.96 },
      { shape: '9:16 portrait panel', breaks: 0, fill: 0.87 },
      { shape: '9:16 portrait panel', breaks: 1, fill: 0.87 },
      { shape: '9:16 portrait panel', breaks: 2, fill: 0.95 },
      { shape: '6:1 LED band', breaks: 0, fill: 0.42 },
      { shape: '6:1 LED band', breaks: 1, fill: 0.42 },
      { shape: '6:1 LED band', breaks: 2, fill: 0.49 },
    ]);
  });

  it('fits the full limits at the last floors on every shape, word length and case', () => {
    const overflows: string[] = [];
    let worst = 0;
    for (const shape of ALL_SHAPES)
      for (const breaks of breakCounts)
        for (let word = 1; word <= 15; word++)
          for (const bodyEm of [0.6, 0.7]) {
            const value = atLast(shape.width, shape.height, {
              breaks,
              word,
              headingEm: 0.7,
              bodyEm,
            });
            worst = Math.max(worst, value);
            if (value > 1)
              overflows.push(
                `${shape.name}, ${String(breaks)} breaks, ${String(word)}-letter words, ${String(bodyEm)} em`,
              );
          }
    expect(overflows).toEqual([]);
    expect(Math.round(worst * 100) / 100).toBe(0.92);
  });

  it('does not fit everything at the usual floors, which is why the last floors exist', () => {
    const capitals = { breaks: 2, word: 12, headingEm: 0.7, bodyEm: 0.7 };
    expect(atMin(1920, 1080, capitals)).toBeGreaterThan(1);
    expect(atMin(1080, 1080, { ...capitals, bodyEm: 0.6, word: 9 })).toBeGreaterThan(1);
  });

  it("would not fit at the design's provisional floors", () => {
    const typical = { breaks: 0, word: 9, headingEm: 0.7, bodyEm: 0.6 };
    expect(fill(1920, 1080, typical, 1 / 8, 1 / 16)).toBeGreaterThan(1);
    expect(fill(1080, 1920, typical, 1 / 8, 1 / 16)).toBeGreaterThan(1);
  });

  it('keeps the usual floors above the Text app floors (1/12 heading, 1/24 last resort) and orders the tiers', () => {
    expect(EMERGENCY_FIT.headingMinFraction).toBeGreaterThan(1 / 12);
    expect(EMERGENCY_FIT.bodyMinFraction).toBeGreaterThan(1 / 24);
    expect(EMERGENCY_FIT.headingLastFraction).toBeLessThan(EMERGENCY_FIT.headingMinFraction);
    expect(EMERGENCY_FIT.bodyLastFraction).toBeLessThan(EMERGENCY_FIT.bodyMinFraction);
  });
});
