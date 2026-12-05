// The launcher's log: one JSON object per line on stdout, which the journal keeps. The same form
// as the supervisor's src/log.ts, written again here because the launcher is frozen into the image
// and imports nothing that changes with the supervisor.
//
// A field is a code, a number or a flag chosen by the launcher's own code: never a path from the
// data partition, a token or the content of a file.

export type LogValue = string | number | boolean | null;
export type LogFields = Readonly<Record<string, LogValue | undefined>>;
export type Log = (event: string, fields?: LogFields) => void;

/** A log that writes each line through `write`. A field left undefined is not written. */
export function createLog(write: (line: string) => void, now: () => Date = () => new Date()): Log {
  return (event, fields = {}) => {
    // A field of the same name cannot replace the time or the event.
    const { time: _time, event: _event, ...rest } = fields;
    write(`${JSON.stringify({ time: now().toISOString(), event, ...rest })}\n`);
  };
}
