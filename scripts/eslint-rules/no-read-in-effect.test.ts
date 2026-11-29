// FCX-05, UTX-03 (step 39): the read-in-effect rule against fixture code. The message is pinned
// word for word (D16): it is what an author reads, and it must name what to do instead.
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from './no-read-in-effect.ts';

// ESLint looks for global describe and it, which the unit project does not define. itOnly stays
// unset: a focused case is a red run (U-15).
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

const REMEDY =
  'Read through useLoad (apps/portal/src/hooks/useLoad.ts): give it the read as a loader wrapped in useCallback, `useLoad(useCallback((signal) => api.getX(id, signal), [id]))`, and show its state. It aborts on unmount, drops an answer that started before a newer read or a setData (FCX-05), and keeps a poll going after a failed refresh (UTX-03). A read that others start and wait on, and that rests while a dialog is open (the push plan), goes through usePoll (apps/portal/src/hooks/usePoll.ts).';
const reached = (read: string, through: readonly string[] = []) =>
  `${read}() is reached from a useEffect callback${
    through.length === 0 ? '' : `, through ${through.map((name) => `${name}()`).join(' and then ')}`
  }. ${REMEDY}`;

tester.run('no-read-in-effect (FCX-05, UTX-03)', rule, {
  valid: [
    {
      name: 'a read given to useLoad as a loader',
      code: `
        import { api } from '../../api/index.ts';
        export function useScreen(id: string) {
          const load = useCallback((signal: AbortSignal) => api.getDisplay(id, signal), [id]);
          return useLoad(load);
        }
      `,
    },
    {
      name: 'a write in an effect is not a read (AlertConfirmPage confirms a link once)',
      code: `
        useEffect(() => {
          void api.confirmAlertRecipient(token).then(setDone);
          void api.patchDisplay(id, change);
          void api.push(ids, key);
        }, [token]);
      `,
    },
    {
      name: 'a read in an event handler, outside any effect',
      code: `
        const onClick = () => { void api.getDisplay(id).then(show); };
      `,
    },
    {
      name: 'an effect that calls a parameter, as useLoad and usePoll do',
      code: `
        export function useLoad(load: (signal: AbortSignal) => Promise<unknown>) {
          useEffect(() => {
            const controller = new AbortController();
            void load(controller.signal);
            return () => { controller.abort(); };
          }, [load]);
        }
      `,
    },
    {
      name: 'reload() of useLoad and other calls in an effect',
      code: `
        useEffect(() => {
          if (paired) reload();
          document.title = name;
        }, [paired, reload, name]);
      `,
    },
    {
      name: 'a loader only stored in a ref (the latest-ref pattern) starts no read',
      code: `
        const load = useCallback((signal: AbortSignal) => api.getDisplay(id, signal), [id]);
        const read = api.getDisplay;
        useEffect(() => {
          latest.current = load;
          reader.current = read;
        }, [load, read]);
      `,
    },
    {
      name: 'a method named get on something other than the endpoints',
      code: `
        useEffect(() => {
          const value = params.get('screen');
          const item = map.getItem(value);
          apiClient.loadSession(signal);
        }, [params]);
      `,
    },
  ],
  invalid: [
    {
      name: 'the wizard screen loader: api.getDisplay written in the effect',
      code: `
        import { api } from '../../../api/index.ts';
        useEffect(() => {
          const controller = new AbortController();
          api.getDisplay(displayId, controller.signal).then(setDisplay);
          return () => { controller.abort(); };
        }, [displayId]);
      `,
      errors: [{ message: reached('api.getDisplay') }],
    },
    {
      name: 'a read in a timer, a listener and a then() inside the effect',
      code: `
        useEffect(() => {
          const timer = window.setInterval(() => { void api.listDisplays(); }, 1000);
          document.addEventListener('visibilitychange', () => api.getOverview());
          void ready.then(() => api.listMemberNames());
          return () => window.clearInterval(timer);
        }, []);
      `,
      errors: [
        { message: reached('api.listDisplays') },
        { message: reached('api.getOverview') },
        { message: reached('api.listMemberNames') },
      ],
    },
    {
      name: 'a loader of the module called from the effect (the audit and activity names)',
      code: `
        async function loadKind(kind: string, signal: AbortSignal) {
          switch (kind) {
            case 'media': return (await api.listMedia(signal)).items;
            default: return api.listTags(undefined, signal);
          }
        }
        useEffect(() => {
          for (const kind of kinds) void loadKind(kind, controller.signal).then(store);
        }, [kinds]);
      `,
      errors: [{ message: reached('api.listMedia', ['loadKind']) }],
    },
    {
      name: 'a useCallback loader called from the effect and handed to a timer (the push poll)',
      code: `
        export function PushProvider() {
          const load = useCallback(() => api.getPushPlan(signal), []);
          useEffect(() => {
            void load();
            const timer = window.setInterval(load, 5000);
            return () => window.clearInterval(timer);
          }, [load]);
        }
      `,
      errors: [{ message: reached('api.getPushPlan', ['load']) }],
    },
    {
      name: 'followed through two functions, a function held in a variable and React.useEffect',
      code: `
        const readAll = function () { return api.listPlaylists(); };
        function refresh() { return readAll(); }
        React.useEffect(() => { void refresh(); }, []);
      `,
      errors: [{ message: reached('api.listPlaylists', ['refresh', 'readAll']) }],
    },
    {
      name: 'an effect callback named by its function, useLayoutEffect, and an imported alias',
      code: `
        import { api as endpoints } from '../api/index.ts';
        import { useEffect as afterRender } from 'react';
        function run() { void endpoints.getLayout(id); }
        useLayoutEffect(run, [id]);
        afterRender(() => { void endpoints.listLayouts(); }, []);
      `,
      errors: [
        { message: reached('api.getLayout', ['run']) },
        { message: reached('api.listLayouts') },
      ],
    },
    {
      name: 'a namespace import of the api module',
      code: `
        import * as client from '../api/index.ts';
        useEffect(() => { void client.api.getSchedule(id); }, [id]);
      `,
      errors: [{ message: reached('api.getSchedule') }],
    },
    {
      name: 'a function written in the effect and called there is one read, reported once',
      code: `
        useEffect(() => {
          const go = () => api.getDisplay(id);
          void go();
          window.setTimeout(go, 100);
        }, [id]);
      `,
      errors: [{ message: reached('api.getDisplay') }],
    },
    {
      name: 'a read held in a variable, destructured from api, or named by a string',
      code: `
        const read = api.getDisplay;
        useEffect(() => {
          void read(id);
          const { listDisplays, getOverview: overview } = api;
          void listDisplays();
          const timer = window.setInterval(overview as () => void, 1000);
          void api['getPushPlan']();
          return () => window.clearInterval(timer);
        }, [id]);
      `,
      errors: [
        { message: reached('api.getDisplay', ['read']) },
        { message: reached('api.listDisplays', ['listDisplays']) },
        { message: reached('api.getOverview', ['overview']) },
        { message: reached('api.getPushPlan') },
      ],
    },
    {
      name: 'two functions that call each other end',
      code: `
        function ping(): Promise<unknown> { return pong(); }
        function pong(): Promise<unknown> { return ready ? api.getApp(id) : ping(); }
        useEffect(() => { void ping(); }, []);
      `,
      errors: [{ message: reached('api.getApp', ['ping', 'pong']) }],
    },
  ],
});
