import { vi } from 'vitest';
import type { Speak, Speech } from './platform/speech.ts';

/** Only a test can finish a sentence. It can also deliver an old callback after a stop. */
export function silentSpeech() {
  let changed: () => void = () => undefined;
  const speak = vi.fn<Speak>();
  return {
    voice: vi.fn<Speech['voice']>(() => speak),
    onVoicesChanged(listener: () => void) {
      changed = listener;
    },
    changed: () => changed(),
    cancel: vi.fn(),
    speak,
    words: () => speak.mock.calls.map(([text]) => text),
    finish(result: 'end' | 'error' = 'end', index = speak.mock.calls.length - 1) {
      const call = speak.mock.calls[index];
      if (!call) throw new Error('no such sentence');
      call[1](result);
    },
  };
}
