// The real page and the invented centre. Only the stand-in can finish a sentence.
// The emergency link is never pressed.
import { describe, expect, it, vi } from 'vitest';
import demoText from '../dev-map-v2/shopping-centre.json?raw';
import { startWhole, stopPagesAfterEach } from './app.test-support.ts';
import type { AppDependencies } from './app.ts';
import { addStop, byId, centreWith, LINK, placeCalled, refOf } from './centre.test-support.ts';
import { parseFragment } from './core/fragment.ts';
import type { Fix } from './core/session.ts';
import { checkSite } from './core/site.ts';
import { drive } from './focus.test-support.ts';
import { silentSpeech } from './speech.test-support.ts';
import './styles.css';

const ROUTE = `&from=${refOf('Bright Pharmacy')}&to=${refOf('Tansy Tea House')}`;
const CHANGED = 'The directions changed. Press “Read aloud” to hear them again.';
const FAILED = 'The directions could not be read aloud.';
const button = () => byId('read-aloud');
const note = () => byId('read-note');
const steps = () => [...document.querySelectorAll<HTMLButtonElement>('.step-button')];
const words = () =>
  steps().map((step) =>
    [
      step.querySelector('.step-text')?.textContent,
      step.querySelector('.step-needs-map')?.textContent,
    ]
      .filter(Boolean)
      .join(' '),
  );
const press = (selector: string) => {
  const target = document.querySelector<HTMLButtonElement>(selector);
  if (!target?.checkVisibility()) throw new Error(`no visible ${selector}`);
  target.click();
};
const tick = () => {
  const draw = vi.mocked(window.setInterval).mock.calls.find(([, ms]) => ms === 1000)?.[0];
  if (typeof draw !== 'function') throw new Error('no clock');
  draw();
};

stopPagesAfterEach();

async function open(values = ROUTE, overrides: Partial<AppDependencies> = {}, load = LINK) {
  const speech = silentSpeech();
  const link = parseFragment(`#t=${'A'.repeat(43)}${values}`);
  startWhole(load, { speech, link, ...overrides });
  await vi.waitFor(() =>
    expect(document.querySelector('#destination-picker .picker')).not.toBeNull(),
  );
  return speech;
}

/** A walking route from the phone. With no prior start, losing GPS takes the route away. */
async function gps(values = `&to=${refOf('Tansy Tea House')}`, load = LINK) {
  let send: (fix: Fix) => void = () => undefined;
  let lose: () => void = () => undefined;
  let now = 1000;
  const speech = await open(
    values,
    {
      clock: () => now,
      positionWatch: {
        start: (onFix, onFailure) => {
          send = onFix;
          lose = () => onFailure('denied');
          return () => undefined;
        },
      },
    },
    load,
  );
  if (byId('start-picker').hidden) byId('start-field').click();
  press('#start-picker .place--extra');
  return {
    speech,
    lose,
    fix(lon: number, lat: number) {
      now += 1000;
      send({ lon, lat, at: now, accuracyM: 5 });
    },
    later() {
      now += 10000;
      tick();
    },
  };
}

function expectStop(speech: ReturnType<typeof silentSpeech>, message = '') {
  expect(speech.cancel).toHaveBeenCalledOnce();
  expect(note().textContent).toBe(message);
  const count = speech.words().length;
  speech.finish('end');
  speech.finish('error');
  expect(speech.words()).toHaveLength(count);
  expect(note().textContent).toBe(message);
}

describe('Read aloud', () => {
  it('reads from the chosen step, one at a time, without choosing, moving the map or taking focus', async () => {
    const map = { show: vi.fn(), recentre: vi.fn(), focusStep: vi.fn(), setChoosable: vi.fn() };
    const speech = await open(ROUTE, { createMapView: () => map });
    expect(button().textContent).toBe('Read aloud');
    expect(button().closest('[role="status"], [aria-live]')).toBeNull();
    expect(speech.words()).toEqual([]);
    const list = words();
    expect(list.length).toBeGreaterThan(5);
    steps()[2]?.click();
    button().focus();
    const changes = new MutationObserver(() => undefined);
    changes.observe(note(), { childList: true, subtree: true, characterData: true });
    button().click();
    // No await between the visitor's tap and the phone being asked, including on Safari.
    expect(speech.words()).toEqual([list[2]]);
    expect(button().textContent).toBe('Stop reading');
    expect(document.activeElement).toBe(button());
    expect(steps()[2]?.getAttribute('aria-pressed')).toBe('true');
    steps()[4]?.focus();
    steps()[4]?.click();
    for (let i = 0; i < 10; i++) tick();
    expect(speech.words()).toHaveLength(1);
    for (let i = 2; i < list.length; i++) {
      expect(speech.words()).toEqual(list.slice(2, i + 1));
      speech.finish();
    }
    expect(speech.words()).toEqual(list.slice(2));
    expect(speech.cancel).not.toHaveBeenCalled();
    expect(button().textContent).toBe('Read aloud');
    expect(steps()[4]?.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(steps()[4]);
    expect(map.focusStep).toHaveBeenCalledTimes(2);
    expect(map.recentre).toHaveBeenCalledOnce();
    expect(changes.takeRecords()).toEqual([]);
    changes.disconnect();
    button().click();
    expect(speech.words().at(-1)).toBe(list[4]);
  });

  it('takes two quick presses as read then stop, ignoring old callbacks during a new reading', async () => {
    const speech = await open();
    speech.cancel.mockImplementationOnce(() => speech.finish('error'));
    button().click();
    button().click();
    expect(speech.words()).toEqual([words()[0]]);
    expectStop(speech);
    expect(button().textContent).toBe('Read aloud');
    button().click();
    speech.finish('end', 0);
    speech.finish('error', 0);
    expect(button().textContent).toBe('Stop reading');
    expect(note().textContent).toBe('');
    expect(speech.words()).toHaveLength(2);
    speech.finish();
    expect(speech.words().at(-1)).toBe(words()[1]);
    button().click();
    expect(speech.cancel).toHaveBeenCalledTimes(2);
  });

  it('is absent without speech or a route, and on a vehicle route with steps', async () => {
    await open(ROUTE, { speech: null });
    expect(button().checkVisibility()).toBe(false);
    expect(note().textContent).toBe('');
    const speech = await open('');
    expect(button().checkVisibility()).toBe(false);
    expect(speech.words()).toEqual([]);
    await open('&from=gate&to=dock');
    drive('3');
    expect(steps().length).toBeGreaterThan(0);
    expect(button().checkVisibility()).toBe(false);
  });

  it('appears for a late voice and checks again on a press even without a change event', async () => {
    const speech = silentSpeech();
    speech.voice.mockReturnValue(null);
    await open(ROUTE, { speech });
    expect(button().checkVisibility()).toBe(false);
    speech.voice.mockReturnValue(speech.speak);
    speech.changed();
    expect(button().checkVisibility()).toBe(true);
    expect(speech.words()).toEqual([]);
    button().focus();
    speech.voice.mockReturnValue(null);
    button().click();
    expect(button().checkVisibility()).toBe(false);
    expect(document.activeElement).toBe(byId('add-stop'));
    expect(note().textContent).toBe('');
    expect(speech.words()).toEqual([]);
  });

  it.each(['voices changed', 'the next sentence', 'Stop reading'])(
    'loses its voice at %s',
    async (when) => {
      const speech = await open();
      button().focus();
      button().click();
      speech.voice.mockReturnValue(null);
      if (when === 'voices changed') speech.changed();
      else if (when === 'Stop reading') button().click();
      else speech.finish();
      expect(button().checkVisibility()).toBe(false);
      expect(document.activeElement).toBe(byId('add-stop'));
      expect(speech.words()).toHaveLength(1);
      expect(note().textContent).toBe('');
      speech.voice.mockReturnValue(speech.speak);
      speech.changed();
      expect(button().textContent).toBe('Read aloud');
    },
  );

  it.each(['aed', 'first_aid'])(
    'reads the nearest %s without Share or the emergency sentence',
    async (kind) => {
      const speech = await open('&from=info-g');
      press(`#destination-picker [data-nearest="${kind}"]`);
      expect(byId('share').checkVisibility()).toBe(false);
      expect(byId('emergency-call').checkVisibility()).toBe(true);
      expect(button().checkVisibility()).toBe(true);
      button().click();
      for (const _step of steps()) speech.finish();
      expect(speech.words()).toEqual(words());
      expect(speech.words().join(' ')).not.toContain('000');
    },
  );

  it('reads a page of map files even though it has no link to share', async () => {
    const speech = silentSpeech();
    startWhole(
      { kind: 'files', files: { kind: 'v2', document: JSON.parse(demoText) as unknown } },
      { link: parseFragment(''), speech },
    );
    await vi.waitFor(() => expect(byId('map-message').checkVisibility()).toBe(true));
    for (const [which, name] of [
      ['destination', 'Tansy'],
      ['start', 'Bright Pharmacy'],
    ] as const) {
      const box = byId(`${which}-search`) as HTMLInputElement;
      box.value = name;
      box.dispatchEvent(new Event('input'));
      press(`#${which}-picker .search-field ~ .place-list .place[data-ref]`);
    }
    expect(byId('share').checkVisibility()).toBe(false);
    expect(button().checkVisibility()).toBe(true);
    button().click();
    expect(speech.words()).toEqual([words()[0]]);
  });

  it('passes names like HTML and <speak> as plain text and keeps the reading private', async () => {
    const name = '<speak><b>Tea</b></speak>';
    const documentText = demoText.replaceAll('Tansy Tea House', name);
    const site = checkSite({ kind: 'v2', document: JSON.parse(documentText) as unknown });
    if (!site.ok) throw new Error(site.faults.join(', '));
    const speech = await open(ROUTE, {}, { ...LINK, checked: site.checked });
    const writes = [
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(indexedDB, 'open'),
      vi.spyOn(history, 'pushState'),
      vi.spyOn(history, 'replaceState'),
      vi.spyOn(window, 'fetch'),
      vi.spyOn(navigator, 'sendBeacon'),
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
    ];
    const address = (): unknown[] => [
      location.href,
      history.state,
      history.length,
      document.cookie,
    ];
    const before = address();
    const since = performance.now();
    button().click();
    for (const _step of steps()) speech.finish();
    expect(speech.words().at(-1)).toContain(name);
    expect(speech.words()).toEqual(words());
    expect(document.querySelector('#steps speak, #steps b')).toBeNull();
    button().click();
    speech.finish('error');
    expect(address()).toEqual(before);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
    expect(
      performance.getEntriesByType('resource').filter((entry) => entry.startTime > since),
    ).toEqual([]);
    const reopened = await open();
    expect(reopened.words()).toEqual([]);
    expect(note().textContent).toBe('');
    expect(button().textContent).toBe('Read aloud');
  });

  it('puts the Android limit directly after the sharing sentences in About this map', async () => {
    await open();
    expect(byId('about').textContent.replace(/\s+/g, ' ')).toContain(
      'it never holds your phone’s position. If you tap “Read aloud”, your phone’s own voice reads the directions. On some Android phones that voice may use the internet.',
    );
  });
});

describe('quiet stops', () => {
  it.each(['start-field', 'destination-field', 'add-stop'])(
    'stops on opening %s alone',
    async (id) => {
      const speech = await open();
      button().click();
      byId(id).click();
      expectStop(speech);
      byId(id).click();
      expect(button().textContent).toBe('Read aloud');
      expect(speech.words()).toHaveLength(1);
    },
  );

  it.each(['swap', 'next-stop', 'remove-stop-0', 'change mode'])('stops on %s', async (action) => {
    const speech = await open();
    if (action.includes('stop')) addStop('Orbit Toys');
    button().click();
    press(action === 'change mode' ? 'input[value="step_free"]' : `#${action}`);
    expectStop(speech);
    expect(button().checkVisibility()).toBe(true);
    expect(button().textContent).toBe('Read aloud');
  });

  it('stops at a destination chosen on the map, without opening a picker', async () => {
    let choose: (ref: string) => void = () => undefined;
    const speech = await open(ROUTE, {
      createMapView: (_container, _map, onPlace) => {
        choose = onPlace;
        return null;
      },
    });
    button().click();
    choose(refOf('Orbit Toys'));
    expect(byId('destination-name').textContent).toBe('Orbit Toys');
    expectStop(speech);
  });

  it.each(['hidden', 'pagehide', 'hashchange'])('cancels on %s without resuming', async (event) => {
    const speech = await open();
    button().click();
    if (event === 'hidden') {
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    } else window.dispatchEvent(new Event(event));
    expectStop(speech);
    expect(button().textContent).toBe('Read aloud');
    expect(speech.words()).toHaveLength(1);
  });

  it.each(['arrived', 'no route'])(
    'stops when there is %s and starts from step one when none is selected',
    async (why) => {
      const { speech, fix, lose } = await gps('&to=gate');
      fix(...placeCalled('Space 01').geometry.coordinates);
      button().click();
      if (why === 'arrived') {
        fix(...placeCalled('Main Gate').geometry.coordinates);
        expect(byId('status').textContent).toContain('You have arrived');
      } else lose();
      expectStop(speech);
      expect(steps()).toHaveLength(0);
      expect(button().checkVisibility()).toBe(false);
      fix(...placeCalled('Space 01').geometry.coordinates);
      expect(steps().length).toBeGreaterThan(1);
      expect(document.querySelector('.step-button[aria-pressed="true"]')).toBeNull();
      button().click();
      expect(speech.words().at(-1)).toBe(words()[0]);
      expect(speech.words()).toHaveLength(2);
    },
  );
});

describe('the steps change on their own', () => {
  it('lets a first sentence finish through a different distance, map warning and turn', async () => {
    const { speech, fix } = await gps();
    fix(135.0027, -30.0003597);
    const before = words();
    expect(before[0]).toContain('This step cannot say which way to go: look at the map.');
    button().click();
    expect(speech.words()).toEqual([before[0]]);
    fix(135.00275, -30.000288);
    expect(words()[0]).toContain('then turn left');
    fix(135.0028, -30.000441);
    expect(words()[0]).toContain('then turn right');
    expect(words().slice(1)).toEqual(before.slice(1));
    expect(speech.words()).toHaveLength(1);
    speech.finish();
    expect(speech.words()).toEqual(before.slice(0, 2));
    expect(speech.cancel).not.toHaveBeenCalled();
    expect(note().textContent).toBe('');
  });

  it('stops for an extra step after the first and announces the change once across fixes', async () => {
    const { speech, fix } = await gps();
    fix(135.0054, -30.0003597);
    const before = words();
    button().click();
    const changes = watchNote();
    fix(135.0054, -30.00045);
    expect(words().length).toBe(before.length + 1);
    expect(words().slice(2)).toEqual(before.slice(1));
    expectStop(speech, CHANGED);
    expect(changes.takeRecords()).toHaveLength(1);
    fix(135.0054, -30.00048);
    tick();
    expect(changes.takeRecords()).toHaveLength(0);
    expect(note().textContent).toBe(CHANGED);
    changes.disconnect();
    button().click();
    expect(note().textContent).toBe('');
    expect(speech.words().at(-1)).toBe(words()[0]);
  });

  it('can pass an earlier step, but not the one being read', async () => {
    const { speech, fix } = await gps();
    fix(135.0027, -30.0003597);
    const before = words();
    steps()[2]?.click();
    button().click();
    fix(135.0034269, -30.000288);
    expect(words().slice(1)).toEqual(before.slice(2));
    speech.finish();
    expect(speech.words()).toEqual(before.slice(2, 4));
    fix(135.0039461, -30.00009);
    expect(words()).not.toContain(before[3]);
    expectStop(speech, CHANGED);
  });

  it('checks the new steps when a lost position brings back the last chosen start', async () => {
    const { speech, fix, lose } = await gps(ROUTE);
    fix(135.0027, -30.0003597);
    const before = words();
    button().click();
    lose();
    expect(words().length).toBeGreaterThan(0);
    expect(words().slice(1)).not.toEqual(before.slice(1));
    expectStop(speech, CHANGED);
  });

  it('stops when a closure ends and the next steps change', async () => {
    const closures = [
      { pathRefs: [], connectorRefs: ['door-main'], reason: 'works' as const, endsAtMs: 5000 },
    ];
    const { speech, fix, later } = await gps(undefined, { ...LINK, closures });
    fix(135.0027, -30.0003597);
    const before = words();
    button().click();
    later();
    expect(words().slice(1)).not.toEqual(before.slice(1));
    expectStop(speech, CHANGED);
  });

  it.each(['aed', 'first_aid'])('warns when GPS finds a different nearest %s', async (kind) => {
    const { speech, fix } = await gps('&from=info-g', {
      ...LINK,
      checked: centreWith({ 'Space 01': kind }),
    });
    press(`#destination-picker [data-nearest="${kind}"]`);
    expect(byId('destination-name').textContent).not.toBe('Space 01');
    button().click();
    fix(...placeCalled('Space 10').geometry.coordinates);
    expect(byId('destination-name').textContent).toBe('Space 01');
    expectStop(speech, CHANGED);
    fix(...placeCalled('Space 09').geometry.coordinates);
    expect(note().textContent).toBe(CHANGED);
  });

  it('stops even if two different nearest defibrillators have the same last sentence', async () => {
    const map = centreWith({ 'Space 01': 'aed', 'Space 08': 'aed' }).map;
    const sameName = JSON.stringify(map).replace(/"Space 0[18]"/g, '"Aid"');
    const site = checkSite({ kind: 'v2', document: JSON.parse(sameName) as unknown });
    if (!site.ok) throw new Error(site.faults.join(', '));
    // From space 02 the nearest is 01. From space 12 it is 08, in the same direction.
    const { speech, fix } = await gps('&from=space-502s', { ...LINK, checked: site.checked });
    press('#destination-picker [data-nearest="aed"]');
    expect(byId('destination-name').textContent).toBe('Aid');
    steps().at(-1)?.click();
    button().click();
    fix(...placeCalled('Space 12').geometry.coordinates);
    expect(byId('destination-name').textContent).toBe('Aid');
    expect(speech.words()).toEqual([words().at(-1)]);
    expectStop(speech, CHANGED);
  });
});

/** Count actual writes to a line in a live region, not just its final text. */
function watchNote() {
  expect(note().closest('[role="status"], [aria-live="polite"]')).not.toBeNull();
  const changes = new MutationObserver(() => undefined);
  changes.observe(note(), { childList: true, subtree: true, characterData: true });
  return changes;
}

describe('when the phone cannot read a sentence', () => {
  it('announces each failure once, clearing it at the next press, never on a tick or a fix', async () => {
    const { speech, fix } = await gps();
    fix(135.0027, -30.0003597);
    const changes = watchNote();
    for (let attempt = 0; attempt < 2; attempt++) {
      button().click();
      expect(note().textContent).toBe('');
      changes.takeRecords();
      speech.finish('error');
      expect(button().textContent).toBe('Read aloud');
      expect(note().checkVisibility()).toBe(true);
      expect(note().textContent).toBe(FAILED);
      expect(changes.takeRecords()).toHaveLength(1);
      speech.finish('end');
      fix(135.0028, -30.000441);
      tick();
      expect(note().textContent).toBe(FAILED);
      expect(changes.takeRecords()).toHaveLength(0);
    }
    expect(speech.words()).toHaveLength(2);
    changes.disconnect();
  });

  it.each(['start', 'destination', 'mode', 'no route'])(
    'clears the failure on a change of %s',
    async (cause) => {
      const { speech, fix, lose } = await gps();
      fix(135.0027, -30.0003597);
      button().click();
      speech.finish('error');
      expect(note().textContent).toBe(FAILED);
      if (cause === 'no route') lose();
      else if (cause === 'mode') press('input[value="step_free"]');
      else {
        byId(`${cause}-field`).click();
        expect(note().textContent).toBe(FAILED);
        const search = byId(`${cause}-search`) as HTMLInputElement;
        search.value = 'Orbit Toys';
        search.dispatchEvent(new Event('input'));
        press(`#${cause}-picker .search-field ~ .place-list .place[data-ref]`);
      }
      expect(note().textContent).toBe('');
    },
  );
});
