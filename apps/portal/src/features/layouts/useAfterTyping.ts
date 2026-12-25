import { useState } from 'react';

/**
 * The keys of `found` to show: while a value is being typed only those already shown, so what is
 * true of the first digit alone is never said. A key that is no longer found goes at once.
 */
export function useAfterTyping(found: readonly string[], typing: boolean): readonly string[] {
  const [shown, setShown] = useState(found);
  const now = typing ? found.filter((key) => shown.includes(key)) : found;
  if (now.length !== shown.length || now.some((key, at) => key !== shown[at])) setShown(now);
  return now;
}
