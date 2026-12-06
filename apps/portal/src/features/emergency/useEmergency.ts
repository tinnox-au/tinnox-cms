import type { EmergencyListResponse, EmergencySummary } from '@tinnox/contracts';
import { createContext, useContext } from 'react';

/**
 * The emergency messages of the organisation as the whole portal sees them (CMS-14,
 * docs/portal-v2/stage-c-emergency.md section 10): one list read for the banner on every page,
 * and the one panel that sends a message. The dashboard, the screens list and the status page
 * open the panel through it.
 */
export interface EmergencyContextValue {
  /** Every active message, highest severity first then newest; empty while none or unknown. */
  readonly active: readonly EmergencySummary[];
  /** The last answer of `GET /api/emergency-messages`; null until the first. */
  readonly list: EmergencyListResponse | null;
  /** What the latest read failed with, or null. */
  readonly error: unknown;
  /** Reads the list again now. */
  readonly reload: () => void;
  /** Opens the panel. Does nothing without `emergency.trigger`. */
  readonly openSend: () => void;
}

export const EmergencyContext = createContext<EmergencyContextValue | null>(null);

/** The messages and the panel. Only usable below `EmergencyProvider`, which `AppShell` renders. */
export function useEmergency(): EmergencyContextValue {
  const value = useContext(EmergencyContext);
  if (value === null) throw new Error('useEmergency must be used inside EmergencyProvider');
  return value;
}
