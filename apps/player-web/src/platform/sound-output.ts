// The page's one sound output (core/sound.ts): a Web Audio context that every video with sound is
// sent through. The element's own volume and mute act on what it sends. The file of a video is
// always of the page's own origin (a blob, or the supervisor's address, which serves the page):
// Web Audio gives silence for any other.
import type { SoundOutput } from '../core/sound.ts';

export function openSoundOutput(onChange: () => void): SoundOutput {
  const context = new AudioContext();
  context.addEventListener('statechange', onChange);
  return {
    get running() {
      return context.state === 'running';
    },
    get currentTime() {
      return context.currentTime;
    },
    take: (video) => {
      const source = context.createMediaElementSource(video);
      source.connect(context.destination);
      return () => {
        source.disconnect();
      };
    },
    close: () => {
      context.removeEventListener('statechange', onChange);
      context.close().catch(() => undefined);
    },
  };
}
