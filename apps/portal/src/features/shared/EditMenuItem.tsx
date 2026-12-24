import { useReadOnlyOrganisation } from '../../session/AuthenticatedSession.tsx';
import { SquarePen } from '../../ui/icons.ts';
import { MenuItem } from '../../ui/index.ts';

export interface EditMenuItemProps {
  /** The editor's address. */
  readonly to: string;
}

/**
 * A list's row-menu link to the editor of a schedule, a layout or an app: "Edit", or "Open" while
 * the organisation is read-only, because the editor then opens read-only.
 */
export function EditMenuItem({ to }: EditMenuItemProps) {
  return (
    <MenuItem icon={SquarePen} to={to}>
      {useReadOnlyOrganisation() ? 'Open' : 'Edit'}
    </MenuItem>
  );
}
