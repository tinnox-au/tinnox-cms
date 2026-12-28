import type { TagDto } from '@tinnox/contracts';
import { useId, useRef, useState } from 'react';
import { countOf } from '../../lib/bulkOutcome.ts';
import { MAX_TAGS_PER_ITEM, resolveTags } from '../../lib/tagColours.ts';
import { ChevronDown, ChevronUp, Tags } from '../../ui/icons.ts';
import { Button, Chip, ChipList, cx, Skeleton } from '../../ui/index.ts';
import './shared.css';
import { TagChecklist } from './TagChecklist.tsx';
import type { NewTagForm, TagsResource } from './useTags.ts';

export interface TagPickerProps {
  /** The page's tags, from `useTags(scope)`. Tags created in the picker are created in its scope. */
  readonly tags: TagsResource;
  /** The chosen tag ids: the `tagIds` of the item, or the form's draft of them. */
  readonly value: readonly string[];
  /** The complete new list. Nothing is saved: the page sends it with its own Save. */
  readonly onChange: (tagIds: readonly string[]) => void;
  /** Accessible name of the group. Default "Tags". */
  readonly label?: string;
  readonly disabled?: boolean;
  /**
   * The role may not change the tags: the chosen chips only, with no remove buttons and no
   * "Add or remove tags" toggle, which would offer what the role cannot do (SCR-18). Default false.
   */
  readonly readOnly?: boolean;
  /**
   * Offers "Create tag" in the list: the create and its save, from `useNewTag`, called by the
   * page above its `EditorPage`; its `onCreated` adds the new tag to the draft. Leave it out for
   * a role that may not create tags in this scope: the list searches only.
   */
  readonly create?: NewTagForm;
  /**
   * Starts as the chosen chips and an "Add or remove tags" button that opens the list, for a
   * form where the list should not take room until it is wanted. Default false: the list is
   * always open (a dialog, a Tags tab).
   */
  readonly collapsible?: boolean;
  /** Default `shared-tag-picker`. */
  readonly testId?: string;
  /** From a `Field`: `{(control) => <TagPicker {...control} … />}`. */
  readonly id?: string;
  readonly 'aria-describedby'?: string | undefined;
  readonly 'aria-invalid'?: true | undefined;
  readonly 'aria-required'?: true | undefined;
  readonly className?: string;
}

/**
 * Chooses the tags of one item: the chosen tags as removable chips, and a searchable list
 * with ticks. A name that is not a tag yet can be created on the spot, in a chosen colour;
 * the page adds the new tag to the item's draft (`create`). One item carries at most 50 tags.
 */
export function TagPicker({
  tags,
  value,
  onChange,
  label = 'Tags',
  disabled = false,
  readOnly = false,
  create,
  collapsible = false,
  testId = 'shared-tag-picker',
  id,
  'aria-describedby': describedBy,
  className,
}: TagPickerProps) {
  const panelId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(!collapsible);
  const chosenIds = new Set(value);
  const chosen = resolveTags(value, tags.byId);
  const atLimit = value.length >= MAX_TAGS_PER_ITEM;
  // A read-only role never gets the list, collapsible or not: its ticks would offer a change.
  const showList = !readOnly && (!collapsible || open);

  const toggle = (tag: TagDto) => {
    onChange(
      chosenIds.has(tag.id) ? value.filter((other) => other !== tag.id) : [...value, tag.id],
    );
  };

  const focusAfterLastChip = () => {
    // On a touch screen the search field would open the keyboard over the list, as in `Dialog`.
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const next =
      showList && touch
        ? picker.current
        : picker.current?.querySelector<HTMLElement>(
            showList ? '[role="combobox"]' : 'button[aria-expanded]',
          );
    next?.focus();
  };

  return (
    <div
      ref={picker}
      tabIndex={-1}
      id={id}
      className={cx('tx-shared-tagpicker', className)}
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      data-testid={testId}
    >
      <div className="tx-shared-tagpicker__chosen" data-testid={`${testId}-chosen`}>
        {value.length === 0 && <span className="tx-small tx-muted">No tags chosen.</span>}
        {value.length > 0 && tags.status === 'loading' && (
          <Skeleton variant="pill" width="72px" height="28px" />
        )}
        {value.length > 0 && tags.status === 'error' && (
          <span className="tx-small tx-muted">{countOf(value.length, 'tag')} chosen.</span>
        )}
        {chosen.length > 0 && (
          <ChipList label="Chosen tags">
            {chosen.map((tag) => (
              <li key={tag.id}>
                <Chip
                  colour={tag.colour}
                  disabled={disabled}
                  {...(readOnly
                    ? {}
                    : {
                        onRemove: () => {
                          // ChipList handles neighbours, but leaves with the last chip.
                          if (chosen.length === 1) focusAfterLastChip();
                          onChange(value.filter((other) => other !== tag.id));
                        },
                        removeLabel: `Remove tag ${tag.name}`,
                      })}
                >
                  {tag.name}
                </Chip>
              </li>
            ))}
          </ChipList>
        )}
        {collapsible && !readOnly && (
          <Button
            size="sm"
            variant="ghost"
            icon={Tags}
            trailingIcon={open ? ChevronUp : ChevronDown}
            aria-expanded={open}
            aria-controls={panelId}
            disabled={disabled}
            data-testid={`${testId}-toggle`}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? 'Hide tag list' : 'Add or remove tags'}
          </Button>
        )}
      </div>
      <div id={panelId} className="tx-shared-tagpicker__panel" hidden={!showList}>
        {showList && (
          <TagChecklist
            tags={tags}
            stateOf={(tagId) => (chosenIds.has(tagId) ? 'all' : 'none')}
            onToggle={toggle}
            create={create}
            disabled={disabled}
            atLimit={atLimit}
            testId={`${testId}-checklist`}
          />
        )}
      </div>
    </div>
  );
}
