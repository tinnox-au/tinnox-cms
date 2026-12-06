// The colour pairs of the emergency message (stage-c-emergency.md section 9): each at 7:1 or
// better, WCAG AAA for text. The drawn colours are checked again in Chromium
// (apps/player-web/src/ui/emergency.browser.test.ts).
import { EMERGENCY_SEVERITIES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { EMERGENCY_COLOURS } from './emergency.ts';

/** WCAG 2 relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = match.slice(1).map((part) => {
    const c = Number.parseInt(part, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('emergency colours (section 9)', () => {
  it('has a pair for every severity, each at 7:1 or better', () => {
    expect(Object.keys(EMERGENCY_COLOURS).sort()).toEqual([...EMERGENCY_SEVERITIES].sort());
    const ratios = Object.fromEntries(
      EMERGENCY_SEVERITIES.map((s) => [
        s,
        Math.round(contrast(EMERGENCY_COLOURS[s].text, EMERGENCY_COLOURS[s].background) * 10) / 10,
      ]),
    );
    for (const [severity, ratio] of Object.entries(ratios))
      expect(ratio, severity).toBeGreaterThanOrEqual(7);
    // As chosen on 6 Dec 2026: white on dark red, black on amber, white on dark blue.
    expect(ratios).toEqual({ emergency: 8.8, warning: 11.5, notice: 10 });
  });

  it('computes contrast as WCAG does', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});
