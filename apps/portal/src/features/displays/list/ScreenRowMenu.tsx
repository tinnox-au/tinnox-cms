import type { DisplayDto } from '@tinnox/contracts';
import { useEffect, useState } from 'react';
import { assignedContent } from '../../../lib/assignedContent.ts';
import type { ScreenRow } from '../../../lib/screensList.ts';
import { Ellipsis, Eye, ListVideo, Send, Tags, Trash, Unlink } from '../../../ui/icons.ts';
import { IconButton, Menu, MenuItem, MenuSeparator } from '../../../ui/index.ts';

/** Each action left out is hidden: the member's role does not allow it. */
export interface ScreenRowMenuProps {
  readonly row: ScreenRow;
  readonly onMenuOpenChange: (open: boolean) => void;
  readonly onAssign?: (display: DisplayDto) => void;
  readonly onPush?: (display: DisplayDto) => void;
  readonly onEditTags?: (display: DisplayDto) => void;
  readonly onRevoke?: (display: DisplayDto) => void;
  readonly onDelete?: (display: DisplayDto) => void;
}

/**
 * The actions of one screen, behind the three-dot button of its row or tile. "Revoke player"
 * is offered if a player is paired when the menu opens; "Delete" whether paired or
 * not. "Push now" is disabled,
 * with the reason, while nothing is assigned: there would be nothing to push. No menu at all
 * when only Open would be left: the name is the link.
 */
export function ScreenRowMenu({
  row,
  onMenuOpenChange,
  onAssign,
  onPush,
  onEditTags,
  onRevoke,
  onDelete,
}: ScreenRowMenuProps) {
  // A pairing change must not move Delete under the pointer.
  const [pairedAtOpen, setPairedAtOpen] = useState<boolean | null>(null);
  const open = pairedAtOpen !== null;
  useEffect(() => {
    if (!open) return;
    onMenuOpenChange(true);
    // Menu itself reports no close when the row or the whole table goes away.
    return () => onMenuOpenChange(false);
  }, [open, onMenuOpenChange]);

  const { display } = row;
  const nothingAssigned = assignedContent(display) === null;
  const canRevoke = onRevoke !== undefined && (pairedAtOpen ?? row.paired);
  if (
    onAssign === undefined &&
    onPush === undefined &&
    onEditTags === undefined &&
    !canRevoke &&
    onDelete === undefined
  ) {
    return null;
  }
  return (
    <Menu
      placement="bottom-end"
      onOpenChange={(next) => setPairedAtOpen(next ? row.paired : null)}
      trigger={(props) => (
        <IconButton
          {...props}
          icon={Ellipsis}
          label={`Actions for ${display.name}`}
          data-testid="screens-row-menu"
        />
      )}
    >
      <MenuItem icon={Eye} to={`/screens/${display.id}`}>
        Open
      </MenuItem>
      {onAssign !== undefined && (
        <MenuItem
          icon={ListVideo}
          onSelect={() => {
            onAssign(display);
          }}
        >
          Assign content
        </MenuItem>
      )}
      {onPush !== undefined && (
        <MenuItem
          icon={Send}
          disabled={nothingAssigned}
          hint={nothingAssigned ? 'Nothing assigned' : undefined}
          onSelect={() => {
            onPush(display);
          }}
        >
          Push now
        </MenuItem>
      )}
      {onEditTags !== undefined && (
        <MenuItem
          icon={Tags}
          onSelect={() => {
            onEditTags(display);
          }}
        >
          Edit tags
        </MenuItem>
      )}
      {(canRevoke || onDelete !== undefined) && <MenuSeparator />}
      {canRevoke && (
        <MenuItem
          icon={Unlink}
          tone="danger"
          onSelect={() => {
            onRevoke(display);
          }}
        >
          Revoke player
        </MenuItem>
      )}
      {onDelete !== undefined && (
        <MenuItem
          icon={Trash}
          tone="danger"
          onSelect={() => {
            onDelete(display);
          }}
        >
          Delete
        </MenuItem>
      )}
    </Menu>
  );
}
