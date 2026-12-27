/**
 * The error summary of an editor or dialog takes focus after a refused Save (its lines link to
 * the fields), and shows the house focus ring (styles/base.css): the shadow, and the transparent
 * outline that forced-colours mode draws, where shadows are dropped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { apiClient } from './api/index.ts';
import { openPage } from './appFrame.test-support.tsx';
import { serveOrganisation } from './pageScans.test-support.tsx';
import { sessionFor } from './session/session.test-support.tsx';
import './styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('./api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

beforeEach(() => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(
    sessionFor('owner', {
      features: {
        webPages: true,
        wayfinding: true,
        directory: true,
        manifestV8: true,
        manifestV9: false,
      },
    }),
  );
});

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('a focused error summary shows the house focus ring', () => {
  for (const [path, summary, wrong] of [
    ['/apps/:id', 'app-editor-error-summary', ''],
    ['/schedules/:id', 'schedule-error-summary', ''],
    // An emptied name puts the file's own name back: too long is what a file refuses.
    ['/media/:id', 'media-detail-error-summary', 'x'.repeat(500)],
    ['/media/web-pages', 'web-page-error-summary', ''],
  ] as const) {
    it(path, async () => {
      const screen = await openPage(path);
      if (path === '/media/web-pages') await screen.getByTestId('web-pages-add').click();
      const name = screen.getByRole('textbox', { name: /^Name/ });
      await name.fill(wrong);
      await userEvent.type(name, '{Enter}');
      const shown = screen.getByTestId(summary);
      await expect.element(shown).toHaveFocus();
      const style = getComputedStyle(shown.element());
      expect(style.boxShadow).not.toBe('none');
      expect(style.outlineStyle).toBe('solid');
      // The ring follows the notice's corners.
      const notice = shown.element().querySelector('.tx-banner');
      if (notice === null) throw new Error('no notice in the summary');
      expect(style.borderRadius).toBe(getComputedStyle(notice).borderRadius);
    });
  }
});
