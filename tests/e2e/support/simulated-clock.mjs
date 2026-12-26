// Test only: moves the wall clock of the API process a browser spec starts (startApi in stack.ts,
// 30-licence-hold.spec.ts). Loaded with `node --import file:///…/simulated-clock.mjs?offsetMs=<n>`,
// before the API's own code. Only `new Date()` with no argument moves, in the whole process, its
// libraries included (an e-mail's Date header): the API reads its clock once, as `new Date()` in
// apps/api/src/main.ts. Date.now(), new Date(x), Date.parse and Date.UTC stay real, and so does the
// database's now(). The sign-in library judges token times by Date.now(), read in its code: no
// spec signs in while the clock is moved. The offset is in this file's URL, not in the environment: the API
// has no setting for it, and refuses none it does not know.
const offsetMs = Number(new URL(import.meta.url).searchParams.get('offsetMs') ?? 'missing');
if (!Number.isSafeInteger(offsetMs)) {
  throw new Error('simulated-clock.mjs needs ?offsetMs=<whole milliseconds> in its URL');
}

globalThis.Date = new Proxy(Date, {
  construct: (target, args, newTarget) =>
    Reflect.construct(target, args.length === 0 ? [target.now() + offsetMs] : args, newTarget),
});
