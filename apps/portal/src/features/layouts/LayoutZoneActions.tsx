import { ABSOLUTE } from '@tinnox/contracts';
import type { leastSize } from '../../lib/layoutGeometry.ts';
import {
  allBoxes,
  fillZone,
  splitZone,
  zoneInSentence,
  zoneLabel,
  type LayoutDraft,
} from '../../lib/layouts.ts';
import {
  ArrowLeftRight,
  ArrowsFromAxisDashedHorizontal,
  ArrowsFromAxisDashedVertical,
  ArrowUpToLine,
  Columns2,
  Ellipsis,
  Rows2,
  Trash,
} from '../../ui/icons.ts';
import { IconButton, Menu, MenuItem, MenuSeparator } from '../../ui/index.ts';
import type { ZoneActions } from './useLayoutEdits.ts';

export interface LayoutZoneActionsProps {
  readonly draft: LayoutDraft;
  readonly index: number;
  /** The zone's name (`zoneLabel`). */
  readonly label: string;
  /** The least size of a half, and the screens that set it. */
  readonly least: ReturnType<typeof leastSize>;
  readonly locked: boolean;
  readonly actions: ZoneActions;
}

/** The menu of one zone: split, fill, swap, make main, remove; an action that cannot run says why. */
export function LayoutZoneActions(props: LayoutZoneActionsProps) {
  const { index, label, locked } = props;
  return (
    <Menu
      placement="bottom-end"
      trigger={(trigger) => (
        <IconButton
          {...trigger}
          // Soft-disabled while locked: focus stays, and neither a click nor a key opens it.
          onKeyDown={locked ? undefined : trigger.onKeyDown}
          aria-disabled={locked || undefined}
          icon={Ellipsis}
          label={`Actions for ${label}`}
          data-testid={`layout-zone-${String(index)}-actions`}
        />
      )}
    >
      <Items {...props} />
    </Menu>
  );
}

/** Rendered only while the menu is open, so a closed menu works out no hints. */
function Items({ draft, index, least, actions }: LayoutZoneActionsProps) {
  const full = draft.zones.length >= ABSOLUTE.maxLayoutZones;
  const readable = allBoxes(draft) !== null;
  const splitHint = (into: 'columns' | 'rows'): string | undefined => {
    if (full) return `Up to ${String(ABSOLUTE.maxLayoutZones)} zones`;
    if (!readable) return 'Edges do not read';
    if (splitZone(draft, index, into, least.min) !== null) return undefined;
    return `Too small on ${into === 'columns' ? least.by.x : least.by.y}`;
  };
  const columnsHint = splitHint('columns');
  const rowsHint = splitHint('rows');
  const fillHint = (axis: 'x' | 'y'): string | undefined => {
    if (!readable) return 'Edges do not read';
    if (fillZone(draft, index, axis) !== null) return undefined;
    return axis === 'x' ? 'No gap on either side' : 'No gap above or below';
  };
  const widthHint = fillHint('x');
  const heightHint = fillHint('y');
  return (
    <>
      <MenuItem
        icon={Columns2}
        disabled={columnsHint !== undefined}
        hint={columnsHint}
        onSelect={() => {
          actions.split(index, 'columns');
        }}
      >
        Split into columns
      </MenuItem>
      <MenuItem
        icon={Rows2}
        disabled={rowsHint !== undefined}
        hint={rowsHint}
        onSelect={() => {
          actions.split(index, 'rows');
        }}
      >
        Split into rows
      </MenuItem>
      <MenuItem
        icon={ArrowsFromAxisDashedVertical}
        disabled={widthHint !== undefined}
        hint={widthHint}
        onSelect={() => {
          actions.fill(index, 'x');
        }}
      >
        Fill width
      </MenuItem>
      <MenuItem
        icon={ArrowsFromAxisDashedHorizontal}
        disabled={heightHint !== undefined}
        hint={heightHint}
        onSelect={() => {
          actions.fill(index, 'y');
        }}
      >
        Fill height
      </MenuItem>
      {draft.zones.map(
        (_zone, other) =>
          other !== index && (
            <MenuItem
              key={other}
              icon={ArrowLeftRight}
              disabled={!readable}
              hint={readable ? undefined : 'Edges do not read'}
              onSelect={() => {
                actions.swap(index, other);
              }}
            >
              {`Swap with ${zoneInSentence(zoneLabel(other, draft.bandPercent !== null))}`}
            </MenuItem>
          ),
      )}
      {index > 0 && (
        <MenuItem
          icon={ArrowUpToLine}
          onSelect={() => {
            actions.makeMain(index);
          }}
        >
          Make main zone
        </MenuItem>
      )}
      {draft.zones.length > 2 && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={Trash}
            tone="danger"
            disabled={!readable}
            hint={readable ? undefined : 'Edges do not read'}
            onSelect={() => {
              actions.remove(index);
            }}
          >
            Remove zone
          </MenuItem>
        </>
      )}
    </>
  );
}
