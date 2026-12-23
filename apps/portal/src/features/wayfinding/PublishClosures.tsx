import type { WayfindingClosureDto } from '@tinnox/contracts';
import {
  CLOSURE_REASON_LABELS,
  opensAtPublish,
  zoneTime,
  type ClosureAtPublish,
} from '../../lib/wayfindingClosures.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { Banner, Checkbox, ErrorNotice } from '../../ui/index.ts';
import './wayfinding.css';

/** How much of what one closure closes is named; the rest is counted. */
const NAMED = 5;
const named = (lines: readonly string[]): string =>
  `${lines.slice(0, NAMED).join('; ')}${lines.length > NAMED ? ` and ${String(lines.length - NAMED)} more` : ''}`;

const whenAndWhy = (closure: WayfindingClosureDto, zone: string): string =>
  `${
    closure.state === 'coming'
      ? `To be closed from ${zoneTime(closure.startsAt, zone)}`
      : 'Closed now'
  }, until ${zoneTime(closure.endsAt, zone)}. Reason: ${CLOSURE_REASON_LABELS[closure.reason]}.`;

export interface PublishClosuresProps {
  /** The reading of the map's closures: not known, that is said. */
  readonly closures: LoadState<unknown>;
  readonly onReadAgain: () => void;
  readonly effects: readonly ClosureAtPublish[];
  /** Whether there was a published map to compare this version with. */
  readonly comparable: boolean;
  /** The zone the closures' times are shown in: the site's, as on the map's page. */
  readonly zone: string;
  /** The ids of the closures the member accepts opening, whole or in part. */
  readonly accepted: ReadonlySet<string>;
  readonly locked: boolean;
  readonly onToggle: (id: string) => void;
}

/**
 * Every closure in force or to come, as this version leaves it (plan step 5.2, threat T29): those it
 * may open, whole or in part, each to be accepted by itself, and those that stay closed. The
 * server refuses the publish for each of the first that was not accepted, and for any closure that
 * was not shown here.
 */
export function PublishClosures({
  closures,
  onReadAgain,
  effects,
  comparable,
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
  if (closures.status === 'loading') {
    return <p className="tx-muted">Reading what is closed on this map…</p>;
  }
  if (effects.length === 0) return null;
  const opened = effects.filter(opensAtPublish);
  const kept = effects.filter((effect) => !opensAtPublish(effect));
  return (
    <section
      className="tx-wf-preview"
      aria-label="Closures on this version"
      data-testid="wayfinding-publish-closures"
    >
      <h3 className="tx-wf-preview__title">Closures</h3>
      {opened.length > 0 && (
        <Banner
          tone="danger"
          title={`${
            opened.length === 1 ? '1 closure' : `${String(opened.length)} closures`
          } to confirm: visitors may be sent a closed way again`}
        >
          <div className="tx-stack">
            <p>
              {comparable
                ? 'What is closed was renamed, split, hidden or drawn differently on this version, so all or part of it may open.'
                : 'There is no published map to compare this version with, so what is closed may open in part.'}{' '}
              Go back to keep the way closed, or confirm each one. If the way still cannot be used,
              close it again as soon as this version is published.
            </p>
            {opened.map(({ closure, lacks, differs }) => (
              <Checkbox
                key={closure.id}
                checked={accepted.has(closure.id)}
                disabled={locked}
                label={
                  <>
                    {lacks.length > 0 && `Send visitors this way again: ${named(lacks)}.`}
                    {lacks.length > 0 && differs.length > 0 && ' '}
                    {differs.length > 0 && `Part of this may open: ${named(differs)}.`}
                  </>
                }
                hint={whenAndWhy(closure, zone)}
                data-testid={`wayfinding-publish-reopen-${closure.id}`}
                onChange={() => {
                  onToggle(closure.id);
                }}
              />
            ))}
          </div>
        </Banner>
      )}
      {kept.length > 0 && (
        <>
          <p>Still closed on this version:</p>
          <ul data-testid="wayfinding-publish-kept">
            {kept.map(({ closure, stays }) => (
              <li key={closure.id}>
                {named(stays)}. {whenAndWhy(closure, zone)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
