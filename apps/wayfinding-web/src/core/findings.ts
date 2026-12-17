import type { WayfindingFinding, WayfindingFindingV2 } from '@tinnox/domain';

// The checker's findings as plain text lines. The owner is learning to make the map files, and
// this list is their feedback loop: each line says which file to open, which feature, where to
// look and what to do. The page shows these lines with textContent only.

/** A file that could not be read at all, before the checker could look at it. */
export interface LoadProblem {
  readonly file: string;
  readonly message: string;
}

/** The parts of one finding, in the order the page shows them. */
export interface FindingParts {
  readonly code: string;
  /** `roads.geojson`, or `whole map` for a finding about the map as a whole. */
  readonly where: string;
  /** `feature 3 "Gate Road"` (counted from 0, as the checker counts), or null. */
  readonly feature: string | null;
  /** `134.9984423, -30.0000000` (longitude, latitude), or null. */
  readonly lonLat: string | null;
  readonly message: string;
}

export function findingParts(finding: WayfindingFinding<string>): FindingParts {
  const feature =
    finding.featureIndex === null
      ? null
      : `feature ${finding.featureIndex}${finding.featureName === null ? '' : ` "${finding.featureName}"`} (counted from 0)`;
  return {
    code: finding.code,
    where: finding.file === null ? 'whole map' : `${finding.file}.geojson`,
    feature,
    lonLat:
      finding.at === null ? null : `${finding.at.lon.toFixed(7)}, ${finding.at.lat.toFixed(7)}`,
    message: finding.message,
  };
}

/** One line: `code · file · feature · lon, lat: message`, leaving out the parts it lacks. */
export function findingText(finding: WayfindingFinding<string>): string {
  const parts = findingParts(finding);
  const head = [parts.code, parts.where, parts.feature, parts.lonLat].filter(
    (part): part is string => part !== null,
  );
  return `${head.join(' · ')}: ${parts.message}`;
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
