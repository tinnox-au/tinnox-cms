import type { Speak, Speech } from '../platform/speech.ts';
import type { SessionState } from './session.ts';
import type { StepView } from './steps.ts';

/** Never leave the choice to the browser: its default can be a remote service. */
export function localEnglishVoice<T extends { lang: string; localService?: boolean }>(
  voices: readonly T[],
): T | null {
  const english = voices.filter(
    (voice) => voice.localService === true && /^en(?:[-_]|$)/i.test(voice.lang),
  );
  return english.find((voice) => /^en[-_]au(?:[-_]|$)/i.test(voice.lang)) ?? english[0] ?? null;
}

export const NEEDS_MAP = 'This step cannot say which way to go: look at the map.';

type Step = Pick<StepView, 'text' | 'needsMap'>;

export function stepWords(step: Step): string {
  return step.needsMap ? `${step.text} ${NEEDS_MAP}` : step.text;
}

/**
 * The first step can change with every fix, but nothing after it may change while it is read.
 * Later, compare from the end: a step already passed can drop off, and two turns can sound alike.
 */
export function canContinue(
  words: readonly string[],
  index: number,
  steps: readonly Step[],
): boolean {
  const offset = steps.length - words.length;
  if (index === 0 && offset !== 0) return false;
  for (let i = Math.max(1, index); i < words.length; i++) {
    const step = steps[i + offset];
    if (step === undefined || stepWords(step) !== words[i]) return false;
  }
  return true;
}

interface Reading {
  readonly words: readonly string[];
  readonly index: number;
}

/** One press reads the steps as they were then. A redraw can stop it, never start it. */
export function createReader(
  speech: Speech | null,
  show: (label: string | null, note: string | null) => void,
) {
  let available = speech !== null && speech.voice() !== null;
  let steps: readonly Step[] = [];
  let choice = '';
  let destination: string | null = null;
  let reading: Reading | null = null;
  let note: string | null = null;

  function draw() {
    const label = reading === null ? 'Read aloud' : 'Stop reading';
    show(available && steps.length > 0 ? label : null, note);
  }

  function cancel() {
    if (reading === null) return;
    // Cancelling can itself report an error, even before cancel() returns.
    reading = null;
    speech?.cancel();
  }

  function voice() {
    const chosen = speech?.voice() ?? null;
    available = chosen !== null;
    if (!available) {
      cancel();
      note = null;
    }
    return chosen;
  }

  function say(sentence: Reading, speak: Speak) {
    const { words, index } = sentence;
    const text = words[index];
    if (text === undefined) return;
    reading = sentence;
    draw();
    speak(text, (result) => {
      if (reading !== sentence) return;
      reading = null;
      if (result === 'error') note = 'The directions could not be read aloud.';
      else if (index + 1 < words.length) {
        const next = voice();
        if (next) return say({ words, index: index + 1 }, next);
      }
      draw();
    });
  }

  speech?.onVoicesChanged(() => {
    voice();
    draw();
  });

  return {
    update(state: SessionState, shown: readonly Step[], picking: boolean) {
      // For “nearest”, the visitor chose a kind. A fix or a closure can change the answer.
      const key = JSON.stringify([state.start, state.mode, state.nearest?.kind]);
      const moved = destination !== state.destinationRef;
      const reset =
        key !== choice ||
        (moved && state.nearest === null) ||
        state.mode === 'vehicle' ||
        shown.length === 0;
      choice = key;
      destination = state.destinationRef;
      steps = picking || state.mode === 'vehicle' ? [] : shown;
      if (reset || moved) note = null;
      if (reset || picking) cancel();
      else if (reading && (moved || !canContinue(reading.words, reading.index, steps))) {
        cancel();
        note = 'The directions changed. Press “Read aloud” to hear them again.';
      }
      draw();
    },
    press(selected: number | null) {
      note = null;
      const speak = voice();
      if (reading !== null || speak === null || steps.length === 0) {
        cancel();
        draw();
      } else say({ words: steps.map(stepWords), index: selected ?? 0 }, speak);
    },
    stop() {
      cancel();
      draw();
    },
  };
}
