// Passes an address on: the phone's own share sheet where the browser has one, else the
// clipboard. Call it inside the tap handler: a browser opens the sheet, and writes the clipboard,
// only in answer to a tap. The page sends nothing itself.

/** `closed`: the visitor closed the share sheet, and nothing was passed on. */
export type ShareResult = 'shared' | 'closed' | 'copied' | 'failed';

export async function shareAddress(url: string): Promise<ShareResult> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ url });
      return 'shared';
    } catch (error) {
      // The visitor closed the sheet. Any other error is a sheet that did not open.
      if (error instanceof DOMException && error.name === 'AbortError') return 'closed';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
