import type { EmergencyDetail, EmergencyListResponse, EmergencySummary } from '@tinnox/contracts';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { usePoll } from '../../hooks/usePoll.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { EmergencyContext, type EmergencyContextValue } from './useEmergency.ts';
import { SendEmergencyDialog } from './SendEmergencyDialog.tsx';

const NONE: readonly EmergencySummary[] = [];
const SEVERITY_RANK = { emergency: 0, warning: 1, notice: 2 } as const;

/**
 * How often the list is read while the tab is visible: an online screen follows a message within
 * about 20 seconds (section 5.3), and the banner's count of screens should keep up with it.
 */
const REFRESH_MS = 15_000;

function sameList(a: EmergencyListResponse, b: EmergencyListResponse): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function loadList(signal: AbortSignal): Promise<EmergencyListResponse> {
  return api.listEmergencyMessages(signal);
}

/** Highest severity first (the one a screen shows, section 1.2), then the newest. */
export function byPriority(a: EmergencySummary, b: EmergencySummary): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.createdAt.localeCompare(a.createdAt)
  );
}

/**
 * Provides `EmergencyContext` to the signed-in application. `AppShell` renders it inside the
 * router, the session and the `ToastProvider`. Every member reads the list (`org.read`); the
 * panel mounts afresh for every opening, so its text, choice and Idempotency-Key start new.
 */
export function EmergencyProvider({ children }: { readonly children: ReactNode }) {
  const canSend = useCan('emergency.trigger');
  const navigate = useNavigate();
  const { state, read } = usePoll(loadList, { everyMs: REFRESH_MS, same: sameList });
  const [opening, setOpening] = useState(0);
  const [open, setOpen] = useState(false);
  const isOpen = useRef(false);

  const reload = useCallback(() => {
    void read();
  }, [read]);

  const openSend = useCallback(() => {
    if (!canSend || isOpen.current) return;
    isOpen.current = true;
    setOpening((n) => n + 1);
    setOpen(true);
  }, [canSend]);

  const close = useCallback(() => {
    isOpen.current = false;
    setOpen(false);
  }, []);

  const sent = useCallback(
    (detail: EmergencyDetail) => {
      void read();
      void navigate(`/emergency?message=${encodeURIComponent(detail.message.id)}`);
    },
    [read, navigate],
  );

  const list = state.data ?? null;
  const active = useMemo(
    () => (list?.active === undefined ? NONE : [...list.active].sort(byPriority)),
    [list],
  );

  const value = useMemo<EmergencyContextValue>(
    () => ({ active, list, error: state.error, reload, openSend }),
    [active, list, state.error, reload, openSend],
  );

  return (
    <EmergencyContext value={value}>
      {children}
      {canSend && (
        <SendEmergencyDialog
          key={opening}
          open={open}
          onClose={close}
          onSent={sent}
          onReread={reload}
        />
      )}
    </EmergencyContext>
  );
}
