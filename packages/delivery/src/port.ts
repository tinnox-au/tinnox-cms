import type { CapabilityProfile, DeliveryRouteId, Heartbeat, Manifest } from '@tinnox/contracts';
import type { PublicationDraft, PublicationValidator, PublishIssue } from '@tinnox/domain';

/**
 * Route-neutral status report: the heartbeat document, in the version the target sent
 * (`schemaVersion` is kept, because the API answers in the version it was asked in and a
 * version 1 player refuses a reply with a field it does not know; docs/player-protocol-v1.md
 * section 8). A later route maps whatever its target exposes onto the same fields.
 */
export type NormalizedDeliveryReport = Heartbeat;

export type NormalizeStatusResult =
  | {
      readonly ok: true;
      readonly report: NormalizedDeliveryReport;
      /**
       * What kind of evidence the report is. `player_software` means the player
       * program said so; it is never proof of what a physical panel shows.
       */
      readonly evidence: 'player_software';
    }
  | { readonly ok: false; readonly message: string };

/**
 * Delivery port (prototype-m0.md D15): how a publication reaches one kind of
 * target and what that target can acknowledge. Deliberately small. Controller
 * commands (brightness, power, hardware configuration) are not part of it.
 *
 * TPrepared is the route-specific form of a publication, produced by `prepare`.
 */
export interface DeliveryRoute<TPrepared = unknown> extends PublicationValidator {
  readonly id: DeliveryRouteId;
  /** What this route can show. Static for a given route version. */
  capabilities(): CapabilityProfile;
  /** Reasons this route cannot deliver the draft; empty when it can. Must not have side effects. */
  validate(draft: PublicationDraft): readonly PublishIssue[];
  /** Converts an immutable manifest into what this route hands to its target. Must not mutate the manifest. */
  prepare(manifest: Manifest): TPrepared;
  /** Validates and converts an untrusted status report from the target into the neutral form. */
  normalizeStatus(report: unknown): NormalizeStatusResult;
}
