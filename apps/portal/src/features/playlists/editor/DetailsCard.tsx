import { ABSOLUTE, type Transition } from '@tinnox/contracts';
import type { PortalPlaylistDto } from '../../../api/webPageContract.ts';
import type { RefObject } from 'react';
import { formatTimestamp } from '../../../lib/format.ts';
import { guidanceText, PLAYLIST_SAVE_REPLACES } from '../../../lib/guidance.ts';
import {
  shuffleHoldReason,
  type EditorDraft,
  type EditorErrors,
} from '../../../lib/playlistEditor.ts';
import {
  Card,
  CardHeader,
  Field,
  FieldGroup,
  FormSection,
  Segmented,
  type SegmentedOption,
  Switch,
  Textarea,
  TextInput,
} from '../../../ui/index.ts';
import './playlistEditor.css';

const TRANSITION_OPTIONS: readonly SegmentedOption<Transition>[] = [
  { value: 'cut', label: 'Cut' },
  { value: 'fade', label: 'Fade' },
];

export interface DetailsCardProps {
  readonly draft: EditorDraft;
  readonly saved: PortalPlaylistDto;
  readonly errors: EditorErrors;
  readonly nameRef: RefObject<HTMLInputElement | null>;
  readonly descriptionRef: RefObject<HTMLTextAreaElement | null>;
  readonly onChange: (draft: EditorDraft) => void;
  /** The role may not change playlists: the fields show the playlist and take no input. */
  readonly readOnly: boolean;
  /**
   * The editor takes no changes now (`locked` of its useDraftSave: a save is pending, or
   * `readOnly`): every field shows it.
   */
  readonly locked: boolean;
}

/** Name, description and playback options of the playlist. All are part of the draft and saved with it. */
export function DetailsCard({
  draft,
  saved,
  errors,
  nameRef,
  descriptionRef,
  onChange,
  readOnly,
  locked,
}: DetailsCardProps) {
  const replaces = guidanceText(PLAYLIST_SAVE_REPLACES, !readOnly);
  return (
    <Card
      as="section"
      aria-labelledby="tx-playlist-editor-details"
      data-testid="playlist-editor-details"
    >
      <CardHeader
        id="tx-playlist-editor-details"
        title="Details"
        size="title"
        description={
          <>
            Last saved {formatTimestamp(saved.updatedAt)}.{replaces !== null && ` ${replaces}`}
          </>
        }
      />
      <div className="tx-playlist-editor__fields">
        <Field label="Playlist name" error={errors.name ?? undefined} required>
          {(control) => (
            <TextInput
              {...control}
              ref={nameRef}
              width="full"
              value={draft.name}
              maxLength={ABSOLUTE.maxNameLength}
              autoComplete="off"
              spellCheck={false}
              readOnly={locked}
              data-testid="playlist-editor-name"
              onChange={(event) => {
                onChange({ ...draft, name: event.target.value });
              }}
            />
          )}
        </Field>
        <Field
          label="Description"
          optional
          error={errors.description ?? undefined}
          hint="For people in your organisation. Screens do not show it."
        >
          {(control) => (
            <Textarea
              {...control}
              ref={descriptionRef}
              rows={3}
              value={draft.description}
              maxLength={ABSOLUTE.maxDescriptionLength}
              readOnly={locked}
              data-testid="playlist-editor-description"
              onChange={(event) => {
                onChange({ ...draft, description: event.target.value });
              }}
            />
          )}
        </Field>
      </div>
      <FormSection title="Playback">
        <FieldGroup
          legend="Transition"
          hint="Fade blends one image into the next. Videos always cut."
        >
          <Segmented
            label="Transition"
            options={TRANSITION_OPTIONS}
            value={draft.transition}
            disabled={locked}
            onChange={(transition) => {
              onChange({ ...draft, transition });
            }}
          />
        </FieldGroup>
        <Switch
          label="Shuffle"
          hint={
            shuffleHoldReason(draft) ??
            'Plays every item once per round, in a new order each round.'
          }
          checked={draft.shuffle}
          // Off while the playlist holds a document (CMS-17 section 6); one already on may go off.
          disabled={locked || (shuffleHoldReason(draft) !== null && !draft.shuffle)}
          data-testid="playlist-editor-shuffle"
          onChange={(shuffle) => {
            onChange({ ...draft, shuffle });
          }}
        />
      </FormSection>
    </Card>
  );
}
