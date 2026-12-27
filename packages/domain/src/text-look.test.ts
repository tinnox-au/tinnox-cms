// A text app with a size, weight or side of its own (CMS-200): it rides in manifest version 8,
// which carries those settings, and only it does; and MANIFEST_V8_ENABLED holds it back.
import { describe, expect, it } from 'vitest';
import { ABSOLUTE, ManifestV8Schema, ManifestV9Schema, type TextSettings } from '@tinnox/contracts';
import {
  ID,
  appsWithWeb,
  bandZones,
  directoryContent,
  display,
  library,
  limits,
  planLayout,
  planSchedule,
  playback,
  route,
  WEEKDAYS,
} from './fixtures.test-support.ts';
import {
  buildManifest,
  manifestVersionFor,
  planPublication,
  type PlanPublicationResult,
} from './manifest.ts';
import { firstDraftManifestDifference } from './push.ts';
import type { AppRecord, DraftItem, PublicationDraft } from './types.ts';

const TEXT_ID = '55555555-5555-4555-8555-000000000041';
const DIRECTORY_ID = '55555555-5555-4555-8555-000000000042';
type Look = Pick<TextSettings, 'textSize' | 'textWeight' | 'textAlign'>;
/** The fixture apps, a directory, and the text app with `look`. */
const appsWith = (look: Look): Map<string, AppRecord> => {
  const settings: TextSettings = {
    heading: 'Welcome',
    body: 'Level 2, turn left',
    textColour: '#ffffff',
    backgroundColour: '#1d1d1f',
    ...look,
  };
  return new Map<string, AppRecord>([
    ...appsWithWeb(),
    [DIRECTORY_ID, { id: DIRECTORY_ID, content: directoryContent }],
    [TEXT_ID, { id: TEXT_ID, content: { type: 'text', settings } }],
  ]);
};

const image: DraftItem = { mediaId: ID.jpeg, durationMs: 5000, fit: null };
const app = (appId: string): DraftItem => ({ appId, durationMs: 60_000 });
const text = app(TEXT_ID);
const identity = { publicationId: ID.pubA, createdAt: new Date('2026-12-27T00:00:00Z') };

const draftOf = (plan: PlanPublicationResult): PublicationDraft => {
  if (!plan.ok) throw new Error(plan.issues.map((issue) => issue.message).join('; '));
  return plan.draft;
};
const plan = (items: readonly DraftItem[], look: Look, textLookEnabled?: boolean) =>
  planPublication({
    display: display(),
    items,
    mediaById: library(),
    appsById: appsWith(look),
    limits,
    playback,
    route: route(),
    webPagesEnabled: true,
    directoryEnabled: true,
    ...(textLookEnabled === undefined ? {} : { textLookEnabled }),
  });
const flat = (items: readonly DraftItem[], look: Look) => draftOf(plan(items, look, true));
const lists = {
  [ID.listDefault]: { name: 'Main', items: [image] },
  [ID.listBand]: { name: 'Other', items: [app(ID.clock), text] },
};
const on = (look: Look) => ({ appsById: appsWith(look), textLookEnabled: true });
const scheduled = (look: Look) =>
  draftOf(
    planSchedule(
      lists,
      {
        defaultPlaylistId: ID.listDefault,
        events: [{ playlistId: ID.listBand, days: WEEKDAYS, start: '09:00', end: '17:00' }],
      },
      on(look),
    ),
  );
const zoned = (look: Look) =>
  draftOf(planLayout(lists, bandZones(20, ID.listDefault, ID.listBand), on(look)));

const LAYOUT_ID = '77777777-7777-4777-8777-000000000001';
/** The default playlist, and an event that shows a layout with the text app in its band. */
const layoutScheduled = (look: Look, textLookEnabled = true) =>
  planSchedule(
    lists,
    {
      defaultPlaylistId: ID.listDefault,
      events: [
        { playlistId: null, layoutId: LAYOUT_ID, days: WEEKDAYS, start: '09:00', end: '17:00' },
      ],
    },
    {
      appsById: appsWith(look),
      textLookEnabled,
      route: route(200, ABSOLUTE.maxLayoutZones),
      layouts: { [LAYOUT_ID]: bandZones(20, ID.listDefault, ID.listBand) },
    },
  );

const LARGE: Look = { textSize: 'large' };

describe('a draft with a text app of a chosen look', () => {
  it.each([
    ['a size', flat([image, text], LARGE), LARGE],
    ['a weight', flat([image, text], { textWeight: 'normal' }), { textWeight: 'normal' }],
    ['a side', flat([image, text], { textAlign: 'right' }), { textAlign: 'right' }],
    ['a size, in a schedule', scheduled(LARGE), LARGE],
    ['a size, in a layout', zoned(LARGE), LARGE],
    ['a size, beside a web page', flat([app(ID.web), text], LARGE), LARGE],
    ['a size, beside a directory', flat([app(DIRECTORY_ID), text], LARGE), LARGE],
  ])('is written as manifest version 8 with %s, and says it', (_, draft, look) => {
    expect(manifestVersionFor(draft)).toBe(8);
    const manifest = buildManifest(draft, identity);
    expect(ManifestV8Schema.parse(manifest)).toEqual(manifest);
    expect(
      manifest.assets.find((item) => item.kind === 'app' && item.appId === TEXT_ID),
    ).toMatchObject({ content: { type: 'text', settings: look } });
    expect(firstDraftManifestDifference(draft, manifest)).toBeNull();
  });

  it('is written as manifest version 9 in a layout of a schedule, and says it', () => {
    const look: Look = { textSize: 'small', textWeight: 'normal', textAlign: 'right' };
    const draft = draftOf(layoutScheduled(look));
    expect(manifestVersionFor(draft)).toBe(9);
    const manifest = buildManifest(draft, identity);
    expect(ManifestV9Schema.parse(manifest)).toEqual(manifest);
    expect(
      manifest.assets.find((item) => item.kind === 'app' && item.appId === TEXT_ID),
    ).toMatchObject({ content: { type: 'text', settings: look } });
    expect(firstDraftManifestDifference(draft, manifest)).toBeNull();
    // A look changed since then is something to push.
    const large = draftOf(layoutScheduled(LARGE));
    expect(firstDraftManifestDifference(large, manifest)).toMatchObject({ field: 'content' });
  });

  it('leaves a text app without one at the version it had', () => {
    expect(manifestVersionFor(flat([image, text], {}))).toBe(3);
    expect(manifestVersionFor(scheduled({}))).toBe(4);
    expect(manifestVersionFor(zoned({}))).toBe(5);
    expect(manifestVersionFor(flat([app(ID.web), text], {}))).toBe(6);
    expect(manifestVersionFor(flat([app(DIRECTORY_ID), text], {}))).toBe(7);
  });

  it('offers a push for a look chosen, changed and taken away', () => {
    const plain = flat([image, text], {});
    const large = flat([image, text], LARGE);
    const small = flat([image, text], { textSize: 'small' });
    const difference = (now: PublicationDraft, last: PublicationDraft) =>
      firstDraftManifestDifference(now, buildManifest(last, identity));
    expect(difference(large, plain)).toEqual({ kind: 'playback', field: 'schemaVersion' });
    expect(difference(small, large)).toEqual({ kind: 'item', index: 1, field: 'content' });
    expect(difference(plain, large)).toEqual({ kind: 'playback', field: 'schemaVersion' });
  });
});

describe('the environment switch (MANIFEST_V8_ENABLED)', () => {
  it.each([false, undefined])('refuses each text app with a look while it is %s', (enabled) => {
    const result = plan([image, text, app(ID.clock), text], { textAlign: 'left' }, enabled);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => [issue.index, issue.code])).toEqual([
      [1, 'text_look_not_enabled'],
      [3, 'text_look_not_enabled'],
    ]);
    // It says what to do about it, in the words of the editor.
    expect(result.issues[0]?.message).toContain('Item 2');
    expect(result.issues[0]?.message).toContain('Auto, Bold and Centre');
  });

  it('refuses it in a layout of a schedule too, where the schedule uses it', () => {
    const result = layoutScheduled({ textAlign: 'left' }, false);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => [issue.path, issue.index, issue.code])).toEqual([
      ['events[0].zones[1].items[1]', 1, 'text_look_not_enabled'],
    ]);
  });

  it('names the dates of a schedule first, and the text app once they are gone', () => {
    const planned = (endDate: string | null) =>
      planSchedule(
        lists,
        {
          defaultPlaylistId: ID.listDefault,
          events: [
            { playlistId: ID.listBand, days: WEEKDAYS, start: '09:00', end: '17:00', endDate },
          ],
        },
        { appsById: appsWith(LARGE), textLookEnabled: false, datesEnabled: false },
      );
    const reasons = (result: PlanPublicationResult) =>
      result.ok ? [] : result.issues.map((issue) => [issue.path, issue.code]);
    expect(reasons(planned('2026-12-24'))).toEqual([['events[0]', 'schedule_dates_not_enabled']]);
    expect(reasons(planned(null))).toEqual([['events[0].items[1]', 'text_look_not_enabled']]);
  });

  it('lets a text app without a look through while it is off', () => {
    expect(plan([image, text], {}, false).ok).toBe(true);
  });
});
