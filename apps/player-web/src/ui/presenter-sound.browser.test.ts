// The presenter's side of a video's sound (CMS-242): core/sound.ts is told of a video when it is
// shown, and told once when it has gone, so that it keeps no video that played. Runs in the
// component project, in headless Chromium, because a video must really play.
import { afterEach, expect, it, vi } from 'vitest';
import toneUrl from '../../../../tests/fixtures/sound/tone.mp4?url';
import { makeAsset, makeManifest, MemoryAssetStore } from '../core/fakes.test-support.ts';
import { DomPresenter } from './presenter.ts';
import { DomStage } from './stage.ts';
import '../styles.css';

afterEach(() => {
  document.body.replaceChildren();
});

it('tells the sound of each video it shows, and once when that video has left the screen', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const stage = new DomStage(root);
  const { asset } = await makeAsset(1, { kind: 'video' });
  const store = new MemoryAssetStore();
  store.blobs.set(asset.sha256, await (await fetch(toneUrl)).blob());
  const leaves: ReturnType<typeof vi.fn<() => void>>[] = [];
  const add = vi.fn((_zone: number, _video: object, _again: () => void) => {
    const leave = vi.fn<() => void>();
    leaves.push(leave);
    return { leave, failed: () => false };
  });
  const presenter = new DomPresenter(
    stage,
    2,
    (sha) => store.openUrl(sha),
    () => Date.now(),
    null,
    null,
    null,
    { add },
  );
  const show = () =>
    presenter.show(asset, makeManifest([asset]), new AbortController().signal, 'cut');
  const left = () => leaves.map((leave) => leave.mock.calls.length);

  await show();
  expect(add).toHaveBeenLastCalledWith(2, root.querySelector('video'), expect.any(Function));
  expect(left()).toEqual([0]);

  await show();
  await vi.waitFor(() => expect(left()).toEqual([1, 0]));
  expect(add).toHaveBeenLastCalledWith(2, root.querySelector('video'), expect.any(Function));

  presenter.clear();
  await vi.waitFor(() => expect(left()).toEqual([1, 1]));
  expect(add).toHaveBeenCalledTimes(2);
  stage.dispose();
});

/** A presenter that shows the tone, and what its sound was told of. */
async function shown() {
  const root = document.createElement('div');
  document.body.append(root);
  const stage = new DomStage(root);
  const { asset } = await makeAsset(1, { kind: 'video' });
  const store = new MemoryAssetStore();
  store.blobs.set(asset.sha256, await (await fetch(toneUrl)).blob());
  const videos: HTMLVideoElement[] = [];
  const at = { again: () => undefined as void, failed: false };
  const presenter = new DomPresenter(
    stage,
    0,
    (sha) => store.openUrl(sha),
    () => Date.now(),
    null,
    null,
    null,
    {
      add: (_zone, video, again) => {
        videos.push(video);
        at.again = again;
        return { leave: () => undefined, failed: () => at.failed };
      },
    },
  );
  const show = () =>
    presenter.show(asset, makeManifest([asset]), new AbortController().signal, 'cut');
  return { root, stage, videos, at, show, presenter };
}

it('goes on in a new element where the video was, muted, and the item ends with it', async () => {
  const p = await shown();
  const { finished } = await p.show();
  const [first] = p.videos;
  await vi.waitFor(() => expect(first!.currentTime).toBeGreaterThan(0.6), { timeout: 5_000 });
  first!.muted = false;
  first!.pause();
  const place = first!.currentTime;
  p.at.again();
  // The old picture stays until the new one plays.
  expect(p.root.querySelector('video')).toBe(first);
  await vi.waitFor(() => expect(p.videos).toHaveLength(2), { timeout: 5_000 });
  const [, second] = p.videos;
  expect([...p.root.querySelectorAll('video')]).toEqual([second]);
  expect(second).toMatchObject({ muted: true, paused: false, className: first!.className });
  expect(second!.currentTime).toBeGreaterThanOrEqual(place - 0.1);
  expect(first!.getAttribute('src')).toBeNull();
  await finished;
  p.stage.dispose();
});

it('plays on what the sound could have broken, and fails the item for any other error', async () => {
  const p = await shown();
  const { finished } = await p.show();
  const state = vi.fn();
  finished!.then(
    () => {
      state('ended');
    },
    () => {
      state('failed');
    },
  );
  p.at.failed = true;
  p.videos[0]!.dispatchEvent(new Event('error'));
  await new Promise((done) => setTimeout(done, 100));
  expect(state).not.toHaveBeenCalled();
  p.at.failed = false;
  p.videos[0]!.dispatchEvent(new Event('error'));
  await vi.waitFor(() => expect(state).toHaveBeenCalledWith('failed'));
  p.stage.dispose();
});

it('takes a replacement away with its item, also one that is not ready yet', async () => {
  const p = await shown();
  await p.show();
  let answer = (): void => undefined;
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementationOnce(
    () =>
      new Promise((done) => {
        answer = done;
      }),
  );
  p.at.again();
  await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1), { timeout: 5_000 });
  const replacement = play.mock.contexts[0] as HTMLVideoElement;
  expect(replacement.getAttribute('src')).not.toBeNull();
  p.presenter.clear();
  answer();
  await new Promise((done) => setTimeout(done, 200));
  play.mockRestore();
  // It would play on unseen, to its end.
  expect(replacement.getAttribute('src')).toBeNull();
  expect(p.videos).toHaveLength(1);
  expect(p.root.querySelector('video')).toBeNull();
  p.stage.dispose();
});

it('goes on with the replacement when the video fails while that starts', async () => {
  const p = await shown();
  const { finished } = await p.show();
  p.at.again();
  p.videos[0]!.dispatchEvent(new Event('error'));
  await finished;
  expect(p.videos).toHaveLength(2);
  p.stage.dispose();
});

it.each([null, 3])(
  'keeps the video when its replacement does not start (error of the video: %s)',
  async (code) => {
    const p = await shown();
    const { finished } = await p.show();
    const [video] = p.videos;
    if (code !== null) Object.defineProperty(video, 'error', { value: { code } });
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('no', 'AbortError'));
    p.at.again();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    const replacement = play.mock.contexts[0] as HTMLVideoElement;
    play.mockRestore();
    // One that has failed fails its item at once; one that plays goes on to its end.
    if (code === null) await finished;
    else await expect(finished).rejects.toThrow('video playback stopped with media error 3');
    expect(replacement.getAttribute('src')).toBeNull();
    expect(p.root.querySelector('video')).toBe(video);
    expect(p.videos).toHaveLength(1);
    p.stage.dispose();
  },
);

it('leaves a video that has ended meanwhile alone', async () => {
  const p = await shown();
  const { finished } = await p.show();
  let answer = (): void => undefined;
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementationOnce(
    () =>
      new Promise((done) => {
        answer = done;
      }),
  );
  p.at.again();
  await finished;
  const replacement = play.mock.contexts[0] as HTMLVideoElement;
  play.mockRestore();
  answer();
  await vi.waitFor(() => expect(replacement.getAttribute('src')).toBeNull(), { timeout: 5_000 });
  expect(p.root.querySelector('video')).toBe(p.videos[0]);
  expect(p.videos).toHaveLength(1);
  p.stage.dispose();
});

it('fails the item for an error of the replacement itself', async () => {
  const p = await shown();
  const { finished } = await p.show();
  p.at.again();
  await vi.waitFor(() => expect(p.videos).toHaveLength(2), { timeout: 5_000 });
  p.videos[1]!.dispatchEvent(new Event('error'));
  await expect(finished).rejects.toThrow('video playback stopped with media error');
  p.stage.dispose();
});

it('is a failed item when a second element gives no answer to play() either', async () => {
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockImplementation(() => new Promise(() => undefined));
  const p = await shown();
  await expect(p.show()).rejects.toThrow('the video could not be started');
  expect(play).toHaveBeenCalledTimes(2);
  play.mockRestore();
  expect(p.root.querySelector('video')).toBeNull();
  p.stage.dispose();
}, 20_000);

it('does not wait for ever for play(): the video starts in a new element', async () => {
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockImplementationOnce(() => new Promise(() => undefined));
  const p = await shown();
  const { finished } = await p.show();
  expect(play).toHaveBeenCalledTimes(2);
  expect(play.mock.contexts[1]).not.toBe(play.mock.contexts[0]);
  expect(p.root.querySelector('video')).toBe(play.mock.contexts[1]);
  await finished;
  play.mockRestore();
  p.stage.dispose();
}, 15_000);
