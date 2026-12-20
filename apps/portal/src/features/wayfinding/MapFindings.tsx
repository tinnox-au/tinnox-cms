import type { MapFinding } from '../../lib/wayfinding.ts';

export interface MapFindingsProps {
  readonly findings: readonly MapFinding[];
  /** What the list is, read before it: "Faults to fix", "Warnings". */
  readonly label: string;
  readonly tone: 'fault' | 'warning';
  readonly testId: string;
}

/**
 * The findings of a check, the browser's or the server's, as stage 1A lists them: where to look
 * (the layer or the file, and the feature's number in it), the feature's name or reference, and
 * the checker's sentence, which says what is wrong and what to do. Names come from the member's
 * own map and are shown as text only.
 */
export function MapFindings({ findings, label, tone, testId }: MapFindingsProps) {
  if (findings.length === 0) return null;
  return (
    <section className={`tx-wf-findings tx-wf-findings--${tone}`} aria-label={label}>
      <h3 className="tx-wf-findings__title">
        {label} ({String(findings.length)})
      </h3>
      <ol className="tx-wf-findings__list" data-testid={testId}>
        {findings.map((finding) => (
          <li key={finding.key} className="tx-wf-finding">
            <span className="tx-wf-finding__where">
              {finding.where}
              {finding.feature !== null && (
                <>
                  {' '}
                  <span className="tx-code">{finding.feature}</span>
                </>
              )}
            </span>
            <span className="tx-wf-finding__message">{finding.message}</span>
            {finding.code !== null && <span className="tx-wf-finding__code">{finding.code}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
