import {
  checkWayfindingMapV2,
  deriveWayfindingPublicMap,
  type CheckedWayfindingMap,
} from '@tinnox/domain';
import { findingTextV2 } from './findings.ts';

// What the page does with the map it was given, before anything is shown: it checks it, and
// keeps only the public part of the map, checked again. No DOM and no network here.

/** What map-source.ts read: one map document, not yet checked. */
export interface SiteFiles {
  readonly kind: 'v2';
  readonly document: unknown;
}

export type SiteCheck =
  /**
   * `checked` is the public map, checked: the one thing the page draws and routes on. The whole
   * map is dropped here, so a hidden feature is never in the page's state, and `warnings` are the
   * findings of the public part alone, so none names one either. (The faults of a map the checker
   * refuses are shown whole: there is no page to show it on.)
   */
  | {
      readonly ok: true;
      readonly checked: CheckedWayfindingMap;
      readonly warnings: readonly string[];
    }
  | {
      readonly ok: false;
      readonly faults: readonly string[];
      readonly warnings: readonly string[];
    };

/** The checker's faults, one line each, or a fixed line when the faults list is somehow empty. */
function faultLines(lines: readonly string[]): readonly string[] {
  return lines.length > 0 ? lines : ['The map was refused, and the checker gave no reason.'];
}

/**
 * Checks what was read: the document goes through the format's checker.
 *
 * The public never routes on the whole map (wayfinding-checked.ts,
 * guarantee 10): the public part is derived (`deriveWayfindingPublicMap`) and checked again, and
 * that is the map returned. A public part the checker refuses is a fault, which the checker
 * itself promises cannot happen (guarantee 9): the page checks it all the same.
 */
export function checkSite(files: SiteFiles): SiteCheck {
  const whole = checkWayfindingMapV2(files.document);
  // Findings about the whole map are for the person preparing it: one about a hidden feature
  // names its reference and place. Only those found in the public part reach the page.
  const warnings = whole.warnings
    .filter((warning) => warning.scope === 'public')
    .map(findingTextV2);
  if (!whole.ok) {
    return { ok: false, faults: faultLines(whole.faults.map(findingTextV2)), warnings };
  }
  const derived = checkWayfindingMapV2(deriveWayfindingPublicMap(whole.checked));
  if (!derived.ok) {
    return {
      ok: false,
      faults: faultLines(derived.faults.map((fault) => `public part: ${findingTextV2(fault)}`)),
      warnings,
    };
  }
  return { ok: true, checked: derived.checked, warnings };
}
