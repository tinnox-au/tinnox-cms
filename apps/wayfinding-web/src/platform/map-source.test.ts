import { describe, expect, it } from 'vitest';
import { devMapText } from '../core/site.test-support.ts';
import { loadMap, MAX_MAP_FILE_CHARS, type FetchText } from './map-source.ts';

type Answer = Awaited<ReturnType<FetchText>>;

/** A fake server: the answer for each path, and the paths that were asked for. */
function server(answers: Record<string, Answer | Error>): {
  fetchText: FetchText;
  asked: string[];
} {
  const asked: string[] = [];
  const fetchText: FetchText = async (path) => {
    asked.push(path);
    const answer = answers[path] ?? { ok: false, status: 404, text: 'Not found' };
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { fetchText, asked };
}

const ok = (text: string): Answer => ({ ok: true, status: 200, text });
const DEV = {
  'map/roads.geojson': ok(devMapText('roads')),
  'map/places.geojson': ok(devMapText('places')),
  'map/areas.geojson': ok(devMapText('areas')),
};

describe('loadMap (stage 1A: three files next to the page)', () => {
  it('asks for the three files by relative path and checks them', async () => {
    const { fetchText, asked } = server(DEV);
    const load = await loadMap(fetchText);
    expect(asked.sort()).toEqual(['map/areas.geojson', 'map/places.geojson', 'map/roads.geojson']);
    if (load.kind !== 'checked') throw new Error('expected a checked map');
    expect(load.result.faults).toEqual([]);
    expect(load.result.map?.places.features).toHaveLength(6);
  });

  it('passes the checker faults through, with no map', async () => {
    const { fetchText } = server({
      ...DEV,
      'map/roads.geojson': ok('{"type":"FeatureCollection","features":[]}'),
    });
    const load = await loadMap(fetchText);
    if (load.kind !== 'checked') throw new Error('expected a checked map');
    expect(load.result.map).toBeNull();
    expect(load.result.faults.map((fault) => fault.code)).toContain('no_roads');
  });

  it('reports each file that is missing, unreachable, not JSON or too long', async () => {
    const { fetchText } = server({
      'map/roads.geojson': new Error('network down'),
      'map/places.geojson': ok('{"type": "FeatureCollection", '),
      'map/areas.geojson': ok(' '.repeat(MAX_MAP_FILE_CHARS + 1)),
    });
    const load = await loadMap(fetchText);
    if (load.kind !== 'unreadable') throw new Error('expected unreadable files');
    expect(load.problems.map((problem) => problem.file)).toEqual([
      'roads.geojson',
      'places.geojson',
      'areas.geojson',
    ]);
    expect(load.problems[0]?.message).toMatch(/could not be fetched/);
    expect(load.problems[1]?.message).toMatch(/^is not valid JSON \(.+\)\. Export it again/);
    expect(load.problems[2]?.message).toMatch(/too large/);
  });

  it('names the HTTP status of a file the server refused', async () => {
    const { fetchText } = server({
      ...DEV,
      'map/areas.geojson': { ok: false, status: 404, text: '' },
    });
    const load = await loadMap(fetchText);
    expect(load).toEqual({
      kind: 'unreadable',
      problems: [{ file: 'areas.geojson', message: 'could not be fetched (HTTP 404)' }],
    });
  });
});
