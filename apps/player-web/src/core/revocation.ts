/** Stop the session and clear its state and media on a 401. */
export async function revokeSession(
  session: { abort: AbortController; sync: { readonly stopped: Promise<void> } },
  steps: {
    showRevoked(): void;
    markRevoked(): Promise<void>;
    purgeMedia(): Promise<void>;
  },
): Promise<void> {
  // Start both operations in order, even if one throws before returning a promise.
  const mark = async () => steps.markRevoked();
  const purge = async () => steps.purgeMedia();

  session.abort.abort();
  try {
    steps.showRevoked();
  } finally {
    await Promise.allSettled([mark(), purge(), session.sync.stopped]);
    await Promise.allSettled([mark(), purge()]);
  }
}
