// The device's supervisor serves this bundle with PLAYER_SECURITY_HEADERS of
// @tinnox/player-state (apps/player-supervisor/src/reply.ts). It cannot import the build file
// (shell-plugin.mjs loads Vite), so the two are held equal here.
import { PLAYER_SECURITY_HEADERS } from '@tinnox/player-state';
import { describe, expect, it } from 'vitest';
import { SECURITY_HEADERS } from '../build/shell-plugin.mjs';

describe('the player’s security headers', () => {
  it('are the same for the Vite servers and the device supervisor', () => {
    expect({ ...SECURITY_HEADERS }).toEqual({ ...PLAYER_SECURITY_HEADERS });
  });
});
