/** Stop the session and clear its state and media on a 401. */
export async function revokeSession(
  session: { abort: AbortController; sync: { readonly stopped: Promise<void> } },
  steps: {
    showRevoked(): void;
    markRevoked(): Promise<void>;
    purgeMedia(): Promise<void>;
  },
): Promise<void> {
  session.abort.abort();
  steps.showRevoked();
  await steps.markRevoked();
  await steps.purgeMedia();
  await session.sync.stopped.finally(() => steps.purgeMedia());
}
