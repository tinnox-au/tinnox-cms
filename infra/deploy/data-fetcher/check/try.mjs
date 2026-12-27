// One attempt from inside the sandbox (firewall-check.sh): what comes back from host:port?
//   node try.mjs tcp <host> <port>   prints connected | refused | silent
//   node try.mjs udp <host> <port>   prints answered | silent   (listen.mjs echoes a datagram)
import { createSocket } from 'node:dgram';
import { connect, isIPv6 } from 'node:net';

const [kind, host, port] = process.argv.slice(2);
const done = (word) => {
  process.stdout.write(`${word}\n`);
  process.exit(0);
};
setTimeout(() => done('silent'), 1500);
if (kind === 'udp') {
  const socket = createSocket(isIPv6(host) ? 'udp6' : 'udp4');
  socket.on('message', () => done('answered'));
  socket.on('error', () => done('silent'));
  socket.send('ping', Number(port), host);
} else {
  const socket = connect({ host, port: Number(port) });
  socket.on('connect', () => done('connected'));
  socket.on('error', (error) =>
    done(
      error.code === 'ECONNREFUSED'
        ? 'refused'
        : error.code === 'EHOSTUNREACH' || error.code === 'ENETUNREACH'
          ? 'silent'
          : `error:${error.code}`,
    ),
  );
}
