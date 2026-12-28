import {
  LICENCE_CONTACT_LINE,
  LICENCE_NOTICES_LISTED_MAX,
  LICENCE_SUMMARY_MAX,
  ROLES,
  type LicenceNoticeSent,
  type LicenceSummary,
  type Role,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import {
  ACTIVE_LICENCE,
  CAPPED_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_LICENCE,
  TRYOUT_LICENCE,
  WithSession,
} from '../../session/session.test-support.tsx';
import { LicencePage } from './LicencePage.tsx';

// The page frame needs the whole shell (push, the account menu); the test reads the page body.
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

function renderPage(licence: LicenceSummary, role: Role = 'owner') {
  return render(
    <WithSession role={role} licence={licence}>
      <MemoryRouter initialEntries={['/licence']}>
        <LicencePage />
      </MemoryRouter>
    </WithSession>,
  );
}

type Screen = Awaited<ReturnType<typeof renderPage>>;

/** Each row's cells as text. */
function rowsOf(screen: Screen): string[][] {
  return screen
    .getByTestId('licence-table')
    .getByRole('row')
    .elements()
    .slice(1)
    .map((row) =>
      Array.from(row.querySelectorAll('td, th')).map((cell) => (cell.textContent ?? '').trim()),
    );
}

describe('the Licence page (licence spec section 7)', () => {
  it('shows every role the state, the screens in use and each licence, read-only', async () => {
    for (const role of ROLES) {
      const screen = await renderPage(ACTIVE_LICENCE, role);
      await expect
        .element(screen.getByRole('heading', { level: 1, name: 'Licence' }))
        .toBeVisible();
      await expect.element(screen.getByTestId('licence-state')).toHaveTextContent('Active');
      await expect
        .element(screen.getByTestId('licence-screens'))
        .toHaveTextContent('0 of 10 in use');
      await expect
        .element(screen.getByTestId('licence-state-line'))
        .toHaveTextContent('A licence counts now, until the end of 30 June 2036.');
      expect(rowsOf(screen)).toEqual([
        ['TNX-7K3M-9QWZ', 'Licence', 'Essential', '10', '1 July 2026', '30 June 2036', 'Current'],
      ]);
      // Nothing to change: no button, no field.
      expect(screen.getByRole('button').elements()).toEqual([]);
      expect(screen.getByRole('textbox').elements()).toEqual([]);
      await screen.unmount();
    }
  });

  it('says "licence" and "licence number", never "key"', async () => {
    const screen = await renderPage(LOCKED_LICENCE);
    await expect
      .element(screen.getByRole('columnheader', { name: 'Licence number' }))
      .toBeVisible();
    expect(screen.container.textContent).not.toMatch(/\bkey\b/i);
  });

  it('lists an ended and a void licence with their status, by Sydney days', async () => {
    const screen = await renderPage(LOCKED_LICENCE);
    await expect.element(screen.getByTestId('licence-state')).toHaveTextContent('Locked');
    await expect.element(screen.getByTestId('licence-screens')).toHaveTextContent('3 in use');
    await expect
      .element(screen.getByTestId('licence-state-line'))
      .toHaveTextContent(
        'No licence counts now: the last one ended on 30 June 2028. The organisation is read-only.',
      );
    expect(rowsOf(screen)).toEqual([
      ['TNX-7K3M-9QWZ', 'Licence', 'Professional', '120', '1 July 2027', '30 June 2028', 'Ended'],
      // A void licence never counted: it has neither a first nor a last day, as words.
      ['TNX-2B4C-6D8E', 'Licence', 'Custom', '20', 'Never counted', 'Never counted', 'Void'],
    ]);
    await expect
      .element(screen.getByTestId('licence-days-note'))
      .toHaveTextContent(
        'Days are in Sydney time. The last day counts in full, unless TINNOX ended the licence part-way through that day.',
      );
  });

  it('says to every role until which Sydney day a payment covers, also once it has ended (docs/licence-stripe-design.md section 8.2)', async () => {
    const JULY = '2028-07-31T14:00:00.000Z';
    const paid = [
      [{ ...ACTIVE_LICENCE, paidUntil: ACTIVE_LICENCE.activeUntil }, '30 June 2036'],
      [{ ...LOCKED_LICENCE, paidUntil: LOCKED_LICENCE.lockedSince }, '30 June 2028'],
      // Paid during the trial, which still counts alone.
      [{ ...TRIAL_LICENCE, activeUntil: JULY, paidUntil: JULY }, '31 July 2028'],
    ] as const;
    for (const role of ROLES) {
      for (const [licence, day] of paid) {
        const screen = await renderPage(licence, role);
        const line = screen.getByTestId('licence-paid-until');
        await expect.element(line).toBeVisible();
        expect(line.element().textContent).toBe(`Paid until ${day}`);
        // In the card of the organisation's state, under what counts now.
        expect(line.element().previousElementSibling?.getAttribute('data-testid')).toBe(
          'licence-state-line',
        );
        await screen.unmount();
      }
    }
  });

  it('says nothing of a payment when none ends the cover', async () => {
    for (const licence of [ACTIVE_LICENCE, LOCKED_LICENCE, TRYOUT_LICENCE, TRIAL_LICENCE]) {
      // An open offer alone is no payment.
      const screen = await renderPage({ ...licence, payInvoice: 'month' });
      await expect.element(screen.getByTestId('licence-state-line')).toBeVisible();
      expect(screen.container.textContent).not.toContain('Paid until');
      await screen.unmount();
    }
  });

  it('names a trial: the pill, the state line and the Kind column', async () => {
    const screen = await renderPage(TRIAL_LICENCE);
    await expect.element(screen.getByTestId('licence-state')).toHaveTextContent('Trial');
    await expect
      .element(screen.getByTestId('licence-state-line'))
      .toHaveTextContent('A trial counts now. It ends on 30 June 2028.');
    await expect.element(screen.getByRole('columnheader', { name: 'Kind' })).toBeVisible();
    expect(rowsOf(screen)).toEqual([
      ['TNX-TR1A-3D0K', 'Trial', 'Professional', '3', '31 May 2028', '30 June 2028', 'Current'],
    ]);
  });

  it('names a trial that ended: the pill and the state line', async () => {
    const screen = await renderPage(TRIAL_ENDED_LICENCE);
    await expect.element(screen.getByTestId('licence-state')).toHaveTextContent('Trial ended');
    await expect
      .element(screen.getByTestId('licence-state-line'))
      .toHaveTextContent('The trial ended on 30 June 2028. The organisation is read-only.');
    expect(rowsOf(screen)[0]?.[1]).toBe('Trial');
  });

  it('shows a try-out its empty list honestly', async () => {
    const screen = await renderPage(TRYOUT_LICENCE, 'viewer');
    await expect.element(screen.getByTestId('licence-state')).toHaveTextContent('Try-out');
    await expect.element(screen.getByTestId('licence-screens')).toHaveTextContent('0 in use');
    await expect.element(screen.getByText('No licences yet')).toBeVisible();
    await expect
      .element(
        screen.getByText(
          'The first licence shows here once TINNOX switches it on or its invoice is paid.',
          { exact: true },
        ),
      )
      .toBeVisible();
    expect(screen.getByTestId('licence-table').query()).toBeNull();
  });

  it('says when it shows the 50 newest only, and not before', async () => {
    const capped = await renderPage(CAPPED_LICENCE);
    expect(CAPPED_LICENCE.licences).toHaveLength(LICENCE_SUMMARY_MAX);
    expect(rowsOf(capped)).toHaveLength(LICENCE_SUMMARY_MAX);
    await expect
      .element(capped.getByTestId('licence-capped'))
      .toHaveTextContent('The 50 newest licences are listed. Any older ones are not shown here.');
    await capped.unmount();

    const one = await renderPage(ACTIVE_LICENCE);
    await expect.element(one.getByTestId('licence-table')).toBeVisible();
    expect(one.getByTestId('licence-capped').query()).toBeNull();
  });

  it('shows an organisation over its limit as numbers with how many are parked, and says what that means', async () => {
    const screen = await renderPage(OVER_LIMIT_LICENCE);
    await expect
      .element(screen.getByTestId('licence-screens'))
      .toHaveTextContent('37 of 20 in use (17 parked)');
    await expect
      .element(screen.getByTestId('licence-over-limit'))
      .toHaveTextContent(
        '37 screens are connected and this organisation has 20 screen licences. The 17 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. Each shows a holding screen 30 days after we e-mail that it is parked. No other screen can be paired. Disconnect screens that are no longer used to unpark the others. Or ask TINNOX for more licences.',
      );
    expect(screen.getByTestId('licence-parking-soon').query()).toBeNull();
  });

  it('announces a coming drop that would park screens, and leaves naming them to the Screens page', async () => {
    const screen = await renderPage({
      ...ACTIVE_LICENCE,
      screens: { limit: 25, inUse: 25, drop: { at: '2027-03-02T13:00:00.000Z', limit: 20 } },
    });
    await expect
      .element(screen.getByTestId('licence-parking-soon'))
      .toHaveTextContent(
        'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked; the Screens page names them. They will keep playing what they have, but nothing new can be pushed to them. Each shows a holding screen 30 days after we e-mail that it is parked. Disconnect screens that are no longer used before then to keep the others live. Or ask TINNOX to keep more licences.',
      );
    await expect
      .element(screen.getByTestId('licence-screens'))
      .toHaveTextContent('25 of 25 in use');
  });
});

/** An Owner's or an Admin's session: the contacts and the notices sent (decision 22). */
const WITH_CONTACTS: LicenceSummary = {
  ...LOCKED_LICENCE,
  contacts: [
    { email: 'licences@example.com', confirmed: true },
    { email: `a-very-long-address-${'x'.repeat(180)}@example.com`, confirmed: false },
  ],
  notices: [
    { kind: 'ended', sentAt: '2028-07-01T00:00:00.000Z', screens: 1 },
    { kind: 'parked', sentAt: '2028-03-01T00:00:00.000Z', screens: 3 },
    { kind: 'ending_14', sentAt: '2028-06-16T23:00:00.000Z', screens: 1 },
  ],
};

describe('the licence contacts and the notices sent (section 6.6; decision 22)', () => {
  it('lists each contact, whether it has confirmed, and each e-mail sent with its Sydney day', async () => {
    const screen = await renderPage(WITH_CONTACTS);
    await expect
      .element(screen.getByTestId('licence-contacts-lead'))
      .toHaveTextContent(
        'TINNOX sends licence notices to the confirmed addresses below. To change the list, ask TINNOX.',
      );
    const contacts = screen.getByTestId('licence-contacts');
    await expect.element(contacts.getByText('licences@example.com')).toBeVisible();
    expect(contacts.getByText('licences@example.com').element().getAttribute('translate')).toBe(
      'no',
    );
    await expect.element(contacts.getByText('Not confirmed yet')).toBeVisible();
    const cells = screen
      .getByTestId('licence-notices')
      .getByRole('row')
      .elements()
      .slice(1)
      .map((row) => Array.from(row.querySelectorAll('td, th')).map((c) => c.textContent?.trim()));
    // In the session's order, newest first; 23:00 UTC on 16 June is 17 June in Sydney.
    expect(cells).toEqual([
      ['Licence ended', '1 July 2028'],
      ['3 screens parked', '1 March 2028'],
      ['Licence ending', '17 June 2028'],
    ]);
    await expect
      .element(screen.getByTestId('licence-notices-note'))
      .toHaveTextContent('Days are in Sydney time.');
  });

  it('says no notice is sent while no address has confirmed', async () => {
    const screen = await renderPage({
      ...WITH_CONTACTS,
      contacts: [{ email: 'licences@example.com', confirmed: false }],
    });
    await expect
      .element(screen.getByTestId('licence-contacts-lead'))
      .toHaveTextContent(
        'TINNOX sends licence notices to the confirmed addresses below. To change the list, ask TINNOX. No address below has confirmed yet, so no notice is sent until one does.',
      );
  });

  it('says so when there is no contact or no notice yet', async () => {
    const screen = await renderPage({ ...LOCKED_LICENCE, contacts: [], notices: [] });
    await expect.element(screen.getByText('No licence contacts')).toBeVisible();
    await expect.element(screen.getByText('No notices sent yet')).toBeVisible();
    expect(screen.getByTestId('licence-notices').query()).toBeNull();
  });

  it('says when it shows the newest 50 only, and not before', async () => {
    const notice: LicenceNoticeSent = {
      kind: 'renewed',
      sentAt: '2028-07-01T00:00:00.000Z',
      screens: 1,
    };
    const full = Array.from({ length: LICENCE_NOTICES_LISTED_MAX }, (_, i) => ({
      ...notice,
      sentAt: new Date(Date.parse(notice.sentAt) - i * 60_000).toISOString(),
    }));
    const screen = await renderPage({ ...LOCKED_LICENCE, contacts: [], notices: full });
    await expect
      .element(screen.getByTestId('licence-notices-note'))
      .toHaveTextContent(
        'Days are in Sydney time. The 50 newest notices are listed. Any older ones are in the activity log.',
      );
    await screen.unmount();
    const short = await renderPage({ ...LOCKED_LICENCE, contacts: [], notices: full.slice(1) });
    await expect
      .element(short.getByTestId('licence-notices-note'))
      .toMatchTextContent(/^Days are in Sydney time\.$/);
  });

  it("gives Owners and Admins TINNOX's contact line under the state line, and nobody else (decision 23, point 1)", async () => {
    for (const role of ['owner', 'admin'] as const) {
      const screen = await renderPage(WITH_CONTACTS, role);
      const line = screen.getByTestId('licence-contact-line');
      await expect.element(line).toHaveTextContent(`Contact TINNOX: ${LICENCE_CONTACT_LINE}`);
      expect(line.getByText(LICENCE_CONTACT_LINE).element().getAttribute('translate')).toBe('no');
      expect(
        screen
          .getByTestId('licence-state-line')
          .element()
          .nextElementSibling?.getAttribute('data-testid'),
      ).toBe('licence-contact-line');
      await screen.unmount();
    }
    // The session gives Editors and Viewers no contacts, and so no contact line.
    for (const role of ['editor', 'viewer'] as const) {
      const screen = await renderPage(LOCKED_LICENCE, role);
      await expect.element(screen.getByTestId('licence-state-line')).toBeVisible();
      expect(screen.getByTestId('licence-contact-line').query()).toBeNull();
      expect(screen.getByText('Contact TINNOX', { exact: false }).query()).toBeNull();
      await screen.unmount();
    }
  });

  it('shows neither card when the session carries neither, as for an Editor or a Viewer', async () => {
    const screen = await renderPage(LOCKED_LICENCE, 'editor');
    await expect.element(screen.getByTestId('licence-table')).toBeVisible();
    expect(screen.getByText('Licence contacts').query()).toBeNull();
    expect(screen.getByText('Notices sent').query()).toBeNull();
  });
});
