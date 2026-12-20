import { WAYFINDING_INTRO } from '../../lib/wayfinding.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { ArrowRight, MapPinned } from '../../ui/icons.ts';
import { ButtonLink, Card, Icon } from '../../ui/index.ts';
import './wayfinding.css';

/**
 * The way from the Apps page to Apps › Wayfinding (decision W9), shown only while the
 * organisation's wayfinding is switched on (`features.wayfinding`, decision W16): an organisation
 * without it sees no Wayfinding under Apps.
 */
export function WayfindingWayIn() {
  const session = useSession();
  if (!session.features.wayfinding) return null;
  return (
    <Card as="section" className="tx-wf-way-in" aria-labelledby="wayfinding-way-in-title">
      <span className="tx-wf-icon-tile">
        <Icon icon={MapPinned} />
      </span>
      <div className="tx-wf-way-in__text">
        <h2 id="wayfinding-way-in-title" className="tx-wf-way-in__title">
          Wayfinding
        </h2>
        <p className="tx-wf-way-in__intro">{WAYFINDING_INTRO}</p>
      </div>
      <ButtonLink to="/apps/wayfinding" icon={ArrowRight} data-testid="apps-wayfinding">
        Open maps
      </ButtonLink>
    </Card>
  );
}
