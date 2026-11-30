import { createApiClient } from './client.ts';
import { createEndpoints } from './endpoints.ts';

type Listener = () => void;
const unauthenticatedListeners = new Set<Listener>();
const forbiddenListeners = new Set<Listener>();
const sessionChangedListeners = new Set<Listener>();
const unreadableListeners = new Set<Listener>();

/** The session provider subscribes here so that any 401 returns the operator to sign-in. */
export function onUnauthenticated(listener: Listener): () => void {
  unauthenticatedListeners.add(listener);
  return () => {
    unauthenticatedListeners.delete(listener);
  };
}

/** The session provider subscribes here so that a refusal by role reloads the session. */
export function onForbidden(listener: Listener): () => void {
  forbiddenListeners.add(listener);
  return () => {
    forbiddenListeners.delete(listener);
  };
}

/**
 * The session provider subscribes here so that a request refused because another member signed
 * in meanwhile (in this browser) reloads the session and starts the portal again.
 */
export function onSessionChanged(listener: Listener): () => void {
  sessionChangedListeners.add(listener);
  return () => {
    sessionChangedListeners.delete(listener);
  };
}

/**
 * The notice of a newer portal subscribes here: an answer this build cannot read, or a 400 on a
 * whole-document PUT (a tab opened before step 41c), is the moment to look at the served build
 * (EAX-10).
 */
export function onUnreadableResponse(listener: Listener): () => void {
  unreadableListeners.add(listener);
  return () => {
    unreadableListeners.delete(listener);
  };
}

// The client sends with the browser's fetch, which only api/client.ts reaches (SCR-01, SEC-2).
export const apiClient = createApiClient({
  onUnauthenticated: () => {
    for (const listener of unauthenticatedListeners) listener();
  },
  onForbidden: () => {
    for (const listener of forbiddenListeners) listener();
  },
  onSessionChanged: () => {
    for (const listener of sessionChangedListeners) listener();
  },
  onUnreadableResponse: () => {
    for (const listener of unreadableListeners) listener();
  },
});

export const api = createEndpoints(apiClient);
