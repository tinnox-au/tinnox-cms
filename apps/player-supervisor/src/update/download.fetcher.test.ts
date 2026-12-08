// Every case of download.test.ts again, on an image with a fetcher (design section 15): the same
// downloader, pointer and fake hosts, with each request going over a Unix socket to a real relay
// (src/fetcher/relay.ts) and from there to the host. What holds for the supervisor's own requests
// (the token to the API only, no redirect followed, a `Range` continued, a body cut off, a stall,
// a deadline) must hold through the fetcher, since on such an image there is no other way out.
import { through } from './transport.test-support.ts';

through.fetcher = true;
await import('./download.test.ts');
