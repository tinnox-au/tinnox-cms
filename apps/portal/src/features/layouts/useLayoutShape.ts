import type { DisplayDto } from '@tinnox/contracts';
import { effectiveContentRect } from '@tinnox/domain';
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { previewShapes, type PreviewShapeOption } from '../../lib/apps.ts';
import { leastSize } from '../../lib/layoutGeometry.ts';
import { assignedAreas, defaultShapeValue } from '../../lib/layouts.ts';

const loadDisplays = (signal: AbortSignal) => api.listDisplays(signal);

export interface LayoutShape {
  /** Every screen; none until they are read, or when they cannot be. */
  readonly displays: readonly DisplayDto[];
  /** The "Preview on" choices and the chosen one: at first the first screen that uses the layout. */
  readonly shapes: readonly PreviewShapeOption[];
  readonly option: PreviewShapeOption | undefined;
  readonly choose: (value: string) => void;
  /** No gesture leaves a zone under 16 px on the chosen shape or on a screen that uses the layout. */
  readonly least: ReturnType<typeof leastSize>;
}

/** The screen shape the preview shows, and the least zone size that follows from it. Never saved. */
export function useLayoutShape(layoutId: string): LayoutShape {
  // Null: automatic, the first screen that uses the layout.
  const [value, setValue] = useState<string | null>(null);
  const { state } = useLoad(loadDisplays);
  const displays = state.status === 'ready' ? state.data : [];
  const shapes = previewShapes(displays);
  const shown = value ?? defaultShapeValue(displays, layoutId);
  const option = shapes.find((candidate) => candidate.value === shown) ?? shapes[0];
  const least = leastSize([
    ...(option === undefined
      ? []
      : [
          {
            label: option.label,
            area: effectiveContentRect(
              option.shape.canvas,
              option.shape.contentRectOutOfBounds ? null : option.shape.contentRect,
            ),
          },
        ]),
    ...assignedAreas(displays, layoutId),
  ]);
  return { displays, shapes, option, choose: setValue, least };
}
