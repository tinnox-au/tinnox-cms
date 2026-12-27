import { ABSOLUTE, rectsOverlap, type Canvas, type LayoutBox, type Rect } from '@tinnox/contracts';
import { effectiveContentRect, zoneRect } from './geometry.ts';
import type { PlanPublicationResult } from './manifest.ts';
import { markPlanned } from './planned.ts';
import { touchWithWebIssues } from './playlist.ts';
import { planSources, type PlanPlaylist } from './sources.ts';
import type {
  PublicationDraft,
  PublicationValidator,
  PublishIssue,
  ResolvedItem,
} from './types.ts';

export interface LayoutPlanInput {
  readonly canvas: Canvas;
  readonly contentRect: Rect | null;
  /**
   * The zones as stored, in position order; [0] is the main zone. Basis points (LAYOUT_UNITS).
   * Any count and overlap is answered with issues: two to ABSOLUTE.maxLayoutZones zones that never
   * overlap are planned.
   */
  readonly zones: readonly ({ readonly playlistId: string } & LayoutBox)[];
  readonly planPlaylist: PlanPlaylist;
  /** Judges the combined draft: the number of regions and the item total. */
  readonly route: PublicationValidator;
}

/**
 * The checks of `LayoutInputSchema` that span zones, on a zone set as stored: two to
 * ABSOLUTE.maxLayoutZones zones (`zone_count_out_of_range` at `layout`), and no zone overlapping
 * an earlier one (`zone_overlap` at `zones[n]`; touching is allowed). The API's schema refuses
 * such a layout, but `layout_zone` holds any count and overlap (LYX-03, D7: cross-row, so held
 * here and not by the database), and `buildManifest` would throw on it.
 */
function zoneSetIssues(zones: readonly LayoutBox[]): PublishIssue[] {
  const issues: PublishIssue[] = [];
  const most = ABSOLUTE.maxLayoutZones;
  if (zones.length < 2 || zones.length > most) {
    issues.push({
      index: null,
      code: 'zone_count_out_of_range',
      path: 'layout',
      message: `This layout has ${zones.length} zone${zones.length === 1 ? '' : 's'}; a layout needs 2 to ${most}. Open the layout and save it with 2 to ${most} zones, or assign other content.`,
    });
  }
  zones.forEach((zone, n) => {
    const earlier = zones.slice(0, n).findIndex((other) => rectsOverlap(other, zone));
    if (earlier !== -1) {
      // Both zones counted from 1, as zone_too_small names its zone; the path counts from 0.
      issues.push({
        index: null,
        code: 'zone_overlap',
        path: `zones[${n}]`,
        message: `Zone ${n + 1} of the layout overlaps zone ${earlier + 1}. Open the layout and save it again so that no zones overlap, or assign other content.`,
      });
    }
  });
  return issues;
}

/**
 * A layout's zones in whole pixels of one screen's content area, or why the layout cannot be
 * shown there: a zone set the API's schema would refuse (`zoneSetIssues`), else a zone under 16 px
 * either way (`zone_too_small` at `zones[n]`). For a layout assigned to a screen and for one a
 * schedule names (CMS-203) alike. Without these checks `buildManifest`'s self-check would throw
 * on the zones (LYX-03) or on a zone's rectangle.
 */
export function layoutZoneRects(
  zones: readonly LayoutBox[],
  area: Rect,
):
  | { readonly ok: true; readonly rects: readonly Rect[] }
  | { readonly ok: false; readonly issues: readonly PublishIssue[] } {
  const shape = zoneSetIssues(zones);
  if (shape.length > 0) return { ok: false, issues: shape };
  const rects = zones.map((zone) => zoneRect(area, zone));
  const min = ABSOLUTE.minCanvasSidePx;
  const tooSmall: PublishIssue[] = [];
  rects.forEach((rect, n) => {
    if (rect.width < min || rect.height < min) {
      tooSmall.push({
        index: null,
        code: 'zone_too_small',
        path: `zones[${n}]`,
        message: `On this screen zone ${n + 1} of the layout is ${rect.width} × ${rect.height} px; a zone needs at least ${min} px each way. Make it larger in the layout, or assign other content.`,
      });
    }
  });
  if (tooSmall.length > 0) return { ok: false, issues: tooSmall };
  return { ok: true, rects };
}

/**
 * What only one zone of a layout may hold, given each zone's planned items in zone order. At most
 * one zone may hold web items (CMS-18 section 4.3), so that one web page is visible at a time
 * until bench memory figures say more is safe. At most one may hold maps too (CMS-117; Michael,
 * 22 December 2026): each is a full drawing with its own directory, heavy on a small device, and
 * one is what a visitor reads. Every zone after the first that holds one is named, at
 * `zones[n].playlist`; the web pages are judged first and alone.
 */
export function oneZoneIssues(zoneItems: readonly (readonly ResolvedItem[])[]): PublishIssue[] {
  const webZones = zoneItems.flatMap((items, n) =>
    items.some((item) => item.kind === 'web') ? [n] : [],
  );
  if (webZones.length > 1) {
    const [first, ...rest] = webZones;
    return rest.map((n) => ({
      index: null,
      code: 'web_in_more_than_one_zone',
      path: `zones[${n}].playlist`,
      message: `Zone ${n + 1} of the layout plays a web page, and so does zone ${(first ?? 0) + 1}. Web pages can play in one zone of a layout only: remove them from the other zones' playlists, or assign other content.`,
    }));
  }
  const mapZones = zoneItems.flatMap((items, n) =>
    items.some((item) => item.kind === 'wayfinding') ? [n] : [],
  );
  if (mapZones.length > 1) {
    const [first, ...rest] = mapZones;
    return rest.map((n) => ({
      index: null,
      code: 'wayfinding_in_two_zones',
      path: `zones[${n}].playlist`,
      message: `Zone ${n + 1} of the layout shows a Wayfinding app, and so does zone ${(first ?? 0) + 1}. Wayfinding apps can play in one zone of a layout only: choose a playlist without Wayfinding apps for every other zone, or assign other content.`,
    }));
  }
  return [];
}

/**
 * The publishing rule for a display that has a layout assigned. A zone set the API's schema would
 * refuse is refused first, on every screen (`zoneSetIssues`), and nothing is planned. The zones
 * are then resolved to whole pixels of this display's content area; a zone under 16 px either way
 * blocks the display (`zone_too_small` at `zones[n]`) and nothing is planned. Then every zone's
 * playlist is planned on its own (`planSources`, issues at `zones[n].playlist` or
 * `zones[n].items[k]`, the total at `layout`). At most one zone may hold web pages, and at most
 * one may hold maps (issues at `zones[n].playlist` of every later one). The draft holds every
 * zone's items in one list, main zone first, with one `zones` entry per zone. It is judged last
 * (`layout`): touch beside a web page, then the route.
 */
export function planLayoutPublication(input: LayoutPlanInput): PlanPublicationResult {
  const resolved = layoutZoneRects(
    input.zones,
    effectiveContentRect(input.canvas, input.contentRect),
  );
  if (!resolved.ok) return resolved;
  const { rects } = resolved;

  // shortcut: a playlist in two zones is sent twice; share a run by index if the item total bites.
  const planned = planSources(
    input.zones.map((zone, n) => ({
      source: `zones[${n}]`,
      playlistId: zone.playlistId.toLowerCase(),
    })),
    input.planPlaylist,
    input.route,
    'layout',
  );
  if (!planned.ok) return planned;
  const { drafts } = planned;

  const single = oneZoneIssues(drafts.map((d) => d.items));
  if (single.length > 0) return { ok: false, issues: single };

  const [main] = drafts;
  // Unreachable: with no issue there is one draft per zone.
  if (main === undefined) throw new Error('a layout always has a main zone');
  const combined: PublicationDraft = {
    ...main,
    items: drafts.flatMap((d) => d.items),
    // The main zone's positions do not describe the combined list.
    positions: undefined,
    zones: drafts.map((d, n) => {
      const rect = rects[n];
      // Unreachable: there is one rectangle per zone.
      if (rect === undefined) throw new Error('a zone has no rectangle');
      // Every count is positive: an empty playlist is refused by its own plan.
      return { rect, count: d.items.length, transition: d.transition, shuffle: d.shuffle };
    }),
  };
  const issues = [...touchWithWebIssues(combined.items), ...input.route.validate(combined)];
  if (issues.length > 0) {
    return { ok: false, issues: issues.map((issue) => ({ ...issue, path: 'layout' })) };
  }
  return { ok: true, draft: markPlanned(combined) };
}
