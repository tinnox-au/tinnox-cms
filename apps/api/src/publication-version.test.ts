/**
 * createPublication (./publishing.ts) stores no manifest of version 9 while MANIFEST_V9_ENABLED
 * is off, and none of version 8 or later while MANIFEST_V8_ENABLED is (CMS-203, CMS-200;
 * docs/portal-v2/schedule-layouts.md section 5.3): the line behind the planner's refusal, at the one place a publication is written (scripts/lib/publication-writer-check.ts).
 * The drafts come from the planner; the statements run on a fake connection.
 */
import { DEFAULT_LIMITS } from '@tinnox/contracts';
import { databaseOn, withOrg, type Pool } from '@tinnox/db/testing';
import { createDeliveryRegistry } from '@tinnox/delivery';
import { planPublication, planSchedulePublication, type PlannedPublication } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { DISPLAY, MEMBER, ORG } from './change.test-support.ts';
import type { AppContext } from './context.ts';
import { createPublication, type DisplayPlanRow } from './publishing.ts';

const PLAYLIST = '00000000-0000-4000-8000-0000000000c1';
const OTHER_PLAYLIST = '00000000-0000-4000-8000-0000000000c2';
const LAYOUT = '00000000-0000-4000-8000-0000000000f1';
const IMAGE = '00000000-0000-4000-8000-0000000000a1';
const CANVAS = { width: 1920, height: 1080 };
const delivery = createDeliveryRegistry();

/** A schedule of one playlist whose event, on 1 December 2026 only, shows `content`. */
function planned(content: { layoutId: string } | { otherPlaylistId: string }): PlannedPublication {
  const route = delivery.get('browser');
  const plan = planSchedulePublication({
    defaultPlaylistId: PLAYLIST,
    events: [
      {
        ...('layoutId' in content
          ? { playlistId: null, layoutId: content.layoutId }
          : { playlistId: content.otherPlaylistId }),
        days: [true, true, true, true, true, true, true],
        start: '09:00',
        end: '17:00',
        startDate: '2026-12-01',
        endDate: '2026-12-01',
      },
    ],
    datesEnabled: true,
    layoutsEnabled: true,
    layouts: {
      canvas: CANVAS,
      contentRect: null,
      zonesOf: () => [
        { playlistId: PLAYLIST, x: 0, y: 0, width: 10_000, height: 8_500 },
        { playlistId: PLAYLIST, x: 0, y: 8_500, width: 10_000, height: 1_500 },
      ],
    },
    planPlaylist: () => ({
      name: 'Showroom',
      itemCount: 1,
      plan: () =>
        planPublication({
          display: {
            id: DISPLAY,
            canvas: CANVAS,
            contentRect: null,
            defaultFit: 'contain',
            route: 'browser',
            rotation: 0,
            workingHours: null,
            timeZone: 'Australia/Melbourne',
          },
          items: [{ mediaId: IMAGE, durationMs: 5_000, fit: null }],
          mediaById: new Map([
            [
              IMAGE,
              {
                id: IMAGE,
                kind: 'image',
                status: 'ready',
                mimeType: 'image/png',
                bytes: 10,
                sha256: 'a'.repeat(64),
                width: 1920,
                height: 1080,
                durationMs: null,
                codec: null,
                availableFrom: null,
                availableUntil: null,
              },
            ],
          ]),
          appsById: new Map(),
          limits: DEFAULT_LIMITS,
          playback: { transition: 'cut', shuffle: false },
          route,
        }),
    }),
    route,
  });
  if (!plan.ok) throw new Error(`the planner refused: ${JSON.stringify(plan.issues)}`);
  return plan.draft;
}

/** Publishes `draft`; `versions` are the manifest versions its INSERT was sent. */
async function publish(
  draft: PlannedPublication,
  manifestV9Enabled: boolean,
  manifestV8Enabled = true,
) {
  const versions: number[] = [];
  const statements: string[] = [];
  const pool = {
    connect: () =>
      Promise.resolve({
        on: () => undefined,
        removeListener: () => undefined,
        release: () => undefined,
        query: (text: string, values?: readonly unknown[]) => {
          statements.push(text);
          if (text.includes('pg_column_size')) return Promise.resolve({ rows: [{ bytes: 1_000 }] });
          if (!/^INSERT INTO publication \(/.test(text)) return Promise.resolve({ rows: [] });
          versions.push(
            (JSON.parse(String(values?.[3])) as { schemaVersion: number }).schemaVersion,
          );
          return Promise.resolve({ rows: [{ id: values?.[0] }] });
        },
      }),
  } as unknown as Pool;
  const ctx = {
    db: databaseOn(pool),
    config: { manifestV8Enabled, manifestV9Enabled },
    delivery,
    now: () => new Date('2026-12-27T00:00:00.000Z'),
  } as unknown as AppContext;
  const display = { id: DISPLAY, route: 'browser' } as DisplayPlanRow;
  const error = await withOrg(pool, ORG, (tx) =>
    createPublication(tx, ctx, {
      display,
      playlistId: PLAYLIST,
      scheduleId: '00000000-0000-4000-8000-0000000000e1',
      layoutId: null,
      draft,
      idempotencyKey: 'not-a-real-one',
      membershipId: MEMBER,
      via: 'push',
    }),
  ).then(
    () => null,
    (reason: unknown) => reason,
  );
  return { error, versions, statements };
}

describe('createPublication and the manifest switches (CMS-203, CMS-200)', () => {
  it('refuses version 9 while the switch is off, before any statement of its own', async () => {
    const { error, versions, statements } = await publish(planned({ layoutId: LAYOUT }), false);
    expect(error).toEqual(
      new Error('a manifest of version 9 may not be stored while MANIFEST_V9_ENABLED is off'),
    );
    expect(versions).toEqual([]);
    expect(statements.some((text) => /pg_column_size|INSERT/.test(text))).toBe(false);
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  it('stores version 9 while the switch is on', async () => {
    expect(await publish(planned({ layoutId: LAYOUT }), true)).toMatchObject({
      error: null,
      versions: [9],
    });
  });

  it.each([
    ['8', planned({ otherPlaylistId: OTHER_PLAYLIST })],
    ['9', planned({ layoutId: LAYOUT })],
  ])('refuses version %s while the switch of version 8 is off', async (version, draft) => {
    const { error, versions, statements } = await publish(draft, true, false);
    expect(error).toEqual(
      new Error(
        `a manifest of version ${version} may not be stored while MANIFEST_V8_ENABLED is off`,
      ),
    );
    expect(versions).toEqual([]);
    expect(statements.some((text) => /pg_column_size|INSERT/.test(text))).toBe(false);
  });

  it('stores version 8 whichever way the switch of version 9 is', async () => {
    const dated = planned({ otherPlaylistId: OTHER_PLAYLIST });
    for (const on of [false, true]) {
      expect(await publish(dated, on), String(on)).toMatchObject({ error: null, versions: [8] });
    }
  });
});
