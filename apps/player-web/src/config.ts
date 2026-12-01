import { PLAYER_RELEASE } from './release.ts';

/** Build-time configuration of the player. Nothing here is secret. */
export const API_ORIGIN: string = __API_ORIGIN__;

/** Reported in every heartbeat by the browser build (max 40 characters). */
export const PLAYER_VERSION = `player-web/${PLAYER_RELEASE}`;

/** True in `vite build` output. The service worker is only registered there. */
export const IS_PRODUCTION_BUILD: boolean = import.meta.env.PROD;
