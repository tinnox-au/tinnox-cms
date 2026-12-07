/**
 * Helpers for the real emergency journey (20-emergency-journey.spec.ts; CMS-14 build step 8).
 * They only observe: the player page's own `#emergency` layer, the heartbeats it sends and the
 * answers it gets. Nothing here answers a request for the API.
 */
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { HEADERS, type EmergencySeverity } from '@tinnox/contracts';
import pg from 'pg';
import { e2eUrls } from './database.ts';
import type { OperatorApi } from './operator.ts';
import { API_URL } from './stack.ts';

/** One change of the player's emergency layer, stamped by the page as the DOM changed. */
export interface LayerChange {
  /** `Date.now()` in the page, the moment the mutation was delivered. */
  readonly at: number;
  readonly shown: boolean;
  /** The layer's text while shown (severity word, heading, body); '' when hidden. */
  readonly text: string;
}

/**
 * Records every change of `#emergency` (shown or hidden, and its text) with the page's clock,
 * from the first moment the document exists, on every load of the page (so also after a reload).
 * A MutationObserver is delivered in the same task as the change, before the next frame is
 * painted, so `at` is when the overlay went into or out of the DOM; the paint follows within one
 * frame (about 17 ms), which the latency figures do not subtract.
 */
export async function watchEmergencyLayer(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store = window as unknown as { __tinnoxEmergency?: LayerChange[] };
    const log: LayerChange[] = [];
    store.__tinnoxEmergency = log;
    let last = '';
    const record = (): void => {
      const layer = document.getElementById('emergency');
      const shown = layer !== null && !layer.hidden;
      const text = shown ? (layer.textContent ?? '') : '';
      const key = `${String(shown)}|${text}`;
      if (key === last) return;
      last = key;
      log.push({ at: Date.now(), shown, text });
    };
    const start = (): void => {
      record();
      new MutationObserver(record).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  });
}

/** Every change of the layer since the page last loaded. */
export function layerChanges(page: Page): Promise<LayerChange[]> {
  return page.evaluate(
    () => (window as unknown as { __tinnoxEmergency?: LayerChange[] }).__tinnoxEmergency ?? [],
  );
}

/**
 * Waits until the layer shows a message whose text contains `heading`, at or after `since`, and
 * returns the page's time of that change. Polls the recorded changes, so the moment returned is
 * the change itself, not when this poll saw it.
 */
export async function waitForShown(
  page: Page,
  heading: string,
  since: number,
  timeoutMs = 60_000,
): Promise<number> {
  const handle = await page.waitForFunction(
    ({ heading: wanted, since: from }) => {
      const log =
        (window as unknown as { __tinnoxEmergency?: LayerChange[] }).__tinnoxEmergency ?? [];
      const hit = log.find((c) => c.shown && c.text.includes(wanted) && c.at >= from);
      return hit === undefined ? false : hit.at;
    },
    { heading, since },
    { timeout: timeoutMs, polling: 100 },
  );
  return (await handle.jsonValue()) as number;
}

/** Waits until the layer is hidden by a change at or after `since`; returns that change's time. */
export async function waitForHidden(
  page: Page,
  since: number,
  timeoutMs = 60_000,
): Promise<number> {
  const handle = await page.waitForFunction(
    (from) => {
      const log =
        (window as unknown as { __tinnoxEmergency?: LayerChange[] }).__tinnoxEmergency ?? [];
      const hit = log.find((c) => !c.shown && c.at >= from);
      return hit === undefined ? false : hit.at;
    },
    since,
    { timeout: timeoutMs, polling: 100 },
  );
  return (await handle.jsonValue()) as number;
}

/** True when the layer showed anything at all at or after `since` (on this load of the page). */
export async function everShownSince(page: Page, since: number): Promise<boolean> {
  return (await layerChanges(page)).some((change) => change.shown && change.at >= since);
}

/** One heartbeat the player sent, as the page's network saw it. */
export interface Beat {
  /** When the answer arrived (or the request failed), `Date.now()` in this process. */
  readonly at: number;
  /** The `schemaVersion` the player sent. */
  readonly version: number | null;
  /** HTTP status; 0 when the request failed (offline, aborted). */
  readonly status: number;
  /** The answer had an `emergency` key (a version 2 answer). */
  readonly hasEmergencyKey: boolean;
  /** The id the answer named; null for none or no answer. */
  readonly emergencyId: string | null;
  readonly remainingMs: number | null;
  readonly nextHeartbeatInMs: number | null;
  /** The id the report acknowledged (version 2), or null. */
  readonly acknowledged: string | null;
}

interface HeartbeatBody {
  schemaVersion?: number;
  emergency?: { id: string } | null;
}

interface HeartbeatAnswer {
  emergency?: { id: string; remainingMs: number } | null;
  nextHeartbeatInMs?: number;
}

const HEARTBEAT_URL = `${API_URL}/player/heartbeat`;

/** Records every heartbeat of `page` into the returned array, answered or failed. */
export function recordBeats(page: Page): Beat[] {
  const beats: Beat[] = [];
  const sent = (body: string | null): HeartbeatBody => {
    try {
      return (body === null ? {} : JSON.parse(body)) as HeartbeatBody;
    } catch {
      return {};
    }
  };
  page.on('response', (response) => {
    const request = response.request();
    if (request.url() !== HEARTBEAT_URL || request.method() !== 'POST') return;
    const at = Date.now();
    const body = sent(request.postData());
    void response
      .json()
      .catch(() => ({}))
      .then((answer: HeartbeatAnswer) => {
        beats.push({
          at,
          version: body.schemaVersion ?? null,
          status: response.status(),
          hasEmergencyKey: Object.hasOwn(answer, 'emergency'),
          emergencyId: answer.emergency?.id ?? null,
          remainingMs: answer.emergency?.remainingMs ?? null,
          nextHeartbeatInMs: answer.nextHeartbeatInMs ?? null,
          acknowledged: body.emergency?.id ?? null,
        });
      });
  });
  page.on('requestfailed', (request) => {
    if (request.url() !== HEARTBEAT_URL || request.method() !== 'POST') return;
    const body = sent(request.postData());
    beats.push({
      at: Date.now(),
      version: body.schemaVersion ?? null,
      status: 0,
      hasEmergencyKey: false,
      emergencyId: null,
      remainingMs: null,
      nextHeartbeatInMs: null,
      acknowledged: body.emergency?.id ?? null,
    });
  });
  return beats;
}

/** Waits until `beats` holds a beat after `since` that `accept` takes; returns it. */
export async function waitForBeat(
  beats: readonly Beat[],
  what: string,
  since: number,
  accept: (beat: Beat) => boolean,
  timeoutMs = 90_000,
): Promise<Beat> {
  let found: Beat | undefined;
  await expect
    .poll(
      () => {
        found = beats.find((beat) => beat.at >= since && accept(beat));
        return found !== undefined;
      },
      { message: `waiting for ${what}`, timeout: timeoutMs, intervals: [100] },
    )
    .toBe(true);
  if (found === undefined) throw new Error(`no ${what}`);
  return found;
}

export interface Sent {
  readonly id: string;
  /** Just before the request left. */
  readonly sentAt: number;
  /** When the 201 arrived: after the trigger's transaction committed. */
  readonly answeredAt: number;
}

/** Sends a text message through the real operator route; expects 201. */
export async function sendMessage(
  api: OperatorApi,
  input: {
    readonly heading: string;
    readonly body?: string;
    readonly severity?: EmergencySeverity;
    readonly durationMinutes?: number;
    readonly target: { scope: 'all' } | { scope: 'screens'; displayIds: readonly string[] };
  },
): Promise<Sent> {
  const sentAt = Date.now();
  const response = await api.post(
    '/api/emergency-messages',
    {
      severity: input.severity ?? 'emergency',
      content: {
        type: 'text',
        heading: input.heading,
        body: input.body ?? 'Use the nearest exit.',
      },
      durationMinutes: input.durationMinutes ?? 15,
      target: input.target,
    },
    { [HEADERS.idempotencyKey]: randomUUID() },
  );
  const answeredAt = Date.now();
  const text = await response.text();
  expect(response.status(), text).toBe(201);
  return { id: (JSON.parse(text) as { message: { id: string } }).message.id, sentAt, answeredAt };
}

/** Clears a message through the real operator route; expects 200 and returns when it arrived. */
export async function clearMessage(api: OperatorApi, id: string): Promise<number> {
  const response = await api.post(`/api/emergency-messages/${id}/clear`, {});
  const answeredAt = Date.now();
  expect(response.status(), await response.text()).toBe(200);
  return answeredAt;
}

/** The message's status as the operator route reports it. */
export async function messageStatus(api: OperatorApi, id: string): Promise<string> {
  const response = await api.get(`/api/emergency-messages/${id}`);
  expect(response.status(), await response.text()).toBe(200);
  return ((await response.json()) as { message: { status: string } }).message.status;
}

/**
 * Test only: moves a message's start and expiry back so that it expires `seconds` from now on
 * the database's clock, keeping its 15 minute window (the expiry CHECK). The shortest duration a
 * sender may pick is 15 minutes, which an end-to-end test cannot wait for. As the migrator, which
 * owns the table (the runtime role may update only the clear columns), under the organisation's
 * row-level security; the same move as `age` in apps/api/test/emergency.integration.test.ts.
 */
export async function expireIn(orgId: string, id: string, seconds: number): Promise<void> {
  const client = new pg.Client({ connectionString: e2eUrls().migrator });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const updated = await client.query(
      `UPDATE emergency_message
       SET created_at = created_at - (expires_at - now() - make_interval(secs => $2)),
           expires_at = now() + make_interval(secs => $2)
       WHERE id = $1 AND cleared_at IS NULL AND expires_at > now()`,
      [id, seconds],
    );
    expect(updated.rowCount).toBe(1);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
}

/** Median and maximum of a list of milliseconds (sorted copy). */
export function summarise(values: readonly number[]): {
  runs: number;
  medianMs: number;
  worstMs: number;
  bestMs: number;
} {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return {
    runs: sorted.length,
    medianMs: Math.round(median),
    worstMs: sorted[sorted.length - 1] ?? 0,
    bestMs: sorted[0] ?? 0,
  };
}
