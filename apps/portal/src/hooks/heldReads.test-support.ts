// Held reads for the tests of a loader (FCX-05, step 39): each call of the endpoint waits until
// the test answers it. An answer is delivered even when the hook has cancelled the request, as
// a response already on its way would be, so the test shows that the hook itself drops a late
// answer rather than relying on the client to turn a cancelled request into an abort.

export interface HeldRead<T> {
  /** The arguments the endpoint was called with. */
  readonly args: readonly unknown[];
  /** True once the hook has cancelled this request. */
  readonly cancelled: () => boolean;
  readonly answer: (value: T) => void;
  readonly fail: (error: unknown) => void;
}

export interface HeldReads<T> {
  /** Stands in for the endpoint: records the call and returns a promise the test settles. */
  readonly read: (...args: readonly unknown[]) => Promise<T>;
  /** Every call so far, in order. */
  readonly all: () => readonly HeldRead<T>[];
  /**
   * The calls the hook has not cancelled. Under StrictMode (componentTests.setup.ts) the first
   * mount starts a read and cancels it at once, so only these are the hook's real requests.
   */
  readonly live: () => readonly HeldRead<T>[];
}

export function heldReads<T>(): HeldReads<T> {
  const calls: HeldRead<T>[] = [];
  return {
    read: (...args) =>
      new Promise<T>((resolve, reject) => {
        const signal = args.find((arg): arg is AbortSignal => arg instanceof AbortSignal);
        calls.push({
          args,
          cancelled: () => signal?.aborted === true,
          answer: resolve,
          fail: reject,
        });
      }),
    all: () => [...calls],
    live: () => calls.filter((call) => !call.cancelled()),
  };
}

/** Lets the answers settled so far reach the hook, and React render what they change. */
export function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
