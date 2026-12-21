import { ROLES, type LicenceSummary, type Role } from '@tinnox/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import {
  ACTIVE_LICENCE,
  BOOKED_TRYOUT_LICENCE,
  ENDING_SOON_LICENCE,
  ENDING_SOON_NOW,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_LICENCE,
  TRYOUT_LICENCE,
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
  'Your licence ended on 30 June 2028. Screens keep playing. Nothing can be changed until it is renewed.';
const ENDING_FACT =
  'Your licence ends on 30 June 2028. After that, screens keep playing, but nothing can be changed until it is renewed.';
const TRIAL_FACT =
  'This is a trial. It ends on 30 June 2028. After that, screens keep playing for now, but nothing can be changed until a licence starts.';
const TRIAL_ENDED_FACT =
  'Your trial ended on 30 June 2028. Screens keep playing. Nothing can be changed until a licence starts.';
const WHO = 'An Owner or an Admin of this organisation can ask TINNOX';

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
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ENDING_SOON_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the licence banner (licence spec section 7)', () => {
  for (const { state, licence, title, text } of READS) {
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

  it('is not shown while the licence is active and not ending soon, over the limit too', async () => {
    for (const licence of [ACTIVE_LICENCE, OVER_LIMIT_LICENCE]) {
      vi.setSystemTime(Date.parse('2026-12-17T00:00:00.000Z'));
      const screen = await renderBanner('owner', licence);
      expect(screen.container.querySelector('[data-testid="licence-banner"]')).toBeNull();
      await screen.unmount();
    }
  });

  it('starts 60 days before the licence ends, and not a moment sooner', async () => {
    const until = Date.parse(ENDING_SOON_LICENCE.activeUntil ?? '');
    vi.setSystemTime(until - 60 * 24 * 60 * 60 * 1000 - 1000);
    const early = await renderBanner('owner', ENDING_SOON_LICENCE);
    expect(early.container.querySelector('[data-testid="licence-banner"]')).toBeNull();
    await early.unmount();
    vi.setSystemTime(until - 60 * 24 * 60 * 60 * 1000);
    const due = await renderBanner('owner', ENDING_SOON_LICENCE);
    await expect.element(due.getByTestId('licence-banner')).toBeVisible();
  });

  it('offers no link on the Licence page itself', async () => {
    const screen = await renderBanner('viewer', TRYOUT_LICENCE, '/licence');
    await expect.element(screen.getByTestId('licence-banner')).toBeVisible();
    expect(screen.getByRole('link').query()).toBeNull();
  });
});
