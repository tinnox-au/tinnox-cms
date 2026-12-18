/**
 * Phone-narrow tables fit their cards: on the pages whose rows end in a fixed column and a row
 * action, no table scrolls sideways at 320 or 375 px and every row's action is inside its card.
 * The columns that always stay give up their least widths there (ui/DataTable.tsx, `squeeze`):
 * a status breaks between its words, then the name keeps a third of the card. At 1280 px each
 * fixed column keeps its declared width, as before. The kit's own cases check the squeeze with
 * columns of known widths, and the last cases what sits around a table on a phone or a tablet:
 * the emergency banner, the pagination and the Screens filters.
 *
 * Each page is opened in the real application frame with the organisation of
 * pageScans.test-support.tsx, as in phoneLayout.phone.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { apiClient } from '../../api/index.ts';
import { box, one, openPage } from '../../appFrame.test-support.tsx';
import { serveOrganisation } from '../../pageScans.test-support.tsx';
import type { PagePath } from '../../routes.manifest.ts';
import { sessionFor } from '../../session/session.test-support.tsx';
import { DataTable, type DataTableColumn } from '../../ui/index.ts';
import { setPageWidth } from '../../testFrame.test-support.ts';
import '../../styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('../../api/index.ts', () => {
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

/** The narrowest phone the portal supports, and the smallest current iPhone. */
const PHONE_WIDTHS = [320, 375] as const;

/**
 * The pages with a phone-narrow table whose row ends in a fixed column and an action: a text
 * button (Screens, Remove, Cancel) or the row menu.
 */
const PAGES = [
  '/emergency',
  '/settings/alerts',
  '/users',
  '/audit',
  '/media/web-pages',
  '/screens',
] as const;

let before = '';
// The frame's own size, read when the file loads (see expectPhoneWidth in a11y.test-support.ts).
const FRAME = { width: window.innerWidth, height: window.innerHeight };

beforeEach(() => {
  before = window.location.href;
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(sessionFor('owner'));
});

afterEach(async () => {
  await cleanup();
  await page.viewport(FRAME.width, FRAME.height);
  vi.resetAllMocks();
  window.history.replaceState(null, '', before);
});

/**
 * Opens a page at a page width, as on a phone, whose scrollbar takes no room (`setPageWidth`).
 */
async function openAt(path: PagePath, width: number) {
  await setPageWidth(width);
  await openPage(path);
}

/** Every table card with rows, and how far each reaches past its card. */
function overflows(): string[] {
  return [...document.querySelectorAll('.tx-table-card')]
    .map((card) => {
      const scroller = card.querySelector('.tx-table-scroll');
      if (scroller === null) return null;
      const over = scroller.scrollWidth - scroller.clientWidth;
      const caption = card.querySelector('caption')?.textContent ?? '';
      return over > 0 ? `${caption}: ${String(over)} px` : null;
    })
    .filter((line) => line !== null);
}

/** Every row action whose box is not wholly inside its table card. */
function actionsOutside(): string[] {
  return [...document.querySelectorAll('.tx-table-card')].flatMap((card) => {
    const edge = box(card);
    return [...card.querySelectorAll('tbody .tx-table__cell--actions :is(a, button)')]
      .filter((action) => box(action).width > 0)
      .filter((action) => box(action).left < edge.left || box(action).right > edge.right + 0.5)
      .map((action) => action.textContent ?? '');
  });
}

/** A cell whose content needs exactly `width` px, whatever the font. */
const Block = ({ width }: { readonly width: number }) => (
  <span style={{ display: 'inline-block', inlineSize: width }} />
);

/**
 * A one-row table in a card `card` px wide: the name, then two fixed columns. Resolves once the
 * table fits its card, with the table and the name column's width.
 */
async function renderKitTable(
  card: number,
  [first, second]: readonly [DataTableColumn<{ id: string }>, DataTableColumn<{ id: string }>],
) {
  await page.viewport(1280, 900);
  await render(
    <div style={{ inlineSize: card }}>
      <DataTable
        caption="Kit table"
        rows={[{ id: '1' }]}
        rowId={(row) => row.id}
        columns={[{ id: 'name', header: 'Name', grow: true, cell: () => 'Name' }, first, second]}
      />
    </div>,
  );
  const table = document.querySelector<HTMLTableElement>('.tx-table');
  if (table === null) throw new Error('no table');
  await expect.poll(overflows, { message: 'tables that scroll sideways' }).toEqual([]);
  return { table, name: () => box(table.tHead?.rows[0]?.cells[0] ?? table).width };
}

describe('the kit squeeze', () => {
  it('takes all the fixed columns can give, even when one is held by its content, before the name', async () => {
    // At a fit of 1 the row needs 744 px of 640. "Held" gives nothing back (its content needs
    // 280 px of its 300), so a pass that asks both columns for a share closes only part of the
    // overflow, and the passes must go on until "Small" has given the rest.
    const { table, name } = await renderKitTable(640, [
      { id: 'held', header: 'Held', width: '300px', cell: () => <Block width={280} /> },
      { id: 'small', header: 'Small', width: '200px', cell: () => <Block width={50} /> },
    ]);
    expect(table.dataset.tight, 'the name was asked to give up its least width').toBeUndefined();
    expect(name(), "the name's least width").toBeGreaterThanOrEqual(240);
  });

  it('lets the name give up its 240 px in a 480 to 527 px card once the fixed columns cannot', async () => {
    // At a fit of 0 the fixed columns still need 292 px: beside a 240 px name the row scrolls.
    const { table, name } = await renderKitTable(500, [
      { id: 'held', header: 'Held', width: '200px', cell: () => <Block width={180} /> },
      { id: 'small', header: 'Small', width: '120px', cell: () => <Block width={60} /> },
    ]);
    expect(table.dataset.tight, 'the last resort').toBeDefined();
    expect(name(), 'the name keeps the rest of the card').toBeLessThan(240);
  });
});

describe('phone-narrow tables', () => {
  for (const path of PAGES) {
    it(`${path}: every table fits its card and keeps its row actions in view`, async () => {
      for (const width of PHONE_WIDTHS) {
        await openAt(path, width);
        const at = `at ${String(width)} px`;
        // Polled: the table measures which columns fit after it is drawn.
        await expect.poll(overflows, { message: `tables that scroll sideways ${at}` }).toEqual([]);
        expect(actionsOutside(), `row actions outside their card ${at}`).toEqual([]);
        expect(
          document.querySelectorAll('tbody .tx-table__cell--actions').length,
          `rows with an action ${at}`,
        ).toBeGreaterThan(0);
        await cleanup();
      }
    });
  }

  it('/emergency: at 1280 px the fixed columns keep their declared widths', async () => {
    await setPageWidth(1280);
    const screen = await openPage('/emergency');
    await expect.element(screen.getByText('Player too old').first()).toBeInTheDocument();
    const header = (name: string) =>
      [...document.querySelectorAll('thead th')].find((cell) => cell.textContent === name);
    // "Player reported" is 300 px, "Ended" 220 px (parts.tsx, EmergencyPage.tsx).
    await expect
      .poll(() => box(header('Player reported') ?? document.body).width)
      .toBeCloseTo(300, 0);
    expect(box(header('Ended') ?? document.body).width).toBeCloseTo(220, 0);
  });
});

/** How far the vertical centres of two boxes are apart: 0 on one line. */
const offLine = (first: Element, second: Element) =>
  Math.abs(box(first).top + box(first).height / 2 - (box(second).top + box(second).height / 2));

describe('around a table', () => {
  it('the emergency banner sits on the content column at 768 and 1024 px', async () => {
    for (const width of [768, 1024]) {
      await openAt('/audit', width);
      const at = `at ${String(width)} px`;
      const message = box(one('.tx-emergency-banner > *'));
      const content = box(one('.tx-page-main > *'));
      expect(message.left, `the banner's start ${at}`).toBeCloseTo(content.left, 0);
      expect(message.right, `the banner's end ${at}`).toBeCloseTo(content.right, 0);
      await cleanup();
    }
    // With the sidebar as a rail, the page title starts on that line too.
    await openAt('/audit', 1024);
    expect(box(one('.tx-emergency-banner > *')).left).toBeCloseTo(box(one('h1')).left, 0);
  });

  it("keeps the pagination's arrows on the line of its range on a phone", async () => {
    for (const width of PHONE_WIDTHS) {
      await openAt('/playlists', width);
      const at = `at ${String(width)} px`;
      const range = one('.tx-pagination__range');
      expect(offLine(one('.tx-pagination__buttons'), range), `the arrows ${at}`).toBeLessThan(1);
      // From a 375 px screen the size select shares that line too.
      if (width >= 375) {
        expect(offLine(one('.tx-pagination__size'), range), `the size select ${at}`).toBeLessThan(
          1,
        );
      }
      await cleanup();
    }
  });

  it('keeps the Screens view controls on the tag row, and Add screen named at 320 px', async () => {
    for (const width of PHONE_WIDTHS) {
      await openAt('/screens', width);
      const view = one('.tx-screens-tags').nextElementSibling ?? document.body;
      expect(
        offLine(view, one('.tx-screens-tags')),
        `the view controls at ${String(width)} px`,
      ).toBeLessThan(1);
      if (width === 320) {
        // Only the plus sign shows, so the search beside it keeps room for its placeholder.
        const link = page.getByTestId('screens-add');
        await expect.element(link).toHaveAccessibleName('Add screen');
        const add = link.element();
        expect(box(one('.tx-button__label', add)).width).toBeLessThanOrEqual(1);
        expect(box(add).height).toBeGreaterThanOrEqual(40);
        expect(box(add).width).toBeGreaterThanOrEqual(40);
      }
      await cleanup();
    }
  });
});
