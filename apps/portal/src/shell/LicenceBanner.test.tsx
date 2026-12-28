import { ROLES, type LicenceSummary, type Role } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import {
  ACTIVE_LICENCE,
  BOOKED_TRYOUT_LICENCE,
  COMING_LICENCE,
  ENDING_SOON_LICENCE,
  ENDING_SOON_NOW,
  HELD_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_HELD_LICENCE,
  TRIAL_LICENCE,
  TRIAL_WARNED_LICENCE,
  TRYOUT_LICENCE,
  WARNED_LICENCE,
  withUpcoming,
  WithSession,
} from '../session/session.test-support.tsx';
import { LicenceBanner } from './LicenceBanner.tsx';

function renderBanner(role: Role, licence: LicenceSummary, at = '/dashboard') {
  return render(
    <WithSession role={role} licence={licence}>
      <MemoryRouter initialEntries={[at]}>
        <LicenceBanner />
      </MemoryRouter>
    </WithSession>,
  );
}

const TRYOUT_FACT = 'This is a try-out. You can look around; nothing can be changed yet.';
const LOCKED_FACT =
  'Your licence ended on 30 June 2028. Screens keep playing for now. Nothing can be changed until it is renewed.';
const ENDING_FACT =
  'Your licence ends on 30 June 2028. After that, nothing can be changed until it is renewed, and screens keep playing for at least 30 days after we e-mail that it has ended.';
const TRIAL_FACT =
  'This is a trial. It ends on 30 June 2028. After that, screens keep playing for now, but nothing can be changed until a licence starts.';
const TRIAL_ENDED_FACT =
  'Your trial ended on 30 June 2028. Screens keep playing for now. Nothing can be changed until a licence starts.';
const WHO = 'An Owner or an Admin of this organisation can ask TINNOX';
const WARNED_FACT =
  'Your licence ended on 30 June 2028. Screens keep playing until 31 July 2028; from 1 August 2028 they show a holding screen. Nothing can be changed until it is renewed.';
const HELD_FACT =
  'Your licence ended on 30 June 2028. Your screens show a holding screen until it is renewed. Nothing can be changed until then.';
const TRIAL_WARNED_FACT =
  'Your trial ended on 30 June 2028. Screens keep playing until 31 July 2028; from 1 August 2028 they show a holding screen. Nothing can be changed until a licence starts.';
const TRIAL_HELD_FACT =
  'Your trial ended on 30 June 2028. Your screens show a holding screen until a licence starts. Nothing can be changed until then.';
const BACK = 'Renewing brings back every screen the licence covers within minutes.';
const TRIAL_BACK = 'When a licence starts, every screen it covers comes back within minutes.';
const PARKED_FACT =
  '17 screens are parked: 37 are connected and this organisation has 20 screen licences. They keep playing what they have but get nothing new, and each shows a holding screen 30 days after we e-mail that it is parked.';
const COMING_FACT =
  'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked from that day. The Screens page shows which.';
const MORE = 'Ask TINNOX for more licences, or disconnect screens you no longer need.';

/** What each role reads, by state (licence spec 7). */
const READS: readonly {
  readonly state: string;
  readonly licence: LicenceSummary;
  readonly title: string;
  readonly text: { readonly [R in Role]: string };
}[] = [
  {
    state: 'try-out',
    licence: TRYOUT_LICENCE,
    title: 'Try-out',
    text: {
      owner: `${TRYOUT_FACT} Ask TINNOX to switch it on.`,
      admin: `${TRYOUT_FACT} Ask TINNOX to switch it on.`,
      editor: `${TRYOUT_FACT} ${WHO} to switch it on.`,
      viewer: TRYOUT_FACT,
    },
  },
  {
    state: 'locked',
    licence: LOCKED_LICENCE,
    title: 'Licence ended',
    text: {
      owner: `${LOCKED_FACT} Ask TINNOX to renew it.`,
      admin: `${LOCKED_FACT} Ask TINNOX to renew it.`,
      editor: `${LOCKED_FACT} ${WHO} to renew it.`,
      viewer: LOCKED_FACT,
    },
  },
  {
    state: 'ending soon',
    licence: ENDING_SOON_LICENCE,
    title: 'Licence ending soon',
    text: {
      owner: `${ENDING_FACT} Ask TINNOX to renew it before then.`,
      admin: `${ENDING_FACT} Ask TINNOX to renew it before then.`,
      editor: `${ENDING_FACT} ${WHO} to renew it.`,
      viewer: ENDING_FACT,
    },
  },
  {
    // Staff granted the first licence with a later first day: nobody needs to ask for it.
    state: 'try-out, with a licence on file',
    licence: BOOKED_TRYOUT_LICENCE,
    title: 'Try-out',
    text: {
      owner: `${TRYOUT_FACT} A licence starts on 15 July 2028.`,
      admin: `${TRYOUT_FACT} A licence starts on 15 July 2028.`,
      editor: `${TRYOUT_FACT} A licence starts on 15 July 2028.`,
      viewer: `${TRYOUT_FACT} A licence starts on 15 July 2028.`,
    },
  },
  {
    state: 'locked, with its renewal on file',
    licence: withUpcoming(LOCKED_LICENCE),
    title: 'Licence ended',
    text: {
      owner: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
      admin: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
      editor: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
      viewer: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
    },
  },
  {
    state: 'ending soon, with a renewal after a gap',
    licence: withUpcoming(ENDING_SOON_LICENCE),
    title: 'Licence ending soon',
    text: {
      owner: `${ENDING_FACT} The next licence starts on 15 July 2028.`,
      admin: `${ENDING_FACT} The next licence starts on 15 July 2028.`,
      editor: `${ENDING_FACT} The next licence starts on 15 July 2028.`,
      viewer: `${ENDING_FACT} The next licence starts on 15 July 2028.`,
    },
  },
  {
    state: 'trial',
    licence: TRIAL_LICENCE,
    title: 'Trial',
    text: {
      owner: `${TRIAL_FACT} Ask TINNOX for a licence to keep going.`,
      admin: `${TRIAL_FACT} Ask TINNOX for a licence to keep going.`,
      editor: `${TRIAL_FACT} ${WHO} for a licence.`,
      viewer: TRIAL_FACT,
    },
  },
  {
    state: 'trial ended',
    licence: TRIAL_ENDED_LICENCE,
    title: 'Trial ended',
    text: {
      owner: `${TRIAL_ENDED_FACT} Ask TINNOX for a licence.`,
      admin: `${TRIAL_ENDED_FACT} Ask TINNOX for a licence.`,
      editor: `${TRIAL_ENDED_FACT} ${WHO} for a licence.`,
      viewer: TRIAL_ENDED_FACT,
    },
  },
  {
    state: 'trial, with a licence on file',
    licence: withUpcoming(TRIAL_LICENCE),
    title: 'Trial',
    text: {
      owner: `${TRIAL_FACT} A licence starts on 15 July 2028.`,
      admin: `${TRIAL_FACT} A licence starts on 15 July 2028.`,
      editor: `${TRIAL_FACT} A licence starts on 15 July 2028.`,
      viewer: `${TRIAL_FACT} A licence starts on 15 July 2028.`,
    },
  },
  {
    state: 'trial ended, with a licence on file',
    licence: withUpcoming(TRIAL_ENDED_LICENCE),
    title: 'Trial ended',
    text: {
      owner: `${TRIAL_ENDED_FACT} The next licence starts on 15 July 2028.`,
      admin: `${TRIAL_ENDED_FACT} The next licence starts on 15 July 2028.`,
      editor: `${TRIAL_ENDED_FACT} The next licence starts on 15 July 2028.`,
      viewer: `${TRIAL_ENDED_FACT} The next licence starts on 15 July 2028.`,
    },
  },
  // The e-mail phase's rows (docs/licence-email-phase-design.md section 15; decision 22).
  {
    state: 'warned of the hold',
    licence: WARNED_LICENCE,
    title: 'Licence ended',
    text: {
      owner: `${WARNED_FACT} Ask TINNOX to renew it. ${BACK}`,
      admin: `${WARNED_FACT} Ask TINNOX to renew it. ${BACK}`,
      editor: `${WARNED_FACT} ${WHO} to renew it.`,
      viewer: WARNED_FACT,
    },
  },
  {
    state: 'held',
    licence: HELD_LICENCE,
    title: 'Screens on hold',
    text: {
      owner: `${HELD_FACT} Ask TINNOX to renew it. ${BACK}`,
      admin: `${HELD_FACT} Ask TINNOX to renew it. ${BACK}`,
      editor: `${HELD_FACT} ${WHO} to renew it.`,
      viewer: HELD_FACT,
    },
  },
  {
    state: 'trial ended, warned of the hold',
    licence: TRIAL_WARNED_LICENCE,
    title: 'Trial ended',
    text: {
      owner: `${TRIAL_WARNED_FACT} Ask TINNOX for a licence. ${TRIAL_BACK}`,
      admin: `${TRIAL_WARNED_FACT} Ask TINNOX for a licence. ${TRIAL_BACK}`,
      editor: `${TRIAL_WARNED_FACT} ${WHO} for a licence.`,
      viewer: TRIAL_WARNED_FACT,
    },
  },
  {
    state: 'trial ended, held',
    licence: TRIAL_HELD_LICENCE,
    title: 'Screens on hold',
    text: {
      owner: `${TRIAL_HELD_FACT} Ask TINNOX for a licence. ${TRIAL_BACK}`,
      admin: `${TRIAL_HELD_FACT} Ask TINNOX for a licence. ${TRIAL_BACK}`,
      editor: `${TRIAL_HELD_FACT} ${WHO} for a licence.`,
      viewer: TRIAL_HELD_FACT,
    },
  },
  {
    state: 'held, with its renewal on file',
    licence: withUpcoming(HELD_LICENCE, '2028-08-14T14:00:00.000Z'),
    title: 'Screens on hold',
    text: {
      owner: `${HELD_FACT} The next licence starts on 15 August 2028.`,
      admin: `${HELD_FACT} The next licence starts on 15 August 2028.`,
      editor: `${HELD_FACT} The next licence starts on 15 August 2028.`,
      viewer: `${HELD_FACT} The next licence starts on 15 August 2028.`,
    },
  },
  {
    // A licence on file that starts before the hold day: no screen is held, so no hold day.
    state: 'warned, with a renewal before the hold day',
    licence: withUpcoming(WARNED_LICENCE),
    title: 'Licence ended',
    text: {
      owner: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
      admin: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
      editor: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
      viewer: `${LOCKED_FACT} The next licence starts on 15 July 2028.`,
    },
  },
  {
    state: 'screens parked',
    licence: OVER_LIMIT_LICENCE,
    title: 'Screens parked',
    text: {
      owner: `${PARKED_FACT} ${MORE}`,
      admin: `${PARKED_FACT} ${MORE}`,
      editor: `${PARKED_FACT} ${WHO} for more licences.`,
      viewer: PARKED_FACT,
    },
  },
  {
    state: 'fewer screens coming',
    licence: COMING_LICENCE,
    title: 'Fewer screen licences soon',
    text: {
      owner: `${COMING_FACT} ${MORE}`,
      admin: `${COMING_FACT} ${MORE}`,
      editor: `${COMING_FACT} ${WHO} for more licences.`,
      viewer: COMING_FACT,
    },
  },
];

const PAY =
  'Pay the invoice from TINNOX. Stripe sends it. If you have not received it, or have already paid it, ask TINNOX.';

/**
 * A customer whose next invoice renews the licence (docs/licence-stripe-design.md section 8.2): an
 * Owner and an Admin read the step `pays` in the place of the one that asks TINNOX. An Editor (who
 * can ask, `who`) and a Viewer read what they do without an invoice.
 */
const PAYS: readonly {
  readonly state: string;
  readonly licence: LicenceSummary;
  readonly title: string;
  readonly fact: string;
  readonly pays: string;
  readonly who: string;
}[] = [
  {
    state: 'try-out',
    licence: { ...TRYOUT_LICENCE, payInvoice: 'month' },
    title: 'Try-out',
    fact: TRYOUT_FACT,
    pays: PAY,
    who: 'to switch it on.',
  },
  {
    state: 'trial',
    licence: { ...TRIAL_LICENCE, payInvoice: 'month' },
    title: 'Trial',
    fact: TRIAL_FACT,
    pays: 'To keep going, pay the invoice from TINNOX. Stripe sends it. If you have not received it, ask TINNOX.',
    who: 'for a licence.',
  },
  {
    state: 'trial ended',
    licence: { ...TRIAL_ENDED_LICENCE, payInvoice: 'month' },
    title: 'Trial ended',
    fact: TRIAL_ENDED_FACT,
    pays: PAY,
    who: 'for a licence.',
  },
  {
    state: 'trial ended, warned of the hold',
    licence: { ...TRIAL_WARNED_LICENCE, payInvoice: 'month' },
    title: 'Trial ended',
    fact: TRIAL_WARNED_FACT,
    pays: `${PAY} ${TRIAL_BACK}`,
    who: 'for a licence.',
  },
  {
    state: 'trial ended, held',
    licence: { ...TRIAL_HELD_LICENCE, payInvoice: 'month' },
    title: 'Screens on hold',
    fact: TRIAL_HELD_FACT,
    pays: `${PAY} ${TRIAL_BACK}`,
    who: 'for a licence.',
  },
  {
    state: 'ending soon, a monthly offer',
    licence: { ...ENDING_SOON_LICENCE, payInvoice: 'month' },
    title: 'Licence ending soon',
    fact: ENDING_FACT,
    pays: 'To renew, pay the invoice for the next month. Stripe sends it for TINNOX. If you have not received it, ask TINNOX.',
    who: 'to renew it.',
  },
  {
    state: 'ending soon, a yearly offer',
    licence: { ...ENDING_SOON_LICENCE, payInvoice: 'year' },
    title: 'Licence ending soon',
    fact: ENDING_FACT,
    pays: 'To renew, pay the invoice for the next year. Stripe sends it for TINNOX. If you have not received it, ask TINNOX.',
    who: 'to renew it.',
  },
  {
    state: 'locked',
    licence: { ...LOCKED_LICENCE, payInvoice: 'year' },
    title: 'Licence ended',
    fact: LOCKED_FACT,
    pays: PAY,
    who: 'to renew it.',
  },
  {
    state: 'warned of the hold',
    licence: { ...WARNED_LICENCE, payInvoice: 'year' },
    title: 'Licence ended',
    fact: WARNED_FACT,
    pays: `${PAY} ${BACK}`,
    who: 'to renew it.',
  },
  {
    state: 'held',
    licence: { ...HELD_LICENCE, payInvoice: 'year' },
    title: 'Screens on hold',
    fact: HELD_FACT,
    pays: `${PAY} ${BACK}`,
    who: 'to renew it.',
  },
];

const EVERY_READING: typeof READS = [
  ...READS,
  ...PAYS.map(({ state, licence, title, fact, pays, who }) => ({
    state: `${state}, with an invoice to pay`,
    licence,
    title,
    text: {
      owner: `${fact} ${pays}`,
      admin: `${fact} ${pays}`,
      editor: `${fact} ${WHO} ${who}`,
      viewer: fact,
    },
  })),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ENDING_SOON_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the licence banner (licence spec section 7)', () => {
  for (const { state, licence, title, text } of EVERY_READING) {
    for (const role of ROLES) {
      it(`${state}, as ${role}: the exact sentences, and a link to the Licence page`, async () => {
        const screen = await renderBanner(role, licence);
        await expect.element(screen.getByText(title, { exact: true })).toBeVisible();
        expect(screen.getByTestId('licence-banner-text').element().textContent).toBe(text[role]);
        await expect
          .element(screen.getByRole('link', { name: 'View licence' }))
          .toHaveAttribute('href', '/licence');
      });
    }
  }

  it('is not shown while the licence is active and not ending soon', async () => {
    vi.setSystemTime(Date.parse('2026-12-17T00:00:00.000Z'));
    const screen = await renderBanner('owner', ACTIVE_LICENCE);
    expect(screen.container.querySelector('[data-testid="licence-banner"]')).toBeNull();
  });

  it('leaves screens parked and fewer screens coming to the Screens and Licence pages’ own notices', async () => {
    for (const licence of [OVER_LIMIT_LICENCE, COMING_LICENCE]) {
      for (const at of ['/screens', '/licence', '/screens/']) {
        const screen = await renderBanner('owner', licence, at);
        expect(screen.container.querySelector('[data-testid="licence-banner"]')).toBeNull();
        await screen.unmount();
      }
      // A screen's own page has no such notice: the banner says it there.
      const detail = await renderBanner('owner', licence, '/screens/abc');
      await expect.element(detail.getByTestId('licence-banner')).toBeVisible();
      await detail.unmount();
    }
  });

  it('starts at 00:00 Sydney 60 days before a yearly licence ends, and not a moment sooner', async () => {
    // Last day 30 June 2028: from 2 May 2028 in Sydney, the day of the first e-mail.
    const from = Date.parse('2028-05-01T14:00:00.000Z');
    vi.setSystemTime(from - 1000);
    const early = await renderBanner('owner', ENDING_SOON_LICENCE);
    expect(early.container.querySelector('[data-testid="licence-banner"]')).toBeNull();
    await early.unmount();
    vi.setSystemTime(from);
    const due = await renderBanner('owner', ENDING_SOON_LICENCE);
    await expect.element(due.getByTestId('licence-banner')).toBeVisible();
  });

  it('offers no link on the Licence page itself', async () => {
    const screen = await renderBanner('viewer', TRYOUT_LICENCE, '/licence');
    await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
    expect(screen.getByRole('link').query()).toBeNull();
  });
});
