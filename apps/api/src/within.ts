/**
 * An overall time limit for a call to another server. The timeouts of the client libraries are
 * idle limits: each byte from the server starts them again, so a slow server never meets one.
 */

/**
 * What `work` gives, or after `limitMs` a rejection with the code ETIMEDOUT, whose message says
 * that `what` took too long, and then `giveUp`.
 */
export async function within<T>(
  limitMs: number,
  what: string,
  work: Promise<T>,
  giveUp?: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(`${what} took too long`), { code: 'ETIMEDOUT' }));
      giveUp?.();
    }, limitMs);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
