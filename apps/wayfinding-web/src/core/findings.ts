import type { WayfindingFindingV2 } from '@tinnox/domain';

// The checker's findings as plain text lines. The owner is learning to make the map file, and
// this list is their feedback loop: each line says which layer, which feature, where to look
// and what to do. The page shows these lines with textContent only.

/** A file that could not be read at all, before the checker could look at it. */
export interface LoadProblem {
  readonly file: string;
  readonly message: string;
}

export function loadProblemText(problem: LoadProblem): string {
  return `${problem.file}: ${problem.message}`;
}

/**
 * A finding of the format 2 checker as one line: `code · layer · feature n "ref" · lon, lat ·
 * profile: message`, leaving out the parts it lacks. `scope` says when it is about the public
 * part of the map alone.
 */
export function findingTextV2(finding: WayfindingFindingV2<string>): string {
  const head = [
    finding.code,
    finding.scope === 'public' ? 'public part of the map' : null,
    finding.layer,
    finding.featureIndex === null
      ? null
      : `feature ${finding.featureIndex}${finding.featureRef === null ? '' : ` "${finding.featureRef}"`} (counted from 0)`,
    finding.at === null ? null : `${finding.at.lon.toFixed(7)}, ${finding.at.lat.toFixed(7)}`,
    finding.profile === null ? null : `for ${finding.profile}`,
  ].filter((part): part is string => part !== null);
  return `${head.join(' · ')}: ${finding.message}`;
}
