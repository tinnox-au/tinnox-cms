import type { PairingClaimResponse, SiteDto } from '@tinnox/contracts';
import { useCallback, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import {
  parseWizardLocation,
  safeToLeaveNote,
  wizardPath,
  wizardStepViews,
  type WizardStepId,
} from '../../lib/screenWizard.ts';
import { useCanOnceGiven } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { CircleCheck, Info, RefreshCw } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  ErrorNotice,
  Icon,
  Skeleton,
  SkeletonGroup,
} from '../../ui/index.ts';
import { ContentStep } from './wizard/ContentStep.tsx';
import { DetailsStep } from './wizard/DetailsStep.tsx';
import { PairStep } from './wizard/PairStep.tsx';
import { useWizardDrafts } from './wizard/useWizardDrafts.ts';
import { useWizardScreen } from './wizard/useWizardScreen.ts';
import { WizardSteps } from './wizard/WizardSteps.tsx';
import './wizard/wizard.css';

const BACK = { to: '/screens', label: 'All screens' } as const;

function StepSkeleton() {
  return (
    <SkeletonGroup label="Loading" className="tx-screen-wizard__panel">
      <Skeleton width="40%" height="24px" />
      <Skeleton width="70%" />
      <Skeleton variant="block" height="160px" />
      <Skeleton variant="block" height="96px" />
    </SkeletonGroup>
  );
}

/**
 * Add screen (docs/portal-v2/stage-a.md, section 3.7): three steps, Details, Pair and
 * Content, under one progress header. The first step creates the screen; from then on the
 * address names it (`/screens/new?screen=<id>&step=pair`), so a reload resumes the wizard
 * and going back to Details edits the same screen instead of creating another. Leaving at
 * any point after creation is safe: the screen exists and the page says so.
 */
export function DisplayWizardPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { displayId, step } = parseWizardLocation(location.search);
  // The guard asks for screen.setup as a look (shell/RequirePermission.tsx), so a role that holds
  // it opens the page in a read-only organisation too; adding a screen is a change.
  const mayAdd = useCanOnceGiven('screen.setup');
  const screen = useWizardScreen(displayId);

  const loadSites = useCallback((signal: AbortSignal) => api.listSites(signal), []);
  const sites = useLoad<SiteDto[]>(loadSites);

  /** Screens for which a pairing code was accepted during this visit. */
  const [claimedFor, setClaimedFor] = useState<string | null>(null);
  /** The answer of the last pairing claim that went through, for the pair step to show. */
  const [claim, setClaim] = useState<PairingClaimResponse | null>(null);
  /** The address the page opened on: a step reached later takes keyboard focus. */
  const [firstKey] = useState(location.key);

  const display = screen.state.status === 'ready' ? screen.state.display : null;

  const onlySite =
    sites.state.status === 'ready' && sites.state.data.length === 1
      ? sites.state.data[0]
      : undefined;
  // Back on the bare address after a screen was made: a new screen, nothing claimed yet. (The
  // forms start again by themselves: the address is their subject.)
  if (displayId === null && display === null && claimedFor !== null) setClaimedFor(null);

  // The details form, the pairing code and the chosen playlist, with their saves, kept here so
  // that a step that comes back while its save is on its way is still the one that is saving
  // (FCX-03). A form shows the screen as stored until it is edited, so a loaded screen fills it.
  const { details, pairing, content } = useWizardDrafts({
    displayId,
    display,
    onlySiteId: onlySite?.id ?? null,
    onCreated: (created) => {
      screen.set(created);
      // Replace the empty form in the history: going back must not offer to create the same
      // screen a second time.
      void navigate(wizardPath(created.id, 'pair'), { replace: true });
    },
    onSaved: (saved) => {
      screen.set(saved);
      void navigate(wizardPath(saved.id, 'pair'));
    },
    onAssigned: screen.set,
    onClaimed: (answer) => {
      setClaimedFor(answer.displayId);
      setClaim(answer);
      screen.reload();
    },
    // Before the screen exists there is nothing to read again (DetailsStep says where to look).
    onReread: () => {
      if (displayId !== null) screen.reload();
    },
    readOnly: !mayAdd,
  });
  // The form differs from the created screen; before the screen exists, anything typed into
  // the details is unsaved too.
  const dirty = display !== null && details.dirty;
  const unsaved = details.dirty;
  const focusHeading = location.key !== firstKey;

  const goTo = (target: WizardStepId) => {
    if (display === null) return;
    void navigate(wizardPath(display.id, target));
  };

  const finish = () => {
    if (display !== null) void navigate(`/screens/${display.id}`);
  };

  const steps = wizardStepViews({
    // A screen that could not be loaded leaves nothing to show beyond the first step.
    step: screen.state.status === 'error' ? 'details' : step,
    screenName: display?.name ?? null,
    paired: display !== null && (display.player !== null || claimedFor === display.id),
    assignedPlaylistName: display?.assignedPlaylist?.name ?? null,
    detailsDirty: dirty,
  });

  let body: ReactNode;
  if (!mayAdd) {
    // Reached by its address while the organisation is read-only: every step would be refused
    // (creating, editing and pairing a screen, assigning its content; licence spec 6.1), so none
    // is offered. The licence banner above says why. The form comes once the licence is renewed,
    // and the page then keeps it, so a refusal met on the way stays in view with what was typed.
    // The Pair and Content steps keep their controls only while they are shown: one opened again
    // (Back, then Continue) while the organisation is read-only has none until the renewal.
    body = (
      <div className="tx-screen-wizard__panel" data-testid="screen-wizard-read-only">
        <Banner tone="info" title="No screen can be added now">
          This organisation is read-only, so a screen cannot be added, paired or given content.
        </Banner>
      </div>
    );
  } else if (displayId !== null && screen.state.status === 'error') {
    body = (
      <div className="tx-screen-wizard__panel">
        <ErrorNotice
          error={screen.state.error}
          title="The screen could not be loaded"
          onRetry={screen.reload}
        />
        <div className="tx-cluster">
          <ButtonLink to="/screens/new" data-testid="screen-wizard-restart">
            Add a new screen instead
          </ButtonLink>
        </div>
      </div>
    );
  } else if (displayId !== null && display === null) {
    body = <StepSkeleton />;
  } else if (step === 'details' || display === null) {
    if (sites.state.status === 'loading') {
      body = <StepSkeleton />;
    } else if (sites.state.status === 'error') {
      body = (
        <div className="tx-screen-wizard__panel">
          <ErrorNotice
            error={sites.state.error}
            title="The form could not be loaded"
            onRetry={sites.reload}
          />
        </div>
      );
    } else if (sites.state.data.length === 0) {
      body = (
        <div className="tx-screen-wizard__panel">
          <Banner
            tone="danger"
            live="assertive"
            title="No site available"
            actions={
              <Button size="sm" icon={RefreshCw} onClick={sites.reload}>
                Try again
              </Button>
            }
          >
            This organisation has no site. A site is created by the seed step.
          </Banner>
        </div>
      );
    } else {
      body = (
        <DetailsStep
          sites={sites.state.data}
          created={display}
          form={details}
          focusHeading={focusHeading}
          onContinue={() => {
            goTo('pair');
          }}
        />
      );
    }
  } else if (step === 'pair') {
    body = (
      <PairStep
        key={display.id}
        display={display}
        form={pairing}
        claimed={claimedFor === display.id}
        claim={claim}
        focusHeading={focusHeading}
        onBack={() => {
          goTo('details');
        }}
        onNext={() => {
          goTo('content');
        }}
      />
    );
  } else {
    body = (
      <ContentStep
        key={display.id}
        display={display}
        form={content}
        focusHeading={focusHeading}
        onBack={() => {
          goTo('pair');
        }}
        onFinish={finish}
      />
    );
  }

  return (
    <EditorPage
      title="Add screen"
      back={BACK}
      drafts={[details, pairing, content]}
      status={
        unsaved ? (
          <span role="status" data-testid="screen-wizard-unsaved">
            Unsaved changes
          </span>
        ) : display !== null ? (
          <span className="tx-cluster" data-testid="screen-wizard-created">
            <Icon icon={CircleCheck} size={16} />
            Screen created
          </span>
        ) : undefined
      }
    >
      <div className="tx-screen-wizard" data-testid="screen-wizard">
        <div className="tx-screen-wizard__card">
          <WizardSteps steps={steps} onSelect={goTo} />
          {body}
        </div>
        {display !== null && (
          <p className="tx-screen-wizard__aside-note" data-testid="screen-wizard-safe-note">
            <Icon icon={Info} size={16} />
            <span>{safeToLeaveNote(display.name)}</span>
          </p>
        )}
      </div>
    </EditorPage>
  );
}
