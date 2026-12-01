import {
  DEVICE_LOOPBACK_HOST,
  DEVICE_LOOPBACK_ORIGIN,
  DEVICE_LOOPBACK_PORT,
} from '@tinnox/player-state';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const DIRS = {
  TINNOX_SUPERVISOR_DATA_DIR: '/data/supervisor',
  TINNOX_SUPERVISOR_BUNDLE_DIR: '/data/bundle/current',
};

describe('the loopback constants', () => {
  it('derive the origin from the host and the port', () => {
    expect(DEVICE_LOOPBACK_PORT).toBe(7421);
    expect(DEVICE_LOOPBACK_ORIGIN).toBe('http://127.0.0.1:7421');
    expect(new URL(DEVICE_LOOPBACK_ORIGIN).host).toBe(
      `${DEVICE_LOOPBACK_HOST}:${DEVICE_LOOPBACK_PORT}`,
    );
  });
});

describe('loadConfig', () => {
  it('listens on the loopback address and the default port unless told another port', () => {
    expect(loadConfig(DIRS)).toEqual({
      host: '127.0.0.1',
      port: 7421,
      dataDir: '/data/supervisor',
      bundleDir: '/data/bundle/current',
      mediaReserveBytes: 1024 * 1024 * 1024,
    });
    expect(loadConfig({ ...DIRS, TINNOX_SUPERVISOR_PORT: '8080' }).port).toBe(8080);
    expect(loadConfig({ ...DIRS, TINNOX_SUPERVISOR_HOST: '127.0.0.1' }).host).toBe('127.0.0.1');
  });

  it.each(['0.0.0.0', '::', '::1', 'localhost', '192.168.1.20', '127.0.0.2', ''])(
    'refuses to start on the address %j',
    (address) => {
      expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_HOST: address })).toThrow(
        /TINNOX_SUPERVISOR_HOST must be 127\.0\.0\.1 or unset/,
      );
    },
  );

  it.each(['0', '65536', '-1', '80.5', 'http', '', '123456'])('refuses the port %j', (port) => {
    expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_PORT: port })).toThrow(
      /TINNOX_SUPERVISOR_PORT/,
    );
  });

  it('needs both directories, as absolute paths', () => {
    expect(() => loadConfig({ TINNOX_SUPERVISOR_DATA_DIR: '/data' })).toThrow(
      /TINNOX_SUPERVISOR_BUNDLE_DIR/,
    );
    expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_DATA_DIR: 'data' })).toThrow(
      /TINNOX_SUPERVISOR_DATA_DIR must be an absolute path/,
    );
    expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_BUNDLE_DIR: './dist' })).toThrow(
      /TINNOX_SUPERVISOR_BUNDLE_DIR must be an absolute path/,
    );
    expect(
      loadConfig({ ...DIRS, TINNOX_SUPERVISOR_BUNDLE_DIR: '/data//bundle/./x/' }).bundleDir,
    ).toBe('/data/bundle/x/');
  });

  it('takes the media reserve as a whole number of bytes', () => {
    expect(
      loadConfig({ ...DIRS, TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES: '0' }).mediaReserveBytes,
    ).toBe(0);
    expect(
      loadConfig({ ...DIRS, TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES: '536870912' }).mediaReserveBytes,
    ).toBe(536_870_912);
    for (const reserve of ['', '-1', '1.5', '1e9', '512M', '1234567890123456']) {
      expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES: reserve })).toThrow(
        /TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES must be a whole number of bytes/,
      );
    }
  });

  it('names the variable, not its value', () => {
    let message = '';
    try {
      loadConfig({ ...DIRS, TINNOX_SUPERVISOR_HOST: '10.9.8.7', TINNOX_SUPERVISOR_PORT: 'x9x' });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message).toMatch(/TINNOX_SUPERVISOR_HOST.*TINNOX_SUPERVISOR_PORT/);
    expect(message).not.toContain('10.9.8.7');
    expect(message).not.toContain('x9x');
  });
});
