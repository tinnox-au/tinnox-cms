/**
 * Accessibility scans of the portal's modals (adoption plan step 40, FE-7): each dialog of
 * dialogScans.test-support.tsx opened in its first state, and the phone-width navigation drawer,
 * in light and dark, with the rule set, allow-list and dialog-name check of the e2e scans
 * (a11y.test-support.ts). The frame is a phone width (the first test below measures it, and
 * a11y.test-support.ts says which), so the dialogs are the bottom sheets a phone shows. The routed
 * pages are scanned at the same width in pages.a11y.test.tsx, and at 1280 x 900, with the four
 * dialogs the e2e sweep opens, in tests/e2e/11-accessibility.spec.ts.
 *
 * Which dialogs exist is not written down here: the files of apps/portal/src that render
 * `<Dialog>`, `<ConfirmDialog>` or `<ModalSurface>` are read and their modals counted, and a file
 * without an entry in DIALOG_SCANS, or with fewer dialogs scanned than it renders, fails the
 * coverage tests below.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import {
  emulateColorScheme,
  expectAccessible,
  expectPhoneWidth,
  usePortalDocument,
} from './a11y.test-support.ts';
import { DIALOG_SCANS, DIALOG_SCAN_NAMES, type DialogScan } from './dialogScans.test-support.tsx';
import {
  DIALOG_STATE_SCANS,
  DIALOG_STATE_SCAN_NAMES,
  DIALOG_WITHOUT_WRITE_STATES,
  endpointOf,
} from './dialogStateScans.test-support.tsx';
import './styles/index.css';

// Every endpoint is a mock that answers nothing until a scan's `serve` says what it reads.
vi.mock('./api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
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
  };
});

const SOURCES = import.meta.glob<string>('./**/*.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** Each place a file opens a modal: `<Dialog`, `<ConfirmDialog` or `<ModalSurface` in its JSX. */
const MODAL_OPENING = /<(Dialog|ConfirmDialog|ModalSurface)\b/g;

/**
 * The source files, from apps/portal/src, that render a modal (not tests, not the surface
 * itself), each with its text and how many modals it renders.
 */
function modalFiles(): Map<string, { readonly text: string; readonly modals: number }> {
  const found = Object.entries(SOURCES)
    .map(([path, text]) => [path.replace(/^\.\//, ''), text] as const)
    .filter(([path]) => !/\.test(-support)?\.tsx?$/.test(path) && path !== 'ui/ModalSurface.tsx')
    .map(
      ([path, text]) => [path, { text, modals: text.match(MODAL_OPENING)?.length ?? 0 }] as const,
    )
    .filter(([, file]) => file.modals > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return new Map(found);
}

const SCHEMES = ['light', 'dark'] as const;

const SCANS = Object.values(DIALOG_SCANS).flatMap((entry) => entry.scans);

beforeEach(() => {
  usePortalDocument();
});

afterEach(() => {
  vi.resetAllMocks();
});

afterAll(async () => {
  // The colour scheme belongs to the page every test file shares.
  await emulateColorScheme(null);
});

describe('every modal of the portal has a scan (FE-7)', () => {
  it('scans at a phone width, measured in the frame (TST-9)', () => {
    expectPhoneWidth();
  });

  it('scans no dialog twice under one name', () => {
    const names = SCANS.map((scan) => scan.name);
    expect(names.length).toBe(new Set(names).size);
    expect(DIALOG_SCAN_NAMES.length).toBe(names.length * SCHEMES.length);
  });

  it('every source file that renders a modal has an entry in DIALOG_SCANS', () => {
    const files = [...modalFiles().keys()];
    // The glob found the portal, and the files it should: a changed glob cannot pass by finding none.
    expect(files).toContain('ui/Dialog.tsx');
    expect(files).toContain('shell/Sidebar.tsx');
    expect(files.length).toBeGreaterThan(30);
    expect(
      files.filter((file) => !(file in DIALOG_SCANS)),
      "these files of apps/portal/src render <Dialog>, <ConfirmDialog> or <ModalSurface> and have no entry in DIALOG_SCANS (apps/portal/src/dialogScans.test-support.tsx): add one keyed by the file, with a scan of each dialog it holds (which dialog, a name, the dialog open, what to wait for); a dialog a page holds is exported as a component of its own, or opened by the scan's `act`",
    ).toEqual([]);
  });

  // Not held (TST-7 of the group E review): a scan's `dialog` need only appear somewhere in the
  // file's source, and the scan only requires that some dialog is visible. Two scans that name two
  // strings of the file but open the same dialog satisfy "one scan per modal" below; the count of
  // modals in the source is what makes that hard, since a second name needs a second modal.
  // Residual RES-76 in docs/security/controls.json.
  it('every dialog a file renders has a scan of its own (FE-7)', () => {
    const files = modalFiles();
    for (const [file, entry] of Object.entries(DIALOG_SCANS)) {
      const source = files.get(file);
      expect(
        source,
        `DIALOG_SCANS names ${file}, which is not a file of apps/portal/src that renders <Dialog>, <ConfirmDialog> or <ModalSurface> (renamed, or its dialog removed): correct the key or delete the entry`,
      ).toBeDefined();
      if (source === undefined) continue;
      const dialogs = new Set(entry.scans.map((scan) => scan.dialog));
      for (const dialog of dialogs) {
        expect(
          source.text.includes(dialog),
          `DIALOG_SCANS: a scan of ${file} says it shows the dialog "${dialog}", which that file does not mention: name the component that renders the dialog, or its test id, as the file writes it`,
        ).toBe(true);
      }
      expect(
        dialogs.size,
        `${file} renders ${String(source.modals)} modal(s) (<Dialog>, <ConfirmDialog> or <ModalSurface>) and its entry in DIALOG_SCANS (apps/portal/src/dialogScans.test-support.tsx) scans ${String(dialogs.size)} different one(s): add a scan for each new dialog, with its own \`dialog\` (the component that renders it, or its test id); one a page holds is exported as a component of its own, or opened by the scan's \`act\``,
      ).toBe(source.modals);
    }
  });
});

describe('modals pass the axe scan and have a name (adoption plan 4.5, step 40)', () => {
  for (const scheme of SCHEMES) {
    for (const [file, entry] of Object.entries(DIALOG_SCANS)) {
      for (const scan of entry.scans as readonly DialogScan[]) {
        it(`${file}: ${scan.name} (${scheme})`, async () => {
          await emulateColorScheme(scheme);
          scan.serve?.();
          // React reports what a dialog's effects do on the console; expected here.
          const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
          try {
            const screen = await render(scan.element());
            if (scan.act !== undefined) await scan.act(screen);
            // A dialog that closed on the way (the picker before a result) has faded out, so
            // only the dialog under test is judged.
            await expect
              .poll(() =>
                [...document.querySelectorAll('dialog:not([open])')].every(
                  (closed) => getComputedStyle(closed).display === 'none',
                ),
              )
              .toBe(true);
            await expect.element(screen.getByRole('dialog')).toBeVisible();
            if (scan.ready !== undefined) await expect.element(scan.ready(screen)).toBeVisible();
            await expectAccessible(`${scan.name} (${scheme})`, { dialogOpen: true });
          } finally {
            quiet.mockRestore();
          }
        });
      }
    }
  }
});

describe('every dialog that writes is scanned in the states of a failed write (FE-10, card CMS-47)', () => {
  it('scans no state under one name twice, and none under the name of a first-state scan', () => {
    const names = DIALOG_STATE_SCANS.map((scan) => scan.name);
    expect(names.length).toBe(new Set(names).size);
    expect(DIALOG_STATE_SCAN_NAMES.length).toBe(names.length * SCHEMES.length);
    expect(names.filter((name) => SCANS.some((scan) => scan.name === name))).toEqual([]);
  });

  it('every scan of DIALOG_SCANS has state scans, or says in DIALOG_WITHOUT_WRITE_STATES why not', () => {
    const covered = new Set(DIALOG_STATE_SCANS.map((scan) => scan.base.name));
    const excused = new Set(Object.keys(DIALOG_WITHOUT_WRITE_STATES));
    expect(
      SCANS.filter((scan) => !covered.has(scan.name) && !excused.has(scan.name)).map(
        (scan) => scan.name,
      ),
      'these scans of DIALOG_SCANS have no state scan and no reason: add the dialog to WRITES or BULKS in apps/portal/src/dialogStateScans.test-support.tsx, or say in DIALOG_WITHOUT_WRITE_STATES why it has none',
    ).toEqual([]);
    expect(
      [...excused].filter((name) => !SCANS.some((scan) => scan.name === name) || covered.has(name)),
      'DIALOG_WITHOUT_WRITE_STATES names a scan that does not exist or that has state scans: remove the entry',
    ).toEqual([]);
  });

  it('shows a refused, a lost, a held, a bulk, an in-use and a switched-off state', () => {
    const states = new Set(DIALOG_STATE_SCANS.map((scan) => scan.state));
    expect([...states].sort()).toEqual(
      [
        'bulk failures',
        'bulk unconfirmed',
        'held',
        'in use',
        'refused',
        'switched off',
        'unconfirmed',
      ].sort(),
    );
  });
});

describe('modals pass the axe scan in the states of a failed write (FE-10, card CMS-47)', () => {
  for (const scheme of SCHEMES) {
    for (const scan of DIALOG_STATE_SCANS) {
      it(`${scan.name} (${scheme})`, async () => {
        await emulateColorScheme(scheme);
        scan.serve();
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
          const screen = await render(scan.base.element());
          if (scan.base.act !== undefined) await scan.base.act(screen);
          await expect.element(screen.getByRole('dialog')).toBeVisible();
          if (scan.base.ready !== undefined) {
            await expect.element(scan.base.ready(screen)).toBeVisible();
          }
          await scan.send(screen);
          // The write was sent: a form that stopped at its own check would show another notice.
          await vi.waitFor(() => {
            expect(endpointOf(scan.endpoint)).toHaveBeenCalled();
          });
          await scan.shown(screen);
          await expectAccessible(`${scan.name} (${scheme})`, { dialogOpen: true });
        } finally {
          quiet.mockRestore();
        }
      });
    }
  }
});
