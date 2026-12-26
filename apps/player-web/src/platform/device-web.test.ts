// What the device's page learns of its image from the supervisor (CMS-118, step 4.2): touch is
// taken on a clear yes and on nothing else (docs/wayfinding-kiosk-design.md, sections 6.3, 13.2).
import { describe, expect, it } from 'vitest';
import { createDeviceWeb } from './device-web.ts';
import { LocalTransport } from './local-transport.ts';

const status = (features: Record<string, unknown>) =>
  Response.json({ state: 'none', ticket: null, features });
const FULL = { 'web-window-1': true, 'web-frame-1': true, 'touch-1': true };

function device(answers: (() => Response)[]) {
  const asked: string[] = [];
  let nowMs = 0;
  const transport = new LocalTransport('http://127.0.0.1:9', (input) => {
    asked.push(String(input));
    const answer = answers.shift();
    if (answer === undefined) return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(answer());
  });
  const web = createDeviceWeb(transport, () => nowMs);
  return {
    asked,
    touch: async () => (await web.features()).touch,
    later: () => {
      nowMs += 3_600_000;
    },
  };
}

describe('the device’s answer about touch', () => {
  it('is what the image says', async () => {
    expect(await device([() => status(FULL)]).touch()).toBe(true);
    expect(await device([() => status({ ...FULL, 'touch-1': false })]).touch()).toBe(false);
  });

  it.each([
    ['the supervisor is away', undefined],
    ['it refuses', () => new Response('{}', { status: 503 })],
    ['its answer is not a yes or a no', () => status({ ...FULL, 'touch-1': 'true' })],
  ])('[B29.4] is not known, which is never a yes, when %s', async (_when, answer) => {
    expect(await device(answer === undefined ? [] : [answer]).touch()).toBeNull();
  });

  it('[B29.4] is a no from a supervisor older than the page, which does not name it', async () => {
    const older = () => status({ 'web-window-1': true, 'web-frame-1': true });
    expect(await device([older]).touch()).toBe(false);
  });

  it('is asked again until there is one, and the last one stands while the supervisor is away', async () => {
    const at = device([() => new Response('{}', { status: 503 }), () => status(FULL)]);
    expect(await at.touch()).toBeNull();
    expect(await at.touch()).toBe(true);
    at.later();
    expect(await at.touch()).toBe(true);
    expect(at.asked).toHaveLength(3);
  });
});
