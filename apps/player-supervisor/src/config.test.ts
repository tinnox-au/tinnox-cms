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
  it("takes the socket of the image's fetcher as an absolute path, and refuses any other form", () => {
    expect(
      loadConfig({ ...DIRS, TINNOX_SUPERVISOR_FETCHER_SOCKET: '/run/tinnox-fetcher/fetcher.sock' })
        .fetcherSocket,
    ).toBe('/run/tinnox-fetcher/fetcher.sock');
    expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_FETCHER_SOCKET: 'fetcher.sock' })).toThrow(
      /TINNOX_SUPERVISOR_FETCHER_SOCKET must be an absolute path/,
    );
  });

  it('listens on the loopback address and the default port unless told another port', () => {
    expect(loadConfig(DIRS)).toEqual({
      host: '127.0.0.1',
      port: 7421,
      dataDir: '/data/supervisor',
      bundleDir: '/data/bundle/current',
      mediaReserveBytes: 1024 * 1024 * 1024,
      logDir: '/data/supervisor/log',
      restartBrowserCommand: null,
      restartDeviceCommand: null,
      fetcherSocket: null,
      web: { window: null, rules: { ownDomains: [], extraAllowedSuffix: null } },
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

  it('takes the log directory as an absolute path', () => {
    expect(loadConfig({ ...DIRS, TINNOX_SUPERVISOR_LOG_DIR: '/data/log/' }).logDir).toBe(
      '/data/log/',
    );
    expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_LOG_DIR: 'log' })).toThrow(
      /TINNOX_SUPERVISOR_LOG_DIR must be an absolute path/,
    );
  });

  it('takes each restart command as a JSON array: an absolute program and its arguments', () => {
    const config = loadConfig({
      ...DIRS,
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND:
        '["/usr/bin/systemctl","restart","tinnox-kiosk.service"]',
      TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND: '["/usr/bin/systemctl","reboot"]',
    });
    expect(config.restartBrowserCommand).toEqual([
      '/usr/bin/systemctl',
      'restart',
      'tinnox-kiosk.service',
    ]);
    expect(config.restartDeviceCommand).toEqual(['/usr/bin/systemctl', 'reboot']);
    for (const name of [
      'TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND',
      'TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND',
    ]) {
      const cases: readonly (readonly [string, string])[] = [
        ['/usr/bin/systemctl reboot', 'must be a JSON array of strings'],
        ['', 'must be a JSON array of strings'],
        ['[]', ''],
        ['"/usr/bin/systemctl"', 'must be a JSON array of strings'],
        ['["systemctl","reboot"]', 'must start with an absolute program path'],
        ['["/usr/bin/systemctl",""]', ''],
        ['["/usr/bin/systemctl",1]', ''],
        ['["/usr/bin/systemctl","re\\u0000boot"]', 'must not hold a NUL'],
        [JSON.stringify(Array<string>(17).fill('/bin/true')), ''],
      ];
      for (const [value, problem] of cases) {
        let message = '';
        try {
          loadConfig({ ...DIRS, [name]: value });
        } catch (error) {
          message = error instanceof Error ? error.message : '';
        }
        expect(message, value).toContain(name);
        expect(message, value).toContain(problem);
        if (value.length > 2) expect(message, value).not.toContain(value);
      }
    }
  });

  it('refuses a device restart command with no browser restart command', () => {
    const device = '["/usr/bin/systemctl","reboot"]';
    expect(() => loadConfig({ ...DIRS, TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND: device })).toThrow(
      'TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND needs TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND as well',
    );
    let message = '';
    try {
      loadConfig({ ...DIRS, TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND: device });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message).not.toContain('systemctl');
    const browserOnly = loadConfig({
      ...DIRS,
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: '["/usr/bin/systemctl","restart","kiosk"]',
    });
    expect(browserOnly.restartDeviceCommand).toBeNull();
  });

  it('takes window mode’s three settings together or not at all, and the address rules of a test build', () => {
    expect(loadConfig(DIRS).web).toEqual({
      window: null,
      rules: { ownDomains: [], extraAllowedSuffix: null },
    });
    const window = {
      TINNOX_SUPERVISOR_WEB_REQUEST_DIR: '/run/tinnox-supervisor/web',
      TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND:
        '["/usr/bin/touch","/run/tinnox-supervisor/web-request"]',
      TINNOX_SUPERVISOR_WEB_STATE_FILE: '/run/tinnox-web/state',
    };
    expect(
      loadConfig({
        ...DIRS,
        ...window,
        TINNOX_SUPERVISOR_WEB_OWN_DOMAINS: '["tinnox-one.com.au"]',
        TINNOX_SUPERVISOR_WEB_TEST_SUFFIX: 'pages.test',
      }).web,
    ).toEqual({
      window: {
        requestDir: '/run/tinnox-supervisor/web',
        requestCommand: ['/usr/bin/touch', '/run/tinnox-supervisor/web-request'],
        stateFile: '/run/tinnox-web/state',
      },
      rules: { ownDomains: ['tinnox-one.com.au'], extraAllowedSuffix: 'pages.test' },
    });
    for (const missing of Object.keys(window)) {
      const partial: Record<string, string> = { ...DIRS, ...window };
      delete partial[missing];
      expect(() => loadConfig(partial), missing).toThrow(
        'TINNOX_SUPERVISOR_WEB_REQUEST_DIR needs TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND and TINNOX_SUPERVISOR_WEB_STATE_FILE as well, or none of the three',
      );
    }
    // The lift is for names of the reserved .test domain only: nothing else can be let through.
    for (const [name, value] of [
      ['TINNOX_SUPERVISOR_WEB_TEST_SUFFIX', 'example.com'],
      ['TINNOX_SUPERVISOR_WEB_TEST_SUFFIX', 'local'],
      ['TINNOX_SUPERVISOR_WEB_OWN_DOMAINS', '["Tinnox.com.au"]'],
      ['TINNOX_SUPERVISOR_WEB_OWN_DOMAINS', '["localhost"]'],
      ['TINNOX_SUPERVISOR_WEB_OWN_DOMAINS', 'tinnox-one.com.au'],
      ['TINNOX_SUPERVISOR_WEB_REQUEST_DIR', 'run/web'],
    ] as const) {
      let message = '';
      try {
        loadConfig({ ...DIRS, ...window, [name]: value });
      } catch (error) {
        message = error instanceof Error ? error.message : '';
      }
      expect(message, `${name}=${value}`).toContain('TINNOX_SUPERVISOR_WEB_');
      expect(message, `${name}=${value}`).not.toContain(value);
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
