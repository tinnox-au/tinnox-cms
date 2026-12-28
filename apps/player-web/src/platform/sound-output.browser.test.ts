// The page's one sound output (CMS-242), in headless Chromium: what core/sound.ts relies on and its
// fakes only claim. What it does to a video is in ../sound.process.test.ts.
import { expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import toneUrl from '../../../../tests/fixtures/sound/tone.mp4?url';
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

it('does not hold a muted video still, not even when it is closed', async () => {
  const video = document.createElement('video');
  Object.assign(video, { muted: true, loop: true, src: toneUrl });
  document.body.append(video);
  const moves = async (): Promise<boolean> => {
    const at = video.currentTime;
    await new Promise((done) => setTimeout(done, 300));
    return video.currentTime !== at;
  };
  // Chrome lets a page play sound once somebody has clicked on it.
  await userEvent.click(document.body);
  const output = openSoundOutput(() => undefined);
  await video.play();
  output.take(video);
  video.muted = false;
  await vi.waitFor(() => expect(output.currentTime).toBeGreaterThan(0), { timeout: 5_000 });
  await expect.poll(moves, { timeout: 5_000 }).toBe(true);
  output.close();
  // With sound it stands still, and says nothing. This is why core/sound.ts mutes it.
  await expect.poll(moves, { timeout: 5_000 }).toBe(false);
  expect(video.paused).toBe(false);
  video.muted = true;
  await expect.poll(moves, { timeout: 5_000 }).toBe(true);
  video.remove();
  video.removeAttribute('src');
});
