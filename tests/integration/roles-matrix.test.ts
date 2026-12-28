/**
 * Every operator route under every role (CMS-13, DEC-35). The oracle, `allowed` in routes.ts
 * (shared with the Editor pass of cross-org.test.ts), is written from the decision and not read
 * from the API's route table: a wrong table would otherwise test itself
 * (docs/portal-v2/stage-c.md 15, choice 17).
 *
 * - A Viewer may only read, except the people list, the invites and the alert addresses.
 * - An Editor may do everything except the people, invite and alert address routes, sending
 *   or clearing an emergency message (CMS-14, DEC-40: Admin and Owner only) and publishing a
 *   wayfinding map (CMS-116, W4: Admin and Owner only); the names
 *   of people (activity) are the one people route it may read. Its screens' alert settings are
 *   a field of the display PATCH (CMS-15).
 * - An Admin and an Owner may do everything; the rank rule is tested in
 *   apps/api/test/members.integration.test.ts.
 *
 * A refusal by role is decided before any lookup, so it is the same 403 for an unknown id, for
 * the caller's own objects and for another organisation's (DEC-35, D1).
 */
import { randomUUID } from 'node:crypto';
import { ROLES, type Role } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowed, OPERATOR_ROUTE_PATTERNS } from './routes.ts';
import {
  addMember,
  createDisplay,
  createOrg,
  createPlaylist,
  createWayfindingApp,
  createWebPage,
  ERROR_STATUS,
  publishedWayfindingMap,
  signIn,
  startTestApp,
  switchWayfinding,
  switchWebPages,
  wayfindingAppBody,
  type AnsweredErrorCode,
  type Operator,
  type PublishedWayfindingMap,
  type TestApp,
  type TestOrg,
} from './support.ts';

interface ErrorBody {
  readonly error: { readonly code: string; readonly message: string; readonly details?: unknown };
}

/** The parts of a refusal that must not depend on the id: everything but the request id. */
async function refusal(
  response: Response,
): Promise<{ status: number; code: string; message: string; details: unknown }> {
  const body = (await response.json()) as ErrorBody;
  return {
    status: response.status,
    code: body.error.code,
    message: body.error.message,
    details: body.error.details,
  };
}

/**
 * What an allowed probe (empty body, random id) may answer: the handler ran, past the role
 * guard. Each refusal is the exact pair of status and code (RCX-03; plan section 1.7): the
 * status alone would also take a 400 or 404 from somewhere else. A 429 is answered in onRequest,
 * before the guard, and a 5xx is a failure: neither proves access.
 */
const ALLOWED_REFUSALS: readonly AnsweredErrorCode[] = [
  'validation_failed',
  'not_found',
  'unsupported_media_type',
];

/** `200`, or `<status> <code>` of the error the answer carries. */
async function allowedAnswer(response: Response): Promise<string> {
  if (response.status === 200) {
    await response.body?.cancel();
    return '200';
  }
  const text = await response.text();
  try {
    return `${String(response.status)} ${(JSON.parse(text) as ErrorBody).error.code}`;
  } catch {
    return `${String(response.status)} ${text.slice(0, 100)}`;
  }
}
const ALLOWED_ANSWERS = new Set([
  '200',
  ...ALLOWED_REFUSALS.map((code) => `${String(ERROR_STATUS[code])} ${code}`),
]);

const FORBIDDEN = {
  status: 403,
  code: 'forbidden',
  message: "Your role doesn't allow this.",
  details: undefined,
};

describe('[B16][B17] the role-by-route matrix', () => {
  let t: TestApp;
  let org: TestOrg;
  const operators = new Map<Role, Operator>();
  let ownDisplayId: string;
  let ownPlaylistId: string;
  let foreignDisplayId: string;
  let foreignPlaylistId: string;
  let ownWebPageId: string;
  let foreignWebPageId: string;
  let ownMap: PublishedWayfindingMap;
  let ownWayfindingAppId: string;
  let foreignWayfindingAppId: string;

  beforeAll(async () => {
    // Web pages on for both organisations (CMS-18), so each has one whose id a refusal by role
    // must not tell from an id never issued; wayfinding on too, for a Wayfinding app (CMS-117).
    t = await startTestApp({ WEB_PAGES_ENABLED: 'true' });
    org = await createOrg('Roles matrix');
    await switchWebPages(org, true);
    await switchWayfinding(org, true);
    const owner = await signIn(t, org);
    operators.set('owner', owner);
    for (const role of ROLES.filter((r) => r !== 'owner')) {
      operators.set(role, await signIn(t, await addMember(org, role)));
    }
    ownDisplayId = (await createDisplay(owner, org, 'Matrix screen')).id;
    ownPlaylistId = await createPlaylist(owner, 'Matrix playlist');
    ownWebPageId = (await createWebPage(owner, { name: 'Matrix web page' })).id;
    ownMap = await publishedWayfindingMap(owner, 'Matrix map');
    ownWayfindingAppId = (await createWayfindingApp(owner, ownMap, { name: 'Matrix app' })).id;
    const other = await createOrg('Roles matrix, another organisation');
    await switchWebPages(other, true);
    await switchWayfinding(other, true);
    const otherOwner = await signIn(t, other);
    foreignWebPageId = (await createWebPage(otherOwner, { name: 'Foreign web page' })).id;
    const foreignMap = await publishedWayfindingMap(otherOwner, 'Foreign map');
    foreignWayfindingAppId = (await createWayfindingApp(otherOwner, foreignMap)).id;
    foreignDisplayId = (await createDisplay(otherOwner, other, 'Foreign screen')).id;
    foreignPlaylistId = await createPlaylist(otherOwner, 'Foreign playlist');
  });
  afterAll(async () => {
    await t.close();
  });

  const operator = (role: Role): Operator => {
    const found = operators.get(role);
    if (found === undefined) throw new Error(`no ${role}`);
    return found;
  };

  it('checks all 102 routes', () => {
    expect(OPERATOR_ROUTE_PATTERNS).toHaveLength(102);
  });

  it.each(ROLES)('answers every route as the oracle says for an %s', async (role) => {
    const id = randomUUID();
    const wrong: string[] = [];
    for (const [method, pattern] of OPERATOR_ROUTE_PATTERNS) {
      const what = `${method} ${pattern}`;
      const response = await operator(role).fetch(pattern.replace(':id', id).replace(':n', '1'), {
        method,
      });
      if (allowed(role, method, pattern)) {
        const answer = await allowedAnswer(response);
        if (!ALLOWED_ANSWERS.has(answer)) {
          wrong.push(`${what}: ${answer}, expected to be allowed`);
        }
      } else {
        const answer = await refusal(response);
        if (JSON.stringify(answer) !== JSON.stringify(FORBIDDEN)) {
          wrong.push(`${what}: ${JSON.stringify(answer)}, expected the role refusal`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('[P4] refuses a write with the same 403 for an unknown id, the caller’s own objects and another organisation’s (D1)', async () => {
    for (const role of ROLES) {
      for (const [method, pattern] of OPERATOR_ROUTE_PATTERNS) {
        if (!pattern.includes(':id') || allowed(role, method, pattern)) continue;
        for (const id of [
          randomUUID(),
          ownDisplayId,
          ownPlaylistId,
          foreignDisplayId,
          foreignPlaylistId,
          ownWebPageId,
          foreignWebPageId,
          ownWayfindingAppId,
          foreignWayfindingAppId,
        ]) {
          const response = await operator(role).fetch(
            pattern.replace(':id', id).replace(':n', '1'),
            { method },
          );
          expect(await refusal(response), `${role} ${method} ${pattern} ${id}`).toEqual(FORBIDDEN);
        }
      }
    }
  });

  it('answers HEAD like GET for a Viewer', async () => {
    for (const path of ['/api/displays', `/api/displays/${ownDisplayId}`, '/api/playlists']) {
      const response = await operator('viewer').fetch(path, { method: 'HEAD' });
      expect(response.status, path).toBe(200);
    }
  });

  it('changed nothing through a refused request', async () => {
    const display = (await (
      await operator('owner').fetch(`/api/displays/${ownDisplayId}`)
    ).json()) as {
      name: string;
    };
    expect(display.name).toBe('Matrix screen');
    expect((await operator('owner').fetch(`/api/playlists/${ownPlaylistId}`)).status).toBe(200);
    const page = (await (
      await operator('owner').fetch(`/api/web-pages/${ownWebPageId}`)
    ).json()) as { name: string };
    expect(page.name).toBe('Matrix web page');
    const app = (await (
      await operator('owner').fetch(`/api/wayfinding/apps/${ownWayfindingAppId}`)
    ).json()) as { name: string };
    expect(app.name).toBe('Matrix app');
  });

  it('lets an Editor write web pages and a Viewer only read them (CMS-18)', async () => {
    const body = {
      name: 'Editor web page',
      url: 'https://boards.customer-site.com/editor',
      pageWidthPx: 1920,
      fallbackMediaId: null,
    };
    const made = await operator('editor').fetch('/api/web-pages', { method: 'POST', json: body });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const edited = await operator('editor').fetch(`/api/web-pages/${id}`, {
      method: 'PATCH',
      json: { name: 'Editor web page 2' },
    });
    expect(edited.status).toBe(200);

    const viewer = operator('viewer');
    expect((await viewer.fetch('/api/web-pages')).status).toBe(200);
    expect((await viewer.fetch(`/api/web-pages/${id}`)).status).toBe(200);
    for (const [method, path, json] of [
      ['POST', '/api/web-pages', body],
      ['PATCH', `/api/web-pages/${id}`, { name: 'taken' }],
      ['DELETE', `/api/web-pages/${id}`, undefined],
    ] as const) {
      const refused = await viewer.fetch(path, { method, ...(json === undefined ? {} : { json }) });
      expect(await refusal(refused), `${method} ${path}`).toEqual(FORBIDDEN);
    }
    const kept = (await (await viewer.fetch(`/api/web-pages/${id}`)).json()) as { name: string };
    expect(kept.name).toBe('Editor web page 2');
    expect(
      (await operator('editor').fetch(`/api/web-pages/${id}`, { method: 'DELETE' })).status,
    ).toBe(204);
  });

  it('lets an Editor write Wayfinding apps and a Viewer only read them (CMS-117)', async () => {
    const body = wayfindingAppBody(ownMap, { name: 'Editor app' });
    const made = await operator('editor').fetch('/api/wayfinding/apps', {
      method: 'POST',
      json: body,
    });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const edited = await operator('editor').fetch(`/api/wayfinding/apps/${id}`, {
      method: 'PATCH',
      json: { name: 'Editor app 2' },
    });
    expect(edited.status).toBe(200);

    const viewer = operator('viewer');
    expect((await viewer.fetch('/api/wayfinding/apps')).status).toBe(200);
    expect((await viewer.fetch(`/api/wayfinding/apps/${id}`)).status).toBe(200);
    for (const [method, path, json] of [
      ['POST', '/api/wayfinding/apps', body],
      ['PATCH', `/api/wayfinding/apps/${id}`, { name: 'taken' }],
      ['DELETE', `/api/wayfinding/apps/${id}`, undefined],
    ] as const) {
      const refused = await viewer.fetch(path, { method, ...(json === undefined ? {} : { json }) });
      expect(await refusal(refused), `${method} ${path}`).toEqual(FORBIDDEN);
    }
    const kept = (await (await viewer.fetch(`/api/wayfinding/apps/${id}`)).json()) as {
      name: string;
    };
    expect(kept.name).toBe('Editor app 2');
    expect(
      (await operator('editor').fetch(`/api/wayfinding/apps/${id}`, { method: 'DELETE' })).status,
    ).toBe(204);
  });
});
