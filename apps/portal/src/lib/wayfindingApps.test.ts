import { wayfindingKioskFits } from '@tinnox/app-render';
import type { WayfindingMapDto } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { wayfindingApp } from './mediaLibrary.test-support.ts';
import {
  appErrorsFromApi,
  appPatchOf,
  CATEGORY_LABELS,
  chooseMapDraft,
  EMPTY_APP_DRAFT,
  facingName,
  FACING_POINTS,
  newAppBody,
  publishedMaps,
  screenDescription,
  appDraftFromDto,
  LOWER_EDGE_HINT,
  MAPS_IN_TWO_ZONES,
  touchSizeNote,
  touchWithWebNote,
  withoutErrorsOf,
  type WayfindingAppDraft,
} from './wayfindingApps.ts';
import { WAYFINDING_V2_CATEGORIES } from '@tinnox/contracts';

const MAP_ID = '88888888-1111-4111-8111-111111111111';
const filled: WayfindingAppDraft = {
  ...EMPTY_APP_DRAFT,
  name: ' Foyer map ',
  mapId: MAP_ID,
  hereRef: 'gate',
  facingText: '90',
};

describe('the directions a member chooses by name', () => {
  it('has the eight points of the compass in order, each a whole number of degrees', () => {
    expect(FACING_POINTS.map((point) => point.degrees)).toEqual([
      0, 45, 90, 135, 180, 225, 270, 315,
    ]);
    expect(FACING_POINTS.map((point) => point.name)).toEqual([
      'North',
      'North-east',
      'East',
      'South-east',
      'South',
      'South-west',
      'West',
      'North-west',
    ]);
  });

  it('names a point, and says the degrees for any other direction', () => {
    expect(facingName(90)).toBe('East');
    expect(facingName(100)).toBe('100° clockwise from north');
  });
});

describe('the maps a member can choose', () => {
  const map = (n: number, publishedVersionId: string | null): WayfindingMapDto => ({
    id: `${String(n).repeat(8)}-1111-4111-8111-111111111111`,
    name: `Map ${String(n)}`,
    publicTitle: 'Title',
    siteId: null,
    publishedVersionId,
    versionCount: 1,
    activeLinkCount: 0,
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T01:00:00.000Z',
  });

  it('keeps the published maps only, by name', () => {
    const maps = [map(3, null), map(2, 'v'.repeat(1)), map(1, 'v')];
    expect(publishedMaps(maps).map((item) => item.name)).toEqual(['Map 1', 'Map 2']);
  });

  it('chooses the place and the link again when the map changes', () => {
    expect(chooseMapDraft({ ...filled, linkId: 'l' }, 'other')).toMatchObject({
      mapId: 'other',
      hereRef: '',
      linkId: '',
    });
  });
});

describe('what the member typed becomes the body of the routes', () => {
  it('makes the body of a create, trimmed, with no categories meaning all', () => {
    const made = newAppBody(filled);
    expect(made).toEqual({
      ok: true,
      value: {
        name: 'Foyer map',
        mapId: MAP_ID,
        hereRef: 'gate',
        facingDegrees: 90,
        categories: [],
        linkId: null,
      },
    });
  });

  it('keeps a description, and the categories and the link chosen', () => {
    const made = newAppBody({
      ...filled,
      description: ' Near the lifts ',
      categories: ['food'],
      linkId: 'ab',
    });
    expect(made).toMatchObject({
      ok: true,
      value: { description: 'Near the lifts', categories: ['food'], linkId: 'ab' },
    });
  });

  it('says what is missing, at its field, in one sentence', () => {
    const made = newAppBody({ ...EMPTY_APP_DRAFT, facingText: '' });
    expect(made).toEqual({
      ok: false,
      errors: {
        name: 'Enter a name.',
        mapId: 'Choose one of your published maps.',
        hereRef: 'Choose the place the screen stands at.',
        facingDegrees: 'Enter a whole number of degrees from 0 to 359.',
      },
    });
  });

  it('refuses a direction that is not a whole number from 0 to 359', () => {
    for (const text of ['360', '-1', '1.5', 'north', '']) {
      const made = newAppBody({ ...filled, facingText: text });
      expect(made.ok, text).toBe(false);
    }
    expect(newAppBody({ ...filled, facingText: '359' }).ok).toBe(true);
    expect(newAppBody({ ...filled, facingText: '0' }).ok).toBe(true);
  });

  it('sends only what changed since the app was opened, and nothing when nothing did', () => {
    const stored = wayfindingApp(3, { name: 'Foyer map', mapId: MAP_ID, hereRef: 'gate' });
    const draft = appDraftFromDto(stored);
    expect(appPatchOf(draft, stored)).toEqual({ ok: true, value: null });
    expect(appPatchOf({ ...draft, name: 'Lift lobby' }, stored)).toEqual({
      ok: true,
      value: { name: 'Lift lobby' },
    });
    expect(appPatchOf({ ...draft, facingText: '180', categories: ['food'] }, stored)).toEqual({
      ok: true,
      value: { facingDegrees: 180, categoryChanges: { add: ['food'], remove: [] } },
    });
    // A description cleared is a change to nothing; a link taken off is a change to null.
    const linked = wayfindingApp(4, { linkId: 'cc'.repeat(16), description: 'x' });
    expect(appPatchOf({ ...appDraftFromDto(linked), linkId: '', description: '' }, linked)).toEqual(
      {
        ok: true,
        value: { description: null, linkId: null },
      },
    );
  });
});

describe('the categories an edit sends (D24)', () => {
  it('are the ones switched on and off since the app was opened, so a colleague’s stay', () => {
    const stored = wayfindingApp(3, { categories: ['food', 'leisure'] });
    const edited = (categories: WayfindingAppDraft['categories']) =>
      appPatchOf({ ...appDraftFromDto(stored), categories }, stored);
    expect(edited(['health', 'food'])).toEqual({
      ok: true,
      value: { categoryChanges: { add: ['health'], remove: ['leisure'] } },
    });
    // The last ones switched off: the directory then lists every category.
    expect(edited([])).toEqual({
      ok: true,
      value: { categoryChanges: { add: [], remove: ['food', 'leisure'] } },
    });
    // The same ones in another order are no change.
    expect(edited(['leisure', 'food'])).toEqual({ ok: true, value: null });
  });
});

describe('the touch setting in the form', () => {
  const on: WayfindingAppDraft = { ...filled, touch: true, panelText: '43' };

  it('starts off, with the idle time a minute and no size, and a create then says nothing of it', () => {
    expect(EMPTY_APP_DRAFT).toMatchObject({
      touch: false,
      idleText: '60',
      panelText: '',
      lowerEdgeText: '',
    });
    const made = newAppBody({ ...filled, idleText: 'x', panelText: 'y' });
    expect(made.ok && 'touch' in made.value).toBe(false);
  });

  it('gives the three mounting heights: 800 mm, 850 mm for a short panel, 830 mm for an upright one of 350 to under 385 mm', () => {
    // Michael, 24 December 2026, with the bounds of the installation page (fable-kiosk): on an
    // upright panel of this height the keys' lift gives way to the map, and 830 mm puts the keys
    // and "Done" inside 900 to 1,100 mm.
    expect(LOWER_EDGE_HINT).toContain('Mount the panel at 800 mm');
    expect(LOWER_EDGE_HINT).toContain('at 850 mm when it is less than 350 mm tall');
    expect(LOWER_EDGE_HINT).toContain(
      'at 830 mm when it stands upright and is 350 to under 385 mm tall (a 16:9 panel of 15.9 to 17.3 inches)',
    );
    // The inches the hint names are the millimetres it names: an upright 16:9 panel is as tall
    // as its long side.
    const tallMm = (inches: number) => (inches * 25.4 * 16) / Math.sqrt(16 * 16 + 9 * 9);
    expect(tallMm(15.8)).toBeLessThan(350);
    expect(tallMm(15.9)).toBeGreaterThanOrEqual(350);
    expect(tallMm(17.3)).toBeLessThan(385);
    expect(tallMm(17.4)).toBeGreaterThanOrEqual(385);
  });

  it('sends the size typed in inches as whole millimetres', () => {
    for (const [inches, mm] of [
      ['43', 1092],
      ['15.6', 396],
      ['21.5', 546],
      [' 10 ', 254],
      ['118', 2997],
    ] as const) {
      const made = newAppBody({ ...on, panelText: inches, idleText: '90' });
      expect(made, inches).toMatchObject({
        ok: true,
        value: { touch: { idleSeconds: 90, panelDiagonalMm: mm, panelLowerEdgeMm: null } },
      });
    }
  });

  it('needs the size and an idle time, and takes a height or none, each said at its field', () => {
    const size = 'Enter the panel’s size in inches, from 10 to 118, with at most one decimal.';
    const idle = 'Enter a whole number of seconds from 30 to 180.';
    const errorsOf = (change: Partial<WayfindingAppDraft>) => {
      const made = newAppBody({ ...on, ...change });
      return made.ok ? null : made.errors;
    };
    for (const text of ['', '9', '119', '43,5', '43.25', '43"', 'big', '-43']) {
      expect(errorsOf({ panelText: text }), text).toEqual({ 'touch.panelDiagonalMm': size });
    }
    for (const text of ['2001', '-1', '80 cm', '800.5']) {
      expect(errorsOf({ lowerEdgeText: text }), text).toEqual({
        'touch.panelLowerEdgeMm': 'Enter whole millimetres from 0 to 2000, or leave this empty.',
      });
    }
    for (const [text, mm] of [
      [' 850 ', 850],
      ['0', 0],
      [' ', null],
    ] as const) {
      expect(newAppBody({ ...on, lowerEdgeText: text }), text).toMatchObject({
        ok: true,
        value: { touch: { panelLowerEdgeMm: mm } },
      });
    }
    for (const text of ['', '29', '181', '60.5', 'a minute']) {
      expect(errorsOf({ idleText: text }), text).toEqual({ 'touch.idleSeconds': idle });
    }
  });

  it('is a change only when it differs from what is stored, whatever millimetre is stored', () => {
    // 1000 mm is 39.4 inches, which is 1001 mm: opening the dialog must not be a change.
    for (const mm of [1092, 396, 1000, 2540]) {
      const stored = wayfindingApp(3, {
        touch: { idleSeconds: 60, panelDiagonalMm: mm, panelLowerEdgeMm: 800 },
      });
      const draft = appDraftFromDto(stored);
      expect(appPatchOf(draft, stored), String(mm)).toEqual({ ok: true, value: null });
      expect(appPatchOf({ ...draft, touch: false }, stored)).toEqual({
        ok: true,
        value: { touch: null },
      });
    }
    const off = wayfindingApp(3);
    expect(appPatchOf({ ...appDraftFromDto(off), panelText: '55', touch: true }, off)).toEqual({
      ok: true,
      value: { touch: { idleSeconds: 60, panelDiagonalMm: 1397, panelLowerEdgeMm: null } },
    });
  });

  it('keeps the stored millimetres while the size still reads as they gave it', () => {
    // 1000 mm reads as 39.4 inches (1001 mm); 250 mm as 9.8, which typed anew is too small.
    for (const [mm, text] of [
      [1000, '39.4'],
      [250, '9.8'],
    ] as const) {
      const touch = { idleSeconds: 60, panelDiagonalMm: mm, panelLowerEdgeMm: null };
      const stored = wayfindingApp(3, { touch });
      const draft = appDraftFromDto(stored);
      expect(draft.panelText).toBe(text);
      expect(appPatchOf({ ...draft, name: 'Lift kiosk' }, stored)).toEqual({
        ok: true,
        value: { name: 'Lift kiosk' },
      });
      expect(appPatchOf({ ...draft, idleText: '90' }, stored)).toEqual({
        ok: true,
        value: { touch: { ...touch, idleSeconds: 90 } },
      });
      expect(appPatchOf({ ...draft, touch: false }, stored)).toEqual({
        ok: true,
        value: { touch: null },
      });
    }
    // The same text in an app that stored another size is judged as typed.
    const other = wayfindingApp(3, {
      touch: { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: null },
    });
    expect(appPatchOf({ ...appDraftFromDto(other), panelText: '9.8' }, other).ok).toBe(false);
  });

  it('says which sizes are supported which way up, and which are too small or too large', () => {
    expect(touchSizeNote('15.5')).toMatch(/^This panel is smaller than touch supports\./);
    for (const portraitOnly of ['15.6', '19', '21.4']) {
      expect(touchSizeNote(portraitOnly), portraitOnly).toMatch(
        /supported upright \(portrait\) only/,
      );
    }
    // The player's own limits (wayfindingKioskFits): 56 inches at 1920 pixels, 112 at 3840.
    for (const large of ['56', '65', '111.9']) {
      expect(touchSizeNote(large), large).toMatch(/only on a 3840 × 2160 screen/);
    }
    for (const tooLarge of ['112', '118']) {
      expect(touchSizeNote(tooLarge), tooLarge).toMatch(
        /^This panel is larger than touch supports\./,
      );
    }
    for (const quiet of ['21.5', '43', '55.9', '', '4', 'x'])
      expect(touchSizeNote(quiet)).toBeNull();
  });

  it('says of every size what the player’s own rule does with it', () => {
    const takesTouch = (inches: number, long: number, short: number): boolean[] =>
      [
        { width: short, height: long },
        { width: long, height: short },
      ].map((panel) => {
        const pxPerMm = Math.hypot(panel.width, panel.height) / Math.round(inches * 25.4);
        return wayfindingKioskFits(panel, {
          pxPerMm,
          panelHeightMm: panel.height / pxPerMm,
          boxAboveEdgeMm: 0,
        });
      });
    for (let tenths = 156; tenths <= 1180; tenths += 1) {
      const inches = tenths / 10;
      const note = touchSizeNote(String(inches));
      const said = String(inches);
      const [uprightHd, landscapeHd] = takesTouch(inches, 1920, 1080);
      const [upright4k, landscape4k] = takesTouch(inches, 3840, 2160);
      if (note === null) {
        expect([uprightHd, landscapeHd, upright4k, landscape4k], said).toEqual(Array(4).fill(true));
      } else if (note.includes('upright (portrait) only')) {
        expect([uprightHd, upright4k], said).toEqual([true, true]);
      } else if (note.includes('only on a 3840 × 2160 screen')) {
        expect([uprightHd, landscapeHd], said).toEqual([false, false]);
        expect([upright4k, landscape4k], said).toEqual([true, true]);
      } else {
        expect([upright4k, landscape4k], said).toEqual([false, false]);
      }
    }
  });

  it('puts the API’s refusals at the fields, which leave when the field is typed in again', () => {
    const errors = appErrorsFromApi([
      { path: 'touch.panelDiagonalMm', message: 'Size.' },
      { path: 'touch.idleSeconds', message: 'Time.' },
      { path: 'touch', message: 'Touch.' },
    ]);
    expect(errors).toEqual({
      'touch.panelDiagonalMm': 'Size.',
      'touch.idleSeconds': 'Time.',
      touch: 'Touch.',
    });
    expect(withoutErrorsOf(errors, on, { ...on, panelText: '55' })).toEqual({
      'touch.idleSeconds': 'Time.',
      touch: 'Touch.',
    });
  });
});

describe('what the API says about a field', () => {
  it('goes to the field it names, in its own words, and the rest to the form', () => {
    expect(
      appErrorsFromApi([
        { path: 'mapId', message: 'Choose one of your maps that is published.' },
        { path: 'linkId', message: 'Choose a link of this map that is not revoked.' },
        { path: 'somewhere', message: 'Something else.' },
      ]),
    ).toEqual({
      mapId: 'Choose one of your maps that is published.',
      linkId: 'Choose a link of this map that is not revoked.',
      form: 'Something else.',
    });
  });
});

describe('what the preview shows, in words', () => {
  it('names the map, the place, the direction and how many places the directory lists', () => {
    expect(
      screenDescription({
        mapName: 'Campus',
        placeName: 'Front gate',
        level: 'Ground',
        facing: 90,
        directory: { rows: 12, notListed: 0 },
        code: 'phone',
      }),
    ).toBe(
      'Campus. The screen stands at Front gate on Ground, facing East. Its directory lists 12 places and its code opens the map on a phone.',
    );
  });

  it('says one place, a direction in degrees and no code', () => {
    expect(
      screenDescription({
        mapName: 'Campus',
        placeName: 'Front gate',
        level: 'Ground',
        facing: 100,
        directory: { rows: 1, notListed: 0 },
        code: 'none',
      }),
    ).toBe(
      'Campus. The screen stands at Front gate on Ground, facing 100° clockwise from north. Its directory lists 1 place and shows no code.',
    );
  });

  it('says how many places the map has beyond the directory, and a code still read or not read', () => {
    const base = {
      mapName: 'Campus',
      placeName: 'Front gate',
      level: 'Ground',
      facing: 90,
    } as const;
    expect(
      screenDescription({ ...base, directory: { rows: 120, notListed: 7 }, code: 'loading' }),
    ).toBe(
      'Campus. The screen stands at Front gate on Ground, facing East. Its directory lists 120 places (7 more are on the map) and its code is still being read.',
    );
    expect(
      screenDescription({ ...base, directory: { rows: 2, notListed: 0 }, code: 'failed' }),
    ).toContain('its code could not be read.');
  });

  it('says that a map that cannot be drawn cannot be shown', () => {
    expect(
      screenDescription({
        mapName: 'Campus',
        placeName: 'Front gate',
        level: 'Ground',
        facing: 90,
        directory: null,
        code: 'none',
      }),
    ).toBe('Campus. The screen cannot show this map.');
  });

  it('has a name for every category the format has', () => {
    expect(Object.keys(CATEGORY_LABELS).sort()).toEqual([...WAYFINDING_V2_CATEGORIES].sort());
  });
});

describe('maps in two zones of a layout', () => {
  it('names what plays as a Wayfinding app, as every other place does', () => {
    // The directing session's decision of 24 December 2026, beside Michael's for the playlist
    // editor: one name for one thing in one editor.
    expect(MAPS_IN_TWO_ZONES).toBe(
      'Wayfinding apps can play in one zone of a layout only. A push to screens with this layout is refused until only one zone’s playlist holds one.',
    );
  });
});

describe('a map with touch on and a web page together', () => {
  const holding = (web: boolean, touch: boolean) => ({
    holdsWebPage: web,
    ...(touch ? { holdsTouchMap: true as const } : {}),
  });

  it('is said when the content holds both, wherever each of them is, and else not', () => {
    const said =
      'This layout holds a Wayfinding app with touch on and a web page. A push is refused while it holds both.';
    expect(touchWithWebNote('layout', [holding(true, false), holding(false, true)])).toBe(said);
    expect(touchWithWebNote('layout', [holding(true, true)])).toBe(said);
    expect(touchWithWebNote('layout', [holding(true, false), holding(false, false)])).toBeNull();
    expect(touchWithWebNote('layout', [holding(false, true)])).toBeNull();
    expect(touchWithWebNote('playlist', [holding(true, true)])).toMatch(/^This playlist holds/);
  });
});
