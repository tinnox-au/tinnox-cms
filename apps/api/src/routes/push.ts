/**
 * Push to displays (portal v2 decision P2-05: assign, then push).
 *
 * Editing a playlist, a schedule or a layout, or assigning one, changes nothing on a
 * display. A push builds one immutable publication per chosen display, through the
 * same code as `POST /api/playlists/:id/publish` (../publishing.ts), and only where the
 * publication that would be built differs from the one the display already has.
 */
import {
  PushRequestSchema,
  ROUTES,
  type PushContent,
  type PushPlanResponse,
  type PushPlanRow,
  type PushResponse,
  type PushResult,
} from '@tinnox/contracts';
import { readOrg, unaudited } from '@tinnox/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ConstraintAnswers } from '../auth/permissions.ts';
import { operatorOf, type OperatorSession } from '../auth/session.ts';
import { perMinute, type AppContext } from '../context.ts';
import { iso } from '../db-helpers.ts';
import { found, HttpError, notFound, parseInput } from '../errors.ts';
import {
  assessDisplays,
  auditRejectedPublication,
  changeOncePerKey,
  contentPathOf,
  createPublication,
  idempotencyKeyOf,
  issueDetails,
  lockDisplayForPublish,
  loadPushPlan,
  pendingCount,
  readLicenceIssuesFor,
  type DisplayAssessment,
  type DisplayPlanRow,
} from '../publishing.ts';

/**
 * A push to one display: a file of the screen's content was deleted between the plan and the
 * write. Displays pushed so far keep their publications; a repeat with the same Idempotency-Key
 * returns them and carries on with the rest. A concurrent request with the same key that won is
 * answered by `changeOncePerKey`, which runs the push of that display again and returns the
 * winner's publication.
 */
const PUSH_RACES = {
  publication_asset_media_id_org_id_fkey: () =>
    new HttpError(
      'conflict',
      "Something used by a screen's assigned content changed meanwhile. Nothing is lost: try again.",
    ),
} as const satisfies ConstraintAnswers;

function toPlanRow(assessment: DisplayAssessment): PushPlanRow {
  return {
    display: { id: assessment.display.id, name: assessment.display.name },
    playlist: assessment.playlist,
    schedule: assessment.schedule,
    layout: assessment.layout,
    state: assessment.state,
    issues: issueDetails(assessment.issues),
    lastPushedAt: assessment.current === null ? null : iso(assessment.current.createdAt),
  };
}

/** Whether the display has what the request was made for. */
function hasContent(display: DisplayPlanRow, content: PushContent): boolean {
  return display[`assigned_${content.kind}_id`] === content.id.toLowerCase();
}

export function registerPushRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get(ROUTES.push, async (request): Promise<PushPlanResponse> => {
    const session = operatorOf(request);
    return readOrg(db, session.orgId, async (tx) => {
      const assessments = await loadPushPlan(tx, ctx, request.log);
      return { items: assessments.map(toPlanRow), pendingCount: pendingCount(assessments) };
    });
  });

  /**
   * Pushes to one display, in its own transaction. The Idempotency-Key of the
   * request is reused per display under the same lock as publishing, so a
   * repeat of the request finds the publication it made and creates nothing
   * (`changeOncePerKey`, ../publishing.ts).
   * The member's role is checked again first in each transaction, before the key lock, so a
   * demoted member's replay of the same key is refused too. The audit row of a publication, or
   * of a rejected one, is returned with the result and commits with it.
   * The organisation's licences are read in the same transaction, after the replay and the
   * display (docs/licence-phase-1-build-spec.md section 6.3): a repeat of a publication already
   * made answers as before, and a screen with nothing assigned is still skipped. A parked screen
   * is rejected with `screen_parked` whatever its push state (docs/licence-parked-screens-design.md
   * section 3.3).
   * `content` is what the request was made for. It is compared with the row this transaction has
   * locked, so nothing that was assigned meanwhile goes out instead (CMS-268). A display that has
   * nothing now is skipped, as without it.
   */
  function pushDisplay(
    request: FastifyRequest,
    session: OperatorSession,
    displayId: string,
    key: string,
    content: PushContent | undefined,
  ): Promise<PushResult> {
    return changeOncePerKey<PushResult>(ctx, request, {
      displayId,
      key,
      constraints: PUSH_RACES,
      // The key is looked up before anything else, so a repeat answers as the first call did
      // even when the display would by now count as up to date.
      replay: (previous) => ({
        value: { displayId, outcome: 'published', publicationId: previous.id, issues: [] },
        audit: unaudited('idempotent_replay'),
      }),
      publish: async (tx) => {
        const display = found(await lockDisplayForPublish(tx, displayId), 'The screen');
        const [assessment] = await assessDisplays(tx, ctx, [display], {
          lock: true,
          keepDraft: true,
        });
        if (assessment === undefined) throw new Error('a display was not assessed');

        // Still "nothing is assigned": a display with a schedule or a layout carries its
        // default or main-zone playlist here.
        if (assessment.playlist === null) {
          return {
            value: { displayId, outcome: 'skipped', publicationId: null, issues: [] },
            audit: unaudited('nothing_changed'),
          };
        }
        // A refusal by the licences stands alone, whatever the content or the push state.
        const refusedByLicence = await readLicenceIssuesFor(
          tx,
          ctx,
          displayId,
          contentPathOf(assessment),
        );
        if (refusedByLicence.length === 0 && content && !hasContent(display, content)) {
          return {
            value: { displayId, outcome: 'reassigned', publicationId: null, issues: [] },
            audit: unaudited('nothing_changed'),
          };
        }
        const issues = refusedByLicence.length > 0 ? refusedByLicence : assessment.issues;
        if (refusedByLicence.length > 0 || assessment.state === 'blocked') {
          // Nothing is written but the audit event: the display keeps the
          // publication it has, and what it is playing is not interrupted.
          return {
            value: {
              displayId,
              outcome: 'rejected',
              publicationId: null,
              issues: issueDetails(issues),
            },
            audit: auditRejectedPublication({
              membershipId: session.membershipId,
              playlistId: assessment.playlist.id,
              scheduleId: assessment.schedule?.id ?? null,
              layoutId: assessment.layout?.id ?? null,
              displayId,
              issues,
              via: 'push',
            }),
          };
        }
        if (assessment.state === 'up_to_date' && assessment.current !== null) {
          return {
            value: {
              displayId,
              outcome: 'unchanged',
              publicationId: assessment.current.publicationId,
              issues: [],
            },
            audit: unaudited('nothing_changed'),
          };
        }
        // Asked for above (`keepDraft`); without it nothing may be published.
        if (assessment.draft === null) throw new Error('a display was assessed without its draft');
        const made = await createPublication(tx, ctx, {
          display,
          playlistId: assessment.playlist.id,
          scheduleId: assessment.schedule?.id ?? null,
          layoutId: assessment.layout?.id ?? null,
          draft: assessment.draft,
          idempotencyKey: key,
          membershipId: session.membershipId,
          via: 'push',
        });
        return {
          value: made.value.ok
            ? { displayId, outcome: 'published', publicationId: made.value.row.id, issues: [] }
            : {
                displayId,
                outcome: 'rejected',
                publicationId: null,
                issues: issueDetails(made.value.issues),
              },
          audit: made.audit,
        };
      },
    });
  }

  app.post(
    ROUTES.push,
    { config: { rateLimit: perMinute(ctx, 30) } },
    async (request): Promise<PushResponse> => {
      const session = operatorOf(request);
      const body = parseInput(PushRequestSchema, request.body, 'push request');
      const key = idempotencyKeyOf(request, 'push');
      // Identifiers compare without regard to letter case; the database returns lower case.
      const displayIds = body.displayIds.map((id) => id.toLowerCase());
      const contents = new Map(body.contents?.map((one) => [one.displayId.toLowerCase(), one]));

      // Every id must be a display of this organisation before anything is written.
      // Another organisation's display is invisible here, so it answers like an unknown id, in a
      // try-out or locked organisation too: its licences are read only per display, below.
      const known = await readOrg(db, session.orgId, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `SELECT id FROM display
           WHERE org_id = app_org_id() AND deleted_at IS NULL AND id = ANY($1::uuid[])`,
          [displayIds],
        );
        return rows.length;
      });
      if (known !== displayIds.length) throw notFound('The screen');

      // One display after another: each is its own transaction on one connection, so a
      // large push cannot take the whole pool, and a rejection does not undo the others.
      // shortcut: a push refused part-way (the role was lowered, or the member's sessions were
      // ended, during this loop) answers 403 or 401 without the results so far, and one whose
      // screen was deleted during it answers 404 the same way: screens already pushed stay
      // pushed and their publication.create rows record it. Return per-screen results with a
      // 'refused' or 'gone' outcome if people ask what happened.
      const results: PushResult[] = [];
      for (const displayId of displayIds) {
        results.push(await pushDisplay(request, session, displayId, key, contents.get(displayId)));
      }
      return { results };
    },
  );
}
