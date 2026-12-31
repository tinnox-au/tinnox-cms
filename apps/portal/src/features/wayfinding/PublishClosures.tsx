import type { WayfindingClosureDto } from '@tinnox/contracts';
import {
  changesAtPublish,
  CLOSURE_REASON_LABELS,
  closureLinesNamed,
  effectLines,
  opensAtPublish,
  zoneTime,
  type ClosureAtPublish,
  type ClosureMap,
  type standingEffect,
} from '../../lib/wayfindingClosures.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { Banner, Checkbox, ErrorNotice } from '../../ui/index.ts';
import './wayfinding.css';

/** How much of what one closure closes is named; the rest is counted. */
const NAMED = 5;
const named = (lines: readonly string[]): string => closureLinesNamed(lines, NAMED);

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
  /**
   * What this version was compared with: the published map, or nothing, because none is published
   * or because it could not be read.
   */
  readonly compared: 'published' | 'none' | 'unread';
  /** The version to publish, and what the closures cut off on it (`standingEffect`). */
  readonly next: ClosureMap | null;
  readonly standing: ReturnType<typeof standingEffect>;
  /** The zone the closures' times are shown in: the site's, as on the map's page. */
  readonly zone: string;
  /** The ids of the closures the member accepts opening, whole or in part. */
  readonly accepted: ReadonlySet<string>;
  readonly locked: boolean;
  readonly onToggle: (id: string) => void;
}

/**
 * Every closure in force or to come, as this version leaves it (plan step 5.2, threat T29): those
 * that will not close what they close now, each to be accepted by itself, and those that stay as
 * they are; then what all of them cut off on this version. The server refuses the publish for
 * each of the first that was not accepted, and for any closure that was not shown here. What they
 * cut off is said here, before the confirmation: it judges that for emergency places alone, which
 * are confirmed by name (PublishConfirms.tsx).
 */
export function PublishClosures({
  closures,
  onReadAgain,
  effects,
  compared,
  next,
  standing,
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
  // Of those to confirm, how many this version changes; the rest name what neither map has.
  const changed = opened.filter(changesAtPublish).length;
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
          title={`${opened.length === 1 ? '1 closure' : `${String(opened.length)} closures`} to confirm: ${
            changed === 0
              ? `neither map has what ${opened.length === 1 ? 'it closes' : 'they close'}`
              : changed < opened.length
                ? 'this version changes what some of them close'
                : `this version changes what ${opened.length === 1 ? 'it closes' : 'they close'}`
          }`}
        >
          <div className="tx-stack">
            <p>
              {compared === 'unread'
                ? 'The map visitors see now could not be read, so this version cannot be compared with it: what is closed may open in part.'
                : compared === 'none'
                  ? 'There is no published map to compare this version with, so what is closed may open in part.'
                  : changed === 0
                    ? 'What is closed is neither on this version nor on the map visitors see now, so this publish changes nothing for visitors.'
                    : 'What is closed was renamed, split, hidden or drawn differently on this version, so all or part of it may open; or it is on this version and not on the map visitors see now, so it closes again.'}{' '}
              Go back to keep things as they are, or confirm each one.
            </p>
            <p>
              A closure of something this version lacks is still sent to phones, which say that
              something is closed that they cannot place. After the publish, end it, and close the
              way again on this version if it still cannot be used.
            </p>
            {opened.map(({ closure, lacks, gone, differs, returns }) => {
              // One that has not started closes nothing yet: nothing of it opens "again".
              const planned = closure.state === 'coming';
              return (
                <Checkbox
                  key={closure.id}
                  checked={accepted.has(closure.id)}
                  disabled={locked}
                  label={
                    <>
                      {[
                        lacks.length > 0 &&
                          `${planned ? 'Do not close this as planned' : 'Send visitors this way again'}: ${named(lacks)}.`,
                        gone.length > 0 &&
                          `On neither map, so visitors already go this way: ${named(gone)}.`,
                        differs.length > 0 &&
                          `${planned ? 'Part of this may not close as planned' : 'Part of this may open'}: ${named(differs)}.`,
                        returns.length > 0 &&
                          `${planned ? 'Close this as planned' : 'Close this again'}: ${named(returns)}.`,
                      ]
                        .filter((part) => part !== false)
                        .join(' ')}
                    </>
                  }
                  hint={whenAndWhy(closure, zone)}
                  data-testid={`wayfinding-publish-reopen-${closure.id}`}
                  onChange={() => {
                    onToggle(closure.id);
                  }}
                />
              );
            })}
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
      {standing !== 'nothing' && (standing === null || next === null) && (
        <Banner tone="warn" title="What the closures cut off on this version is not known">
          <p data-testid="wayfinding-publish-cut-off">
            It cannot be worked out: the version shows no entrance, or it is too large. Look at the
            map and check that visitors can still get where they need to, and out again, with
            everything that is closed.
          </p>
        </Banner>
      )}
      {standing !== 'nothing' &&
        standing !== null &&
        next !== null &&
        (() => {
          const lines = effectLines(next, standing);
          const harm = lines.some((line) => line.harm);
          return (
            <Banner
              tone={harm ? 'danger' : 'info'}
              title={
                harm
                  ? 'With what is closed, this version cuts visitors off'
                  : 'With what is closed, every place of this version can still be reached and left'
              }
            >
              <ul className="tx-wf-preview__reach" data-testid="wayfinding-publish-cut-off">
                {lines.map((line, index) => (
                  <li key={index}>{line.text}</li>
                ))}
              </ul>
              <p>
                Counted with every closure in force or planned, as if all were closed at once.
                {harm &&
                  ' The closures were checked on the map of their day, not on this version. Go back, or end a closure first.'}
              </p>
            </Banner>
          );
        })()}
    </section>
  );
}
