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

export interface DuplicateOptions<Item extends Named> {
  /**
   * Reads the original as it is stored now, for a copy the page itself puts together. When it
   * fails nothing was sent, so no copy can exist and the failure is a refusal.
   */
  readonly read?: (item: Item) => Promise<Item>;
  /** The write that makes the copy, and answers with it. */
  readonly copy: (original: Item) => Promise<Named>;
  /** The address of the copy's editor. */
  readonly editorOf: (id: string) => string;
  /** Reads the list again: after a copy, and after a lost answer, when there may be one (SCR-11). */
  readonly reread: () => void;
}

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
export function useDuplicate<Item extends Named>({
  read,
  copy,
  editorOf,
  reread,
}: DuplicateOptions<Item>): Duplication<Item> {
  const toast = useToast();
  const navigate = useNavigate();
  const [running, setRunning] = useState<ReadonlySet<string>>(NONE);
  const [failed, setFailed] = useState<Duplication<Item>['failed']>(null);

  const run = async (item: Item) => {
    let original = item;
    try {
      if (read !== undefined) original = await read(item);
    } catch (error) {
      setFailed({ name: item.name, failure: { kind: 'refused', error } });
      return;
    }
    await copy(original).then(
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
