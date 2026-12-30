// A stand-in for both Web Speech objects. No test uses a real speaker.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserSpeech } from './speech.ts';

class Utterance {
  voice: unknown = null;
  lang = '';
  text: string;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

const local = { lang: 'en_AU', localService: true };
const remote = { lang: 'en-AU', localService: false, default: true };

function browser() {
  const synth = Object.assign(new EventTarget(), {
    speak: vi.fn<(utterance: Utterance) => void>(),
    cancel: vi.fn(),
    getVoices: vi.fn(() => [remote, { lang: 'en-US', localService: true }, local]),
  });
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  const speech = browserSpeech();
  if (!speech) throw new Error('expected speech');
  return { synth, speech };
}

afterEach(() => vi.unstubAllGlobals());

describe('browser speech', () => {
  it('needs both the speech service and the utterance constructor', () => {
    browser();
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);
    expect(browserSpeech()).toBeNull();
    vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
    vi.stubGlobal('speechSynthesis', undefined);
    expect(browserSpeech()).toBeNull();
  });

  it('leaves the page usable when access to speech itself throws', () => {
    browser();
    Object.defineProperty(globalThis, 'speechSynthesis', {
      configurable: true,
      get() {
        throw new Error('unavailable');
      },
    });
    expect(browserSpeech()).toBeNull();
  });

  it('does not offer speech on a browser without a working event service or cancel', () => {
    const { synth } = browser();
    synth.addEventListener = () => {
      throw new Error('unavailable');
    };
    expect(browserSpeech()).toBeNull();
    vi.stubGlobal('speechSynthesis', { ...synth, addEventListener: vi.fn(), cancel: undefined });
    expect(browserSpeech()).toBeNull();
  });

  it('hears voices arriving and going, and never falls back to the remote default', () => {
    const { synth, speech } = browser();
    const changed = vi.fn();
    speech.onVoicesChanged(changed);
    synth.getVoices.mockReturnValueOnce([]);
    expect(speech.voice()).toBeNull();
    synth.dispatchEvent(new Event('voiceschanged'));
    expect(changed).toHaveBeenCalledOnce();
    expect(speech.voice()).toBeTypeOf('function');
    synth.getVoices.mockReturnValue([remote]);
    expect(speech.voice()).toBeNull();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('sets the chosen voice and its own language on each plain sentence, synchronously', () => {
    const { synth, speech } = browser();
    const done = vi.fn();
    for (const text of ['Go to <em>North</em>.', 'Turn at <speak>West</speak>.']) {
      speech.voice()?.(text, done);
      const utterance = synth.speak.mock.lastCall?.[0];
      expect(utterance?.text).toBe(text);
      expect(utterance?.voice).toBe(local);
      expect(utterance?.lang).toBe(local.lang);
      utterance?.onend?.();
    }
    expect(done.mock.calls).toEqual([['end'], ['end']]);
  });

  it('ignores both the error from cancelling and a late end, even during another step', () => {
    const { synth, speech } = browser();
    const done = vi.fn();
    speech.voice()?.('Start.', done);
    const old = synth.speak.mock.lastCall?.[0];
    synth.cancel.mockImplementation(() => old?.onerror?.());
    speech.cancel();
    expect(synth.cancel).toHaveBeenCalledOnce();
    speech.voice()?.('Again.', done);
    old?.onend?.();
    old?.onerror?.();
    expect(done).not.toHaveBeenCalled();
    const next = synth.speak.mock.lastCall?.[0];
    next?.onerror?.();
    next?.onend?.();
    expect(done.mock.calls).toEqual([['error']]);
  });

  it('handles a service that throws while listing, speaking or cancelling', () => {
    const { synth, speech } = browser();
    const refused = () => {
      throw new Error('refused');
    };
    synth.getVoices.mockImplementationOnce(refused);
    expect(speech.voice()).toBeNull();
    const done = vi.fn();
    synth.speak.mockImplementationOnce(refused);
    speech.voice()?.('Start.', done);
    expect(done.mock.calls).toEqual([['error']]);
    speech.voice()?.('Again.', done);
    synth.cancel.mockImplementationOnce(refused);
    expect(() => speech.cancel()).not.toThrow();
    synth.speak.mock.lastCall?.[0].onerror?.();
    expect(done).toHaveBeenCalledOnce();
  });
});
