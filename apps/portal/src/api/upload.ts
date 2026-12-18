import {
  HEADERS,
  MEDIA_UPLOAD_FIELD,
  MediaUploadResponseSchema,
  ROUTES,
  type MediaDto,
} from '@tinnox/contracts';
import { isWriteUnconfirmed } from '../lib/writeFailure.ts';
import {
  ApiRequestError,
  errorFromResponse,
  isRoleRefusal,
  licenceRefusalOf,
  type ApiClient,
} from './client.ts';

/**
 * How one upload ended (UTX-04; adoption plan step 41a, D21). Never a rejected promise: the
 * queue switches on `kind`.
 * - `uploaded`: the server stored the file and said so.
 * - `refused`: the server refused the upload (a 4xx or a stated API outcome), or there was no session. Nothing was
 *   stored.
 * - `unknown`: no answer (status 0), a 5xx with no stated outcome (500 `commit_outcome_unknown` among them), a 2xx
 *   the portal could not read, or a cancel after the whole body was sent. The server may have
 *   stored the file: the queue counts it "unconfirmed", never "not uploaded", and does not send
 *   it again by itself. An upload has no Idempotency-Key yet, so a second send after a lost
 *   answer may store a second copy; the key waits until an automatic or resumable retry is
 *   wanted (D21).
 * - `cancelled`: cancelled before the whole body was sent, so the server stored nothing.
 */
export type UploadOutcome =
  | { readonly kind: 'uploaded'; readonly media: MediaDto }
  | { readonly kind: 'refused'; readonly error: ApiRequestError }
  | { readonly kind: 'unknown'; readonly error: ApiRequestError }
  | { readonly kind: 'cancelled' };

/** What the request reported when it ended. */
export type UploadEnd =
  | {
      readonly kind: 'load';
      readonly status: number;
      readonly body: string;
      readonly requestId: string | null;
      /** The `Retry-After` header, if the response had one. */
      readonly retryAfter?: string | null;
    }
  | { readonly kind: 'error' }
  | { readonly kind: 'abort'; readonly bodySent: boolean };

export interface UploadHandle {
  readonly done: Promise<UploadOutcome>;
  cancel(): void;
}

const LOST = new ApiRequestError({
  status: 0,
  code: 'network_error',
  message:
    'The connection was lost during the upload. The server may have stored the file: refresh the list before you upload it again.',
  fromApi: false,
});

/** The outcome of an upload that ended as `end` (D21). Pure; exported for tests. */
export function settleUpload(end: UploadEnd): UploadOutcome {
  if (end.kind === 'error') return { kind: 'unknown', error: LOST };
  if (end.kind === 'abort') {
    if (!end.bodySent) return { kind: 'cancelled' };
    return {
      kind: 'unknown',
      error: new ApiRequestError({
        status: 0,
        code: 'aborted',
        message:
          'The upload was cancelled after the whole file was sent. The server may have stored it: refresh the list before you upload it again.',
        fromApi: false,
      }),
    };
  }
  const { status, body, requestId, retryAfter = null } = end;
  if (status >= 400 && status < 500) {
    return { kind: 'refused', error: errorFromResponse(status, body, requestId, retryAfter) };
  }
  if (status >= 200 && status < 300) {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      json = null;
    }
    const parsed = MediaUploadResponseSchema.safeParse(json);
    if (parsed.success) return { kind: 'uploaded', media: parsed.data.media };
    return {
      kind: 'unknown',
      error: new ApiRequestError({
        status,
        code: 'invalid_response',
        message:
          'The upload finished but the server answer could not be read. Refresh the list to see whether the file arrived.',
        fromApi: false,
      }),
    };
  }
  // A proxy failure or a lost response can arrive after the file was stored.
  if (status === 0) return { kind: 'unknown', error: LOST };
  const error = errorFromResponse(status, body, requestId, retryAfter);
  if (status >= 500 && !isWriteUnconfirmed(error)) return { kind: 'refused', error };
  return { kind: 'unknown', error };
}

/**
 * Uploads one file as multipart/form-data to `POST /api/media`.
 * XMLHttpRequest is used because it reports upload progress and can be aborted.
 */
export function uploadMedia(
  client: ApiClient,
  file: File,
  onProgress: (loadedBytes: number, totalBytes: number) => void,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  const done = new Promise<UploadOutcome>((resolve) => {
    const csrfToken = client.getCsrfToken();
    if (csrfToken === null) {
      resolve({
        kind: 'refused',
        error: new ApiRequestError({
          status: 0,
          code: 'no_session',
          message: 'There is no active session. Sign in again.',
          fromApi: false,
        }),
      });
      return;
    }
    // The whole body reached the network: a cancel from now on may come after the server stored it.
    let bodySent = false;
    xhr.open('POST', ROUTES.media);
    xhr.responseType = 'text';
    xhr.setRequestHeader('accept', 'application/json');
    xhr.setRequestHeader(HEADERS.csrf, csrfToken);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    xhr.upload.onload = () => {
      bodySent = true;
    };
    xhr.onload = () => {
      const outcome = settleUpload({
        kind: 'load',
        status: xhr.status,
        body: xhr.responseText,
        requestId: xhr.getResponseHeader(HEADERS.requestId),
        retryAfter: xhr.getResponseHeader('Retry-After'),
      });
      if (outcome.kind === 'refused' && outcome.error.status === 401) {
        client.notifyUnauthenticated();
      } else if (outcome.kind === 'refused' && isRoleRefusal(outcome.error)) {
        // The queue item shows the API's message ("Your role doesn't allow this.").
        client.notifyForbidden();
      } else if (outcome.kind === 'refused') {
        // 409 licence_required: the queue item shows the API's message; the session is read
        // again, so the banner shows and "Add media" is hidden.
        const licence = licenceRefusalOf(outcome.error);
        if (licence !== null) client.notifyLicenceRefused(licence);
      }
      resolve(outcome);
    };
    xhr.onerror = () => {
      resolve(settleUpload({ kind: 'error' }));
    };
    xhr.onabort = () => {
      resolve(settleUpload({ kind: 'abort', bodySent }));
    };
    const form = new FormData();
    // The name is a display label only; the server generates its own storage key.
    form.append(MEDIA_UPLOAD_FIELD, file, file.name);
    xhr.send(form);
  });
  return {
    done,
    cancel: () => {
      xhr.abort();
    },
  };
}
