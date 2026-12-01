export * from './loopback.ts';
export * from './records.ts';
export * from './stores.ts';
// The state and asset interfaces of the loopback origin and the alive report are entries of their
// own, '@tinnox/player-state/state-routes', '@tinnox/player-state/asset-routes' and
// '@tinnox/player-state/alive-route': their schemas are
// built when the module loads, and the browser player, which calls no supervisor, must not carry
// them in its bundle.
