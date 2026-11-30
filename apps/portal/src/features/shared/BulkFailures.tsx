import { isApiRequestError } from '../../api/client.ts';
import type { BulkFailure } from '../../lib/bulkOutcome.ts';
import { isWriteUnconfirmed, rereadOf, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { Banner } from '../../ui/index.ts';
import './shared.css';

export interface BulkFailuresProps {
  /**
   * What the notice says: `refused`, what did not happen ("2 of 5 files were not updated");
   * `unconfirmed` and `reread`, used instead when the answer for any item was lost (SCR-11).
   */
  readonly words: WriteErrorWords;
  readonly failures: readonly BulkFailure<{ readonly name: string }>[];
  /** What did happen, when anything did: "3 files were updated." */
  readonly note?: string;
}

/**
 * The items of a run that failed, each with the server's message and its error code as
 * text. An item whose answer was lost says it could not be confirmed, never that it failed: the
 * server may have changed it (SCR-11). An alert, so it is read out when it appears inside an
 * open dialog.
 */
export function BulkFailures({ words, failures, note }: BulkFailuresProps) {
  const lost = failures.find(({ error }) => isWriteUnconfirmed(error));
  const unconfirmed = lost !== undefined;
  return (
    <Banner tone="danger" live="assertive" title={unconfirmed ? words.unconfirmed : words.refused}>
      {note !== undefined && <p>{note}</p>}
      <ul className="tx-shared-failures">
        {failures.map(({ item, error }, index) => {
          const api = isApiRequestError(error) ? error : null;
          const message = isWriteUnconfirmed(error)
            ? 'could not be confirmed; the server may or may not have changed it.'
            : (api?.message ??
              (error instanceof Error ? error.message : 'An unexpected error occurred.'));
          return (
            <li key={index}>
              <span className="tx-strong tx-break">{item.name}</span>: {message}{' '}
              {api !== null && <span className="tx-code">{api.code}</span>}
            </li>
          );
        })}
      </ul>
      {lost !== undefined && <p>{rereadOf(words, lost.error)}</p>}
    </Banner>
  );
}
