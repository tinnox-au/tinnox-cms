/**
 * The service worker's one way to the network (FCX-01, adoption plan step 43; lint holds that no
 * other worker file calls fetch, eslint.config.js TRANSPORT_FILES). A fetch the worker starts for
 * a page gets one deadline, from sending the request to the last byte of its body, so it cannot
 * hang for ever:
 * - before the answer's headers, the deadline (or a network failure) answers with a network
 *   error, Response.error(), which the page sees as it would see an unreachable server, so its
 *   own error handling runs, and which the worker's navigation handler treats as "not ok";
 * - after the headers, the body ends with an error at the deadline, which the page sees as a
 *   failed load.
 * An answer that arrives in time is passed on with its status, headers and bytes unchanged.
 *
 * Imported only from sw/ (sw.ts and navigation.ts), so the build inlines it into the one self-contained sw.js
 * (build/shell-plugin.mjs refuses a worker bundle that imports anything).
 */
export type Send = (request: Request, init: RequestInit) => Promise<Response>;

export async function fetchWithDeadline(
  request: Request,
  timeoutMs: number,
  send: Send = (input, init) => fetch(input, init),
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`no answer within ${timeoutMs} ms`, 'TimeoutError'));
  }, timeoutMs);
  // Settles the wait for headers at the deadline even if `send` did not stop at the signal.
  const deadline = new Promise<null>((resolve) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        resolve(null);
      },
      { once: true },
    );
  });

  let response: Response | null;
  try {
    response = await Promise.race([send(request, { signal: controller.signal }), deadline]);
  } catch {
    response = null;
  }
  if (response === null || controller.signal.aborted) {
    clearTimeout(timer);
    return Response.error();
  }
  const body = response.body;
  if (body === null) {
    clearTimeout(timer);
    return response;
  }
  // The pipe stops at the signal whether or not the network body does, and the timer ends with
  // the last byte.
  const watched = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      flush() {
        clearTimeout(timer);
      },
    }),
    { signal: controller.signal },
  );
  return new Response(watched, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
