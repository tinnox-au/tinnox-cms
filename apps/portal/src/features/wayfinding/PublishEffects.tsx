import {
  isWayfindingEmergencyKind,
  type WayfindingAppDto,
  type WayfindingLinkDto,
} from '@tinnox/contracts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { emergencyMark, lostPlaceLabeller, type PublicPlace } from '../../lib/wayfinding.ts';
import { screensKeepNote } from '../../lib/wayfindingApps.ts';
import { publishEffects } from '../../lib/wayfindingHistory.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Banner } from '../../ui/index.ts';
import type { CheckedVersion } from './useCheckedVersion.ts';
import './wayfinding.css';

/** How many places the version lacks are named, after every emergency place; the rest are counted. */
const PLACES_NAMED = 10;

export interface PublishEffectsProps {
  readonly mapId: string;
  /** The places visitors would see on the version. */
  readonly places: readonly PublicPlace[];
  /** What visitors see now, as the dialog reads it; ready with null while nothing is published. */
  readonly now: CheckedVersion;
  readonly links: readonly WayfindingLinkDto[];
  /** The organisation's Wayfinding apps, as the dialog reads them. */
  readonly apps: LoadState<readonly WayfindingAppDto[]>;
}

/**
 * What a publish means beyond the map itself, said before it (plan 9, step 5.3): the links and
 * the Wayfinding apps whose place the version lacks, the places visitors can no longer find, and
 * that screens keep their map until the next push (DEC-33). An earlier version often lacks a
 * place that a later one added. The server decides: it refuses the publish for such a link, and
 * the next push for such an app.
 */
export function PublishEffects({ mapId, places, now, links, apps }: PublishEffectsProps) {
  const { held } = useSession().licence;
  const effects = publishEffects({
    mapId,
    places,
    publishedPlaces: now.status === 'ready' ? (now.data?.preview.places ?? []) : [],
    links,
    apps: apps.status === 'ready' ? apps.data : [],
  });
  const lost = effects.lostPlaces;
  const emergency = lost.filter(({ kind }) => isWayfindingEmergencyKind(kind));
  const labelOf = lostPlaceLabeller(
    places,
    (now.status === 'ready' ? now.data?.preview.places : null) ?? [],
  );
  const others = lost.filter(({ kind }) => !isWayfindingEmergencyKind(kind));
  return (
    <section
      className="tx-wf-preview"
      aria-label="What else changes"
      data-testid="wayfinding-publish-effects"
    >
      <h3 className="tx-wf-preview__title">What else changes</h3>
      {effects.links.length > 0 && (
        <Banner tone="warn" title="Some links start at a place this version does not show">
          <p>
            The publish is refused while these links are active. Revoke them first, or publish a
            version that shows their places.
          </p>
          <ul data-testid="wayfinding-publish-effect-links">
            {effects.links.map((link) => (
              <li key={link.id}>{link.label}</li>
            ))}
          </ul>
        </Banner>
      )}
      {effects.apps.length > 0 && (
        <Banner
          tone="warn"
          title="Some Wayfinding apps stand at a place this version does not show"
        >
          <p>A push of these apps is refused until another place is chosen in them.</p>
          <ul data-testid="wayfinding-publish-effect-apps">
            {effects.apps.map((app) => (
              <li key={app.id}>{app.name}</li>
            ))}
          </ul>
        </Banner>
      )}
      {apps.status === 'loading' && (
        <p className="tx-muted">Reading which Wayfinding apps stand on this map…</p>
      )}
      {apps.status === 'error' && (
        <p>
          The Wayfinding apps of this map could not be read, so this does not say which of them
          stand at a place this version does not show.
        </p>
      )}
      {now.status === 'loading' && <p className="tx-muted">Reading what visitors see now…</p>}
      {now.status === 'error' && (
        <p>
          The places visitors see now are not read, so this does not say which of them this version
          lacks, nor which emergency places go or get another use.
        </p>
      )}
      {lost.length > 0 && (
        <div className="tx-wf-preview__lost" data-testid="wayfinding-publish-effect-places">
          <p>
            Visitors can find {lost.length === 1 ? 'this place' : 'these places'} now, and not on
            this version. A shared address that leads to {lost.length === 1 ? 'it' : 'one of them'}{' '}
            opens the map with no place chosen.
          </p>
          <ul>
            {[...emergency, ...others.slice(0, PLACES_NAMED)].map((place) => (
              <li key={place.ref}>
                {labelOf(place)}
                {emergencyMark(place.kind)}
              </li>
            ))}
          </ul>
          {others.length > PLACES_NAMED && <p>and {String(others.length - PLACES_NAMED)} more</p>}
        </div>
      )}
      <p>{screensKeepNote(held)}</p>
    </section>
  );
}
