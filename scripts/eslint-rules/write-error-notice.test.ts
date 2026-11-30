// SCR-11, UTX-04 (step 41a): the write-error rule against fixture code. The messages are pinned
// word for word (D16): they are what an author reads, and they must name the component to use
// instead.
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from './write-error-notice.ts';

// ESLint looks for global describe and it, which the unit project does not define. itOnly stays
// unset: a focused case is a red run (U-15).
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

const API = `import { api } from '../../api/index.ts';`;
const UI = `import { Banner, ErrorNotice, WriteErrorNotice } from '../../ui/index.ts';`;

const FAILURE_ERROR =
  'A save\'s failure is shown by WriteErrorNotice, not taken apart (SCR-11): reading `error` out of `failure` leaves whatever shows it next unable to tell a lost answer from a refusal, and a change that may be on the server then reads as refused. Give the failure itself to <WriteErrorNotice failure={form.failure} refused="The … was not …" unconfirmed="The … could not be confirmed" reread="…" /> (apps/portal/src/ui/WriteErrorNotice.tsx), or to the `failure` prop of the picker that shows it. A message beside a field reads the error in the hook\'s `onFailed` option.';
const handWritten = (what: string) =>
  `This <${what}> shows the caught error of a write by hand (SCR-11, UTX-04): a write whose answer was lost (a network error, a 5xx, 500 commit_outcome_unknown) may have been carried out, and here it would read as refused. Keep the failure as writeFailureOf(error) (apps/portal/src/lib/writeFailure.ts) and render <WriteErrorNotice failure={failure} refused="The … was not …" unconfirmed="The … could not be confirmed" reread="…" /> (apps/portal/src/ui/WriteErrorNotice.tsx), which names the refusal or says the change could not be confirmed; when \`failure.kind\` is 'unconfirmed', read the object or the list again. A draft saved through useDraftSave has \`form.failure\` already.`;

tester.run('write-error-notice (SCR-11, UTX-04)', rule, {
  valid: [
    {
      name: "a draft's failure given whole to WriteErrorNotice",
      code: `${UI}
        export const A = ({ form }) => (
          <WriteErrorNotice failure={form.failure} refused="The app was not created"
            unconfirmed="The new app could not be confirmed" reread="The list is read again." />
        );`,
    },
    {
      name: "a delete's failure kept as writeFailureOf and shown by WriteErrorNotice",
      code: `${API} ${UI}
        export function Delete({ id }) {
          const [failure, setFailure] = useState(null);
          const confirm = () => api.deleteApp(id).then(done, (reason) => { setFailure(writeFailureOf(reason)); });
          return <WriteErrorNotice failure={failure} {...WORDS} />;
        }`,
    },
    {
      name: 'a read error shown by ErrorNotice: a read changes nothing',
      code: `${API} ${UI}
        export function List() {
          const [error, setError] = useState(null);
          const load = () => api.listApps().catch(setError);
          return error !== null && <ErrorNotice error={error} title="The apps could not be loaded" />;
        }`,
    },
    {
      name: 'a busy flag set in the handler, beside an ErrorNotice of a read',
      code: `${API} ${UI}
        export function Page({ state }) {
          const [busy, setBusy] = useState(false);
          const save = () => api.patchApp(id, {}).then(done, () => { setBusy(false); });
          return <ErrorNotice error={state.error} title="Not loaded" />;
        }`,
    },
    {
      name: 'a banner that is not an error, from state a write handler sets',
      code: `${API} ${UI}
        export function Page() {
          const [note, setNote] = useState(null);
          const save = () => api.patchApp(id, {}).catch(() => { setNote('Check the list.'); });
          return note !== null && <Banner tone="info">{note}</Banner>;
        }`,
    },
    {
      name: 'a refusal of its own drawn from the error WriteErrorNotice hands over',
      code: `${UI}
        const inUse = (error) => <Banner tone="danger" title="In use">{error.message}</Banner>;
        export const A = ({ failure }) => <WriteErrorNotice failure={failure} {...WORDS} renderRefusal={inUse} />;`,
    },
    {
      name: "a field message set in useDraftSave's onFailed and shown beside its field",
      code: `${UI}
        export function Name() {
          const [problem, setProblem] = useState(null);
          const form = useDraftSave({ onFailed: (reason) => { setProblem(reason.message); } });
          return (<>
            <Field error={problem} />
            <WriteErrorNotice failure={form.failure} {...WORDS} />
          </>);
        }`,
    },
    {
      name: "an editor's summary of the field details onFailed reads, directly and through a constant",
      code: `${UI}
        export function Editor() {
          const [errors, setErrors] = useState({});
          const [fields, setFields] = useState({});
          const form = useDraftSave({
            onFailed: (error, sent) => {
              if (isApiRequestError(error) && error.details.length > 0) {
                setErrors(errorsFromApi(error.details, sent.draft));
              }
            },
          });
          const other = useDraftSave({
            onFailed(error) {
              const found = fieldErrorsFromApi(error.details);
              setFields(found);
            },
          });
          return (<>
            <Banner tone="danger" title="Fields need a change">{Object.keys(errors)}</Banner>
            <Banner tone="danger" title="Fields need a change">{Object.keys(fields)}</Banner>
          </>);
        }`,
    },
    {
      name: 'a named handler that only clears a busy flag, beside an ErrorNotice of a read',
      code: `${API} ${UI}
        export function Page({ state }) {
          const [busy, setBusy] = useState(false);
          const stop = () => { setBusy(false); };
          const save = () => api.patchApp(id, {}).then(done, stop);
          return <ErrorNotice error={state.error} title="Not loaded" />;
        }`,
    },
    {
      name: 'a failure of a bulk item is not a save failure',
      code: `const texts = failed.map((failure) => failure.error);`,
    },
  ],
  invalid: [
    {
      name: "a draft's failure taken apart into an ErrorNotice",
      code: `${UI}
        export const A = ({ form }) => form.failure !== null && (
          <ErrorNotice error={form.failure.error} title="The app was not created" />
        );`,
      errors: [{ message: FAILURE_ERROR }],
    },
    {
      name: "a draft's failure taken apart for a picker, optionally chained, and destructured",
      code: `const shown = form.failure?.error ?? null;
        const other = create?.failure?.error;
        const { error } = form.failure;`,
      errors: [{ message: FAILURE_ERROR }, { message: FAILURE_ERROR }, { message: FAILURE_ERROR }],
    },
    {
      name: "a delete's caught error kept in state and shown by ErrorNotice",
      code: `${API} ${UI}
        export function Delete({ id }) {
          const [error, setError] = useState(null);
          const confirm = () => {
            api.deleteLayout(id).then(done, (reason) => { setBusy(false); setError(reason); });
          };
          return error !== null && <ErrorNotice error={error} title="The layout was not deleted" />;
        }`,
      errors: [{ message: handWritten('ErrorNotice') }],
    },
    {
      name: 'a catch of a chain, a try around an await, and a setter handed on',
      code: `${API} ${UI}
        export function Dialogs() {
          const [a, setA] = useState(null);
          const [b, setB] = useState(null);
          const [c, setC] = useState(null);
          const one = () => api.revokePlayer(id).then(done).catch((error) => { setA({ name, error }); });
          const two = async () => { try { await api.renameFolder(id, name); } catch (thrown) { setB(thrown); } };
          const three = () => api.duplicatePlaylist(id).catch(setC);
          return (<>
            <ErrorNotice error={a.error} title="Not revoked" />
            <ErrorNotice error={b} title="Not renamed" />
            <ErrorNotice error={c} title="Not duplicated" />
          </>);
        }`,
      errors: [
        { message: handWritten('ErrorNotice') },
        { message: handWritten('ErrorNotice') },
        { message: handWritten('ErrorNotice') },
      ],
    },
    {
      name: 'a danger banner written from a hand-made notice, and through a local constant',
      code: `${API} ${UI}
        export function Name() {
          const [notice, setNotice] = useState(null);
          const [error, setError] = useState(null);
          const save = () => api.patchMember(id, {}).then(done, (reason) => {
            if (lost(reason)) setNotice({ title: 'Could not be confirmed' }); else setError(reason);
          });
          const shown = error ?? null;
          return (<>
            {notice !== null && <Banner tone="danger" title={notice.title} />}
            <ErrorNotice error={shown} title="The name was not changed" />
          </>);
        }`,
      errors: [{ message: handWritten('Banner') }, { message: handWritten('ErrorNotice') }],
    },
    {
      name: 'a rejection handler named as a local function: an arrow constant and a declaration',
      code: `${API} ${UI}
        export function Dialogs() {
          const [a, setA] = useState(null);
          const [b, setB] = useState(null);
          const fail = (reason) => { setBusy(false); setA(reason); };
          function failed(reason) { setB(reason); }
          const one = () => api.deleteLayout(id).then(done, fail);
          const two = () => api.deleteApp(id).catch(failed);
          return (<>
            <ErrorNotice error={a} title="The layout was not deleted" />
            <ErrorNotice error={b} title="The app was not deleted" />
          </>);
        }`,
      errors: [{ message: handWritten('ErrorNotice') }, { message: handWritten('ErrorNotice') }],
    },
    {
      name: "the error of useDraftSave's onFailed kept in state and shown by hand",
      code: `${UI}
        export function Name() {
          const [error, setError] = useState(null);
          const [other, setOther] = useState(null);
          const failed = (reason) => { setOther(reason); };
          const form = useDraftSave({ onFailed: (reason) => setError(reason) });
          const second = useDraftSave({ onFailed: failed });
          const [notice, setNotice] = useState(null);
          const [message, setMessage] = useState(null);
          const third = useDraftSave({
            onFailed(reason) {
              setNotice({ title: 'Not saved' });
              setMessage(reason.details.length > 0 ? reason.message : null);
            },
          });
          return (<>
            <ErrorNotice error={error} title="The name was not changed" />
            {other !== null && <Banner tone="danger" title="Not saved">{other.message}</Banner>}
            {notice !== null && <Banner tone="danger" title={notice.title} />}
            <Banner tone="danger" title="Not saved">{message}</Banner>
          </>);
        }`,
      errors: [
        { message: handWritten('ErrorNotice') },
        { message: handWritten('Banner') },
        { message: handWritten('Banner') },
        { message: handWritten('Banner') },
      ],
    },
    {
      name: 'the endpoints and the notice under other names, a write through a wrapper argument',
      code: `import { api as server } from '../../api/index.ts';
        import { ErrorNotice as Notice } from '../../ui/index.ts';
        export function Delete() {
          const [error, setError] = useState(null);
          const confirm = () => deleteScreen(() => server.deleteDisplay(id), read).then(done, setError);
          return <Notice error={error} />;
        }`,
      errors: [{ message: handWritten('ErrorNotice') }],
    },
    {
      // The empty details are the lost answer: branching on them names it as refused.
      name: 'field details of onFailed read for whether they are empty, not handed to a call',
      code: `${UI}
        export function Editor() {
          const [errors, setErrors] = useState({});
          const [fields, setFields] = useState({});
          const [summary, setSummary] = useState({});
          const form = useDraftSave({
            onFailed: (error) => {
              if (!isApiRequestError(error)) return;
              setErrors(error.details.length === 0 ? { form: 'The layout was not saved' } : {});
            },
          });
          const other = useDraftSave({
            onFailed(error) {
              setFields(isEmpty(error.details) ? { form: 'Not saved' } : {});
            },
          });
          const third = useDraftSave({
            onFailed(error) {
              const found = fieldErrorsFromApi(error.details);
              setSummary(Object.keys(found).length === 0 ? { form: 'Not saved' } : found);
            },
          });
          return (<>
            <Banner tone="danger" title={errors.form ?? 'Fix'} />
            <Banner tone="danger" title={fields.form ?? 'Fix'} />
            <Banner tone="danger" title={summary.form ?? 'Fix'} />
          </>);
        }`,
      errors: [
        { message: handWritten('Banner') },
        { message: handWritten('Banner') },
        { message: handWritten('Banner') },
      ],
    },
  ],
});
