import { useReadOnlyOrganisation } from '../../session/AuthenticatedSession.tsx';
import { SquarePen } from '../../ui/icons.ts';
import { MenuItem } from '../../ui/index.ts';

export interface EditMenuItemProps {
  /** The editor's address. */
  readonly to: string;
  /** A member who can delete but cannot edit still has the link. */
  readonly readOnly?: boolean;
}

/**
 * A list's row-menu link to the editor of a schedule, a layout or an app. It says "Open"
 * when the member or the organisation can only read it.
 */
export function EditMenuItem({ to, readOnly }: EditMenuItemProps) {
  return (
    <MenuItem icon={SquarePen} to={to}>
      {useReadOnlyOrganisation() || readOnly ? 'Open' : 'Edit'}
    </MenuItem>
  );
}
