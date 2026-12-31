import { useId, type ReactNode } from 'react';
import { countOf } from '../../lib/bulkOutcome.ts';
import { summariseSelection, toggleAll } from '../../lib/selection.ts';
import { Checkbox, cx, Truncate } from '../../ui/index.ts';
import './shared.css';

export interface PickRowProps {
  /** `radio` for one of several (give every row of the list the same `name`), `checkbox` for any number. */
  readonly type: 'radio' | 'checkbox';
  /** Radio group name. */
  readonly name?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /** The row cannot be chosen; `disabledReason` says why, in place of `meta`. */
  readonly disabled?: boolean;
  readonly disabledReason?: string | undefined;
  /** A thumbnail, a mosaic or an icon. */
  readonly media?: ReactNode;
  /** The first line: what the row is. */
  readonly title: string;
  /**
   * The second line, plain text: it is cut short, so it must be readable in full as a `title`. A
   * `disabledReason` in its place wraps: that row takes no focus, so nothing would show the rest.
   */
  readonly meta?: string | null;
  /** Something at the far end, for example a status pill. */
  readonly end?: ReactNode;
  readonly testId?: string;
  /** Read by tests and by the owner's key handling. */
  readonly value?: string;
}

function RowContent({
  media,
  title,
  meta,
  end,
  disabled,
  disabledReason,
}: Pick<PickRowProps, 'media' | 'title' | 'meta' | 'end' | 'disabled' | 'disabledReason'>) {
  const reason = disabled === true ? disabledReason : undefined;
  return (
    <span className="tx-shared-pickrow__content">
      {media !== undefined && <span className="tx-shared-pickrow__media">{media}</span>}
      <span className="tx-shared-pickrow__text">
        <Truncate className="tx-shared-pickrow__title">{title}</Truncate>
        {reason !== undefined ? (
          <span className="tx-shared-pickrow__meta tx-break">{reason}</span>
        ) : (
          meta !== undefined &&
          meta !== null &&
          meta !== '' && <Truncate className="tx-shared-pickrow__meta">{meta}</Truncate>
        )}
      </span>
      {end !== undefined && <span className="tx-shared-pickrow__end">{end}</span>}
    </span>
  );
}

/**
 * One choosable row of a picker list: the whole row is the label of a native radio button
 * or checkbox, so a press anywhere on it chooses it and the keyboard works as the platform
 * does (arrow keys within a radio group, Space on a checkbox).
 */
export function PickRow(props: PickRowProps) {
  const { type, name, checked, onChange, disabled = false, testId, value } = props;
  const content = <RowContent {...props} />;
  if (type === 'checkbox') {
    return (
      <Checkbox
        className={cx('tx-shared-pickrow', disabled && 'tx-shared-pickrow--disabled')}
        checked={checked}
        disabled={disabled}
        value={value}
        data-testid={testId}
        onChange={(next) => {
          onChange(next);
        }}
        label={content}
      />
    );
  }
  return (
    <label className={cx('tx-shared-pickrow', disabled && 'tx-shared-pickrow--disabled')}>
      <span className="tx-shared-radio">
        <input
          type="radio"
          className="tx-shared-radio__input"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          data-testid={testId}
          onChange={(event) => {
            if (event.target.checked) onChange(true);
          }}
        />
        <span className="tx-shared-radio__dot" aria-hidden="true" />
      </span>
      {content}
    </label>
  );
}

/** Rows that stand in for a picker list while it loads. */
export function PickRowSkeletons({ rows = 4 }: { readonly rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, index) => (
        <span
          key={index}
          className="tx-shared-pickrow tx-shared-pickrow--skeleton"
          aria-hidden="true"
        >
          <span className="tx-skeleton tx-skeleton--circle tx-shared-pickrow__skeleton-mark" />
          <span className="tx-skeleton tx-skeleton--block tx-shared-pickrow__skeleton-media" />
          <span className="tx-shared-pickrow__text">
            <span className="tx-skeleton tx-shared-pickrow__skeleton-line" />
            <span className="tx-skeleton tx-shared-pickrow__skeleton-line tx-shared-pickrow__skeleton-line--short" />
          </span>
        </span>
      ))}
    </>
  );
}

/**
 * The ticked screens a search or a filter hides (`hiddenTicked`), under the list of those it
 * found: what is ticked counts, so it is never out of sight. One box ticks or unticks them all.
 * Nothing while there are none.
 */
export function OutsideSearch({
  ids,
  selected,
  onChange,
  disabled = false,
  testId,
  children,
}: {
  /** The screens of the rows in `children`. */
  readonly ids: readonly string[];
  readonly selected: ReadonlySet<string>;
  readonly onChange: (selected: ReadonlySet<string>) => void;
  readonly disabled?: boolean;
  /** Of the box. */
  readonly testId: string;
  readonly children: ReactNode;
}) {
  const titleId = useId();
  if (ids.length === 0) return null;
  const summary = summariseSelection(ids, selected);
  const all = `All ${countOf(ids.length, 'screen')}`;
  return (
    <div className="tx-shared-picklist" role="group" aria-labelledby={titleId}>
      <p id={titleId} className="tx-shared-picklist__outside">
        Outside this search
      </p>
      {ids.length > 1 && (
        <div className="tx-shared-picklist__all">
          <Checkbox
            checked={summary === 'all'}
            mixed={summary === 'some'}
            disabled={disabled}
            label={all}
            aria-label={`${all} outside this search`}
            onChange={() => {
              onChange(toggleAll(ids, selected));
            }}
            data-testid={testId}
          />
        </div>
      )}
      {children}
    </div>
  );
}
