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
  const add = vi.fn((_zone: number, _video: object) => {
    const leave = vi.fn<() => void>();
    leaves.push(leave);
    return leave;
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
  expect(add).toHaveBeenLastCalledWith(2, root.querySelector('video'));
  expect(left()).toEqual([0]);

  await show();
  await vi.waitFor(() => expect(left()).toEqual([1, 0]));
  expect(add).toHaveBeenLastCalledWith(2, root.querySelector('video'));

  presenter.clear();
  await vi.waitFor(() => expect(left()).toEqual([1, 1]));
  expect(add).toHaveBeenCalledTimes(2);
  stage.dispose();
});
