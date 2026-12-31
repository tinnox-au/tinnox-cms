import {
  AlertRecipientDtoSchema,
  AlertRecipientListResponseSchema,
  AppDtoSchema,
  AppListResponseSchema,
  AuditListResponseSchema,
  DeliveryStatusListResponseSchema,
  DeliveryStatusViewSchema,
  DisplayDtoSchema,
  DisplayListResponseSchema,
  EmergencyDetailSchema,
  EmergencyListResponseSchema,
  FolderDtoSchema,
  FolderListResponseSchema,
  HEADERS,
  InviteDtoSchema,
  InviteListResponseSchema,
  LayoutDtoSchema,
  LayoutListResponseSchema,
  LogoutResponseSchema,
  MediaDtoSchema,
  MediaListResponseSchema,
  MediaUsageResponseSchema,
  MemberChangeResponseSchema,
  MemberListResponseSchema,
  MemberNameListResponseSchema,
  MemberSignOutResponseSchema,
  OverviewResponseSchema,
  PairingClaimResponseSchema,
  PlaylistDtoSchema,
  PlaylistSummaryDtoSchema,
  PlaybackReportResponseSchema,
  PublishResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  RevokePlayerResponseSchema,
  ROUTES,
  ScheduleDtoSchema,
  ScheduleListResponseSchema,
  SiteListResponseSchema,
  TagDtoSchema,
  TagListResponseSchema,
  WebPageDtoSchema,
  WebPageListResponseSchema,
  WayfindingAppDtoSchema,
  WayfindingAppListResponseSchema,
  WayfindingClosureDtoSchema,
  WayfindingClosureListResponseSchema,
  WayfindingLinkDtoSchema,
  WayfindingLinkListResponseSchema,
  WayfindingLinkOpensResponseSchema,
  WayfindingMapDtoSchema,
  WayfindingMapListResponseSchema,
  WayfindingMapScreensResponseSchema,
  WayfindingVersionDtoSchema,
  WayfindingVersionListResponseSchema,
  type AlertRecipientDto,
  type AppCreate,
  type AppDto,
  type AppPatch,
  type AuditCategory,
  type AuditListResponse,
  type AuditResult,
  type DeliveryStatusView,
  type DisplayCreateInput,
  type DisplayDto,
  type DisplayPatch,
  type DisplaySound,
  type EmergencyDetail,
  type EmergencyListResponse,
  type EmergencyTriggerRequest,
  type FolderDto,
  type FolderPatch,
  type InviteCreate,
  type InviteDto,
  type LayoutDto,
  type LayoutInput,
  type LayoutReplace,
  type LogoutResponse,
  type MediaDto,
  type MediaListResponse,
  type MediaPatch,
  type MediaUsageResponse,
  type MemberChangeResponse,
  type MemberDto,
  type MemberNameDto,
  type MemberPatch,
  type MemberSignOutResponse,
  type OverviewResponse,
  type PlaybackExportKind,
  type PlaybackGroupBy,
  type PlaybackReportResponse,
  type PairingClaimResponse,
  type PlaylistDto,
  type PlaylistInput,
  type PlaylistReplace,
  type PublishResponse,
  type PushContent,
  type PushPlanResponse,
  type PushResponse,
  type RevokePlayerResponse,
  type ScheduleDto,
  type ScheduleInput,
  type ScheduleReplace,
  type ScheduleSummaryDto,
  type SiteDto,
  type TagCreateInput,
  type TagDto,
  type TagPatch,
  type TagScope,
  type WebPageCreate,
  type WebPageDto,
  type WebPagePatch,
  type WayfindingAppCreate,
  type WayfindingAppDto,
  type WayfindingAppPatch,
  type WayfindingClosureCreate,
  type WayfindingClosureDto,
  type WayfindingClosureListResponse,
  type WayfindingLinkCreate,
  type WayfindingLinkDto,
  type WayfindingLinkOpensQuery,
  type WayfindingLinkOpensResponse,
  type WayfindingMapCreate,
  type WayfindingMapDto,
  type WayfindingMapPatch,
  type WayfindingMapScreensResponse,
  type WayfindingPublishRequest,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { z } from 'zod';
import { layoutCopy, type LayoutOriginal } from '../lib/layoutCopy.ts';
import type { ChangedFields } from '../lib/patchOf.ts';
import { playbackQueryString } from '../lib/playbackReport.ts';
import { scheduleCopy, type ScheduleOriginal } from '../lib/scheduleCopy.ts';
import type { ApiClient } from './client.ts';
import { PortalPlaylistListResponseSchema, type PortalPlaylistSummary } from './playlistSummary.ts';

/**
 * Why a push's answer rejected a screen for the organisation's licence, or null: the issue code
 * `licence_required` (licence spec 6.3: the organisation is in try-out or locked), else
 * `screen_parked` (docs/licence-parked-screens-design.md section 3.3: the screen is parked).
 */
export function pushRefusedForLicence(
  answer: PushResponse,
): 'licence_required' | 'screen_parked' | null {
  const codes = new Set(
    answer.results
      .filter((result) => result.outcome === 'rejected')
      .flatMap((result) => result.issues.map((issue) => issue.code)),
  );
  if (codes.has('licence_required')) return 'licence_required';
  return codes.has('screen_parked') ? 'screen_parked' : null;
}

/** `POST /api/playlists` may answer with the full playlist or its summary; only the id is used. */
const CreatedPlaylistSchema = z.union([PlaylistDtoSchema, PlaylistSummaryDtoSchema]);

/**
 * The stored version a whole-document save starts from: the playlist, schedule, layout or app as the
 * API answered it. Its `updatedAt` travels as `expectedUpdatedAt` (D24, adoption plan step 41c),
 * so a save can only name a version that was read, never one made up.
 */
export interface StoredVersion {
  readonly id: string;
  readonly updatedAt: string;
}

/**
 * A PATCH with no whole set of tags (D24): a form sends the tags it put on and took off
 * (`tagChanges`), so it cannot write over what someone else changed since it was opened.
 */
type WithoutTagSet<P extends { tagIds?: unknown }> = Omit<P, 'tagIds'>;

/** Query of `GET /api/audit`. The filters combine, and paging with `before` keeps them. */
export interface AuditQuery {
  readonly limit: number;
  readonly before?: string;
  /** Only events of this category: the part of the action before the first dot. */
  readonly category?: AuditCategory;
  readonly result?: AuditResult;
}

/** Query of the playback report and its export (`PlaybackReportQuerySchema`). */
export interface PlaybackReportRequest {
  /** Local dates, both included, on each screen's own clock (decision G). */
  readonly from: string;
  readonly to: string;
  /** Screens named, 1 to 100; empty means every screen of the organisation. */
  readonly displayIds: readonly string[];
}

/**
 * One method per API call. Every answer is checked against the shared schema
 * before it is returned; an answer that does not match fails with `invalid_response`.
 */
export interface Endpoints {
  listSites(signal?: AbortSignal): Promise<SiteDto[]>;

  listDisplays(signal?: AbortSignal): Promise<DisplayDto[]>;
  getDisplay(id: string, signal?: AbortSignal): Promise<DisplayDto>;
  createDisplay(input: DisplayCreateInput): Promise<DisplayDto>;
  /**
   * Also sets the description, the tags (what to add and remove) and the assigned playlist,
   * schedule or layout: a display has at most one, so assigning one clears the others.
   * Assigning changes nothing on the display until a push. Not the working hours:
   * `patchWorkingHours`.
   */
  patchDisplay(
    id: string,
    patch: ChangedFields<
      Omit<WithoutTagSet<DisplayPatch>, 'workingHours' | 'expectedWorkingHours'>
    >,
  ): Promise<DisplayDto>;
  /**
   * The working hours, edited from those of `from`. They are replaced whole, so they are sent with
   * the hours they were edited from: 409 `stale` while other hours are stored (D24).
   */
  patchWorkingHours(
    from: Pick<DisplayDto, 'id' | 'workingHours'>,
    patch: ChangedFields<Pick<DisplayPatch, 'workingHours'>>,
  ): Promise<DisplayDto>;
  /** The screen's sound: `muted`, `volume` or both. No push: the player takes it as it reports. */
  patchDisplaySound(id: string, patch: ChangedFields<DisplaySound>): Promise<DisplayDto>;
  /** Mutes the screen. Its own route, because it works after the licence has lapsed too. */
  muteDisplay(id: string): Promise<DisplayDto>;
  claimPairing(displayId: string, code: string): Promise<PairingClaimResponse>;
  revokePlayer(displayId: string): Promise<RevokePlayerResponse>;
  /** Also revokes its player and cancels its pending pairing codes. */
  deleteDisplay(id: string): Promise<void>;
  getDisplayStatus(displayId: string, signal?: AbortSignal): Promise<DeliveryStatusView>;
  /** The status of every display in one call, in the order of `listDisplays`. */
  listDisplayStatuses(signal?: AbortSignal): Promise<DeliveryStatusView[]>;

  listMedia(signal?: AbortSignal): Promise<MediaListResponse>;
  getMedia(id: string, signal?: AbortSignal): Promise<MediaDto>;
  /** Name, description, default duration (images only), folder and tags (what to add and remove). */
  patchMedia(id: string, patch: ChangedFields<WithoutTagSet<MediaPatch>>): Promise<MediaDto>;
  /**
   * The playlists that contain a media item, the displays currently given it, and the web pages
   * that fall back to it (CMS-18).
   */
  getMediaUsage(id: string, signal?: AbortSignal): Promise<MediaUsageResponse>;
  /** 409 `media_in_use` with details at `playlist`, or at `webPage` for a fallback image. */
  deleteMedia(id: string): Promise<void>;

  /** Without `scope`, the tags of both scopes. */
  listTags(scope?: TagScope, signal?: AbortSignal): Promise<TagDto[]>;
  createTag(input: TagCreateInput): Promise<TagDto>;
  patchTag(id: string, patch: ChangedFields<TagPatch>): Promise<TagDto>;
  deleteTag(id: string): Promise<void>;

  listFolders(signal?: AbortSignal): Promise<FolderDto[]>;
  createFolder(name: string): Promise<FolderDto>;
  renameFolder(id: string, patch: ChangedFields<FolderPatch>): Promise<FolderDto>;
  /** The media in the folder moves to the root of the library. */
  deleteFolder(id: string): Promise<void>;

  listApps(signal?: AbortSignal): Promise<AppDto[]>;
  getApp(id: string, signal?: AbortSignal): Promise<AppDto>;
  createApp(input: AppCreate): Promise<AppDto>;
  /**
   * `content.type` must be the app's own type. Content is replaced whole, so it is sent with the
   * version of `from` (D24); a name or a description alone is not.
   */
  patchApp(
    from: StoredVersion,
    patch: ChangedFields<Omit<AppPatch, 'expectedUpdatedAt'>>,
  ): Promise<AppDto>;
  /** 409 `app_in_use` while a live playlist contains the app. */
  deleteApp(id: string): Promise<void>;

  /**
   * Every web page of the organisation (CMS-18, `ROUTES.webPages`). Answers while the
   * organisation's switch is off, too.
   */
  listWebPages(signal?: AbortSignal): Promise<WebPageDto[]>;
  /** 409 `conflict` while the organisation's switch is off (as `patchWebPage`). */
  createWebPage(input: WebPageCreate): Promise<WebPageDto>;
  patchWebPage(id: string, patch: ChangedFields<WebPagePatch>): Promise<WebPageDto>;
  /** 409 `app_in_use` while a live playlist contains the web page. */
  deleteWebPage(id: string): Promise<void>;

  /**
   * Wayfinding maps (CMS-116; docs/wayfinding-plan.md section 6.2). The maps that are not deleted
   * (`org.read`); they answer while the organisation's wayfinding is switched off too.
   */
  listWayfindingMaps(signal?: AbortSignal): Promise<WayfindingMapDto[]>;
  getWayfindingMap(id: string, signal?: AbortSignal): Promise<WayfindingMapDto>;
  /** 409 `conflict` while the organisation's wayfinding is switched off (`map.write`). */
  createWayfindingMap(input: WayfindingMapCreate): Promise<WayfindingMapDto>;
  /** A change of `publicTitle` needs `map.publish` too (decision W4). */
  patchWayfindingMap(
    id: string,
    patch: ChangedFields<WayfindingMapPatch>,
  ): Promise<WayfindingMapDto>;
  /** Hides the map for good: its links stop answering (`map.write`). */
  deleteWayfindingMap(id: string): Promise<void>;
  /**
   * A version's stored document, hidden features included (`map.write`), as parsed JSON for the
   * browser's checker: the publish preview and a link's starting places.
   */
  getWayfindingVersionDocument(
    mapId: string,
    versionId: string,
    signal?: AbortSignal,
  ): Promise<Readonly<Record<string, unknown>>>;
  /** Newest first; never a document, only its size and SHA-256. */
  listWayfindingVersions(mapId: string, signal?: AbortSignal): Promise<WayfindingVersionDto[]>;
  /**
   * Imports a map the browser's checker passed as a draft (`map.write`): only a checked map can be
   * sent. The body is its normalised document; the server checks it again and answers 400 with
   * the checker's findings as details. A map edited here names `versionsSeen`, how many versions
   * the page saw it have: 409 `stale` when another came since, and nothing is stored.
   */
  importWayfindingVersion(
    mapId: string,
    checked: CheckedWayfindingMap,
    versionsSeen?: number,
  ): Promise<WayfindingVersionDto>;
  /**
   * Publishes a draft (`map.publish`, W4). 409 `stale` when another publish or a withdrawal came
   * first; 409 `conflict` with details at `links` when an active link starts at a place the
   * version does not show. Never changes a screen by itself (DEC-33).
   */
  publishWayfindingMap(mapId: string, request: WayfindingPublishRequest): Promise<WayfindingMapDto>;
  /** Takes the published version down (`map.write`). 409 `stale` for any other version. */
  withdrawWayfindingMap(mapId: string, versionId: string): Promise<WayfindingMapDto>;
  /** Every link of the map, revoked ones too, oldest first. */
  listWayfindingLinks(mapId: string, signal?: AbortSignal): Promise<WayfindingLinkDto[]>;
  getWayfindingLinkOpens(
    mapId: string,
    range: WayfindingLinkOpensQuery,
    signal?: AbortSignal,
  ): Promise<WayfindingLinkOpensResponse>;
  getWayfindingLinkOpensExport(
    mapId: string,
    range: WayfindingLinkOpensQuery,
    signal?: AbortSignal,
  ): Promise<Blob>;
  createWayfindingLink(mapId: string, input: WayfindingLinkCreate): Promise<WayfindingLinkDto>;
  /** Revokes a link for good (`map.link`): its printed code stops working. */
  revokeWayfindingLink(id: string): Promise<WayfindingLinkDto>;
  /**
   * What is closed on a map (step 5.2; `org.read`): in force, to come and ended in the last days,
   * with the places besides the entrances that visitors start from.
   */
  listWayfindingClosures(
    mapId: string,
    signal?: AbortSignal,
  ): Promise<WayfindingClosureListResponse>;
  /**
   * Closes paths, lifts, stairs or doors for a time (`map.write`). 409 `stale` when another version
   * was published or another closure added meanwhile; 409 `conflict` naming `confirmsCutOff` when
   * it cuts places off and the member has not confirmed that.
   */
  createWayfindingClosure(
    mapId: string,
    input: WayfindingClosureCreate,
  ): Promise<WayfindingClosureDto>;
  /** Ends a closure now, or takes back one to come. 404 when it has ended already. */
  clearWayfindingClosure(id: string): Promise<WayfindingClosureDto>;
  /**
   * The screens whose current publication holds a version of the map, how many of them show a
   * version that is no longer the published one, and the first few of those by name (CMS-117).
   */
  getWayfindingMapScreens(
    mapId: string,
    signal?: AbortSignal,
  ): Promise<WayfindingMapScreensResponse>;

  /**
   * Wayfinding apps, a map on a screen (CMS-117). Every member reads them, also while the
   * organisation's wayfinding is switched off. Creating and editing need `content.write` and
   * answer 409 `conflict` while it is off; deleting needs `content.delete`. A refused field is a
   * 400 `validation_failed` with one sentence for it. An edit sends the categories it added and
   * removed, never the whole set, which would write over a colleague's (D24).
   */
  listWayfindingApps(signal?: AbortSignal): Promise<WayfindingAppDto[]>;
  createWayfindingApp(input: WayfindingAppCreate): Promise<WayfindingAppDto>;
  patchWayfindingApp(
    id: string,
    patch: ChangedFields<Omit<WayfindingAppPatch, 'categories'>>,
  ): Promise<WayfindingAppDto>;
  deleteWayfindingApp(id: string): Promise<void>;

  /** A summary's `holdsWebPage` says whether the playlist holds a web page (`playlistSummary.ts`). */
  listPlaylists(signal?: AbortSignal): Promise<PortalPlaylistSummary[]>;
  createPlaylist(name: string): Promise<{ id: string }>;
  getPlaylist(id: string, signal?: AbortSignal): Promise<PlaylistDto>;
  /**
   * Replaces the whole playlist edited from `from` (its id and version). Leaving `description`
   * out keeps the stored one; null clears it. 409 `stale` when the playlist was saved since
   * `from` was read: nothing is changed (D24). 400 `validation_failed` with a detail at
   * `items[n]` for each web item it would add while the organisation's switch is off (CMS-18).
   */
  replacePlaylist(from: StoredVersion, body: PlaylistInput): Promise<PlaylistDto>;
  /** 409 `conflict` for a playlist that holds a web page while the switch is off (CMS-18). */
  duplicatePlaylist(id: string): Promise<PlaylistDto>;
  /**
   * Refused with `playlist_in_use` while a display has the playlist assigned or a schedule or
   * a layout uses it.
   */
  deletePlaylist(id: string): Promise<void>;
  /** Publishes to one display and assigns the playlist to it. */
  publish(playlistId: string, displayId: string, idempotencyKey: string): Promise<PublishResponse>;

  listSchedules(signal?: AbortSignal): Promise<ScheduleSummaryDto[]>;
  getSchedule(id: string, signal?: AbortSignal): Promise<ScheduleDto>;
  createSchedule(input: ScheduleInput): Promise<ScheduleDto>;
  /** A new schedule made of `original` as just read, assigned to no display. */
  duplicateSchedule(original: ScheduleOriginal): Promise<ScheduleDto>;
  /**
   * The whole schedule, edited from `from`. Leaving `description` out keeps the stored one; null
   * clears it. 409 `stale` when the schedule was saved since `from` was read (D24).
   */
  replaceSchedule(from: StoredVersion, input: ScheduleInput): Promise<ScheduleDto>;
  /** 409 `schedule_in_use` while a display has the schedule assigned. */
  deleteSchedule(id: string): Promise<void>;

  listLayouts(signal?: AbortSignal): Promise<LayoutDto[]>;
  getLayout(id: string, signal?: AbortSignal): Promise<LayoutDto>;
  createLayout(input: LayoutInput): Promise<LayoutDto>;
  /** A new layout made of `original` as just read (`layoutCopy`), assigned to no display. */
  duplicateLayout(original: LayoutOriginal): Promise<LayoutDto>;
  /**
   * The whole layout, edited from `from`. Leaving `description` out keeps the stored one; null
   * clears it. 409 `stale` when the layout was saved since `from` was read (D24).
   */
  replaceLayout(from: StoredVersion, input: LayoutInput): Promise<LayoutDto>;
  /** 409 `layout_in_use` while a display has the layout assigned. */
  deleteLayout(id: string): Promise<void>;

  /** Where every display stands between its assigned content and what it was last given. */
  getPushPlan(signal?: AbortSignal): Promise<PushPlanResponse>;
  /**
   * Pushes to the chosen displays. Use one key per intent and repeat it only for the same
   * displays while the outcome is unknown (`keyForPush` in lib/pushDialog.ts). A repeat
   * returns the same publication for every display that got one under the key; a display
   * that stored nothing under it (unchanged, skipped, rejected, reassigned, not reached) is
   * decided again and may be published by the repeat. See `PushResponseSchema`. `contents` names
   * what each display was chosen for: one that has something else by then is `reassigned`.
   */
  push(
    displayIds: readonly string[],
    idempotencyKey: string,
    contents: readonly PushContent[],
  ): Promise<PushResponse>;

  getOverview(signal?: AbortSignal): Promise<OverviewResponse>;

  listAudit(query: AuditQuery, signal?: AbortSignal): Promise<AuditListResponse>;

  /**
   * The playback report's summary (`report.read`; CMS-16): rows ordered by time on screen, at
   * most 1 000 with `more`, and what is known about each screen. 400 when the range is too long.
   */
  getPlaybackReport(
    request: PlaybackReportRequest & { readonly groupBy: PlaybackGroupBy },
    signal?: AbortSignal,
  ): Promise<PlaybackReportResponse>;
  /**
   * One of the report's two CSV files, its bytes as sent (`report.read`). A detail file over 250 000 rows
   * is `422 report_too_large`, answered before any byte of the file.
   */
  getPlaybackExport(
    request: PlaybackReportRequest,
    kind: PlaybackExportKind,
    signal?: AbortSignal,
  ): Promise<Blob>;

  /** Every member of the organisation, removed ones included. Never an e-mail address. */
  listMembers(signal?: AbortSignal): Promise<MemberDto[]>;
  /** Id and name of every member, removed ones included: what activity needs to name actors. */
  listMemberNames(signal?: AbortSignal): Promise<MemberNameDto[]>;
  /** Invites waiting for TINNOX, expired ones included until TINNOX closes them. */
  listInvites(signal?: AbortSignal): Promise<InviteDto[]>;
  /** Requests an invite; TINNOX sets the person up. The inviter comes from the session. */
  createInvite(input: InviteCreate): Promise<InviteDto>;
  /** Deletes the person's name and work e-mail address from the invite. */
  cancelInvite(id: string): Promise<void>;
  /**
   * Changes the role or corrects the name. A demotion ends the person's sessions and cancels
   * the invites they sent that their new role could not send. 409 `last_owner` when it would
   * leave no active Owner.
   */
  patchMember(id: string, patch: ChangedFields<MemberPatch>): Promise<MemberChangeResponse>;
  /** Ends the person's sessions and cancels their pending invites. Final: invite them again. */
  removeMember(id: string): Promise<MemberChangeResponse>;
  /** Ends every session the person has open; their next sign-in asks for the one-time code. */
  signOutMember(id: string): Promise<MemberSignOutResponse>;

  /** The organisation's alert addresses with their status (`alerts.manage`). */
  listAlertRecipients(signal?: AbortSignal): Promise<AlertRecipientDto[]>;
  /** Adds an address and sends it the confirmation e-mail. 503 when e-mail is not set up. */
  addAlertRecipient(email: string): Promise<AlertRecipientDto>;
  removeAlertRecipient(id: string): Promise<void>;
  /** Public: the confirmation page posts the token from its link. 404 for any link not valid. */
  confirmAlertRecipient(token: string): Promise<void>;
  /**
   * Public: the licence contact confirmation page posts the token from its link
   * (docs/licence-email-phase-design.md section 3.2). 404 for any link not valid.
   */
  confirmLicenceContact(token: string): Promise<void>;

  /**
   * Emergency messages (CMS-14; docs/portal-v2/stage-c-emergency.md). Every active message and
   * the most recent ended ones (`org.read`: every member sees that one is up).
   */
  listEmergencyMessages(signal?: AbortSignal): Promise<EmergencyListResponse>;
  /** One message with a row per screen it targets, as its players reported (`org.read`). */
  getEmergencyMessage(id: string, signal?: AbortSignal): Promise<EmergencyDetail>;
  /**
   * Sends a message (`emergency.trigger`). Use one key per message and repeat it only for the
   * same request while the outcome is unknown: a repeat answers the message the key made, so a
   * retry after a lost answer never sends a second one. 429 `rate_limited` when the
   * organisation's hourly limit is reached; 404 when a named screen no longer exists.
   */
  triggerEmergency(
    request: EmergencyTriggerRequest,
    idempotencyKey: string,
  ): Promise<EmergencyDetail>;
  /** Clears a message (`emergency.trigger`). 404 when it has already ended or does not exist. */
  clearEmergency(id: string): Promise<EmergencyDetail>;

  logout(): Promise<LogoutResponse>;
}

function get(path: string, signal: AbortSignal | undefined) {
  return signal === undefined ? { path } : { path, signal };
}

export function createEndpoints(client: ApiClient): Endpoints {
  return {
    async listSites(signal) {
      return (await client.request(get(ROUTES.sites, signal), SiteListResponseSchema)).items;
    },

    async listDisplays(signal) {
      return (await client.request(get(ROUTES.displays, signal), DisplayListResponseSchema)).items;
    },
    getDisplay(id, signal) {
      return client.request(get(ROUTES.display(id), signal), DisplayDtoSchema);
    },
    createDisplay(input) {
      return client.request(
        { method: 'POST', path: ROUTES.displays, body: input },
        DisplayDtoSchema,
      );
    },
    patchDisplay(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.display(id), body: patch },
        DisplayDtoSchema,
      );
    },
    patchWorkingHours(from, patch) {
      const body = { ...patch, expectedWorkingHours: from.workingHours };
      return client.request(
        { method: 'PATCH', path: ROUTES.display(from.id), body },
        DisplayDtoSchema,
      );
    },
    patchDisplaySound(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.displaySound(id), body: patch },
        DisplayDtoSchema,
      );
    },
    muteDisplay(id) {
      return client.request({ method: 'POST', path: ROUTES.displayMute(id) }, DisplayDtoSchema);
    },
    claimPairing(displayId, code) {
      return client.request(
        { method: 'POST', path: ROUTES.displayClaim(displayId), body: { code } },
        PairingClaimResponseSchema,
      );
    },
    revokePlayer(displayId) {
      return client.request(
        { method: 'POST', path: ROUTES.displayRevokePlayer(displayId) },
        RevokePlayerResponseSchema,
      );
    },
    deleteDisplay(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.display(id) });
    },
    getDisplayStatus(displayId, signal) {
      return client.request(get(ROUTES.displayStatus(displayId), signal), DeliveryStatusViewSchema);
    },
    async listDisplayStatuses(signal) {
      return (
        await client.request(get(ROUTES.displaysStatus, signal), DeliveryStatusListResponseSchema)
      ).items;
    },

    listMedia(signal) {
      return client.request(get(ROUTES.media, signal), MediaListResponseSchema);
    },
    getMedia(id, signal) {
      return client.request(get(ROUTES.mediaItem(id), signal), MediaDtoSchema);
    },
    patchMedia(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.mediaItem(id), body: patch },
        MediaDtoSchema,
      );
    },
    getMediaUsage(id, signal) {
      return client.request(get(ROUTES.mediaUsage(id), signal), MediaUsageResponseSchema);
    },
    deleteMedia(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.mediaItem(id) });
    },

    async listTags(scope, signal) {
      const path =
        scope === undefined
          ? ROUTES.tags
          : `${ROUTES.tags}?${new URLSearchParams({ scope }).toString()}`;
      return (await client.request(get(path, signal), TagListResponseSchema)).items;
    },
    createTag(input) {
      return client.request({ method: 'POST', path: ROUTES.tags, body: input }, TagDtoSchema);
    },
    patchTag(id, patch) {
      return client.request({ method: 'PATCH', path: ROUTES.tag(id), body: patch }, TagDtoSchema);
    },
    deleteTag(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.tag(id) });
    },

    async listFolders(signal) {
      return (await client.request(get(ROUTES.folders, signal), FolderListResponseSchema)).items;
    },
    createFolder(name) {
      return client.request(
        { method: 'POST', path: ROUTES.folders, body: { name } },
        FolderDtoSchema,
      );
    },
    renameFolder(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.folder(id), body: patch },
        FolderDtoSchema,
      );
    },
    deleteFolder(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.folder(id) });
    },

    async listApps(signal) {
      return (await client.request(get(ROUTES.apps, signal), AppListResponseSchema)).items;
    },
    getApp(id, signal) {
      return client.request(get(ROUTES.app(id), signal), AppDtoSchema);
    },
    createApp(input) {
      return client.request({ method: 'POST', path: ROUTES.apps, body: input }, AppDtoSchema);
    },
    patchApp(from, patch) {
      const body =
        patch.content === undefined ? patch : { ...patch, expectedUpdatedAt: from.updatedAt };
      return client.request({ method: 'PATCH', path: ROUTES.app(from.id), body }, AppDtoSchema);
    },
    deleteApp(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.app(id) });
    },

    async listWebPages(signal) {
      return (await client.request(get(ROUTES.webPages, signal), WebPageListResponseSchema)).items;
    },
    createWebPage(input) {
      return client.request(
        { method: 'POST', path: ROUTES.webPages, body: input },
        WebPageDtoSchema,
      );
    },
    patchWebPage(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.webPage(id), body: patch },
        WebPageDtoSchema,
      );
    },
    deleteWebPage(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.webPage(id) });
    },

    async listWayfindingMaps(signal) {
      return (
        await client.request(get(ROUTES.wayfindingMaps, signal), WayfindingMapListResponseSchema)
      ).items;
    },
    getWayfindingMap(id, signal) {
      return client.request(get(ROUTES.wayfindingMap(id), signal), WayfindingMapDtoSchema);
    },
    createWayfindingMap(input) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingMaps, body: input },
        WayfindingMapDtoSchema,
      );
    },
    patchWayfindingMap(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.wayfindingMap(id), body: patch },
        WayfindingMapDtoSchema,
      );
    },
    deleteWayfindingMap(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.wayfindingMap(id) });
    },
    async listWayfindingVersions(mapId, signal) {
      return (
        await client.request(
          get(ROUTES.wayfindingMapVersions(mapId), signal),
          WayfindingVersionListResponseSchema,
        )
      ).items;
    },
    getWayfindingVersionDocument(mapId, versionId, signal) {
      return client.request(
        get(ROUTES.wayfindingMapVersionDocument(mapId, versionId), signal),
        z.record(z.string(), z.unknown()),
      );
    },
    importWayfindingVersion(mapId, checked, versionsSeen) {
      const path = ROUTES.wayfindingMapVersions(mapId);
      return client.request(
        {
          method: 'POST',
          path: versionsSeen === undefined ? path : `${path}?versionsSeen=${String(versionsSeen)}`,
          body: checked.map,
        },
        WayfindingVersionDtoSchema,
      );
    },
    publishWayfindingMap(mapId, request) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingMapPublish(mapId), body: request },
        WayfindingMapDtoSchema,
      );
    },
    withdrawWayfindingMap(mapId, versionId) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingMapWithdraw(mapId), body: { versionId } },
        WayfindingMapDtoSchema,
      );
    },
    async listWayfindingLinks(mapId, signal) {
      return (
        await client.request(
          get(ROUTES.wayfindingMapLinks(mapId), signal),
          WayfindingLinkListResponseSchema,
        )
      ).items;
    },
    getWayfindingLinkOpens(mapId, { from, to }, signal) {
      const query = new URLSearchParams({ from, to }).toString();
      return client.request(
        get(`${ROUTES.wayfindingMapLinkOpens(mapId)}?${query}`, signal),
        WayfindingLinkOpensResponseSchema,
      );
    },
    getWayfindingLinkOpensExport(mapId, { from, to }, signal) {
      const query = new URLSearchParams({ from, to }).toString();
      return client.requestBlob({
        ...get(`${ROUTES.wayfindingMapLinkOpensExport(mapId)}?${query}`, signal),
        headers: { accept: 'text/csv, application/json' },
      });
    },
    createWayfindingLink(mapId, input) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingMapLinks(mapId), body: input },
        WayfindingLinkDtoSchema,
      );
    },
    revokeWayfindingLink(id) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingLinkRevoke(id), body: {} },
        WayfindingLinkDtoSchema,
      );
    },
    listWayfindingClosures(mapId, signal) {
      return client.request(
        get(ROUTES.wayfindingMapClosures(mapId), signal),
        WayfindingClosureListResponseSchema,
      );
    },
    createWayfindingClosure(mapId, input) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingMapClosures(mapId), body: input },
        WayfindingClosureDtoSchema,
      );
    },
    clearWayfindingClosure(id) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingClosureClear(id), body: {} },
        WayfindingClosureDtoSchema,
      );
    },
    getWayfindingMapScreens(mapId, signal) {
      return client.request(
        get(ROUTES.wayfindingMapScreens(mapId), signal),
        WayfindingMapScreensResponseSchema,
      );
    },

    async listWayfindingApps(signal) {
      return (
        await client.request(get(ROUTES.wayfindingApps, signal), WayfindingAppListResponseSchema)
      ).items;
    },
    createWayfindingApp(input) {
      return client.request(
        { method: 'POST', path: ROUTES.wayfindingApps, body: input },
        WayfindingAppDtoSchema,
      );
    },
    patchWayfindingApp(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.wayfindingApp(id), body: patch },
        WayfindingAppDtoSchema,
      );
    },
    deleteWayfindingApp(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.wayfindingApp(id) });
    },

    async listPlaylists(signal) {
      return (await client.request(get(ROUTES.playlists, signal), PortalPlaylistListResponseSchema))
        .items;
    },
    async createPlaylist(name) {
      const created = await client.request(
        { method: 'POST', path: ROUTES.playlists, body: { name } },
        CreatedPlaylistSchema,
      );
      return { id: created.id };
    },
    getPlaylist(id, signal) {
      return client.request(get(ROUTES.playlist(id), signal), PlaylistDtoSchema);
    },
    replacePlaylist(from, input) {
      const body: PlaylistReplace = { ...input, expectedUpdatedAt: from.updatedAt };
      return client.request(
        { method: 'PUT', path: ROUTES.playlist(from.id), body },
        PlaylistDtoSchema,
      );
    },
    duplicatePlaylist(id) {
      return client.request(
        { method: 'POST', path: ROUTES.playlistDuplicate(id) },
        PlaylistDtoSchema,
      );
    },
    deletePlaylist(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.playlist(id) });
    },
    publish(playlistId, displayId, idempotencyKey) {
      return client.request(
        {
          method: 'POST',
          path: ROUTES.playlistPublish(playlistId),
          body: { displayId },
          headers: { [HEADERS.idempotencyKey]: idempotencyKey },
        },
        PublishResponseSchema,
      );
    },

    async listSchedules(signal) {
      return (await client.request(get(ROUTES.schedules, signal), ScheduleListResponseSchema))
        .items;
    },
    getSchedule(id, signal) {
      return client.request(get(ROUTES.schedule(id), signal), ScheduleDtoSchema);
    },
    createSchedule(input) {
      return client.request(
        { method: 'POST', path: ROUTES.schedules, body: input },
        ScheduleDtoSchema,
      );
    },
    duplicateSchedule(original) {
      return client.request(
        { method: 'POST', path: ROUTES.schedules, body: scheduleCopy(original) },
        ScheduleDtoSchema,
      );
    },
    replaceSchedule(from, input) {
      const body: ScheduleReplace = { ...input, expectedUpdatedAt: from.updatedAt };
      return client.request(
        { method: 'PUT', path: ROUTES.schedule(from.id), body },
        ScheduleDtoSchema,
      );
    },
    deleteSchedule(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.schedule(id) });
    },

    async listLayouts(signal) {
      return (await client.request(get(ROUTES.layouts, signal), LayoutListResponseSchema)).items;
    },
    getLayout(id, signal) {
      return client.request(get(ROUTES.layout(id), signal), LayoutDtoSchema);
    },
    createLayout(input) {
      return client.request({ method: 'POST', path: ROUTES.layouts, body: input }, LayoutDtoSchema);
    },
    duplicateLayout(original) {
      return client.request(
        { method: 'POST', path: ROUTES.layouts, body: layoutCopy(original) },
        LayoutDtoSchema,
      );
    },
    replaceLayout(from, input) {
      const body: LayoutReplace = { ...input, expectedUpdatedAt: from.updatedAt };
      return client.request({ method: 'PUT', path: ROUTES.layout(from.id), body }, LayoutDtoSchema);
    },
    deleteLayout(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.layout(id) });
    },

    getPushPlan(signal) {
      return client.request(get(ROUTES.push, signal), PushPlanResponseSchema);
    },
    async push(displayIds, idempotencyKey, contents) {
      const answer = await client.request(
        {
          method: 'POST',
          path: ROUTES.push,
          body: { displayIds: [...displayIds], contents: [...contents] },
          headers: { [HEADERS.idempotencyKey]: idempotencyKey },
        },
        PushResponseSchema,
      );
      // A try-out or locked organisation is answered 200 with its screens rejected for the
      // licence (licence spec 6.3), and so is a push to a parked screen (parked screens, section
      // 3.3), which the client sees as a success: the session is read again here, as for a 409
      // licence refusal.
      const refused = pushRefusedForLicence(answer);
      if (refused !== null) client.notifyLicenceRefused(refused);
      return answer;
    },

    getOverview(signal) {
      return client.request(get(ROUTES.overview, signal), OverviewResponseSchema);
    },

    listAudit(query, signal) {
      const params = new URLSearchParams({ limit: String(query.limit) });
      if (query.before !== undefined) params.set('before', query.before);
      if (query.category !== undefined) params.set('category', query.category);
      if (query.result !== undefined) params.set('result', query.result);
      return client.request(
        get(`${ROUTES.audit}?${params.toString()}`, signal),
        AuditListResponseSchema,
      );
    },

    getPlaybackReport(request, signal) {
      return client.request(
        get(
          `${ROUTES.reportsPlayback}?${playbackQueryString(request, { groupBy: request.groupBy })}`,
          signal,
        ),
        PlaybackReportResponseSchema,
      );
    },
    getPlaybackExport(request, kind, signal) {
      return client.requestBlob({
        ...get(`${ROUTES.reportsPlaybackExport}?${playbackQueryString(request, { kind })}`, signal),
        headers: { accept: 'text/csv, application/json' },
      });
    },

    async listMembers(signal) {
      return (await client.request(get(ROUTES.members, signal), MemberListResponseSchema)).items;
    },
    async listMemberNames(signal) {
      return (await client.request(get(ROUTES.memberNames, signal), MemberNameListResponseSchema))
        .items;
    },
    async listInvites(signal) {
      return (await client.request(get(ROUTES.invites, signal), InviteListResponseSchema)).items;
    },
    createInvite(input) {
      return client.request({ method: 'POST', path: ROUTES.invites, body: input }, InviteDtoSchema);
    },
    cancelInvite(id) {
      return client.requestNoContent({ method: 'POST', path: ROUTES.inviteCancel(id) });
    },
    patchMember(id, patch) {
      return client.request(
        { method: 'PATCH', path: ROUTES.member(id), body: patch },
        MemberChangeResponseSchema,
      );
    },
    removeMember(id) {
      return client.request(
        { method: 'POST', path: ROUTES.memberRemove(id) },
        MemberChangeResponseSchema,
      );
    },
    signOutMember(id) {
      return client.request(
        { method: 'POST', path: ROUTES.memberSignOut(id) },
        MemberSignOutResponseSchema,
      );
    },

    async listAlertRecipients(signal) {
      return (
        await client.request(get(ROUTES.alertRecipients, signal), AlertRecipientListResponseSchema)
      ).items;
    },
    addAlertRecipient(email) {
      return client.request(
        { method: 'POST', path: ROUTES.alertRecipients, body: { email } },
        AlertRecipientDtoSchema,
      );
    },
    removeAlertRecipient(id) {
      return client.requestNoContent({ method: 'DELETE', path: ROUTES.alertRecipient(id) });
    },
    confirmAlertRecipient(token) {
      return client.requestNoContent({
        method: 'POST',
        path: ROUTES.alertRecipientConfirm,
        body: { token },
      });
    },
    confirmLicenceContact(token) {
      return client.requestNoContent({
        method: 'POST',
        path: ROUTES.licenceContactConfirm,
        body: { token },
      });
    },

    listEmergencyMessages(signal) {
      return client.request(get(ROUTES.emergencyMessages, signal), EmergencyListResponseSchema);
    },
    getEmergencyMessage(id, signal) {
      return client.request(get(ROUTES.emergencyMessage(id), signal), EmergencyDetailSchema);
    },
    triggerEmergency(request, idempotencyKey) {
      return client.request(
        {
          method: 'POST',
          path: ROUTES.emergencyMessages,
          body: request,
          headers: { [HEADERS.idempotencyKey]: idempotencyKey },
        },
        EmergencyDetailSchema,
      );
    },
    clearEmergency(id) {
      return client.request(
        { method: 'POST', path: ROUTES.emergencyMessageClear(id) },
        EmergencyDetailSchema,
      );
    },

    logout() {
      return client.request({ method: 'POST', path: ROUTES.authLogout }, LogoutResponseSchema);
    },
  };
}
