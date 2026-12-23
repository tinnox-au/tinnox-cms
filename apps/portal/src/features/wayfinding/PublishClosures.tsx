import {
  CLOSURE_REASON_LABELS,
  zoneTime,
  type closuresAtPublish,
} from '../../lib/wayfindingClosures.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { Banner, Checkbox, ErrorNotice } from '../../ui/index.ts';
import './wayfinding.css';

/** How much of what one closure closed is named; the rest is counted. */
const NAMED = 5;

export interface PublishClosuresProps {
  /** The reading of the map's closures: not known, that is said. */
  readonly closures: LoadState<unknown>;
  readonly onReadAgain: () => void;
  readonly effect: ReturnType<typeof closuresAtPublish>;
  /** The zone the closures' times are shown in: the site's, as on the map's page. */
  readonly zone: string;
  /** The ids of the closures the member has accepted losing. */
  readonly accepted: ReadonlySet<string>;
  readonly locked: boolean;
  readonly onToggle: (id: string) => void;
}

/**
 * The closures a publish would open again, each to be accepted by itself, and the closed paths
 * whose reference names another place on the new version (plan step 5.2, threat T29). The server
 * refuses the publish for each of the first that the request does not name.
 */
export function PublishClosures({
  closures,
  onReadAgain,
  effect,
  zone,
  accepted,
  locked,
  onToggle,
}: PublishClosuresProps) {
  if (closures.status === 'error') {
    return (
      <ErrorNotice
        error={closures.error}
        title="The closures of this map could not be read"
        onRetry={onReadAgain}
      />
    );
  }
  const { reopened, moved } = effect;
  if (reopened.length + moved.length === 0) return null;
  return (
    <section
      className="tx-wf-preview"
      aria-label="Closures on this version"
      data-testid="wayfinding-publish-closures"
    >
      <h3 className="tx-wf-preview__title">Closures</h3>
      {reopened.length > 0 && (
        <Banner
          tone="danger"
          title={
            reopened.length === 1
              ? '1 closure would stop working: visitors would be sent that way again'
              : `${String(reopened.length)} closures would stop working: visitors would be sent that way again`
          }
        >
          <div className="tx-stack">
            <p>
              What is closed has no match on this version: it was renamed, split, redrawn or hidden.
              Go back to keep the way closed, or confirm each one. If the way still cannot be used,
              close it again as soon as this version is published.
            </p>
            {reopened.map(({ closure, lines }) => (
              <Checkbox
                key={closure.id}
                checked={accepted.has(closure.id)}
                disabled={locked}
                label={
                  <>
                    Send visitors this way again: {lines.slice(0, NAMED).join('; ')}
                    {lines.length > NAMED && ` and ${String(lines.length - NAMED)} more`}.
                  </>
                }
                hint={`${
                  closure.state === 'coming'
                    ? `To be closed from ${zoneTime(closure.startsAt, zone)}`
                    : 'Closed now'
                }, until ${zoneTime(closure.endsAt, zone)}. Reason: ${CLOSURE_REASON_LABELS[closure.reason]}.`}
                data-testid={`wayfinding-publish-reopen-${closure.id}`}
                onChange={() => {
                  onToggle(closure.id);
                }}
              />
            ))}
          </div>
        </Banner>
      )}
      {moved.length > 0 && (
        <Banner tone="warn" title="Check that closures still close the right way">
          <p>
            These are closed, and this version draws them elsewhere, or there is nothing published
            to compare them with. After the publish, look at the closures on the map&rsquo;s page.
          </p>
          <ul data-testid="wayfinding-publish-moved">
            {moved.slice(0, 2 * NAMED).map((name, index) => (
              <li key={index}>{name}</li>
            ))}
            {moved.length > 2 * NAMED && <li>and {String(moved.length - 2 * NAMED)} more</li>}
          </ul>
        </Banner>
      )}
    </section>
  );
}
