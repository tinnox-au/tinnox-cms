// An upload's name and request data given to a media tool: each marked reported or not.
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';

const PDFTOPPM = '/usr/bin/pdftoppm';

// @fastify/multipart's request.file(), on Node's own server.
createServer(async (request) => {
  const part = await request.file();
  if (part === undefined) return;
  // Reported: the upload's own name as ffmpeg's input.
  execFile('/usr/bin/ffmpeg', ['-i', part.filename, '-f', 'null', '-']);
  const query = { page: String(request.headers['x-page']) };
  // Reported: a request field as pdftoppm's first page.
  spawn(PDFTOPPM, ['-f', query.page, '/tmp/in.pdf']);
  // Not reported: the API's own arguments.
  spawn(PDFTOPPM, ['-f', '1', '/tmp/in.pdf']);
  // Not reported by this query: a program that is not a media tool.
  execFile('/usr/bin/file', ['--', part.filename]);
});
