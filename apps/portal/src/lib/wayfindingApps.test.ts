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
      value: { facingDegrees: 180, categories: ['food'] },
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
