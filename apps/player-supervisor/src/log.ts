// Structured log lines: one JSON object per line on stdout, which the device's journal keeps.
//
// A field is a short code, a number or a flag chosen by the supervisor's own code. A request
// body, a header value, a query string or a token is never a field: the types below take no
// request object, and the server logs a route's name and a refusal's code, never the URL.

export type LogValue = string | number | boolean | null;
export type LogFields = Readonly<Record<string, LogValue>>;

export type Log = (event: string, fields?: LogFields) => void;

/** A logger that writes each line through `write` (process.stdout in main.ts, a list in tests). */
export function createLog(write: (line: string) => void, now: () => Date = () => new Date()): Log {
  return (event, fields = {}) => {
    // A field of the same name cannot replace the time or the event.
    const { time: _time, event: _event, ...rest } = fields;
    write(`${JSON.stringify({ time: now().toISOString(), event, ...rest })}\n`);
  };
}
