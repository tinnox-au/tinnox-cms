/**
 * The confirmation link of a licence contact (docs/licence-email-phase-design.md section 3.2):
 * the one public route of licence contacts, with no session. It is in PRE_ORG_CHANGE_FILES
 * (eslint.config.js) for this route alone, accepted by Michael on 2026-12-21: an operator route
 * for licence contacts added here would take changePreOrg with it, so none goes into this file
 * without review.
 */
import { LicenceContactConfirmSchema, ROUTES } from '@tinnox/contracts';
import { changePreOrg, licenceContactByTokenHash, sha256, unaudited } from '@tinnox/db';
import type { FastifyInstance } from 'fastify';
import { lockTimeoutAsUnavailable } from '../auth/permissions.ts';
import { perMinute, type AppContext } from '../context.ts';
import { HttpError, parseInput } from '../errors.ts';
import { routeStatement } from '../route-audit.ts';

/**
 * Public: a licence contact's confirmation (docs/licence-email-phase-design.md section 3.2). The
 * link is opened by the address's owner, who has no session; the route learns its organisation
 * from the token, inside changePreOrg, as the alert confirmation (alert-recipients.ts) does, and confirms the
 * contact in one conditional statement with its audit row on the same transaction. The token
 * travels in the link's fragment and the request's body: it reaches no log, audit row or error
 * message, and the audit row names the contact's id, never its address. Unknown, used and
 * expired tokens all get the same 404, and nothing is confirmed or audited. A wait for a row
 * lock past the pool's lock timeout answers 503 with Retry-After. Rate-limited per client address.
 */
export function registerLicenceContactConfirmRoute(app: FastifyInstance, ctx: AppContext): void {
  app.post(
    ROUTES.licenceContactConfirm,
    { config: { rateLimit: perMinute(ctx, 10) } },
    async (request, reply) => {
      const { token } = parseInput(LicenceContactConfirmSchema, request.body, 'link');
      const tokenHash = sha256(token);
      // The change is held to the route's entry in OTHER_ROUTE_AUDIT:
      // org.licence_contact_confirm, or nothing.
      const statement = routeStatement(request);
      const confirmed = await changePreOrg(ctx.db, statement, async (pre, enterOrg) => {
        const found = await licenceContactByTokenHash(pre, tokenHash);
        // A link that matched nothing changed nothing, and answers the same 404 below.
        if (found === null) return { value: false, audit: unaudited('nothing_changed') };
        const tx = await enterOrg(found.orgId);
        // Every licence time is the API host's clock (design section 4.1): the same instant is
        // written and judges the expiry, so licence_contact_guard (0035), which compares the two,
        // never refuses what this statement lets through. The lookup judged the expiry by the
        // database's clock; a link only that clock still takes updates no row here.
        const at = ctx.now();
        // Conditional, so two clicks at once confirm (and audit) once.
        const updated = await tx.query(
          `UPDATE licence_contact
         SET confirmed_at = $3, confirm_token_hash = NULL, confirm_expires_at = NULL
         WHERE id = $1 AND org_id = app_org_id() AND confirmed_at IS NULL
           AND confirm_token_hash = $2 AND confirm_expires_at > $3
         RETURNING id`,
          [found.contactId, tokenHash, at],
        );
        if (updated.rowCount !== 1) return { value: false, audit: unaudited('nothing_changed') };
        return {
          value: true,
          audit: {
            actorType: 'anonymous',
            actorId: null,
            action: 'org.licence_contact_confirm',
            objectType: 'organization',
            objectId: found.orgId,
            result: 'success',
            detail: { contactId: found.contactId },
          },
        };
      }).catch((error: unknown) => {
        throw lockTimeoutAsUnavailable(request, error);
      });
      if (!confirmed) throw new HttpError('not_found', 'This link is not valid any more.');
      return reply.code(204).send();
    },
  );
}
