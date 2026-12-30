import { localEnglishVoice } from '../core/read-aloud.ts';

export type Speak = (text: string, done: (result: 'end' | 'error') => void) => void;

export interface Speech {
  /** The voice available now. Call it directly from the tap for Safari. */
  voice(): Speak | null;
  onVoicesChanged(listener: () => void): void;
  cancel(): void;
}

export function browserSpeech(): Speech | null {
  let synth: SpeechSynthesis;
  let changed: (() => void) | undefined;
  try {
    synth = globalThis.speechSynthesis;
    if (
      typeof SpeechSynthesisUtterance !== 'function' ||
      typeof synth?.speak !== 'function' ||
      typeof synth.cancel !== 'function'
    )
      return null;
    synth.addEventListener('voiceschanged', () => changed?.());
  } catch {
    return null;
  }

  // Hold a strong reference until the browser reports the end, or it can lose the callback.
  let current: SpeechSynthesisUtterance | null = null;
  return {
    voice() {
      let voice: SpeechSynthesisVoice | null;
      try {
        voice = localEnglishVoice(synth.getVoices());
      } catch {
        return null;
      }
      if (!voice) return null;
      return (text, done) => {
        try {
          const sentence = new SpeechSynthesisUtterance(text);
          sentence.voice = voice;
          sentence.lang = voice.lang;
          const finish = (result: 'end' | 'error') => {
            if (current !== sentence) return;
            current = null;
            done(result);
          };
          sentence.onend = () => finish('end');
          sentence.onerror = () => finish('error');
          current = sentence;
          synth.speak(sentence);
        } catch {
          current = null;
          done('error');
        }
      };
    },
    onVoicesChanged(listener) {
      changed = listener;
    },
    cancel() {
      current = null;
      try {
        synth.cancel();
      } catch {
        // The page has stopped. Ignore any callback that still arrives.
      }
    },
  };
}
