import {
  APP_TYPES,
  AppContentSchema,
  DirectorySettingsSchema,
  TEXT_LOOK_KEYS,
  type AppContent,
  type AppDto,
  type TextSettings,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  APP_TYPE_DESCRIPTIONS,
  APP_TYPE_LABELS,
  appDraftFromDto,
  appErrorFields,
  appErrorsFromApi,
  appFieldLabel,
  appIsDirty,
  textPreviewShapes,
  contrastGuidance,
  contrastWarning,
  countdownPassed,
  dateFormatLabel,
  defaultContent,
  filterAppList,
  inUsePlaylistNames,
  isTimeBased,
  offersTextLook,
  previewPixels,
  previewShapes,
  previewZoneNote,
  sameOnceTidied,
  sizeFitGuidance,
  TEXT_LOOK,
  textLookOf,
  usedInLabel,
  validateAppDraft,
  withTextLook,
  type AppDraft,
} from './apps.ts';
import { guidanceText } from './guidance.ts';
import { INCOMPLETE_DATE_TIME } from './mediaDetailDraft.ts';
import { app, ID } from './mediaLibrary.test-support.ts';

const NOW = new Date(2026, 10, 16, 14, 30).getTime();

function withContent(content: AppContent, change: Partial<AppDto> = {}): AppDto {
  return app(1, { content, ...change });
}

function edit(saved: AppDto, change: Partial<AppDraft>): AppDraft {
  return { ...appDraftFromDto(saved), ...change };
}

describe('app types', () => {
  it('has words and a valid starting content for every type', () => {
    for (const type of APP_TYPES) {
      expect(APP_TYPE_LABELS[type]).not.toBe('');
      expect(APP_TYPE_DESCRIPTIONS[type]).toMatch(/\.$/);
      const content = defaultContent(type, NOW);
      expect(content.type).toBe(type);
      expect(AppContentSchema.safeParse(content).success, type).toBe(true);
      expect(content.settings.textColour).toBe('#ffffff');
      expect(content.settings.backgroundColour).toBe('#000000');
    }
    expect(APP_TYPE_LABELS.qr).toBe('QR code');
    expect(APP_TYPE_LABELS.directory).toBe('Directory');
    expect(
      DirectorySettingsSchema.safeParse(defaultContent('directory', NOW).settings).success,
    ).toBe(true);
    expect(isTimeBased('countdown')).toBe(true);
    expect(isTimeBased('ticker')).toBe(false);
    expect(previewZoneNote('Australia/Perth')).toBe(
      'Times in this preview use this computer’s time zone (Australia/Perth). Each screen uses its site’s time zone.',
    );
  });

  it('starts a countdown 7 days ahead at 09:00 local time', () => {
    const content = defaultContent('countdown', NOW);
    expect(content).toMatchObject({
      settings: { target: '2026-11-23T09:00', label: 'Opening in', finishedText: 'Now open' },
    });
    expect(countdownPassed('2026-11-23T09:00', NOW)).toBe(false);
    expect(countdownPassed('2026-11-16T14:30', NOW)).toBe(true);
    expect(countdownPassed(INCOMPLETE_DATE_TIME, NOW)).toBe(false);
  });

  it('labels each date format with today written that way', () => {
    expect(dateFormatLabel('long', NOW)).toMatch(/Monday.*16.*November.*2026/);
    expect(dateFormatLabel('numeric', NOW)).toBe('16/11/2026');
  });
});

describe('the app draft', () => {
  const saved = withContent(defaultContent('ticker', NOW), { description: 'Foyer' });

  it('is clean as loaded and ignores spaces at the ends', () => {
    expect(appIsDirty(appDraftFromDto(saved), saved)).toBe(false);
    expect(appIsDirty(edit(saved, { name: ` ${saved.name} ` }), saved)).toBe(false);
    expect(appIsDirty(edit(saved, { description: 'Foyer ' }), saved)).toBe(false);
    expect(validateAppDraft(appDraftFromDto(saved), saved)).toEqual({ ok: true, value: null });
  });

  it('sends only what changed', () => {
    const content: AppContent = {
      type: 'ticker',
      settings: { ...defaultContent('ticker', NOW).settings, speed: 'fast' },
    } as AppContent;
    expect(validateAppDraft(edit(saved, { content }), saved)).toEqual({
      ok: true,
      value: { content },
    });
    expect(validateAppDraft(edit(saved, { name: 'Lobby', description: '' }), saved)).toEqual({
      ok: true,
      value: { name: 'Lobby', description: null },
    });
  });

  it('says what to fix in plain words', () => {
    const ticker = edit(saved, {
      name: ' ',
      content: {
        type: 'ticker',
        settings: { ...defaultContent('ticker', NOW).settings, text: '' },
      },
    } as Partial<AppDraft>);
    expect(validateAppDraft(ticker, saved)).toEqual({
      ok: false,
      errors: { name: 'Enter a name.', text: 'Enter the text to scroll.' },
    });

    const qr = withContent(defaultContent('qr', NOW));
    const emptyQr = edit(qr, {
      content: { type: 'qr', settings: { ...defaultContent('qr', NOW).settings, content: ' ' } },
    } as Partial<AppDraft>);
    expect(validateAppDraft(emptyQr, qr)).toMatchObject({
      errors: { content: 'Enter what the code should hold, such as a web address.' },
    });

    const text = withContent(defaultContent('text', NOW));
    const blank = edit(text, {
      content: {
        type: 'text',
        settings: { heading: '', body: '', textColour: '#ffffff', backgroundColour: '#000000' },
      },
    });
    expect(validateAppDraft(blank, text)).toMatchObject({
      errors: { heading: 'Enter a heading or a message.' },
    });

    const countdown = withContent(defaultContent('countdown', NOW));
    const settings = defaultContent('countdown', NOW).settings;
    const broken = edit(countdown, {
      content: {
        type: 'countdown',
        settings: {
          ...settings,
          target: INCOMPLETE_DATE_TIME,
          finishedText: '',
          label: 'x'.repeat(61),
        },
      },
    } as Partial<AppDraft>);
    expect(validateAppDraft(broken, countdown)).toMatchObject({
      errors: {
        target: 'Enter a full date and time, year 1000 or later.',
        finishedText: 'Enter what to show when the countdown ends.',
        label: 'Use at most 60 characters.',
      },
    });

    const tab = edit(saved, {
      content: {
        type: 'ticker',
        settings: { ...defaultContent('ticker', NOW).settings, text: 'a\tb' },
      },
    } as Partial<AppDraft>);
    expect(validateAppDraft(tab, saved)).toMatchObject({
      errors: { text: 'Remove the tabs, line breaks or hidden direction characters.' },
    });
  });

  it('takes a setting typed back with spaces or other line endings as no change', () => {
    const settings = defaultContent('ticker', NOW).settings;
    const { text } = settings as { text: string };
    const spaced = edit(saved, {
      content: { type: 'ticker', settings: { ...settings, text: ` ${text}\r\n` } },
    } as Partial<AppDraft>);
    expect(appIsDirty(spaced, saved)).toBe(false);
    const other = edit(saved, {
      content: { type: 'ticker', settings: { ...settings, text: `${text}!` } },
    } as Partial<AppDraft>);
    expect(appIsDirty(other, saved)).toBe(true);
  });

  it('compares nested settings once every string is tidied, and keys in any order', () => {
    const stored = {
      title: 'Lobby',
      columns: [{ kind: 'text', header: 'Tenant' }],
      rows: [['Acme Pty Ltd'], ['Brightside\nLegal']],
      rowSlots: 26,
    };
    const typed = {
      rowSlots: 26,
      rows: [[' Acme Pty Ltd '], ['Brightside\r\nLegal\r\n']],
      columns: [{ header: 'Tenant ', kind: 'text' }],
      title: 'Lobby',
    };
    expect(sameOnceTidied(typed, stored)).toBe(true);
    expect(sameOnceTidied(stored, { ...stored, rows: [['Acme Pty Ltd'], ['Brightside']] })).toBe(
      false,
    );
    expect(sameOnceTidied(stored, { ...stored, rows: [...stored.rows].reverse() })).toBe(false);
    expect(sameOnceTidied(stored, { ...stored, rowSlots: 27 })).toBe(false);
    expect(sameOnceTidied({ showSeconds: true }, { showSeconds: false })).toBe(false);
  });

  it("files a directory's errors on its cells and rows, in the order of the form", () => {
    const saved = withContent(defaultContent('directory', NOW));
    if (saved.content.type !== 'directory') throw new Error('not a directory');
    const settings = saved.content.settings;
    const check = (change: Partial<typeof settings>) =>
      validateAppDraft(
        edit(saved, { content: { type: 'directory', settings: { ...settings, ...change } } }),
        saved,
      );
    expect(check({ title: 'x'.repeat(81), rows: [['1', 'Tab\there']] })).toEqual({
      ok: false,
      errors: {
        title: 'Use at most 80 characters.',
        'rows.0.1': 'Remove the tabs, line breaks or hidden direction characters.',
      },
    });
    // A header too long (from an import) at its own column's header, in characters.
    expect(
      check({
        columns: settings.columns.map((column, at) =>
          at === 1 ? { ...column, header: 'x'.repeat(41) } : column,
        ),
      }),
    ).toEqual({ ok: false, errors: { 'columns.1.header': 'Use at most 40 characters.' } });
    // Rows and columns are counted as such.
    expect(
      check({
        rows: Array.from({ length: 101 }, () => ['1', 'Acme']),
        columns: Array.from({ length: 4 }, () => ({ kind: 'text' as const, header: '' })),
      }),
    ).toMatchObject({
      ok: false,
      errors: { rows: 'Use at most 100 rows.', columns: 'Use at most 3 columns.' },
    });
    // The rules across cells, once every cell passes on its own.
    expect(
      check({
        columns: [{ kind: 'arrow', header: '' }, ...settings.columns],
        rows: [
          ['north', '1', 'Acme'],
          ['up', '3'],
        ],
      }),
    ).toEqual({
      ok: false,
      errors: {
        'rows.0.0': 'Choose an arrow.',
        'rows.1': 'Each row needs 3 cells, one per column.',
      },
    });
    const errors = { title: 't', 'rows.0.0': 'a', 'rows.1.2': 'b', 'rows.2': 'c' };
    expect(
      appErrorFields({
        ...errors,
        'rows.10.0': 'x',
        name: 'y',
        'columns.2.header': 'z',
        'columns.0.header': 'z',
        columns: 'z',
      }),
    ).toEqual([
      'name',
      'title',
      'columns',
      'columns.0.header',
      'columns.2.header',
      'rows.0.0',
      'rows.1.2',
      'rows.2',
      'rows.10.0',
    ]);
    expect(['rows.1.2', 'rows.2', 'title', 'columns.1.header'].map(appFieldLabel)).toEqual([
      'Row 2, column 3',
      'Row 3',
      'Title',
      'Column 2 header',
    ]);
  });

  it('puts a server refusal at its field', () => {
    expect(
      appErrorsFromApi([
        { path: 'content.settings.text', message: 'too long' },
        { path: 'content.type', message: "An app's type cannot be changed." },
        { path: 'name', message: '' },
      ]),
    ).toEqual({
      text: 'The server refused this value: too long',
      form: "The server refused this value: An app's type cannot be changed.",
      name: 'The server refused this value.',
    });
    expect(
      appErrorsFromApi([
        { path: 'content.settings.rows.3.1', message: 'too long' },
        { path: 'content.settings.rows.4', message: 'each row needs 2 cells, one per column' },
        { path: 'content.settings.columns.1.header', message: 'too long' },
      ]),
    ).toEqual({
      'columns.1.header': 'The server refused this value: too long',
      'rows.3.1': 'The server refused this value: too long',
      'rows.4': 'The server refused this value: each row needs 2 cells, one per column',
    });
    expect(
      inUsePlaylistNames([
        { path: 'playlist', message: 'Foyer loop' },
        { path: 'other', message: 'x' },
      ]),
    ).toEqual(['Foyer loop']);
  });
});

describe("a text app's size, weight and alignment (CMS-200)", () => {
  const settings = {
    heading: 'Welcome',
    body: 'Please sign in',
    textColour: '#ffffff',
    backgroundColour: '#000000',
  };
  const saved = withContent({ type: 'text', settings });
  const look = (s: TextSettings) => TEXT_LOOK.map((choice) => textLookOf(s, choice));

  it('reads an app saved before the choices as automatic, bold and centred', () => {
    expect(look(settings)).toEqual(['auto', 'bold', 'centre']);
    expect(
      look({ ...settings, textSize: 'large', textWeight: 'normal', textAlign: 'left' }),
    ).toEqual(['large', 'normal', 'left']);
  });

  it('is offered while it is switched on, else while the saved app or the form has one', () => {
    const plain = { type: 'text', settings } as const;
    const large = { type: 'text', settings: { ...settings, textSize: 'large' } } as const;
    expect(offersTextLook(true, plain, plain)).toBe(true);
    expect(offersTextLook(false, plain, plain)).toBe(false);
    expect(offersTextLook(false, large, plain)).toBe(true);
    expect(offersTextLook(false, plain, large)).toBe(true);
    const clock = app(1).content;
    expect(clock.type).not.toBe('text');
    expect(offersTextLook(true, clock, clock)).toBe(false);
  });

  it('sends a choice, and nothing once the choice is put back', () => {
    for (const choice of TEXT_LOOK) {
      for (const { value } of choice.options) {
        const chosen = withTextLook(settings, choice, value);
        const draft = edit(saved, { content: { type: 'text', settings: chosen } });
        expect(textLookOf(chosen, choice)).toBe(value);
        if (value === choice.unset) {
          expect(chosen).toEqual(settings);
          expect(Object.keys(chosen)).toEqual(Object.keys(settings));
          expect(appIsDirty(draft, saved)).toBe(false);
        } else {
          expect(validateAppDraft(draft, saved)).toEqual({
            ok: true,
            value: { content: { type: 'text', settings: { ...settings, [choice.key]: value } } },
          });
        }
        // From any other choice, the one before it leaves nothing behind.
        const back = withTextLook(chosen, choice, choice.unset);
        expect(appIsDirty(edit(saved, { content: { type: 'text', settings: back } }), saved)).toBe(
          false,
        );
      }
    }
  });

  it('offers exactly what the contract takes', () => {
    expect(TEXT_LOOK.map((choice) => choice.key)).toEqual([...TEXT_LOOK_KEYS]);
    for (const choice of TEXT_LOOK) {
      expect(choice.options.filter(({ value }) => value === choice.unset)).toHaveLength(1);
      for (const { value } of choice.options) {
        const content = { type: 'text', settings: { ...settings, [choice.key]: value } };
        expect(AppContentSchema.safeParse(content).success, value).toBe(value !== choice.unset);
      }
    }
  });

  it('names each choice in the error summary', () => {
    const errors = appErrorsFromApi(
      TEXT_LOOK_KEYS.map((key) => ({ path: `content.settings.${key}`, message: 'not known' })),
    );
    expect(appErrorFields(errors).map(appFieldLabel)).toEqual(['Text size', 'Weight', 'Alignment']);
  });
});

describe('style and preview', () => {
  it('warns below 4.5:1 and never rounds up to the threshold', () => {
    expect(contrastWarning('#ffffff', '#000000')).toBeNull();
    expect(contrastWarning('#777777', '#ffffff')).toBe(
      'The text and background colours are hard to tell apart (4.4:1). Choose colours with more contrast; 4.5:1 or more reads well from a distance.',
    );
    expect(contrastWarning('#ffffff', '#ffffff')).toContain('(1.0:1)');
    expect(contrastWarning('red', '#000000')).toBeNull();
  });

  it('gives a role that cannot change the colours the fact, not an instruction', () => {
    expect(contrastWarning('#777777', '#ffffff', true)).toBe(
      'The text and background colours are hard to tell apart (4.4:1). 4.5:1 or more reads well from a distance.',
    );
    expect(contrastWarning('#ffffff', '#000000', true)).toBeNull();
  });

  it("names a directory's colour pair in its warning", () => {
    expect(contrastWarning('#777777', '#ffffff', false, 'title text and title bar')).toBe(
      'The title text and title bar colours are hard to tell apart (4.4:1). Choose colours with more contrast; 4.5:1 or more reads well from a distance.',
    );
  });

  it('says the contrast warning as a fact, an action and what reads well (SCR-18)', () => {
    expect(contrastGuidance('#ffffff', '#000000')).toBeNull();
    expect(contrastGuidance('#777777', '#ffffff')).toEqual({
      fact: 'The text and background colours are hard to tell apart (4.4:1).',
      action: 'Choose colours with more contrast; 4.5:1 or more reads well from a distance.',
      otherwise: '4.5:1 or more reads well from a distance.',
    });
  });

  it('offers landscape, portrait, square and each screen with its content rectangle', () => {
    const shapes = previewShapes([
      {
        id: ID(3),
        name: 'Foyer',
        canvas: { width: 3840, height: 480 },
        contentRect: { x: 0, y: 0, width: 1920, height: 480 },
        defaultFit: 'cover',
      },
    ]);
    expect(shapes.map((shape) => shape.label)).toEqual([
      'Landscape 1920 × 1080',
      'Portrait 1080 × 1920',
      'Square 1080 × 1080',
      'Foyer · 3840 × 480',
    ]);
    expect(shapes.map((shape) => shape.defaultFit)).toEqual([
      undefined,
      undefined,
      undefined,
      'cover',
    ]);
    expect(shapes[3]?.shape.contentRect).toEqual({ x: 0, y: 0, width: 1920, height: 480 });
  });

  it('offers a text app two strips as well, before the screens (CMS-200)', () => {
    const shapes = textPreviewShapes([
      {
        id: ID(3),
        name: 'Foyer',
        canvas: { width: 3840, height: 480 },
        contentRect: null,
        defaultFit: 'contain',
      },
    ]);
    expect(shapes.map((shape) => shape.label)).toEqual([
      'Landscape 1920 × 1080',
      'Portrait 1080 × 1920',
      'Square 1080 × 1080',
      'Wide strip 1920 × 162',
      'Tall strip 480 × 1080',
      'Foyer · 3840 × 480',
    ]);
    expect(shapes[3]?.shape.canvas).toEqual({ width: 1920, height: 162 });
  });

  it('lays a text app with a size out in the pixels of its content area (CMS-200)', () => {
    const settings = {
      heading: 'Hi',
      body: '',
      textColour: '#ffffff',
      backgroundColour: '#000000',
    };
    const plain = { type: 'text', settings } as const;
    const sized = { type: 'text', settings: { ...settings, textSize: 'large' } } as const;
    const canvas = { width: 3840, height: 480 };
    const contentRect = { x: 0, y: 0, width: 1920, height: 480 };
    const shape = { canvas, contentRect: null, contentRectOutOfBounds: false };
    expect(previewPixels(sized, shape)).toEqual(canvas);
    expect(previewPixels(sized, { ...shape, contentRect })).toEqual(contentRect);
    // Every other app is laid out in the frame itself, as before.
    expect(previewPixels(plain, shape)).toBeUndefined();
    expect(previewPixels(app(1).content, shape)).toBeUndefined();
  });

  it('names the size that does not fit, and a smaller one only where there is one (CMS-200)', () => {
    const sized = (textSize?: 'small' | 'medium' | 'large'): AppContent => ({
      type: 'text',
      settings: {
        heading: 'Hi',
        body: '',
        textColour: '#ffffff',
        backgroundColour: '#000000',
        ...(textSize === undefined ? {} : { textSize }),
      },
    });
    const said = (
      content: AppContent,
      fit: Parameters<typeof sizeFitGuidance>[1],
      canEdit = true,
    ) => {
      const guided = sizeFitGuidance(content, fit);
      return guided === null ? null : guidanceText(guided, canEdit);
    };
    expect(said(sized('large'), 'smaller')).toBe(
      'The text does not fit at Large on this screen shape, so it is shown smaller. Choose a smaller size, shorten the text or preview another shape.',
    );
    expect(said(sized('medium'), 'split')).toBe(
      'A word does not fit on one line at Medium on this screen shape, so it is split. Choose a smaller size, shorten the text or preview another shape.',
    );
    expect(said(sized('large'), 'split-smaller')).toBe(
      'A word does not fit on one line at Large on this screen shape, so it is split and the text is shown smaller. Choose a smaller size, shorten the text or preview another shape.',
    );
    expect(said(sized('small'), 'smaller')).toBe(
      'The text does not fit at Small on this screen shape, so it is shown smaller. Shorten the text or preview another shape.',
    );
    expect(said(sized('small'), 'split', false)).toBe(
      'A word does not fit on one line at Small on this screen shape, so it is split. Preview another shape to compare.',
    );
    expect(said(sized('large'), 'fits')).toBeNull();
    expect(said(sized(), 'smaller')).toBeNull();
    expect(said(defaultContent('clock', NOW), 'smaller')).toBeNull();
  });
});

describe('the list', () => {
  it('filters by search and type and says where an app is used', () => {
    const apps = [
      app(1, { name: 'Lobby clock' }),
      withContent(defaultContent('qr', NOW), {
        id: ID(2),
        name: 'Menu code',
        description: 'Lobby',
      }),
    ];
    expect(filterAppList(apps, 'lobby', null)).toHaveLength(2);
    expect(filterAppList(apps, 'lobby', 'qr').map((item) => item.id)).toEqual([ID(2)]);
    expect(usedInLabel(0)).toBe('Not used');
    expect(usedInLabel(1)).toBe('1 playlist');
    expect(usedInLabel(2)).toBe('2 playlists');
  });
});
