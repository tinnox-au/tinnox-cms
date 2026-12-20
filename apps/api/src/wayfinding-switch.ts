/**
 * The per-organisation switch of wayfinding maps (CMS-116, decision W16):
 * organization.wayfinding_enabled, which only TINNOX's staff tool writes (scripts/org-feature.ts;
 * tinnox_app holds no UPDATE on organization). Outside routes/ so that its tests and the step that
 * puts maps on screens can read it (decision D6). Unlike web pages there is no environment switch:
 * the organisation's flag alone decides (W16).
 */
import type { OrgReadTx } from '@tinnox/db';
import { HttpError } from './errors.ts';

/** What a gated write answers while the organisation's wayfinding is switched off. */
export const WAYFINDING_OFF_MESSAGE =
  'Wayfinding is not switched on for this organisation. Ask TINNOX to turn it on.';

/**
 * Whether wayfinding is switched on for the organisation of `tx` (W16). The flag is read, not
 * locked (tinnox_app may not lock a row of organization), as web pages read theirs: a write that
 * read it just before a switch-off commits may itself commit just after.
 */
export async function wayfindingSwitchedOn(tx: OrgReadTx): Promise<boolean> {
  const { rows } = await tx.query<{ wayfinding_enabled: boolean }>(
    'SELECT wayfinding_enabled FROM organization WHERE id = app_org_id()',
  );
  return rows[0]?.wayfinding_enabled === true;
}

/**
 * Refuses a gated write while the switch is off: 409, decided from the caller's own organisation
 * before the request's ids are looked up, so an own, an unknown and another organisation's id
 * get the same answer. A business-rule refusal: no audit row (D3).
 */
export async function requireSwitchedOn(tx: OrgReadTx): Promise<void> {
  if (!(await wayfindingSwitchedOn(tx))) throw new HttpError('conflict', WAYFINDING_OFF_MESSAGE);
}
