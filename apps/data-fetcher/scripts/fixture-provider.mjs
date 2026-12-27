// The weather provider's stand-in for scripts/data-fetcher-image-check.sh: an HTTPS server that
// answers `forecast.json` as the provider documents it, for whatever place is asked. It is given
// its key and certificate as files and listens on every address of its container, which sits on
// a Docker network with no way out. It prints one line per request: the path without its query,
// so the key the data fetcher sends is not copied into a log.
//
//   node fixture-provider.mjs <key.pem> <cert.pem> <port>
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';

const [keyFile, certFile, port] = process.argv.slice(2);
const server = createServer(
  { key: readFileSync(keyFile), cert: readFileSync(certFile) },
  (req, res) => {
    const url = new URL(req.url ?? '/', 'https://fixture');
    const [lat, lon] = (url.searchParams.get('q') ?? '').split(',').map(Number);
    const now = Math.floor(Date.now() / 1000);
    process.stdout.write(`${req.method} ${url.pathname} key=${url.searchParams.has('key')}\n`);
    if (url.pathname !== '/v1/forecast.json' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end('{"error":{"code":1005,"message":"API request url is invalid"}}');
      return;
    }
    const condition = { text: 'Sunny', icon: '//cdn.fixture.test/113.png', code: 1000 };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        location: { name: 'Fixture', lat, lon, tz_id: 'Australia/Sydney', localtime_epoch: now },
        current: { last_updated_epoch: now - 300, temp_c: 24.6, is_day: 1, condition },
        forecast: {
          forecastday: [
            {
              date: new Date().toISOString().slice(0, 10),
              day: { maxtemp_c: 29.1, mintemp_c: 16.8, condition },
              hour: Array.from({ length: 24 }, (_, hour) => ({
                time_epoch: now + hour * 3600,
                temp_c: 20,
                condition,
              })),
            },
          ],
        },
      }),
    );
  },
);
server.listen(Number(port), '0.0.0.0', () => process.stdout.write('fixture provider listening\n'));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
