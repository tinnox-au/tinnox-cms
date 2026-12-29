import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readTemplate } from './cloudformation.test-support.ts';
import { listOf, mapOf } from './workflow-yaml.ts';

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

  // The filter and this alarm only: the template has other alarms on other metrics.
  it('watches the metric that the filter writes', () => {
    const resources = mapOf(readTemplate('infra/aws/environment.yml')['Resources']);
    const of = (name: string) => mapOf(mapOf(resources[name])['Properties']);
    const written = listOf(of('WorkerRefusingFilter')['MetricTransformations']);
    const alarm = of('WorkerRefusingAlarm');
    expect(written).toHaveLength(1);
    expect(mapOf(written[0])['MetricName']).toBe('WorkerRefusing');
    expect(alarm['MetricName']).toBe('WorkerRefusing');
    expect(alarm['Namespace']).toBeDefined();
    expect(alarm['Namespace']).toEqual(mapOf(written[0])['MetricNamespace']);
  });
});
