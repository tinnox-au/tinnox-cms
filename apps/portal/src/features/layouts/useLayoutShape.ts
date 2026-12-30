import type { DisplayDto, DisplayRef } from '@tinnox/contracts';
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { previewShapes, type PreviewShapeOption } from '../../lib/apps.ts';
import { leastSize } from '../../lib/layoutGeometry.ts';
import { assignedAreas, contentArea, defaultShapeValue } from '../../lib/layouts.ts';

const loadDisplays = (signal: AbortSignal) => api.listDisplays(signal);

export interface LayoutShape {
  /** Every screen; none until they are read, or when they cannot be. */
  readonly displays: readonly DisplayDto[];
  /** The screens that use the layout; null until the screens are read, or when they cannot be. */
  readonly screens: readonly DisplayRef[] | null;
  /** The "Preview on" choices and the chosen one: at first the first screen that uses the layout. */
  readonly shapes: readonly PreviewShapeOption[];
  readonly option: PreviewShapeOption | undefined;
  readonly choose: (value: string) => void;
  /** Reads the screens again. */
  readonly rereadDisplays: () => void;
  /** No gesture leaves a zone under 16 px on the chosen shape or on a screen that uses the layout. */
  readonly least: ReturnType<typeof leastSize>;
}

/** The screen shape the preview shows, and the least zone size that follows from it. Never saved. */
export function useLayoutShape(layoutId: string): LayoutShape {
  // Null: automatic, the first screen that uses the layout.
  const [value, setValue] = useState<string | null>(null);
  const { state, reload } = useLoad(loadDisplays);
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
            area: contentArea(option.shape),
          },
        ]),
    ...assignedAreas(displays, layoutId),
  ]);
  const screens =
    state.status === 'ready'
      ? displays.filter((display) => display.assignedLayout?.id === layoutId)
      : null;
  return { displays, screens, shapes, option, choose: setValue, rereadDisplays: reload, least };
}
