import type * as Contracts from '@tinnox/contracts';
import {
  deriveWayfindingPublicMap,
  wayfindingPublishReview,
  wayfindingReviewRefs,
  type WayfindingEmergencyNotice,
} from '@tinnox/domain';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { hallWithPool, wayfindingClosure } from '../features/wayfinding/wayfinding.test-support.ts';
import { checkStoredDocument, passedCheck } from './wayfinding.ts';
import { closedOffWords, emergencyWords, publishAsks } from './wayfindingConfirms.ts';

// The real limit is as many as the largest map has features.
vi.mock('@tinnox/contracts', async (original) => ({
  ...(await original<typeof Contracts>()),
  WAYFINDING_PUBLISH_MAX_CONFIRMS: 6,
}));

const ZONE = 'Australia/Sydney';
const NOTICE: WayfindingEmergencyNotice = {
  ref: 'pool',
  name: 'Pool',
  level: 'G',
  kind: 'aed',
  changes: [],
  unsure: null,
  noWay: null,
  noSteps: null,
  lastOfKind: false,
  without: null,
  closed: [],
};
const words = (more: Partial<WayfindingEmergencyNotice>) =>
  emergencyWords({ ...NOTICE, ...more }, 'aed', 'room');

describe('what is said of an emergency place', () => {
  it('says first that no other of its kind can be reached without steps', () => {
    const cause = [
      'A walk that was drawn again is not free of steps until someone marks it.',
      'If the way is shut only for a time, close it. Do not change the map.',
    ];
    expect(words({ noSteps: 'lost', lastOfKind: true, changes: ['way'] })).toEqual([
      'No defibrillator on this map can be reached without steps any more.',
      'People who cannot use steps can no longer get there.',
      ...cause,
      'A way to it changes.',
    ]);
    expect(words({ noSteps: 'never', kind: 'assembly_point', lastOfKind: true })).toEqual([
      'No assembly point on this map can be reached without steps.',
      'People who cannot use steps cannot get there.',
      ...cause,
    ]);
  });

  it('says every change, and what could not be checked', () => {
    expect(words({ changes: ['use', 'moved', 'level'], noWay: 'before' })).toEqual([
      'Visitors see it as Defibrillator now, and will see it as Room.',
      'It moves.',
      'It changes to another level.',
      'Nobody can walk to it, as on the map visitors see now.',
    ]);
    expect(words({ changes: ['new'] })).toEqual(['Visitors do not see it now.']);
    expect(words({ changes: ['gone'] })).toEqual(['Visitors will not see it any more.']);
    expect(words({ unsure: 'too_large' })).toEqual([
      'We could not check whether its way changed: the map is too large.',
    ]);
    expect(words({ unsure: 'entrances' })[0]).toMatch(/^We could not check .* an entrance, or/);
  });

  it('counts the public places with no way to it', () => {
    expect(words({ without: { walk: 2, stepFree: 5, of: 40 } })).toEqual([
      'Of 40 other public places, 2 have no way to it on foot and 5 have none without steps.',
    ]);
    expect(words({ without: { walk: 0, stepFree: 0, of: 3 } })).toEqual([
      'Every other public place has a way to it, also without steps.',
    ]);
  });

  it('says from when until when every way is closed, in the zone of the site', () => {
    const [from, until] = [Date.parse('2027-01-05T00:00Z'), Date.parse('2027-01-09T00:00Z')];
    const said = closedOffWords(
      {
        ...NOTICE,
        closed: [
          { profile: 'walk', from: null, until },
          { profile: 'step_free', from, until },
        ],
      },
      ZONE,
    ).map((line) => line.replace(/\s/g, ' '));
    expect(said).toEqual([
      'From this publish until at least 9 Jan 2027, 11:00 am AEDT nobody can walk to the defibrillator “Pool”: the only way left is closed.',
      'From 5 Jan 2027, 11:00 am AEDT until at least 9 Jan 2027, 11:00 am AEDT people who cannot use steps cannot get to the defibrillator “Pool”: the only way left is closed.',
    ]);
    expect(closedOffWords({ ...NOTICE, closed: 'unsure' }, ZONE)).toEqual([
      'We could not check whether closures cut it off.',
    ]);
  });
});

describe('what a publish asks', () => {
  const preview = (hall: Parameters<typeof hallWithPool>[0] = {}) =>
    checkStoredDocument(hallWithPool(hall)).preview;

  it('is every way free of steps and every emergency place where there is nothing to compare', () => {
    const asks = publishAsks(preview(), null, [], ZONE);
    expect(asks.levels.map(({ name, walks }) => [name, walks.length])).toEqual([
      ['Ground', 4],
      ['Level 1', 1],
    ]);
    expect(asks.connectors.map(({ label }) => label)).toEqual([
      'North lift (lift, Ground and Level 1)',
    ]);
    expect(asks.refs).toEqual({
      walks: ['west', 'east', 'upper', 'west-b'],
      walksWithoutRef: 1,
      connectors: ['lift'],
      emergency: ['pool'],
      closedOff: [],
    });
    expect(asks.ticks).toHaveLength(7);
    expect(new Set(asks.ticks).size).toBe(7);
    expect(publishAsks(preview(), preview(), [], ZONE).ticks).toEqual([]);
    // Six references: as many as one request may hold, and with one more too many.
    expect(asks.tooMany).toBe(false);
    expect(publishAsks(preview({ stubs: 1 }), null, [], ZONE).tooMany).toBe(true);
  });

  it('takes what is closed now from the server, whatever the clock of this computer says', () => {
    // Long over by any clock, and said to be in force: read a moment ago, it was.
    const closure = wayfindingClosure(1, {
      connectorRefs: [],
      pathRefs: ['west'],
      startsAt: '2020-01-01T00:00:00.000Z',
      endsAt: '2020-01-09T00:00:00.000Z',
    });
    const asked = (state: 'current' | 'coming' | 'ended') =>
      publishAsks(preview({ without: ['west-b'] }), preview(), [{ ...closure, state }], ZONE)
        .closed;
    expect(asked('current')[0]?.says[0]).toMatch(/^From this publish until at least 9 Jan 2020/);
    expect(asked('coming')[0]?.says[0]).toMatch(/^From 1 Jan 2020/);
    expect(asked('ended')).toEqual([]);
    // A tick is for the times that were read: with others it is given anew.
    expect(asked('current')[0]?.key).not.toBe(asked('coming')[0]?.key);
  });

  // The server's own steps (apps/api/src/wayfinding-documents.ts and wayfinding-publish.ts), with
  // its clock: what the window sends is what the server asks for, reference by reference.
  it('is what the server asks for, on any two halls and with any closures', () => {
    // Not 'upper': the checker refuses a level with no path.
    const PATHS = ['west', 'west-b', 'east'];
    const halls = fc.record({
      without: fc.subarray(PATHS, { maxLength: 2 }),
      steps: fc.subarray(PATHS),
      stubs: fc.nat({ max: 2 }),
    });
    const closures = fc.array(
      fc.record({
        refs: fc.subarray(PATHS, { minLength: 1 }),
        from: fc.integer({ min: -5, max: 5 }),
        length: fc.integer({ min: 1, max: 6 }),
      }),
      { maxLength: 4 },
    );
    const publicPart = (hall: Parameters<typeof hallWithPool>[0]) =>
      passedCheck(deriveWayfindingPublicMap(passedCheck(hallWithPool(hall)).checked)).checked;
    const now = Date.parse('2027-01-01T00:00:00.000Z') + 1;
    const day = (n: number) => now - 1 + n * 86_400_000;
    let asked = 0;
    let closedOff = 0;
    fc.assert(
      fc.property(halls, fc.option(halls), closures, (one, two, drawn) => {
        const items = drawn.map(({ refs, from, length }, n) => ({
          ...wayfindingClosure(n, { connectorRefs: [], pathRefs: refs }),
          startsAt: new Date(day(from)).toISOString(),
          endsAt: new Date(day(from + length)).toISOString(),
          state:
            day(from + length) <= now
              ? ('ended' as const)
              : day(from) <= now
                ? ('current' as const)
                : ('coming' as const),
        }));
        const next = publicPart(one);
        const server = wayfindingReviewRefs(
          next,
          wayfindingPublishReview(
            next,
            two === null ? null : publicPart(two),
            items
              .filter(({ state }) => state !== 'ended')
              .map(({ startsAt, endsAt, pathRefs, connectorRefs }) => ({
                startsAt: Date.parse(startsAt),
                endsAt: Date.parse(endsAt),
                pathRefs,
                connectorRefs,
              })),
            now,
          ),
        );
        const portal = publishAsks(preview(one), two === null ? null : preview(two), items, ZONE);
        expect(portal.refs).toEqual(server);
        asked += server.walks.length + server.emergency.length;
        closedOff += server.closedOff.length;
      }),
      { numRuns: 150 },
    );
    expect(asked).toBeGreaterThan(50);
    expect(closedOff).toBeGreaterThan(10);
  }, 60_000);
});
