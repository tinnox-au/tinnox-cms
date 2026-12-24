import type { WayfindingAppDto } from '@tinnox/contracts';
import { api } from '../../api/index.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useReadAtOpening } from './useReadAtOpening.ts';

const readApps = (signal: AbortSignal) => api.listWayfindingApps(signal);

/** The organisation's Wayfinding apps, read when a dialog opens and again at each opening. */
export const useAppsAtOpening = (
  open: boolean,
  opening: string,
): LoadState<readonly WayfindingAppDto[]> => useReadAtOpening(open, opening, readApps);
