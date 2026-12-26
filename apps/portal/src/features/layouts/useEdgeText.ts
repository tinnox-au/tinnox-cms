import { useState } from 'react';
import { edgeFromPixels, edgeInPixels } from '../../lib/layouts.ts';

export interface EdgeTextOptions {
  /** The draft's text, in per cent. */
  readonly edge: string;
  /** The side in pixels when the field counts in pixels; null in per cent. */
  readonly sidePx: number | null;
  /** Takes the edge in per cent; `settled` as `changeEdge` of `useLayoutEdits` has it. */
  readonly onChange: (text: string, settled: boolean) => void;
  readonly onLeave: () => void;
}

export interface EdgeText extends Pick<EdgeTextOptions, 'onChange' | 'onLeave'> {
  /** What the field shows, in its own unit. */
  readonly value: string;
}

/** The text of one edge field, in per cent or in whole pixels of the side it is measured along. */
export function useEdgeText({ edge, sidePx, onChange, onLeave }: EdgeTextOptions): EdgeText {
  // The pixels as typed, for this visit: over 10 000 px a pixel may round to its neighbour, which
  // must not rewrite the field under the typing. True only for the side it was typed for.
  const [typed, setTyped] = useState<{
    readonly text: string;
    readonly edge: string;
    readonly sidePx: number;
  } | null>(null);
  if (sidePx === null) return { value: edge, onChange, onLeave };
  return {
    value:
      typed?.edge === edge && typed.sidePx === sidePx ? typed.text : edgeInPixels(edge, sidePx),
    onChange: (text, settled) => {
      const next = edgeFromPixels(text, sidePx);
      setTyped(settled ? null : { text, edge: next, sidePx });
      onChange(next, settled);
    },
    onLeave: () => {
      setTyped(null);
      onLeave();
    },
  };
}
