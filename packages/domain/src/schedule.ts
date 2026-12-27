import type { Canvas, Rect } from '@tinnox/contracts';
import { effectiveContentRect } from './geometry.ts';
import {
  layoutZoneRects,
  oneZoneIssues,
  planLayoutPublication,
  type LayoutPlanInput,
} from './layout.ts';
import type { PlanPublicationResult } from './manifest.ts';
import { markPlanned } from './planned.ts';
import { touchWithWebIssues } from './playlist.ts';
import { planSources, type PlanPlaylist } from './sources.ts';
import type { PublicationDraft, PublicationValidator, PublishIssue } from './types.ts';

type StoredZones = LayoutPlanInput['zones'];

export interface SchedulePlanInput {
  /** The default playlist; null when the default is a layout (`defaultLayoutId`). Exactly one. */
  readonly defaultPlaylistId: string | null;
  /** The default layout (CMS-203); null or absent when the default is a playlist. */
  readonly defaultLayoutId?: string | null;
  /** In priority order. */
  readonly events: readonly {
    /** The event's playlist; null when it shows a layout (`layoutId`). Exactly one. */
    readonly playlistId: string | null;
    readonly layoutId?: string | null;
    readonly days: readonly boolean[];
    readonly start: string;
    readonly end: string;
    /** First and last day, local to the screen's site; null for no limit (CMS-199). */
    readonly startDate: string | null;
    readonly endDate: string | null;
  }[];
  /** MANIFEST_V8_ENABLED: off, an event with a date that would be sent refuses the plan. */
  readonly datesEnabled: boolean;
  /** MANIFEST_V9_ENABLED: off or absent, a layout that a schedule block would name refuses the plan. */
  readonly layoutsEnabled?: boolean;
  /**
   * For a schedule that names a layout: the screen, to resolve zones to its pixels, and each
   * layout's zones as stored, in position order (undefined: the layout no longer exists).
   */
  readonly layouts?: {
    readonly canvas: Canvas;
    readonly contentRect: Rect | null;
    readonly zonesOf: (layoutId: string) => StoredZones | undefined;
  };
  /** Called once per distinct playlist, so `plan` runs at most once per playlist. */
  readonly planPlaylist: PlanPlaylist;
  /** Judges the combined draft: the regions and the total number of items. */
  readonly route: PublicationValidator;
}

/** What fills the screen: one playlist, or one layout. Ids in lower case. */
type Scene = { readonly playlistId: string } | { readonly layoutId: string };

/** Identifiers are UUIDs, which compare without regard to letter case. */
function sceneOf(content: { playlistId: string | null; layoutId?: string | null }): Scene {
  const layoutId = content.layoutId ?? null;
  if (content.playlistId !== null && layoutId === null) {
    return { playlistId: content.playlistId.toLowerCase() };
  }
  if (content.playlistId === null && layoutId !== null) {
    return { layoutId: layoutId.toLowerCase() };
  }
  // The database holds it (schedule_event_one_content, schedule_one_default).
  throw new Error(
    'the default and every event of a schedule show a playlist or a layout, exactly one',
  );
}

/** An issue of a layout (`layout`, `zones[n]`…), said where the schedule uses the layout. */
const within = (source: string, issues: readonly PublishIssue[]): PublishIssue[] =>
  issues.map((issue) => ({ ...issue, path: `${source}.${issue.path ?? 'layout'}` }));

/**
 * The publishing rule for a display that has a schedule assigned. The default and each event
 * show a scene: one playlist, or one layout (CMS-203, docs/portal-v2/schedule-layouts.md).
 *
 * A schedule that can only ever show one scene is sent as that scene, so the screen keeps the
 * lowest manifest version that fits: the default playlist's draft, or the plain layout's
 * (`planLayoutPublication`, its issues under `default.`). Scenes are counted, not playlists: a
 * playlist as the default and the same playlist in every zone of an event's layout are two.
 *
 * Otherwise the draft holds every distinct playlist's items in one list, each once: the default's
 * first (the default playlist, or the main zone of the default layout), then in first-use order;
 * and a `schedule` block that names the runs, each layout once with its zones in pixels of this
 * screen, and the events. Every playlist is planned on its own, so an issue keeps the item number
 * of its own playlist and says where the playlist is first used: `default`, `events[n]`,
 * `default.zones[z]` or `events[n].zones[z]`.
 *
 * The refusals, in order, each alone: a layout while version 9 is off; a date while version 8 is
 * off (both only when the schedule block would be sent); a layout that is gone or cannot be shown
 * on this screen (`events[n].layout`, `events[n].zones[z]`), before any playlist is planned; the
 * item total of all playlists (`schedule`), also before any is planned; the playlists' own
 * issues; web pages or maps in two zones of one layout; and last the combined draft: touch beside
 * a web page, then the route.
 */
export function planSchedulePublication(input: SchedulePlanInput): PlanPublicationResult {
  const shown = [
    {
      source: 'default',
      scene: sceneOf({ playlistId: input.defaultPlaylistId, layoutId: input.defaultLayoutId }),
    },
    ...input.events.map((event, n) => ({ source: `events[${n}]`, scene: sceneOf(event) })),
  ];
  const scenes = new Set<string>();
  /** Each layout once, with where it is first used. */
  const layoutSources = new Map<string, string>();
  for (const { source, scene } of shown) {
    if ('layoutId' in scene) {
      scenes.add(`layout:${scene.layoutId}`);
      if (!layoutSources.has(scene.layoutId)) layoutSources.set(scene.layoutId, source);
    } else {
      scenes.add(`playlist:${scene.playlistId}`);
    }
  }
  const zonesOf = (layoutId: string): StoredZones | undefined => {
    // A caller that loads a schedule with a layout loads the layout too.
    if (input.layouts === undefined) throw new Error('a schedule names a layout and none is given');
    return input.layouts.zonesOf(layoutId);
  };
  const gone = (source: string): PublishIssue => ({
    index: null,
    code: 'layout_missing',
    path: `${source}.layout`,
    message: 'A layout of this schedule no longer exists. Open the schedule and choose another.',
  });

  // With one scene the player could only ever show the default: no schedule block is sent.
  const [fallback] = shown;
  if (scenes.size === 1 && fallback !== undefined && 'layoutId' in fallback.scene) {
    const zones = zonesOf(fallback.scene.layoutId);
    if (zones === undefined || input.layouts === undefined) {
      return { ok: false, issues: [gone('default')] };
    }
    const plan = planLayoutPublication({
      canvas: input.layouts.canvas,
      contentRect: input.layouts.contentRect,
      zones,
      planPlaylist: input.planPlaylist,
      route: input.route,
    });
    return plan.ok ? plan : { ok: false, issues: within('default', plan.issues) };
  }

  if (scenes.size > 1) {
    if (input.layoutsEnabled !== true) {
      const off =
        'layouts in schedules are not switched on yet: screens cannot follow them until their player is updated.';
      const layouts = shown.flatMap(({ source, scene }, n): PublishIssue[] =>
        'layoutId' in scene
          ? [
              {
                index: null,
                code: 'schedule_layouts_not_enabled',
                path: source,
                message:
                  n === 0
                    ? `The default of this schedule is a layout, and ${off} Change the default to a playlist.`
                    : `Event ${n} of this schedule shows a layout, and ${off} Change the event to a playlist, or remove it.`,
              },
            ]
          : [],
      );
      if (layouts.length > 0) return { ok: false, issues: layouts };
    }
    if (!input.datesEnabled) {
      const dated = input.events.flatMap((event, n): PublishIssue[] =>
        event.startDate === null && event.endDate === null
          ? []
          : [
              {
                index: null,
                code: 'schedule_dates_not_enabled',
                path: `events[${n}]`,
                message: `Event ${n + 1} of this schedule has dates, and dates are not switched on yet: screens cannot follow them until their player is updated. Remove the event.`,
              },
            ],
      );
      if (dated.length > 0) return { ok: false, issues: dated };
    }
  }

  // Each layout on this screen, before any playlist is planned.
  const layouts = new Map<string, { zones: StoredZones; rects: readonly Rect[] }>();
  const unfit: PublishIssue[] = [];
  for (const [layoutId, source] of layoutSources) {
    const zones = zonesOf(layoutId);
    if (zones === undefined || input.layouts === undefined) {
      unfit.push(gone(source));
      continue;
    }
    const resolved = layoutZoneRects(
      zones,
      effectiveContentRect(input.layouts.canvas, input.layouts.contentRect),
    );
    if (resolved.ok) layouts.set(layoutId, { zones, rects: resolved.rects });
    else unfit.push(...within(source, resolved.issues));
  }
  if (unfit.length > 0) return { ok: false, issues: unfit };

  // Distinct playlists in run order: the default's first (its playlist, or the zones of its
  // layout, main zone first), then the events' in first-use order, a layout's zone by zone.
  const sources = new Map<string, string>();
  for (const { source, scene } of shown) {
    if ('playlistId' in scene) {
      if (!sources.has(scene.playlistId)) sources.set(scene.playlistId, source);
      continue;
    }
    layouts.get(scene.layoutId)?.zones.forEach((zone, z) => {
      const id = zone.playlistId.toLowerCase();
      if (!sources.has(id)) sources.set(id, `${source}.zones[${z}]`);
    });
  }

  const planned = planSources(
    [...sources].map(([playlistId, source]) => ({ source, playlistId })),
    input.planPlaylist,
    input.route,
    'schedule',
  );
  if (!planned.ok) return planned;
  const drafts = planned.drafts;

  const [defaultDraft] = drafts;
  // Unreachable: with no issue there is one draft per playlist, and the default's is the first.
  if (defaultDraft === undefined) throw new Error('a schedule always has a default');
  // The player could only ever pick run 0 on the whole screen.
  if (scenes.size === 1) return { ok: true, draft: defaultDraft };

  const runs = [...sources.keys()];
  const runOf = (playlistId: string): number => runs.indexOf(playlistId.toLowerCase());
  const single: PublishIssue[] = [];
  for (const [layoutId, { zones }] of layouts) {
    const items = zones.map((zone) => drafts[runOf(zone.playlistId)]?.items ?? []);
    single.push(...within(layoutSources.get(layoutId) ?? 'default', oneZoneIssues(items)));
  }
  if (single.length > 0) return { ok: false, issues: single };

  const layoutIds = [...layouts.keys()];
  const combined: PublicationDraft = {
    ...defaultDraft,
    items: drafts.flatMap((draft) => draft.items),
    // The default playlist's positions do not describe the combined list.
    positions: undefined,
    schedule: {
      playlists: drafts.map((draft) => ({
        count: draft.items.length,
        transition: draft.transition,
        shuffle: draft.shuffle,
      })),
      ...(layouts.size === 0
        ? {}
        : {
            layouts: [...layouts.values()].map(({ zones, rects }) => ({
              zones: zones.map((zone, z) => {
                const rect = rects[z];
                // Unreachable: there is one rectangle per zone.
                if (rect === undefined) throw new Error('a zone has no rectangle');
                return { rect, playlist: runOf(zone.playlistId) };
              }),
            })),
          }),
      // The default's layout is the first one used, so it is layout 0.
      ...(fallback !== undefined && 'layoutId' in fallback.scene ? { defaultLayout: 0 } : {}),
      events: input.events.map((event, n) => {
        const scene = shown[n + 1]?.scene;
        // Unreachable: `shown` holds the default and then one entry per event.
        if (scene === undefined) throw new Error('an event has no scene');
        return {
          ...('layoutId' in scene
            ? { layout: layoutIds.indexOf(scene.layoutId) }
            : { playlist: runOf(scene.playlistId) }),
          days: [...event.days],
          start: event.start,
          end: event.end,
          startDate: event.startDate,
          endDate: event.endDate,
        };
      }),
    },
  };
  // Each playlist already passed on its own and the total was checked above; the route
  // judges the combined draft all the same. A map with touch on in one playlist and a web page
  // in another meet only here.
  const issues = [...touchWithWebIssues(combined.items), ...input.route.validate(combined)];
  if (issues.length > 0) {
    return { ok: false, issues: issues.map((issue) => ({ ...issue, path: 'schedule' })) };
  }
  return { ok: true, draft: markPlanned(combined) };
}
