/**
 * The data fetcher's log (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 9): one
 * JSON object a line, made only of an event name, words from closed lists and numbers. There is
 * no field for free text, so an address, a host, a header, a body or an error's own message,
 * which in Node may carry a host name, has nowhere to go. The provider's key travels in a
 * request's address, so this is also what keeps the key out of the log (threat O21).
 */
import type { WeatherPlaceId } from '@tinnox/contracts';
import type { ProbeLabel } from './self-test.ts';
import type { TransportFailure } from './transport.ts';
import type { AnswerProblem } from './weather-api.ts';

export type LogEvent =
  | 'started'
  /** Said at every start in fixture mode: the must-not-reach probes are not made. */
  | 'fixture_mode'
  | 'self_test'
  | 'weather'
  | 'table_not_written'
  /** The wall clock went back: the process ends, and starts again with nothing held. */
  | 'clock_went_back'
  | 'stopped'
  | 'crashed';

export interface LogFields {
  readonly code?: 'ok' | 'failed' | TransportFailure | AnswerProblem;
  readonly place?: WeatherPlaceId;
  readonly ms?: number;
  readonly bytes?: number;
  readonly places?: number;
  /** The probes that went wrong, by label, never by address. */
  readonly failed?: readonly ProbeLabel[];
  /** Those of them that answered: places that must be silent. release.sh reads this field. */
  readonly answered?: readonly ProbeLabel[];
}

export type Log = (event: LogEvent, fields?: LogFields) => void;

export function createLog(write: (line: string) => void, now: () => number): Log {
  return (event, fields = {}) => {
    write(`${JSON.stringify({ time: new Date(now()).toISOString(), event, ...fields })}\n`);
  };
}
