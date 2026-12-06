// Minimal static file server for the explorer (no dependencies).
// The explorer itself is just files: you can host them anywhere (nginx, any
// static host, IPFS). This script is only a convenience for local use.
//
//   node serve.js              -> http://127.0.0.1:4321
//   PORT=8090 HOST=0.0.0.0 node serve.js

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const ALLOWED = new Set(['', 'css', 'js', 'assets']); // folders that may be served

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (rel === '') rel = 'index.html';
      const file = path.resolve(ROOT, rel);
      const top = path.relative(ROOT, file).split(path.sep);
      const type = TYPES[path.extname(file)];
      const okPlace = top.length > 1 ? ALLOWED.has(top[0]) : top[0] === 'index.html';
      if (!file.startsWith(ROOT + path.sep) || !okPlace || !type || req.method !== 'GET') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('Not found');
      }
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
    }
  })
  .listen(PORT, HOST, () => console.log(`Ksarovar Explorer on http://${HOST}:${PORT}`));
