import type { PlaylistSummaryDto } from '@tinnox/contracts';
import { ExternalLink } from '../../ui/icons.ts';
import { ButtonLink, Select, VisuallyHidden, type FieldControlProps } from '../../ui/index.ts';
import './shared.css';

export interface PlaylistSelectProps {
  /** The ids and ARIA attributes a `Field` hands to its control. */
  readonly control: FieldControlProps;
  /** The chosen playlist id; '' while none is chosen. */
  readonly value: string;
  /** Every playlist, by name. */
  readonly playlists: readonly PlaylistSummaryDto[];
  /** Names of playlists the schedule or layout uses, for one that is not in `playlists`. */
  readonly knownNames: ReadonlyMap<string, string>;
  readonly disabled: boolean;
  /** The chosen one is not stored yet: there is no page to open. */
  readonly unsaved?: boolean;
  readonly testId: string;
  /** The "Open playlist" link's test id. */
  readonly openTestId: string;
  readonly onChange: (playlistId: string) => void;
}

/**
 * A native select of every playlist with, beside it, a link to the chosen one. The link is
 * how an operator reaches the playlist a push issue names; it opens a new tab, so unsaved changes
 * stay on the page.
 */
// shortcut: native selects list every playlist; switch to PlaylistPickerDialog when organisations have hundreds of playlists.
export function PlaylistSelect({
  control,
  value,
  playlists,
  knownNames,
  disabled,
  unsaved = false,
  testId,
  openTestId,
  onChange,
}: PlaylistSelectProps) {
  const selected = playlists.find((playlist) => playlist.id === value);
  const name = selected?.name ?? knownNames.get(value) ?? 'Unknown playlist';
  return (
    <div className="tx-playlist-select">
      <Select
        {...control}
        value={value}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="">Choose a playlist</option>
        {/* The list is capped; a playlist the schedule or layout already uses stays choosable. */}
        {value !== '' && selected === undefined && <option value={value}>{name}</option>}
        {playlists.map((playlist) => (
          <option key={playlist.id} value={playlist.id}>
            {playlist.name}
          </option>
        ))}
      </Select>
      {value !== '' && !unsaved && (
        <ButtonLink
          size="sm"
          variant="ghost"
          icon={ExternalLink}
          to={`/playlists/${value}`}
          target="_blank"
          rel="noopener noreferrer"
          data-testid={openTestId}
        >
          Open playlist
          <VisuallyHidden>{` ${name}, in a new tab`}</VisuallyHidden>
        </ButtonLink>
      )}
    </div>
  );
}
