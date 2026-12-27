// fast-check generators for what the player draws (FCU-01 and FCU-02 in
// docs/reviews/2026-11-17-frontend-round-2; adoption plan step 44): its information screens at
// the windows it is opened in, and the built-in apps in the zones a publication gives them.
//
// Choosing a generator: the findings are about text that is too long for its box, so the text
// generator reaches the limits on purpose. Besides ordinary words it draws one unbroken token
// (one character repeated, as the review's 120 W, or a run of one script's letters, or a URL with
// no space) and, in a multi-line field, one character a line up to as many lines as the field's
// length holds, at lengths drawn at the field's limit about a third of the time, in Latin, wide
// Latin, Cyrillic, Greek, Arabic, Hebrew, Devanagari, Thai, Han, kana, Hangul, emoji (zero-width
// joiner sequences and flags included) and decomposed accents. Every text is what the schema of
// its field accepts: trimmed, within its length in UTF-16 units, no control or text-direction
// characters, no broken surrogate; 17-rendering-properties.spec.ts checks each with its schema
// (NameSchema, AppContentSchema). A counterexample whose input fails that self-check is a
// generator bug, not a product bug: fix the generator first.
//
// Windows are the sizes the player is opened in, from the 192×96 of FCU-01 to 3840 px a side,
// landscape and portrait, drawn at a limit about a third of the time. A zone is laid out as the
// stage lays it out: a canvas the display schema accepts, an optional content rectangle, a
// rotation and a zone of at least ABSOLUTE.minCanvasSidePx a side inside the content area, scaled
// to fit the window. The box is the one the player's own layoutBoxes
// (apps/player-web/src/core/layout-boxes.ts) gives, called here and not copied (PD-4, CMS-46).
// The app sees only its box's size, so any such size is a zone geometry the planner can hand it;
// a box under one CSS pixel is drawn again (the browser gives it no size to fit to).
import fc from 'fast-check';
import {
  ABSOLUTE,
  APP_TEXT_LIMITS,
  DATE_FORMATS,
  PAIRING_CODE_ALPHABET,
  ROTATIONS,
  TEXT_SIZES,
  TICKER_SPEEDS,
  manifestZones,
  type AppContent,
  type Canvas,
  type ManifestAppItemV3,
  type ManifestV5,
  type Rect,
  type Rotation,
} from '@tinnox/contracts';
import { effectiveContentRect } from '@tinnox/domain';
import { layoutBoxes } from '@tinnox/player-web/layout-boxes';
import type { ScreenCall } from './player-screens.ts';

/** An integer of [min, max], drawn at either limit about a third of the time. */
export function edgy(min: number, max: number): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 2, arbitrary: fc.integer({ min, max }) },
    { weight: 1, arbitrary: fc.constantFrom(min, max) },
  );
}

/** The characters of each script, one grapheme each (an emoji sequence is one entry). */
export const SCRIPTS: Readonly<Record<string, readonly string[]>> = {
  latin: [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  // The widest Latin letters: a run of them is the review's 120 W.
  wide: [...'WMQ@%'],
  digits: [...'0123456789-_./:?=&#'],
  cyrillic: [...'абвгдежзийклмнопрстуфхцчшщъыьэюяЖЩЮ'],
  greek: [...'αβγδεζηθικλμνξοπρστυφχψωΩΣ'],
  arabic: [...'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'],
  hebrew: [...'אבגדהוזחטיכלמנסעפצקרשת'],
  devanagari: [...'कखगघचछजझटठडढणतथदधनपफबभमयरलवशसह', 'कि', 'मा', 'नी'],
  thai: [...'กขคฆงจฉชซญฎฏฐณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ'],
  han: [...'漢字中文日本語東京大阪信息显示屏幕電視'],
  kana: [...'ひらがなカタカナあいうえお'],
  hangul: [...'한국어디스플레이화면'],
  emoji: ['😀', '🎉', '👍🏽', '👨‍👩‍👧', '🇦🇺', '❤️', '🏳️‍🌈'],
  accents: ['é', 'ñ', 'ä', 'ộ'],
};

const scriptArb = fc.constantFrom(...Object.values(SCRIPTS));

/** An ordinary word: one to twelve characters of one script. */
const wordArb = scriptArb.chain((script) =>
  fc.array(fc.constantFrom(...script), { minLength: 1, maxLength: 12 }).map((c) => c.join('')),
);

/**
 * One unbroken token of up to `max` characters: one character repeated, a run of one script's
 * characters, or a URL with no space (the review's message line).
 */
export function longTokenArb(max: number): fc.Arbitrary<string> {
  return fc.oneof(
    scriptArb.chain((script) =>
      fc.tuple(fc.constantFrom(...script), edgy(1, max)).map(([c, n]) => c.repeat(n)),
    ),
    scriptArb.chain((script) =>
      edgy(1, max).chain((n) =>
        fc.array(fc.constantFrom(...script), { minLength: n, maxLength: n }).map((c) => c.join('')),
      ),
    ),
    edgy(1, max).map((n) => `https://cdn.example.com/${'a'.repeat(n)}`),
  );
}

/** At most `max` UTF-16 units of `text`, cut between code points (never inside a pair), trimmed. */
function fit(text: string, max: number): string {
  let out = '';
  for (const point of text) {
    if (out.length + point.length > max) break;
    out += point;
  }
  return out.trim();
}

export interface TextOptions {
  /** At least one character (a required field). */
  readonly required?: boolean;
  /** Line feeds between words, at most this many (a multi-line field); none when absent. */
  readonly lines?: number;
}

/**
 * Text a field of at most `max` characters accepts: ordinary words, one long unbroken token, or
 * words with a long token among them.
 */
export function textArb(max: number, { required = false, lines = 0 }: TextOptions = {}) {
  const separator =
    lines > 0
      ? fc.oneof(
          { weight: 4, arbitrary: fc.constant(' ') },
          { weight: 1, arbitrary: fc.constant('\n') },
        )
      : fc.constant(' ');
  const words = fc
    .array(fc.tuple(wordArb, separator), { maxLength: 40 })
    .map((parts) => parts.flat().join(''));
  const arms = [
    words,
    longTokenArb(max),
    fc.tuple(words, longTokenArb(max), words).map((parts) => parts.join(' ')),
  ];
  // A multi-line field also gets one character of one script a line, up to `lines` line feeds
  // (cut to the field's length below): forty words never come near the most line feeds. A few
  // are drawn as often as any number, since about twenty already fill a canvas (render.ts).
  if (lines > 0) {
    const feedsArb = fc.oneof(fc.integer({ min: 1, max: Math.min(24, lines) }), edgy(1, lines));
    arms.push(
      fc
        .tuple(scriptArb, feedsArb)
        .chain(([script, feeds]) =>
          fc.array(fc.constantFrom(...script), { minLength: feeds + 1, maxLength: feeds + 1 }),
        )
        .map((chars) => chars.join('\n')),
    );
  }
  return fc
    .oneof(...arms)
    .map((text) => {
      // Keep at most `lines` line feeds: the rest become spaces.
      let feeds = 0;
      const limited = text.replace(/\n/g, () => (++feeds <= lines ? '\n' : ' '));
      return fit(limited, max);
    })
    .filter((text) => !required || text.length > 0);
}

/** A window the player is opened in. */
export interface Window {
  readonly width: number;
  readonly height: number;
}

/** The smallest window the player's screens must hold (FCU-01) and the largest side tried. */
export const WINDOW_LIMITS = { minWidth: 192, minHeight: 96, max: 3840 } as const;

/** Windows from 192×96 to 3840 px a side, landscape and portrait. */
export const windowArb: fc.Arbitrary<Window> = fc.record({
  width: edgy(WINDOW_LIMITS.minWidth, WINDOW_LIMITS.max),
  height: edgy(WINDOW_LIMITS.minHeight, WINDOW_LIMITS.max),
});

/** A note the player writes under a screen: none, empty, or a message of any length. */
const noteArb = fc.option(textArb(300), { nil: null });

/** A display name NameSchema accepts (1 to 120 characters, one line). */
export const displayNameArb = textArb(ABSOLUTE.maxNameLength, { required: true });

/** Every screen of `Screens`, with generated texts. */
export const screenCallArb: fc.Arbitrary<ScreenCall> = fc.oneof(
  textArb(300, { required: true }).map((text) => ({ screen: 'starting' as const, text })),
  noteArb.map((note) => ({ screen: 'unpaired' as const, note })),
  fc
    .record({
      code: fc
        .array(fc.constantFrom(...PAIRING_CODE_ALPHABET), { minLength: 8, maxLength: 8 })
        .map((c) => c.join('')),
      secondsLeft: edgy(0, 3600),
      note: noteArb,
    })
    .map((call) => ({ screen: 'pairing' as const, ...call })),
  fc
    .record({ displayName: displayNameArb, detail: textArb(300, { required: true }) })
    .map((call) => ({ screen: 'slate' as const, ...call })),
  fc
    .option(displayNameArb, { nil: null })
    .map((displayName) => ({ screen: 'revoked' as const, displayName })),
  fc.constant({ screen: 'standby' as const }),
  fc
    .record({ title: textArb(120, { required: true }), detail: textArb(300, { required: true }) })
    .map((call) => ({ screen: 'fatal' as const, ...call })),
);

const colourArb = fc
  .array(fc.constantFrom(...'0123456789abcdef'), { minLength: 6, maxLength: 6 })
  .map((c) => `#${c.join('')}`);
const style = { textColour: colourArb, backgroundColour: colourArb };

/** 'YYYY-MM-DDTHH:mm' of an instant between 2020 and 2035, as LocalDateTimeSchema accepts it. */
const localDateTimeArb = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 11, 31) })
  .map((ms) => new Date(ms).toISOString().slice(0, 16));

/** The Text app's message: line feeds anywhere, as many as its length holds. */
export const messageArb = textArb(APP_TEXT_LIMITS.body, { lines: APP_TEXT_LIMITS.body });

/**
 * The look of a Text app (CMS-200): none in half of the cases, as every app saved before it has and
 * the only kind while MANIFEST_V8_ENABLED is off; otherwise any of its three settings.
 */
export const textLookArb = fc.oneof(
  fc.constant({}),
  fc.record(
    {
      textSize: fc.constantFrom(...TEXT_SIZES),
      textWeight: fc.constant('normal' as const),
      textAlign: fc.constantFrom('left' as const, 'right' as const),
    },
    { requiredKeys: [] },
  ),
);

/**
 * Each built-in app with settings its schema accepts. The Text app's message may have as many
 * line feeds as its length holds (the field sets no other limit).
 */
export function appContentArb(): fc.Arbitrary<AppContent> {
  return fc.oneof(
    fc
      .record({
        hourCycle: fc.constantFrom('12' as const, '24' as const),
        showSeconds: fc.boolean(),
        ...style,
      })
      .map((settings) => ({ type: 'clock' as const, settings })),
    fc
      .record({ format: fc.constantFrom(...DATE_FORMATS), ...style })
      .map((settings) => ({ type: 'date' as const, settings })),
    fc
      .record({
        target: localDateTimeArb,
        label: textArb(APP_TEXT_LIMITS.countdownLabel),
        finishedText: textArb(APP_TEXT_LIMITS.finishedText, { required: true }),
        showSeconds: fc.boolean(),
        ...style,
      })
      .map((settings) => ({ type: 'countdown' as const, settings })),
    fc
      .record({
        text: textArb(APP_TEXT_LIMITS.tickerText, { required: true }),
        speed: fc.constantFrom(...TICKER_SPEEDS),
        ...style,
      })
      .map((settings) => ({ type: 'ticker' as const, settings })),
    fc
      .record({
        content: textArb(APP_TEXT_LIMITS.qrContent, { required: true }),
        caption: textArb(APP_TEXT_LIMITS.qrCaption),
        ...style,
      })
      .map((settings) => ({ type: 'qr' as const, settings })),
    fc
      .tuple(
        fc.record({ heading: textArb(APP_TEXT_LIMITS.heading), body: messageArb, ...style }),
        textLookArb,
      )
      .map(([text, look]) => ({ ...text, ...look }))
      .filter((s) => s.heading !== '' || s.body !== '')
      .map((settings) => ({ type: 'text' as const, settings })),
  );
}

/** What an app is drawn with besides its settings: the clock, the site's zone, reduced motion. */
export interface AppEnvCase {
  readonly now: number;
  readonly timeZone: string | null;
  readonly reducedMotion: boolean;
}

export const appEnvArb: fc.Arbitrary<AppEnvCase> = fc.record({
  now: fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 11, 31) }),
  timeZone: fc.constantFrom('Australia/Melbourne', 'UTC', 'America/New_York', 'Asia/Kolkata', null),
  reducedMotion: fc.boolean(),
});

/** A zone as the stage lays it out: the inputs, and the box the app is drawn in (CSS px). */
export interface ZoneCase {
  readonly window: Window;
  readonly canvas: Canvas;
  readonly contentRect: Rect | null;
  readonly rotation: Rotation;
  readonly zone: Rect;
  readonly box: { readonly width: number; readonly height: number };
}

const MIN_SIDE = ABSOLUTE.minCanvasSidePx;

/** One span of `total`: a start and a length of at least `least`, ending inside it. */
function span(total: number, least: number): fc.Arbitrary<{ start: number; length: number }> {
  return edgy(least, total).chain((length) =>
    edgy(0, total - length).map((start) => ({ start, length })),
  );
}

/** The one app a zone is drawn with; any app does, the arithmetic does not look at it. */
const CLOCK: ManifestAppItemV3 = {
  kind: 'app',
  appId: '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02',
  durationMs: 10_000,
  content: {
    type: 'clock',
    settings: {
      hourCycle: '12',
      showSeconds: false,
      textColour: '#ffffff',
      backgroundColour: '#000000',
    },
  },
};

/**
 * The box of `zone` in `window`, from the player's own layoutBoxes (PD-4, card CMS-46): a
 * manifest of one zone, which ManifestV5Schema refuses (two at least) and layoutBoxes does not
 * parse. Edges are rounded, not sizes, as the stage does.
 */
function zoneBox(
  window: Window,
  canvas: Canvas,
  contentRect: Rect | null,
  rotation: Rotation,
  zone: Rect,
): { width: number; height: number } {
  const manifest: ManifestV5 = {
    schemaVersion: 5,
    publicationId: '2d6a1f0e-6a43-4a43-9d2f-3b7c1a0e5f01',
    displayId: '0b5d7c1e-3f0a-4c58-9a51-6f2f6f3d9a01',
    createdAt: '2026-11-14T01:00:00.000Z',
    canvas,
    contentRect,
    muted: true,
    timeZone: 'UTC',
    transition: 'cut',
    shuffle: false,
    rotation,
    workingHours: null,
    assets: [CLOCK],
    zones: [{ rect: zone, count: 1, transition: 'cut', shuffle: false }],
  };
  const views = new Map(manifestZones(manifest).map((view, index) => [index, view]));
  const placed = layoutBoxes(manifest, views, window, contentRect)?.boxes.get(0);
  // layoutBoxes is null only for a stage of no size; windowArb starts at 192x96.
  if (placed === undefined) throw new Error('layoutBoxes placed no zone in a window of size');
  return { width: placed.width, height: placed.height };
}

export const zoneArb: fc.Arbitrary<ZoneCase> = fc
  .record({
    window: windowArb,
    canvas: fc.record({
      width: edgy(MIN_SIDE, ABSOLUTE.maxCanvasSidePx),
      height: edgy(MIN_SIDE, ABSOLUTE.maxCanvasSidePx),
    }),
    rotation: fc.constantFrom(...ROTATIONS),
  })
  .chain(({ window, canvas, rotation }) =>
    fc
      .option(
        fc
          .tuple(span(canvas.width, MIN_SIDE), span(canvas.height, MIN_SIDE))
          .map(([h, v]) => ({ x: h.start, y: v.start, width: h.length, height: v.length })),
        { nil: null },
      )
      .chain((contentRect) => {
        const area = effectiveContentRect(canvas, contentRect);
        return fc.tuple(span(area.width, MIN_SIDE), span(area.height, MIN_SIDE)).map(([h, v]) => {
          const zone = {
            x: area.x + h.start,
            y: area.y + v.start,
            width: h.length,
            height: v.length,
          };
          return {
            window,
            canvas,
            contentRect,
            rotation,
            zone,
            box: zoneBox(window, canvas, contentRect, rotation, zone),
          };
        });
      }),
  )
  .filter(({ box }) => box.width >= 1 && box.height >= 1);

/**
 * A whole canvas of the shapes FCU-02 names (a 1920×1080 or 1080×1920 screen, a 1280×384 strip)
 * and everything between: a short side of 384 to 2160 px and a long side of 16:9 of it or more,
 * up to 3840, either way round.
 */
export const wideCanvasArb: fc.Arbitrary<{ width: number; height: number }> = edgy(384, 2160)
  .chain((short) =>
    fc.record({
      short: fc.constant(short),
      long: edgy(Math.ceil((16 / 9) * short), WINDOW_LIMITS.max),
      portrait: fc.boolean(),
    }),
  )
  .map(({ short, long, portrait }) =>
    portrait ? { width: short, height: long } : { width: long, height: short },
  );
