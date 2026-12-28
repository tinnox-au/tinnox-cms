// The page's one sound output (CMS-242), in headless Chromium: what core/sound.ts relies on and its
// fakes only claim. What it does to a video is in ../sound.process.test.ts.
import { expect, it, vi } from 'vitest';
import { openSoundOutput } from './sound-output.ts';

it('lets go of the device when it is closed: a device has one output at a time', async () => {
  const close = vi.spyOn(AudioContext.prototype, 'close');
  const output = openSoundOutput(() => undefined);
  output.close();
  expect(close).toHaveBeenCalledTimes(1);
  const context = close.mock.contexts[0] as AudioContext;
  await vi.waitFor(() => expect(context.state).toBe('closed'));
  expect(output.running).toBe(false);
  close.mockRestore();
});
