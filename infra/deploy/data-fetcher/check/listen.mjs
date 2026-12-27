// Listeners for the sandbox (firewall-check.sh): each argument is tcp:<port>, tcp6:<port> or
// udp:<port>, on every address of the namespace it runs in. TCP accepts and hangs up; UDP echoes.
import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';

for (const spec of process.argv.slice(2)) {
  const [kind, port] = spec.split(':');
  if (kind === 'udp') {
    const socket = createSocket('udp4');
    socket.on('message', (message, from) => socket.send(message, from.port, from.address));
    socket.bind(Number(port), '0.0.0.0');
  } else {
    const server = createServer((socket) => socket.end());
    if (kind === 'tcp6') server.listen({ port: Number(port), host: '::', ipv6Only: true });
    else server.listen(Number(port), '0.0.0.0');
  }
}
