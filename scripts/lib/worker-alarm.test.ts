import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

// Nothing else compares the two: with another name in either, the alarm stays quiet for ever.
describe('the alarm for a media worker that refuses every upload', () => {
  const template = read('infra/aws/environment.yml');
  const worker = read('apps/media-worker/src/worker.ts');

  it('counts the line that the worker writes after each failed self-test', () => {
    const event = /FilterPattern: '\{ \$\.event = "([a-z_]+)" \}'/.exec(template)?.[1];
    expect(event).toBeDefined();
    expect(worker).toContain(`log('${event ?? ''}')`);
  });

  it('watches the metric that the filter writes', () => {
    const names = [...template.matchAll(/MetricName: (\w+)/g)].map((m) => m[1]);
    const spaces = [...template.matchAll(/(?:MetricNamespace|Namespace): (.+)/g)].map((m) => m[1]);
    expect(names).toEqual(['WorkerRefusing', 'WorkerRefusing']);
    expect(spaces).toHaveLength(2);
    expect(spaces[0]).toBe(spaces[1]);
  });
});
