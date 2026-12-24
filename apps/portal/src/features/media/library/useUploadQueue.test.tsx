// UTX-04, D21 (adoption plan step 41a): the upload queue settles each file on the typed outcome
// of its upload and never sends a file again by itself. An upload carries no Idempotency-Key
// yet, so a second send after a lost answer could store a second copy: only the person's
// "Upload again" sends it again.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from 'vitest-browser-react';
import { ApiRequestError } from '../../../api/client.ts';
import type { UploadHandle, UploadOutcome } from '../../../api/upload.ts';
import { settle } from '../../../hooks/heldReads.test-support.ts';
import { useUploadQueue } from './useUploadQueue.ts';

const uploadMedia = vi.hoisted(() => vi.fn<() => UploadHandle>());
vi.mock('../../../api/upload.ts', () => ({ uploadMedia }));
vi.mock('../../../api/index.ts', () => ({ apiClient: {} }));

const LIMITS = { maxUploadBytes: 1_000_000 };
const LOST = new ApiRequestError({
  status: 0,
  code: 'network_error',
  message: 'The connection was lost.',
  fromApi: false,
});

/** Every upload the queue starts ends as `outcome`. */
function endsAs(outcome: UploadOutcome) {
  uploadMedia.mockImplementation(() => ({
    done: Promise.resolve(outcome),
    cancel: () => undefined,
  }));
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('the upload queue (UTX-04, D21)', () => {
  it.each([
    ['a lost answer', { kind: 'unknown', error: LOST } as const, 'unconfirmed'],
    [
      'a refusal',
      {
        kind: 'refused',
        error: new ApiRequestError({
          status: 413,
          code: 'payload_too_large',
          message: 'Too big.',
          fromApi: true,
        }),
      } as const,
      'failed',
    ],
  ])('never sends a file again by itself after %s', async (_end, outcome, status) => {
    endsAs(outcome);
    const onSettled = vi.fn<() => void>();
    const hook = await renderHook(() => useUploadQueue(LIMITS, onSettled));
    await hook.act(() => {
      hook.result.current.addFiles([new File(['x'], 'poster.png', { type: 'image/png' })]);
    });
    await vi.waitFor(() => {
      expect(hook.result.current.entries[0]?.status).toBe(status);
    });
    // The list is read again, since the server may hold the file.
    expect(onSettled).toHaveBeenCalledTimes(1);
    for (let tick = 0; tick < 5; tick += 1) await settle();
    expect(uploadMedia).toHaveBeenCalledTimes(1);

    // Only the person sends it again.
    await hook.act(() => {
      const id = hook.result.current.entries[0]?.id ?? '';
      hook.result.current.retry(id);
    });
    await vi.waitFor(() => {
      expect(uploadMedia).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    ['the role', 403, 'forbidden'],
    ['a read-only organisation', 409, 'licence_required'],
  ] as const)('fails the waiting files too when %s refuses one', async (_why, status, code) => {
    const error = new ApiRequestError({ status, code, message: 'Refused.', fromApi: true });
    endsAs({ kind: 'refused', error });
    const hook = await renderHook(() => useUploadQueue(LIMITS, () => undefined));
    await hook.act(() => {
      hook.result.current.addFiles(['a', 'b', 'c'].map((name) => new File(['x'], `${name}.png`)));
    });
    await vi.waitFor(() => {
      expect(hook.result.current.entries.map((entry) => entry.status)).toEqual([
        'failed',
        'failed',
        'failed',
      ]);
    });
    for (let tick = 0; tick < 5; tick += 1) await settle();
    // Every file after it would be refused for the same reason: none is sent.
    expect(uploadMedia).toHaveBeenCalledTimes(1);
    expect(hook.result.current.entries.map((entry) => entry.error)).toEqual([error, error, error]);
  });
});
