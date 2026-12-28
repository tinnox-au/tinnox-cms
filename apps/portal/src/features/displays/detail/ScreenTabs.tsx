import type {
  DeliveryStatusView,
  DisplayDto,
  PairingClaimResponse,
  SiteDto,
} from '@tinnox/contracts';
import type { LoadState } from '../../../hooks/useLoad.ts';
import { assignedContent } from '../../../lib/assignedContent.ts';
import {
  plannedTabReason,
  SCREEN_DETAIL_TABS,
  type ScreenDetailOpenTabId,
  type ScreenDetailTabId,
} from '../../../lib/screenDetail.ts';
import { Card, TabPanel, Tabs, type TabItem } from '../../../ui/index.ts';
import type { NewTagForm, TagsResource } from '../../shared/index.ts';
import { AlertsTab } from './AlertsTab.tsx';
import { CanvasTab } from './CanvasTab.tsx';
import { OverviewTab } from './OverviewTab.tsx';
import { PairingTab } from './PairingTab.tsx';
import { SoundTab } from './SoundTab.tsx';
import type { RevokeState } from './types.ts';
import { TagsTab } from './TagsTab.tsx';
import type { ScreenDrafts } from './useScreenDrafts.ts';
import { WorkingHoursTab } from './WorkingHoursTab.tsx';

const TAB_ITEMS: readonly TabItem<ScreenDetailTabId>[] = SCREEN_DETAIL_TABS.map((tab) =>
  tab.plannedStage === null
    ? { id: tab.id, label: tab.label }
    : {
        id: tab.id,
        label: tab.label,
        disabled: true,
        disabledReason: plannedTabReason(tab.plannedStage),
        note: 'Planned',
      },
);

export interface ScreenTabsProps {
  readonly tab: ScreenDetailOpenTabId;
  readonly onTab: (tab: ScreenDetailOpenTabId) => void;
  readonly display: DisplayDto;
  readonly site: SiteDto | null;
  readonly status: LoadState<DeliveryStatusView>;
  readonly onReloadStatus: () => void;
  readonly tags: TagsResource;
  /**
   * The drafts of the Canvas, Sound, Pairing, Tags, Working hours and Alerts tabs with their saves,
   * kept by the page (FCX-03). Each is read-only for a role that may not change it.
   */
  readonly drafts: Pick<
    ScreenDrafts,
    | 'canvas'
    | 'mute'
    | 'volume'
    | 'soundProvenFrom'
    | 'pairing'
    | 'tags'
    | 'workingHours'
    | 'alerts'
  >;
  /** A tag being created in the Tags tab's picker, kept by the page with the drafts. */
  readonly newTag: NewTagForm;
  /** The answer of the last pairing claim that went through, kept by the page. */
  readonly claim: PairingClaimResponse | null;
  readonly onRevoke: () => void;
  readonly revoke: RevokeState | null;
  readonly onDismissRevoke: () => void;
  /**
   * The member may not pair a player (`screen.pair` as an add; `useCanOnceGiven`):
   * the Pairing tab shows no code form.
   */
  readonly pairingReadOnly: boolean;
  /** The member may not turn sound on or change the volume (`screen.setup`; `useCanOnceGiven`). */
  readonly soundReadOnly: boolean;
  /** The member may mute the screen, which a read-only organisation still may. */
  readonly canMute: boolean;
  /** The member may revoke the player or cancel a pending pairing (a removal). */
  readonly canRevoke: boolean;
}

function isOpenTab(id: ScreenDetailTabId): id is ScreenDetailOpenTabId {
  return SCREEN_DETAIL_TABS.some((tab) => tab.id === id && tab.plannedStage === null);
}

/** The screen's settings in tabs; the selected one is kept in the address as `?tab=`. */
export function ScreenTabs(props: ScreenTabsProps) {
  const { tab, onTab } = props;
  return (
    <Card
      as="section"
      className="tx-screen-detail-tabs"
      aria-labelledby="screen-detail-settings-title"
    >
      {/* The outline heading of the tabs, so the panels' h3 titles nest under it. */}
      <h2 id="screen-detail-settings-title" className="tx-visually-hidden">
        Screen settings
      </h2>
      <Tabs
        id="screen-detail"
        label="Screen settings"
        tabs={TAB_ITEMS}
        value={tab}
        onChange={(id) => {
          if (isOpenTab(id)) onTab(id);
        }}
        className="tx-screen-detail-tabs__tabs"
      />
      <TabPanel tabs="screen-detail" tab={tab} className="tx-screen-detail-tabs__panel">
        <TabContent {...props} />
      </TabPanel>
    </Card>
  );
}

function TabContent(props: ScreenTabsProps) {
  switch (props.tab) {
    case 'overview':
      return (
        <OverviewTab
          status={props.status}
          onReload={props.onReloadStatus}
          contentKind={assignedContent(props.display)?.kind ?? null}
        />
      );
    case 'canvas':
      return <CanvasTab display={props.display} form={props.drafts.canvas} />;
    case 'sound':
      return (
        <SoundTab
          sound={props.display.sound}
          provenFrom={props.drafts.soundProvenFrom}
          status={props.status}
          onReloadStatus={props.onReloadStatus}
          mute={props.drafts.mute}
          volume={props.drafts.volume}
          readOnly={props.soundReadOnly}
          canMute={props.canMute}
        />
      );
    case 'pairing':
      return (
        <PairingTab
          display={props.display}
          form={props.drafts.pairing}
          claim={props.claim}
          onRevoke={props.onRevoke}
          revoke={props.revoke}
          onDismissRevoke={props.onDismissRevoke}
          readOnly={props.pairingReadOnly}
          canRevoke={props.canRevoke}
        />
      );
    case 'tags':
      return <TagsTab tags={props.tags} form={props.drafts.tags} create={props.newTag} />;
    case 'working-hours':
      return <WorkingHoursTab site={props.site} form={props.drafts.workingHours} />;
    case 'alerts':
      return <AlertsTab display={props.display} form={props.drafts.alerts} />;
  }
}
