import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { duplicatedToast } from '../../lib/playlistsListActions.ts';
import { setMany } from '../../lib/selection.ts';
import { writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { useToast } from '../../ui/index.ts';

interface Named {
  readonly id: string;
  readonly name: string;
}

export type DuplicateOptions<Item extends Named, Original extends Named = Item> = {
  /** The address of the copy's editor. */
  readonly editorOf: (id: string) => string;
  /** Reads the list again: after a copy, and after a lost answer, when there may be one (SCR-11). */
  readonly reread: () => void;
} & (
  | {
      readonly read?: never;
      readonly copy: (item: Item) => Promise<Named>;
    }
  | {
      /** The stored original can hold more than the list row, e.g. a schedule's events. */
      readonly read: (item: Item) => Promise<Original>;
      readonly copy: (original: Original) => Promise<Named>;
    }
);

export interface Duplication<Item extends Named> {
  readonly duplicate: (item: Item) => void;
  /** A copy of this item is being made: its menu item waits for the answer. */
  readonly isDuplicating: (item: Item) => boolean;
  /** The last copy that did not go through, for `WriteErrorNotice` with `duplicatedWords`. */
  readonly failed: { readonly name: string; readonly failure: SaveFailure } | null;
  readonly dismiss: () => void;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * "Duplicate" in the row menu of a list: one copy at a time of each item, a toast that opens the
 * copy, and the failure for the page to show.
 */
export function useDuplicate<Item extends Named, Original extends Named = Item>({
  read,
  copy,
  editorOf,
  reread,
}: DuplicateOptions<Item, Original>): Duplication<Item> {
  const toast = useToast();
  const navigate = useNavigate();
  const [running, setRunning] = useState<ReadonlySet<string>>(NONE);
  const [failed, setFailed] = useState<Duplication<Item>['failed']>(null);

  const run = async (item: Item) => {
    let writing: Promise<Named>;
    if (read === undefined) {
      writing = copy(item);
    } else {
      let original: Original;
      try {
        original = await read(item);
      } catch (error) {
        // Nothing was sent, so even a lost answer to the read is a refusal.
        setFailed({ name: item.name, failure: { kind: 'refused', error } });
        return;
      }
      writing = copy(original);
    }
    await writing.then(
      (made) => {
        reread();
        toast.success(duplicatedToast(made.name), {
          action: {
            label: 'Open copy',
            onAction: () => {
              void navigate(editorOf(made.id));
            },
          },
        });
      },
      (error: unknown) => {
        const failure = writeFailureOf(error);
        setFailed({ name: item.name, failure });
        if (failure.kind === 'unconfirmed') reread();
      },
    );
  };

  return {
    duplicate: (item) => {
      if (running.has(item.id)) return;
      setRunning((current) => setMany(current, [item.id], true));
      setFailed(null);
      void run(item).finally(() => {
        setRunning((current) => setMany(current, [item.id], false));
      });
    },
    isDuplicating: (item) => running.has(item.id),
    failed,
    dismiss: () => {
      setFailed(null);
    },
  };
}
