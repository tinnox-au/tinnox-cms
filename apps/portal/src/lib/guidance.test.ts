import { instructionsIn } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { contrastGuidance } from './apps.ts';
import * as tables from './guidance.ts';
import {
  guidanceLine,
  guidanceText,
  mediaNameHint,
  type Guided,
  type GuidedByLicence,
} from './guidance.ts';
import { MEDIA_ERROR_GUIDANCE } from './mediaDetailFacts.ts';
import { screensKeepNote } from './wayfindingApps.ts';

/** Every entry the module exports, by the name it is exported under (a table of entries too). */
function entries(): { readonly name: string; readonly guided: Guided | GuidedByLicence }[] {
  const found: { name: string; guided: Guided | GuidedByLicence }[] = [];
  const isGuided = (value: unknown): value is Guided | GuidedByLicence =>
    typeof value === 'object' &&
    value !== null &&
    'fact' in value &&
    typeof value.fact === 'string';
  for (const [name, value] of Object.entries(tables)) {
    if (typeof value === 'function') continue;
    if (isGuided(value)) found.push({ name, guided: value });
    else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        if (isGuided(inner)) found.push({ name: `${name}.${key}`, guided: inner });
      }
    }
  }
  return found;
}

describe('guidanceText (SCR-18 to SCR-20)', () => {
  const both: Guided = { fact: 'It is so.', action: 'Do this.', otherwise: 'An editor does this.' };

  it('gives the fact and the action to a role that can act', () => {
    expect(guidanceText(both, true)).toBe('It is so. Do this.');
  });

  it('gives the fact and who acts, never the action, to a role that cannot', () => {
    expect(guidanceText(both, false)).toBe('It is so. An editor does this.');
    expect(guidanceText({ fact: 'It is so.', action: 'Do this.' }, false)).toBe('It is so.');
  });

  it('has nothing to say when there is no fact and nothing for that reader', () => {
    expect(guidanceText({ fact: '', action: 'Do this.' }, false)).toBeNull();
    expect(guidanceText({ fact: '', action: 'Do this.' }, true)).toBe('Do this.');
    expect(guidanceLine({ fact: '', action: 'Do this.' }, false)).toBe('');
  });

  it('adds the file name to the media name hint for the role that can leave the name empty', () => {
    expect(guidanceText(mediaNameHint('menu.png'), true)).toBe(
      'Shown in the library and in playlists. Leave it empty to use the file name, “menu.png”.',
    );
    expect(guidanceText(mediaNameHint('menu.png'), false)).toBe(
      'Shown in the library and in playlists.',
    );
  });
});

describe('guidanceText while the organisation is read-only', () => {
  const limited = {
    fact: 'It is so.',
    action: 'Do this.',
    otherwise: 'An editor does this.',
    whileReadOnly: 'Nobody can do this now.',
  };

  it('says that instead of the action and of who acts, whatever the role could do', () => {
    expect(guidanceText(limited, true, true)).toBe('It is so. Nobody can do this now.');
    expect(guidanceText(limited, false, true)).toBe('It is so. Nobody can do this now.');
  });

  it('changes nothing in an active organisation', () => {
    expect(guidanceText(limited, true, false)).toBe('It is so. Do this.');
    expect(guidanceText(limited, false, false)).toBe('It is so. An editor does this.');
  });

  it('leaves the line out, or gives the fact alone, where there is nothing to say', () => {
    expect(guidanceText({ ...limited, fact: '', whileReadOnly: '' }, false, true)).toBeNull();
    expect(guidanceText({ ...limited, whileReadOnly: '' }, true, true)).toBe('It is so.');
  });

  it('keeps an entry without such words as it is', () => {
    const plain: Guided = { fact: 'It is so.', otherwise: 'An installer does this.' };
    expect(guidanceText(plain, false, true)).toBe('It is so. An installer does this.');
  });
});

describe('every table entry is safe to show a Viewer (SCR-18 to SCR-20, step 44a)', () => {
  // Not held (TST-7 of the group E review): the tables of lib/guidance.ts are found by `entries()`
  // with no list; a Guided value kept in another file is covered only when it is added to `all` here.
  // Residual RES-78 in docs/security/controls.json.
  const all = [
    ...entries(),
    ...Object.entries(MEDIA_ERROR_GUIDANCE).map(([name, guided]) => ({
      name: `MEDIA_ERROR_GUIDANCE.${name}`,
      guided,
    })),
    { name: 'mediaNameHint', guided: mediaNameHint('menu.png') },
    // Beside the closures of a map, before and during a hold.
    { name: 'closureScreensNote', guided: tables.closureScreensNote(false) },
    { name: 'closureScreensNote, held', guided: tables.closureScreensNote(true) },
    // Said to every role where a map's screens are spoken of (lib/wayfindingApps.ts).
    { name: 'screensKeepNote', guided: { fact: screensKeepNote(false) } },
    { name: 'screensKeepNote, held', guided: { fact: screensKeepNote(true) } },
    // The licence banner's words (shell/LicenceBanner.tsx reads `line` by content.write and
    // `ask` by member.manage; a Viewer gets the line alone), with and without a licence on file.
    ...(
      [
        ['tryout', tables.licenceBannerWords.tryout(null, null)],
        ['tryout, booked', tables.licenceBannerWords.tryout('15 July 2028', null)],
        ['locked', tables.licenceBannerWords.locked('30 June 2028', null, null)],
        ['locked, no day', tables.licenceBannerWords.locked(null, null, null)],
        ['locked, booked', tables.licenceBannerWords.locked('30 June 2028', '15 July 2028', null)],
        ['ending', tables.licenceBannerWords.ending('30 June 2028', null, null)],
        ['ending, booked', tables.licenceBannerWords.ending('30 June 2028', '15 July 2028', null)],
        // The e-mail phase's rows (docs/licence-email-phase-design.md section 15; decision 22).
        [
          'warned',
          tables.licenceBannerWords.warned(
            false,
            '30 June 2028',
            '31 July 2028',
            '1 August 2028',
            null,
            null,
          ),
        ],
        [
          'warned, trial',
          tables.licenceBannerWords.warned(
            true,
            '30 June 2028',
            '31 July 2028',
            '1 August 2028',
            null,
            null,
          ),
        ],
        [
          'warned, booked',
          tables.licenceBannerWords.warned(
            false,
            '30 June 2028',
            '31 July 2028',
            '1 August 2028',
            '15 August 2028',
            null,
          ),
        ],
        ['held', tables.licenceBannerWords.held(false, '30 June 2028', null, null)],
        ['held, trial', tables.licenceBannerWords.held(true, '30 June 2028', null, null)],
        [
          'held, booked',
          tables.licenceBannerWords.held(false, '30 June 2028', '15 August 2028', null),
        ],
        // With an invoice to pay in the place of whom to ask (docs/licence-stripe-design.md 8.2).
        ['tryout, pays', tables.licenceBannerWords.tryout(null, 'month')],
        ['locked, pays', tables.licenceBannerWords.locked('30 June 2028', null, 'month')],
        ['trial, pays', tables.licenceBannerWords.trial('30 June 2028', null, 'month')],
        ['trial ended, pays', tables.licenceBannerWords.trialEnded('30 June 2028', null, 'month')],
        ['ending, pays', tables.licenceBannerWords.ending('30 June 2028', null, 'year')],
        ['held, pays', tables.licenceBannerWords.held(false, '30 June 2028', null, 'month')],
        ['held, trial, pays', tables.licenceBannerWords.held(true, '30 June 2028', null, 'month')],
        ['parked', tables.licenceBannerWords.parked('17', false, '37', '20 screen licences')],
        ['parked, one', tables.licenceBannerWords.parked('1', true, '2', '1 screen licence')],
        [
          'coming',
          tables.licenceBannerWords.coming(
            '3 March 2027',
            '20 screen licences',
            '25',
            'the 5 screens added last',
          ),
        ],
      ] as const
    ).flatMap(([name, words]) => [
      { name: `licenceBannerWords.${name}.line`, guided: words.line },
      ...(words.ask === null
        ? []
        : [{ name: `licenceBannerWords.${name}.ask`, guided: words.ask }]),
    ]),
    // The parked screens' notices (features/displays/list/ScreenLicencesLine.tsx and the Licence
    // page read `line` by screen.pair and `ask` by member.manage; a Viewer gets the fact alone;
    // docs/licence-parked-screens-design.md sections 3.9 and 3.10), one screen and several.
    ...(
      [
        [
          'over, one',
          tables.parkingWords.over(
            '2',
            '1 screen licence',
            'The screen added last is parked',
            true,
            '',
          ),
        ],
        ['over, one held', tables.parkingWords.overOneHeld('2', '1 screen licence')],
        [
          'over',
          tables.parkingWords.over(
            '37',
            '20 screen licences',
            'The 17 screens added last are parked',
            false,
            ' 2 of them show a holding screen.',
          ),
        ],
        [
          'coming, one',
          tables.parkingWords.coming(
            '3 March 2027',
            '20 screen licences',
            '21',
            'the screen added last',
            true,
            ': Bar from 3 March 2027',
          ),
        ],
        [
          'coming',
          tables.parkingWords.coming(
            '3 March 2027',
            '20 screen licences',
            '25',
            'the 5 screens added last',
            false,
            '; the Screens page names them',
          ),
        ],
      ] as const
    ).flatMap(([name, words]) => [
      { name: `parkingWords.${name}.line`, guided: words.line },
      { name: `parkingWords.${name}.ask`, guided: words.ask },
    ]),
    // A colour pair that does not contrast.
    { name: 'contrastGuidance', guided: contrastGuidance('#777777', '#ffffff') ?? { fact: '' } },
  ];

  it('finds the tables, so a new entry is covered without being listed here', () => {
    expect(all.length).toBeGreaterThan(40);
    expect(all.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['SCREENS_EMPTY', 'TAGS_EMPTY.media', 'PUSH_CARD.changes']),
    );
  });

  it.each(all)(
    '$name: tells the role that cannot act no instruction, and says something to the one that can',
    ({ guided }) => {
      const viewer = guidanceText(guided, false, false);
      const editor = guidanceText(guided, true, false);
      expect(editor).not.toBeNull();
      // The Viewer walk's own rule (packages/domain/src/viewer-wording.ts).
      expect(instructionsIn(viewer === null ? [] : [viewer])).toEqual([]);
      if (guided.action !== undefined && viewer !== null) {
        expect(viewer).not.toContain(guided.action);
      }
      // A fact is one that every reader gets whole.
      if (guided.fact !== '') {
        expect(viewer).toContain(guided.fact);
        expect(editor).toContain(guided.fact);
      }
    },
  );

  it('gives every role the same words while the organisation is read-only, and no instruction', () => {
    const limited = all.filter(({ guided }) => guided.whileReadOnly !== undefined);
    expect(limited.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['SCREENS_EMPTY', 'MEDIA_KIND_EMPTY.video', 'PUSH_CARD.changes']),
    );
    for (const { name, guided } of limited) {
      const text = guidanceText(guided, false, true);
      expect(guidanceText(guided, true, true), name).toBe(text);
      expect(instructionsIn(text === null ? [] : [text]), name).toEqual([]);
      expect(text ?? '', name).not.toMatch(/\beditor\b/i);
    }
  });

  it('says who else makes a change only with other words for a read-only organisation', () => {
    const needNone = [
      // The licence's own notices: who asks TINNOX, which is true in every state.
      /^(licenceBannerWords|parkingWords)\./,
      // True while read-only too: an address can still be removed, a link revoked, and part of a
      // map closed.
      /^(SCREEN_ALERT_ADDRESSES|LINK_ADDRESS_KEY|MAP_NO_CLOSURES)$/,
      // Not shown while read-only: the setup steps are left out.
      /^SETUP_PUSH_STEP$/,
      // Decided, and still to come: the Wayfinding pages.
      /^(WAYFINDING_MAPS_EMPTY|WAYFINDING_APPS_EMPTY)$/,
      /^(MAP_NO_VERSIONS|MAP_DRAFT_WAITING|MAP_NO_LINKS|MAP_PUBLIC_TITLE_HINT)$/,
    ];
    const without = all
      .filter(({ guided }) => /\b(editor|admin|owner)s?\b/i.test(guided.otherwise ?? ''))
      .filter(({ guided }) => guided.whileReadOnly === undefined)
      .map((entry) => entry.name);
    expect(without.filter((name) => !needNone.some((known) => known.test(name)))).toEqual([]);
  });

  it('keeps an instruction out of every fact: a Viewer reads it', () => {
    for (const { name, guided } of all) {
      expect(instructionsIn([guided.fact]), name).toEqual([]);
      if (guided.otherwise !== undefined) {
        expect(instructionsIn([guided.otherwise]), name).toEqual([]);
      }
    }
  });
});

describe('the empty list of maps (decision W4: an Editor creates, an Admin or Owner publishes)', () => {
  it('tells whoever may create a map to publish nothing, and says who does', () => {
    const { action } = tables.WAYFINDING_MAPS_EMPTY;
    expect(instructionsIn([action ?? '']).map(({ sentence }) => sentence)).toEqual([
      'Create a map and import its file.',
    ]);
    expect(action).toBe(
      'Create a map and import its file. Once an Admin or Owner has published it, make a link whose code visitors scan.',
    );
  });
});
