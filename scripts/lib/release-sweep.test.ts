// What infra/deploy/release.sh promises when it fails or is stopped (its own comments;
// infra/aws/README.md, section 5), asked of the real script on the stand-in server of
// release-server.test-support.ts. One release meets one fault at one command, and a second
// release, with no fault, follows it.
//
// The unit tests take the commands that matter most: the check-only migration run, and every command
// from the stop of the API until the new one answers. `npm run test:release-sweep` takes every
// command of the script; Deploy runs it before a release (.github/workflows/deploy.yml).
//
// The bounds: one fault in the first release, none in the second; weather on; one API container.
// The server's own commands are stand-ins, and a shell builtin (a write to a file, a log line) is
// not a command here.
import { availableParallelism } from 'node:os';
import { beforeAll, describe, expect, it } from 'vitest';
import { NEW, OLD, Server, type Ending, type Fault } from './release-server.test-support.ts';

const FULL = process.env['TINNOX_RELEASE_SWEEP'] === 'full';

const FAULTS: readonly Fault[] = [
  'failure',
  'TERM',
  'HUP',
  'TERM to all',
  'KILL before',
  // Nearly the next command's 'KILL before', so for the whole sweep only.
  ...(FULL ? (['KILL after'] as const) : []),
];
const killed = (fault: Fault): boolean => fault.startsWith('KILL');

interface Case {
  readonly fault: Fault;
  /** The command's number in a release, from 1. */
  readonly at: number;
  /** Before the API stops, while there may be none, or after the new one answered. */
  readonly when: 'before' | 'outage' | 'after';
  readonly first: Ending;
  readonly next: Ending;
}

let clean: Ending;
let cases: Case[];

const isMigration = (call: string): boolean => call.includes(' --name tinnox-cms-migrate ');
const runs = (ending: Ending): boolean => ending.api.endsWith(' running');

async function releaseOnce(options?: { readonly databaseIsAhead: boolean }): Promise<Ending> {
  const server = new Server(options);
  try {
    return await server.release();
  } finally {
    server.remove();
  }
}

beforeAll(async () => {
  clean = await releaseOnce();
  const stop = clean.calls.findIndex((call) => call.startsWith('docker stop ')) + 1;
  const ready = clean.calls.findIndex((call) => call.includes('/readyz')) + 1;
  const plan = clean.calls.flatMap((call, index) => {
    const at = index + 1;
    const when = at < stop ? 'before' : at <= ready ? 'outage' : 'after';
    const taken = FULL || when === 'outage' || isMigration(call);
    return taken ? FAULTS.map((fault) => ({ fault, at, when }) as const) : [];
  });
  cases = [];
  const work = async (): Promise<void> => {
    for (let one = plan.shift(); one !== undefined; one = plan.shift()) {
      const server = new Server();
      try {
        const first = await server.release(one.fault, one.at);
        cases.push({ ...one, first, next: await server.release() });
      } finally {
        server.remove();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, work));
  // The whole sweep took 42 s on four CPUs of Linux and under two minutes on a Mac, which starts
  // processes more slowly. Deploy's first run is the first measure on a GitHub runner.
}, 300_000);

/** The cases among `of` for which `holds` is false, as sentences; none is what a test expects. */
function broken(of: (one: Case) => boolean, holds: (one: Case) => boolean): string[] {
  const asked = cases.filter(of);
  expect(asked.length).toBeGreaterThan(0);
  return asked
    .filter((one) => !holds(one))
    .map(
      ({ fault, at, first, next }) =>
        `${fault} at command ${at}, ${clean.calls[at - 1]}: exit ${first.status ?? first.signal}, API ${first.api}, schema ${first.schema}, left ${first.leftFiles.join() || 'nothing'}; next exit ${next.status ?? next.signal}, API ${next.api}\n${first.log}`,
    );
}
const everyCase = (): boolean => true;
/** A stop is logged from the stop of the API on, and while the runner's container has its file. */
const stopIsLogged = ({ when, at, fault }: Case): boolean =>
  !killed(fault) && (when === 'outage' || isMigration(clean.calls[at - 1] ?? ''));

describe('a release with no fault', () => {
  it('ends with the new API on its own schema and a proved data fetcher, and leaves no secret behind', () => {
    expect(clean).toMatchObject({
      status: 0,
      api: `${NEW} running`,
      schema: NEW,
      fetcher: 'running',
      forbidden: [],
      leftFiles: [],
    });
  });

  it('asks the migration runner for its check-only run before the API stops, with the options and the read-only mount of the real run', () => {
    const [check, run, ...more] = clean.calls.filter(isMigration);
    expect(more).toEqual([]);
    expect(check).toBe(`${run} --check`);
    const stop = clean.calls.findIndex((call) => call.startsWith('docker stop '));
    expect(clean.calls.indexOf(check ?? '')).toBeLessThan(stop);
    expect(clean.calls.indexOf(run ?? '')).toBeGreaterThan(stop);
  });
});

describe('a release the migration runner refuses', () => {
  it('fails with the runner’s reason and leaves the running API and data fetcher as they were', async () => {
    const refused = await releaseOnce({ databaseIsAhead: true });
    expect(refused).toMatchObject({
      status: 1,
      api: `${OLD} running`,
      schema: OLD,
      fetcher: 'running',
      forbidden: [],
      leftFiles: [],
    });
    expect(refused.log).toContain('database has migration 9999_later.sql that is missing');
    expect(refused.log).toContain('the migration runner refuses this database');
    expect(refused.log).toContain('an API container is running');
    expect(refused.calls.filter((call) => /^docker (stop|rm --force) /.test(call))).toEqual([]);
  });
});

describe('a release that fails or is stopped at one command', () => {
  it('reached every planned fault, and these endings', () => {
    expect(broken(everyCase, ({ at, first }) => first.calls.length >= at)).toEqual([]);
    const endings = cases.map(({ when, first }) => {
      const how = first.status === 0 ? 'finished' : first.signal === 'SIGKILL' ? 'killed' : 'ended';
      const api = runs(first) ? (first.api.startsWith(NEW) ? 'new API' : 'old API') : 'no API';
      return `${when}: ${how}, ${api}`;
    });
    expect([...new Set(endings)].sort()).toEqual([
      ...(FULL
        ? ['after: ended, new API', 'after: finished, new API', 'after: killed, new API']
        : []),
      'before: ended, old API',
      ...(FULL ? ['before: finished, new API'] : []),
      'before: killed, old API',
      'outage: ended, new API',
      'outage: ended, no API',
      'outage: ended, old API',
      'outage: finished, new API',
      'outage: killed, new API',
      'outage: killed, no API',
      'outage: killed, old API',
    ]);
  });

  it('before the API stops: the old API still runs, on its own schema', () => {
    expect(
      broken(
        // A release gets past the failure of a command it can do without, and finishes.
        ({ when, first }) => when === 'before' && first.status !== 0,
        ({ first }) => first.api === `${OLD} running` && first.schema === OLD,
      ),
    ).toEqual([]);
  });

  it('at the check of the migrations and while there may be no API: the log says that the release did not finish and whether an API runs', () => {
    expect(
      broken(
        (one) => stopIsLogged(one) && one.first.status !== 0,
        ({ first }) =>
          first.log.includes('did not finish (exit ') &&
          first.log.includes(
            runs(first) ? ' an API container is running' : ' no API container is running',
          ),
      ),
    ).toEqual([]);
  });

  it('at the check of the migrations and while there may be no API: TERM and HUP end the release with 143 after the command that is running', () => {
    expect(
      broken(
        (one) => stopIsLogged(one) && one.fault !== 'failure',
        ({ at, first }) =>
          first.status === 143 &&
          // finish removes a file and asks Docker about the API; nothing else runs.
          first.calls.slice(at).every((call) => /^rm -f |status=running/.test(call)),
      ),
    ).toEqual([]);
  });

  it.each(['TERM', 'HUP'] as const)(
    'a second stop by %s, while the release reports the first, loses no line of the log',
    async (again) => {
      const stop = clean.calls.findIndex((call) => call.startsWith('docker stop ')) + 1;
      const server = new Server();
      try {
        const ending = await server.release('TERM', stop, { againInFinish: again });
        expect(ending.status).toBe(143);
        expect(ending.log).toContain('did not finish (exit 143)');
        expect(ending.log).toContain(' no API container is running');
      } finally {
        server.remove();
      }
    },
  );

  it('after a migration run that failed: no API runs, neither old nor new, and none is started', () => {
    expect(
      broken(
        ({ first }) => first.schema === 'between',
        ({ first }) =>
          first.status === 1 &&
          first.api === `${OLD} stopped` &&
          first.log.includes('FAILED: the migrations failed (exit 1)') &&
          !first.calls.some((call) => call.includes(' up --detach ')),
      ),
    ).toEqual([]);
  });

  it('at any command: no API starts on a schema that is not its own, no migration runs beside an API, no data fetcher starts unproved', () => {
    expect(
      broken(
        everyCase,
        ({ first, next }) => first.forbidden.length === 0 && next.forbidden.length === 0,
      ),
    ).toEqual([]);
  });

  it('while there may be no API: no data fetcher runs', () => {
    expect(
      broken(
        ({ when, first }) => when === 'outage' && first.status !== 0,
        ({ first }) => first.fetcher === 'none',
      ),
    ).toEqual([]);
  });

  it('unless it was killed: neither the migrator’s connection string nor a part-written settings file is left', () => {
    expect(
      broken(
        ({ fault }) => !killed(fault),
        // A stop as mktemp returns can leave its file, with nothing in it.
        ({ first }) => first.leftFiles.every((name) => name.endsWith(' (empty)')),
      ),
    ).toEqual([]);
  });

  it('even when it was killed: the next release runs, brings the new API up and leaves no such file', () => {
    expect(
      broken(
        everyCase,
        ({ next }) =>
          next.status === 0 &&
          next.api === `${NEW} running` &&
          next.schema === NEW &&
          next.fetcher === 'running' &&
          next.leftFiles.length === 0,
      ),
    ).toEqual([]);
  });

  it('and ends with exit 0 only when the new API runs', () => {
    expect(
      broken(
        ({ first }) => first.status === 0,
        ({ first }) => first.api === `${NEW} running` && first.schema === NEW,
      ),
    ).toEqual([]);
  });
});
