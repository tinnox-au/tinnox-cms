import { formatTimestamp } from '../../lib/format.ts';

/**
 * When a version was imported or published, and by whom: `by` is the member's name as
 * `memberLabel` gives it, or undefined where it is not known (the names could not be read).
 */
export function VersionWhen({ at, by }: { readonly at: string; readonly by: string | undefined }) {
  return (
    <>
      <time dateTime={at}>{formatTimestamp(at)}</time>
      {by !== undefined && <span className="tx-wf-version-by"> by {by}</span>}
    </>
  );
}
