import { useMemo } from 'react';
import { countLabel } from '../../lib/listView.ts';
import { levelPicture } from '../../lib/wayfindingClosures.ts';
import type { ConfirmLevel, EmergencyLine, PublishAsks } from '../../lib/wayfindingConfirms.ts';
import { wayKey } from '../../lib/wayfindingWays.ts';
import { Banner, Checkbox } from '../../ui/index.ts';
import { cx } from '../../ui/cx.ts';
import './wayfinding.css';

export interface PublishConfirmsProps {
  readonly asks: PublishAsks;
  /** The keys of what is ticked. */
  readonly named: ReadonlySet<string>;
  readonly locked: boolean;
  readonly onToggle: (key: string) => void;
}

/** One level with the walks to confirm drawn thicker and numbered as in the list beside it. */
function WalksPicture({ map, level }: { map: PublishAsks['map']; level: ConfirmLevel }) {
  const { picture, numbers } = useMemo(() => {
    const byKey = new Map(level.walks.map(({ key, n }) => [key, n]));
    return {
      picture: levelPicture({ map }, level.ref),
      // The picture draws the level's paths in the order the map lists them.
      numbers: map.paths.features
        .filter(({ properties }) => properties.level === level.ref)
        .map((path) => byKey.get(wayKey(path))),
    };
  }, [map, level]);
  return (
    // For the eye only: the list says each walk with the same number.
    // The room beside and above it is for the number of a walk that runs along an edge.
    <svg
      className="tx-wf-closure-picture"
      viewBox={`-10 -14 ${String(picture.width + 20)} ${String(picture.height + 14)}`}
      aria-hidden="true"
      focusable="false"
    >
      {picture.floor.map((d) => (
        <path key={d} className="tx-wf-closure-picture__floor" d={d} />
      ))}
      {picture.rooms.map((d, index) => (
        <path key={index} className="tx-wf-closure-picture__room" d={d} />
      ))}
      {picture.paths.map(({ d }, index) => (
        <path
          key={index}
          className={cx(
            'tx-wf-closure-picture__path tx-wf-closure-picture__path--fixed',
            numbers[index] !== undefined && 'tx-wf-closure-picture__path--asked',
          )}
          d={d}
        />
      ))}
      {picture.paths.map(({ middle }, index) =>
        numbers[index] === undefined ? null : (
          <text
            key={index}
            className="tx-wf-closure-picture__number"
            x={middle.x}
            y={middle.y}
            textAnchor="middle"
          >
            {numbers[index]}
          </text>
        ),
      )}
    </svg>
  );
}

/**
 * What the member confirms by name before the publish (DEC-63): emergency places first, then every
 * way newly free of steps. The server refuses the publish for each that is not confirmed, and for
 * an emergency place nobody could walk to, which stands here without a tick.
 */
export function PublishConfirms({ asks, named, locked, onToggle }: PublishConfirmsProps) {
  const { map, levels, connectors, emergency, closed, noWay, wayUnknown, tooMany } = asks;
  const tick = (key: string, label: string, hint?: string) => (
    <Checkbox
      key={key}
      checked={named.has(key)}
      disabled={locked}
      label={label}
      hint={hint}
      data-testid={`wayfinding-publish-name-${key}`}
      onChange={() => {
        onToggle(key);
      }}
    />
  );
  const ticks = (lines: readonly EmergencyLine[]) => (
    <div className="tx-stack">
      {lines.map(({ key, label, says }) => tick(key, label, says.join(' ')))}
    </div>
  );
  const ways = levels.length + connectors.length;
  if (ways + emergency.length + closed.length + noWay.length === 0) return null;
  return (
    <section
      className="tx-wf-preview"
      aria-label="To confirm by name"
      data-testid="wayfinding-publish-confirms"
    >
      <h3 className="tx-wf-preview__title">To confirm by name</h3>
      {tooMany && (
        <Banner tone="danger" title="This is more than one publish can confirm">
          <p>Hide the old places in a publish of their own first. Then publish this version.</p>
        </Banner>
      )}
      {noWay.length > 0 && (
        <Banner
          tone="danger"
          title={`${wayUnknown ? 'We could not check the ways to' : 'Nobody could walk to'} ${countLabel(noWay.length, 'emergency place', 'emergency places')}: this version cannot be published`}
        >
          <ul data-testid="wayfinding-publish-no-way">
            {noWay.map(({ key, label, says }) => (
              <li key={key}>
                {label}: {says.join(' ')}
              </li>
            ))}
          </ul>
        </Banner>
      )}
      {closed.length > 0 && (
        <Banner tone="danger" title="Closures may cut people off from an emergency place">
          {ticks(closed)}
        </Banner>
      )}
      {emergency.length > 0 && (
        <Banner tone="warn" title="Emergency places that change, or a way to them does">
          {ticks(emergency)}
        </Banner>
      )}
      {ways > 0 && (
        <Banner tone="warn" title="Ways free of steps that are new or changed">
          <div className="tx-stack">
            <p>
              People who cannot use steps will be sent these ways. Tick one only if it has no step
              anywhere.
            </p>
            {connectors.map(({ key, label }) => tick(key, label))}
            {levels.map((level) => (
              <div key={level.ref} className="tx-stack">
                <h4 className="tx-wf-preview__level">
                  {level.name} ({String(level.walks.length)})
                </h4>
                <WalksPicture map={map} level={level} />
                {level.tick === null ? (
                  level.walks.map(({ key, n, label }) => tick(key, `${String(n)}. ${label}`))
                ) : (
                  <>
                    <ol>
                      {level.walks.map(({ key, label }) => (
                        <li key={key}>{label}</li>
                      ))}
                    </ol>
                    {tick(
                      level.tick,
                      `All ${String(level.walks.length)} of these walks on ${level.name} are free of steps.`,
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        </Banner>
      )}
    </section>
  );
}
