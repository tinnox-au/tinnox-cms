// TST-10: the page a build serves carries the build id that the notice of a newer build depends on
// (EAX-10, adoption plan step 44a). Without the <meta> the portal asks nothing and the notice never
// shows, and no other test would fail. This calls the plugin of vite.config.ts as Vite calls it
// for a build, so it runs in the unit project, in the quality job, with no build and no stack.
import type { IndexHtmlTransformContext, Plugin, PluginOption } from 'vite';
import { describe, expect, it } from 'vitest';
import config from '../../vite.config.ts';
import { BUILD_META_NAME, buildIdOfFiles, buildIdOfPage, isBuildId } from './buildId.ts';

const BUILT_FILES = ['index.html', 'assets/index-B1x2y3z4.js', 'assets/index-C5d6e7f8.css'];

/** The plugins of an option of `plugins`, which may nest arrays of them. */
function pluginsOf(option: PluginOption): Plugin[] {
  if (Array.isArray(option)) return option.flatMap(pluginsOf);
  return typeof option === 'object' && option !== null && 'name' in option ? [option] : [];
}

/** The plugin of vite.config.ts that writes the build id. */
function buildIdPlugin(): Plugin {
  const found = pluginsOf(config.plugins ?? []).find(
    (plugin) => plugin.name === 'tinnox-portal-build-id',
  );
  if (found === undefined) throw new Error('vite.config.ts has no tinnox-portal-build-id plugin');
  return found;
}

/** What the plugin answers for index.html; `files` is the bundle of a build, or none in `vite dev`. */
async function transform(files: readonly string[] | null): Promise<unknown> {
  const hook = buildIdPlugin().transformIndexHtml;
  const handler = typeof hook === 'function' ? hook : hook?.handler;
  if (handler === undefined) throw new Error('the build id plugin has no transformIndexHtml');
  // The plugin reads only the names of the bundle's files.
  const bundle = files === null ? undefined : Object.fromEntries(files.map((name) => [name, {}]));
  const context = { path: '/index.html', filename: 'index.html', bundle } as unknown;
  return await handler.call(
    {} as ThisParameterType<typeof handler>,
    '<html><head></head><body></body></html>',
    context as IndexHtmlTransformContext,
  );
}

/** A tag as Vite writes it into the page: its attributes in their order, each quoted. */
function serialized(tag: { tag: string; attrs: Record<string, string> }): string {
  const attrs = Object.entries(tag.attrs).map(([name, value]) => ` ${name}="${value}"`);
  return `<${tag.tag}${attrs.join('')}>`;
}

describe('the build id in the built page (TST-10, EAX-10)', () => {
  it('a build writes <meta name="tinnox-build"> with the id of its files into the head', async () => {
    const tags = await transform(BUILT_FILES);
    expect(tags).toEqual([
      {
        tag: 'meta',
        attrs: { name: BUILD_META_NAME, content: buildIdOfFiles(BUILT_FILES) },
        injectTo: 'head',
      },
    ]);
    const [tag] = tags as { tag: string; attrs: Record<string, string> }[];
    if (tag === undefined) throw new Error('no tag');
    expect(isBuildId(tag.attrs.content ?? '')).toBe(true);
    // The page the server serves is read with buildIdOfPage, which expects name before content.
    expect(buildIdOfPage(`<head>${serialized(tag)}</head>`)).toBe(buildIdOfFiles(BUILT_FILES));
  });

  it('another build of other files carries another id', async () => {
    const other = BUILT_FILES.map((name) => name.replace('B1x2y3z4', 'B9x8y7z6'));
    const [first] = (await transform(BUILT_FILES)) as { attrs: Record<string, string> }[];
    const [second] = (await transform(other)) as { attrs: Record<string, string> }[];
    expect(second?.attrs.content).not.toBe(first?.attrs.content);
  });

  it('the development server writes none: there is nothing to compare there', async () => {
    expect(await transform(null)).toBeUndefined();
  });
});
