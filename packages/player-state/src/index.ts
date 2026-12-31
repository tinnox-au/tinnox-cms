// Shared by the browser player and the device's supervisor (docs/linux-player-build-plan.md,
// step 5). The package is type-checked with the DOM library and linted as browser code, so it may
// import no `node:` module: code only the supervisor needs stays in apps/player-supervisor. The
// supervisor's own typecheck, under Node's types, checks the interfaces it implements from here
// (FileAssetStore and FileStateStore), Blob included.
export * from './loopback.ts';
export * from './records.ts';
export * from './stores.ts';
// The state and asset interfaces of the loopback origin and the alive report are entries of their
// own, '@tinnox/player-state/state-routes', '@tinnox/player-state/asset-routes',
// '@tinnox/player-state/alive-route', '@tinnox/player-state/closures-route',
// '@tinnox/player-state/update-route' and '@tinnox/player-state/web-routes': their schemas are
// built when the module loads, and the browser player, which calls no supervisor, must not carry
// them in its bundle.
