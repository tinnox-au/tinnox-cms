// The cause code of a failed request (http.ts): the network stack's short code and nothing else.
import { describe, expect, it } from 'vitest';
import { causeCodeOf, HttpFailure } from './http.ts';

/** An error as Node's fetch throws it: `fetch failed`, with what went wrong as its cause. */
const fetchFailed = (cause: unknown): Error => new TypeError('fetch failed', { cause });
const coded = (code: unknown, message = 'no'): Error => Object.assign(new Error(message), { code });

describe('causeCodeOf', () => {
  it.each([
    ['a name that does not resolve', fetchFailed(coded('ENOTFOUND')), 'ENOTFOUND'],
    ['a refused connection', fetchFailed(coded('ECONNREFUSED')), 'ECONNREFUSED'],
    ['a certificate past its date', fetchFailed(coded('CERT_HAS_EXPIRED')), 'CERT_HAS_EXPIRED'],
    ['a socket the other end closed', fetchFailed(coded('UND_ERR_SOCKET')), 'UND_ERR_SOCKET'],
    [
      'several addresses tried, the first error with a code',
      fetchFailed(new AggregateError([new Error('no code'), coded('EHOSTUNREACH')])),
      'EHOSTUNREACH',
    ],
    ['an error with its own code and no cause', coded('ECONNRESET'), 'ECONNRESET'],
  ])('%s', (_name, error, code) => {
    expect(causeCodeOf(error)).toBe(code);
  });

  it.each([
    ['no cause', new TypeError('fetch failed')],
    ['a cause with no code', fetchFailed(new Error('getaddrinfo files.example.test'))],
    ['a code that is a sentence', fetchFailed(coded('connect to 10.0.0.7 failed'))],
    ['a code with a host name in it', fetchFailed(coded('ENOTFOUND files.example.test'))],
    ['a code in lower case', fetchFailed(coded('econnrefused'))],
    ['a code longer than 48 characters', fetchFailed(coded('E'.repeat(49)))],
    ['a code that is a number', fetchFailed(coded(111))],
    ['a string thrown', 'ECONNREFUSED'],
    ['nothing', null],
  ])('gives none for %s', (_name, error) => {
    expect(causeCodeOf(error)).toBeNull();
  });

  it('is carried by a network failure only when given', () => {
    expect(new HttpFailure('network', 'ENOTFOUND').causeCode).toBe('ENOTFOUND');
    expect(new HttpFailure('stall').causeCode).toBeNull();
  });
});
