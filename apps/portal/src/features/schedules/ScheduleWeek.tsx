import { useId, useMemo, useState, type MouseEvent } from 'react';
import { localToday } from '../../lib/playbackReport.ts';
import {
  scheduleWeek,
  type CalendarPeriod,
  type ScheduleCalendar,
} from '../../lib/scheduleCalendar.ts';
import { DAY_MS, EVENT_CONTENT_LABELS, type ScheduleDraft } from '../../lib/schedules.ts';
import {
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  LayoutTemplate,
  ListVideo,
} from '../../ui/icons.ts';
import {
  Button,
  Card,
  CardHeader,
  cssVars,
  Icon,
  IconButton,
  VisuallyHidden,
} from '../../ui/index.ts';

const dateFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const dayFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const HOURS = Array.from({ length: 25 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

function minutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

/** Keep in-page jumps out of the router history watched by the unsaved changes guard. */
function jumpToList(event: MouseEvent<HTMLAnchorElement>) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const target = document.getElementById(event.currentTarget.hash.slice(1));
  if (target === null) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

/** Shared grid lines keep the hours aligned when a short event needs room for its label. */
function timeAxis(times: readonly string[]) {
  const lines = [...new Set([...HOURS, ...times])].sort();
  let previous = 0;
  const tracks = lines.slice(1).map((end) => {
    const length = minutes(end) - previous;
    previous += length;
    return `minmax(${String((length / 60) * 24)}px, auto)`;
  });
  return { tracks: tracks.join(' '), row: (time: string) => lines.indexOf(time) + 2 };
}

interface ScheduleWeekProps {
  readonly calendar: ScheduleCalendar;
  readonly draft: ScheduleDraft;
  readonly playlistNames: ReadonlyMap<string, string>;
  readonly saving: boolean;
}

/** The preview never edits a field. Its links take focus to the same rows for every role. */
export function ScheduleWeek({ calendar, draft, playlistNames, saving }: ScheduleWeekProps) {
  const heading = useId();
  const today = Date.parse(localToday());
  const [selected, setSelected] = useState(today);
  const week = useMemo(() => scheduleWeek(calendar, selected), [calendar, selected]);
  const axis = timeAxis(calendar.times);
  const playlistName = (id: string) => playlistNames.get(id) ?? 'Unknown playlist';
  const background =
    draft.defaultPlaylistId === ''
      ? 'No default playlist selected'
      : playlistName(draft.defaultPlaylistId);
  const first = week[0];
  const last = week.at(-1);
  if (first === undefined || last === undefined) return null;

  function content(index: number) {
    const event = draft.events[index];
    if (event === undefined) throw new Error('Missing event in the schedule preview.');
    const kind = event.kind;
    const name =
      kind === 'layout' ? (event.layout?.name ?? 'Unknown layout') : playlistName(event.playlistId);
    return { kind, name, description: `${EVENT_CONTENT_LABELS[kind]} ${name}` };
  }

  function block(label: string, { start, end, covering }: CalendarPeriod) {
    const [winner, ...hidden] = covering;
    if (winner === undefined) {
      return (
        <VisuallyHidden key={start}>
          {label}, {start} to {end}, default playlist, {background}.
        </VisuallyHidden>
      );
    }
    const { kind, name } = content(winner);
    const [other] = hidden;
    const hiddenNames = hidden
      .map((i) => `Event ${String(i + 1)}, ${content(i).description}`)
      .join('. ');
    return (
      <a
        key={start}
        href={`#schedule-event-${String(winner)}`}
        onClick={jumpToList}
        className="tx-week__block"
        data-kind={kind}
        style={cssVars({ '--tx-from': axis.row(start), '--tx-to': axis.row(end) })}
      >
        <VisuallyHidden>
          {label}, Event {winner + 1}, {EVENT_CONTENT_LABELS[kind]}{' '}
        </VisuallyHidden>
        <strong>
          <Icon icon={kind === 'layout' ? LayoutTemplate : ListVideo} size={14} />
          <bdi>{name}</bdi>
        </strong>
        <span>
          {start} to {end}
        </span>
        {other !== undefined && (
          <span className="tx-week__overlap" title={hiddenNames}>
            <Icon icon={Layers} size={14} />
            {hidden.length === 1 ? (
              <span>
                Hides event {other + 1}
                <VisuallyHidden> ({content(other).description})</VisuallyHidden>
              </span>
            ) : (
              <span>
                Hides {hidden.length} events
                <VisuallyHidden>. {hiddenNames}</VisuallyHidden>
              </span>
            )}
          </span>
        )}
      </a>
    );
  }

  return (
    <Card as="section" className="tx-week" aria-labelledby={heading}>
      <CardHeader
        id={heading}
        title="Week calendar"
        size="title"
        actions={
          <div className="tx-cluster tx-week__navigation">
            <strong aria-live="polite" aria-atomic="true">
              {dateFormat.formatRange(first.date, last.date)}
            </strong>
            <div className="tx-cluster">
              <IconButton
                label="Previous week"
                icon={ChevronLeft}
                aria-disabled={saving}
                onClick={() => setSelected(selected - 7 * DAY_MS)}
              />
              <Button
                size="sm"
                aria-disabled={saving}
                onClick={() => setSelected(Date.parse(localToday()))}
              >
                This week
              </Button>
              <IconButton
                label="Next week"
                icon={ChevronRight}
                aria-disabled={saving}
                onClick={() => setSelected(selected + 7 * DAY_MS)}
              />
            </div>
          </div>
        }
      />
      <p className="tx-small tx-muted">
        Times at each screen’s site, assuming content is available during working hours.
      </p>
      <div className="tx-cluster tx-week__key tx-small">
        <span className="tx-break">
          <span className="tx-week__swatch" />
          Default playlist in gaps · <bdi>{background}</bdi>
        </span>
        <span>
          <Icon icon={ListVideo} size={16} />
          Playlist
        </span>
        {draft.events.some((event) => event.kind === 'layout') && (
          <span>
            <Icon icon={LayoutTemplate} size={16} />
            Layout
          </span>
        )}
        <a className="tx-week__skip" href="#schedule-events" onClick={jumpToList}>
          Go to events <Icon icon={ArrowDown} size={16} />
        </a>
      </div>
      <div aria-live="polite">
        {calendar.unfinished.length > 0 && (
          <p className="tx-week__omitted tx-small">
            {calendar.unfinished.length === 1 ? 'Unfinished event' : 'Unfinished events'}{' '}
            {calendar.unfinished.map((i) => i + 1).join(', ')} left out of the calendar.
          </p>
        )}
      </div>
      <div className="tx-week__days" role="group" aria-label="Day to show">
        {week.map(({ date, weekday }) => (
          <Button
            key={date}
            variant={date === selected ? 'primary' : 'ghost'}
            size="lg"
            aria-label={`${weekday.slice(0, 3)} ${dateFormat.format(date)}`}
            aria-pressed={date === selected}
            aria-disabled={saving}
            onClick={() => setSelected(date)}
          >
            {weekday.slice(0, 3)} <strong>{new Date(date).getUTCDate()}</strong>
          </Button>
        ))}
      </div>
      <div className="tx-week__grid tx-num" style={cssVars({ '--tx-tracks': axis.tracks })}>
        {HOURS.map((time) => (
          <span
            key={time}
            aria-hidden="true"
            className="tx-week__hour"
            style={cssVars({ '--tx-row': axis.row(time) })}
          >
            {time}
          </span>
        ))}
        {week.map(({ date, weekday, periods }, day) => {
          const label = `${weekday} ${dateFormat.format(date)}`;
          return (
            <div
              key={date}
              className="tx-week__day"
              data-selected={date === selected}
              style={cssVars({ '--tx-column': day + 2 })}
            >
              <h3 aria-current={date === today ? 'date' : undefined}>
                <VisuallyHidden>{label}</VisuallyHidden>
                <span aria-hidden="true">
                  {weekday.slice(0, 3)} {dayFormat.format(date)}
                </span>
              </h3>
              {periods.map((period) => block(label, period))}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
