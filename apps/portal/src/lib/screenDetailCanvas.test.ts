import type { DisplayDto } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { displayFormFromDto, validateDisplayForm } from './displayForm.ts';
import {
  attentionTitle,
  CANVAS_PRESETS,
  canvasErrorItems,
  canvasFormDirty,
  canvasFormForValidation,
  canvasShapeCaption,
  canvasShapeDescription,
  canvasSizeLabel,
  contentRectLabel,
  DEFAULT_FIT_OPTION_LABELS,
  defaultFitHint,
  frameGeometry,
  shapeOfDisplay,
  canvasFieldsOf,
  storedCanvasFields,
} from './screenDetailCanvas.ts';
import { patchOf } from './patchOf.ts';

const display: DisplayDto = {
  id: '17b118a7-b491-405b-bff2-b26f55cf9f61',
  siteId: '27b118a7-b491-405b-bff2-b26f55cf9f61',
  name: 'Foyer',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: null,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: null,
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: '2026-11-15T00:00:00.000Z',
  updatedAt: '2026-11-15T00:00:00.000Z',
};
const limits = { minCanvasSidePx: 16, maxCanvasSidePx: 16384 };

describe('canvas form', () => {
  it('is dirty only for the canvas fields, and the rectangle only while it is on', () => {
    const stored = displayFormFromDto(display);
    expect(canvasFormDirty(stored, display, 0)).toBe(false);
    expect(canvasFormDirty({ ...stored, name: 'Other' }, display, 0)).toBe(false);
    expect(canvasFormDirty({ ...stored, width: '3840' }, display, 0)).toBe(true);
    expect(canvasFormDirty({ ...stored, rectWidth: '100' }, display, 0)).toBe(false);
    expect(canvasFormDirty({ ...stored, useContentRect: true }, display, 0)).toBe(true);
    expect(canvasFormDirty({ ...stored, defaultFit: 'cover' }, display, 0)).toBe(true);
    expect(canvasFormDirty(stored, display, 90)).toBe(true);
    expect(canvasFormDirty(stored, { ...display, rotation: 270 }, 270)).toBe(false);
  });

  it('validates with the stored name and site and sends only the canvas and rotation', () => {
    const values = {
      ...displayFormFromDto(display),
      name: '',
      siteId: '',
      width: '3840',
      height: '480',
    };
    const result = validateDisplayForm(canvasFormForValidation(values, display), limits);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(canvasFieldsOf(result.value, 90)).toEqual({
      canvas: { width: 3840, height: 480 },
      contentRect: null,
      defaultFit: 'contain',
      rotation: 90,
    });
    // EAX-07, D24: of the four, only what differs from the stored screen is sent.
    expect(patchOf(storedCanvasFields(display), canvasFieldsOf(result.value, 90))).toEqual({
      canvas: { width: 3840, height: 480 },
      rotation: 90,
    });
  });

  it('a one-field edit of the canvas sends one key (EAX-07, D24)', () => {
    const fit = { ...displayFormFromDto(display), defaultFit: 'cover' as const };
    const result = validateDisplayForm(canvasFormForValidation(fit, display), limits);
    if (!result.ok) throw new Error('the form was refused');
    expect(patchOf(storedCanvasFields(display), canvasFieldsOf(result.value, 0))).toEqual({
      defaultFit: 'cover',
    });
    const unchanged = validateDisplayForm(
      canvasFormForValidation(displayFormFromDto(display), display),
      limits,
    );
    if (!unchanged.ok) throw new Error('the form was refused');
    expect(
      patchOf(storedCanvasFields(display), canvasFieldsOf(unchanged.value, display.rotation)),
    ).toBeNull();
  });

  it('keeps the M0 messages and lists them in reading order', () => {
    const values = {
      ...displayFormFromDto(display),
      width: 'abc',
      height: '5',
      useContentRect: true,
      rectWidth: '',
      rectHeight: '10',
    };
    const result = validateDisplayForm(canvasFormForValidation(values, display), limits);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const items = canvasErrorItems(result.errors);
    expect(items.map((i) => i.label)).toEqual([
      'Width (px)',
      'Height (px)',
      'Content width (px)',
      'Content height (px)',
    ]);
    expect(items[0]?.message).toBe('Width must be a whole number of pixels.');
    expect(attentionTitle(1)).toBe('One field needs attention.');
    expect(attentionTitle(4)).toBe('4 fields need attention.');
  });

  it('reports a rectangle outside the canvas', () => {
    const values = {
      ...displayFormFromDto(display),
      useContentRect: true,
      rectX: '1900',
      rectY: '0',
      rectWidth: '100',
      rectHeight: '100',
    };
    const result = validateDisplayForm(canvasFormForValidation(values, display), limits);
    expect(result.ok ? [] : canvasErrorItems(result.errors).map((i) => i.field)).toEqual([
      'contentRect',
    ]);
  });

  it('keeps the M0 presets', () => {
    expect(CANVAS_PRESETS.map((p) => p.label)).toContain('Wide strip 3840 × 480');
  });
});

describe('labels and geometry', () => {
  const rect = { x: 100, y: 0, width: 2000, height: 400 };
  it('writes sizes with the multiplication sign', () => {
    expect(canvasSizeLabel({ width: 3840, height: 480 })).toBe('3840 × 480 px');
    expect(contentRectLabel(null)).toBe('Whole canvas');
    expect(contentRectLabel(rect)).toBe('2000 × 400 px at (100, 0)');
    const shape = shapeOfDisplay({
      ...display,
      canvas: { width: 3840, height: 480 },
      contentRect: rect,
    });
    expect(canvasShapeCaption(shape)).toBe('3840 × 480 px, content 2000 × 400 at (100, 0)');
    expect(canvasShapeDescription(shape)).toMatch(/content rectangle of 2000 by 400 pixels/);
  });

  it('places the content rectangle in per cent and never outside the frame', () => {
    const whole = frameGeometry(shapeOfDisplay(display));
    expect(whole.ratio).toBeCloseTo(16 / 9);
    expect(whole.limited).toBe(false);
    expect(whole.content).toEqual({ left: 0, top: 0, width: 100, height: 100 });
    const part = frameGeometry({
      canvas: { width: 1000, height: 500 },
      contentRect: { x: 900, y: 250, width: 500, height: 500 },
      contentRectOutOfBounds: false,
    });
    expect(part.limited).toBe(true);
    expect(part.content.left).toBe(90);
    expect(part.content.width).toBe(10);
    expect(part.content.top).toBe(50);
    expect(part.content.height).toBe(50);
  });
});

describe('the default fit select', () => {
  it('keeps the options short and explains the chosen fit in the hint', () => {
    for (const label of Object.values(DEFAULT_FIT_OPTION_LABELS)) {
      expect(label.length).toBeLessThanOrEqual(12);
    }
    expect(defaultFitHint('contain')).toContain('black bars where the shape differs');
    expect(defaultFitHint('cover')).toContain('cropping the item equally on both sides');
    expect(defaultFitHint('cover')).toContain('do not choose their own fit');
  });
});
