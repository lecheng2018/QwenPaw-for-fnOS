#!/usr/bin/env node
// Standalone host for the optional dsh-web QwenPaw frontend: serves dist/ and
// proxies /api to a local QwenPaw instance. This is a convenience for local
// previews / an independent Web entry — it is NOT part of the fnOS supervisor
// or the fnOS gateway, and it only supports HTTP + SSE (no WebSocket).
//
// Environment:
//   PORT                    listen port                     (default 18877)
//   HOST                    bind address                    (default 127.0.0.1)
//   DSH_WEB_DIST            static build directory          (default ./dist)
//   QWENPAW_UPSTREAM        upstream QwenPaw origin         (default http://127.0.0.1:8088)
//   QWENPAW_UPSTREAM_BASE   upstream mount prefix           (default "", fnOS: /app/qwenpaw/web)
//   DSH_WEB_ASSUME_NO_AUTH  set to "1" when the upstream loopback trusts this
//                           proxy without auth (see README); otherwise /api/auth/status
//                           is passed through untouched.
//
// Examples:
//   # QwenPaw started on its default loopback port at the root path
//   npm run build && node serve.mjs
//   # fnOS-style sub-path mount (QwenPaw loopback port from the console)
//   QWENPAW_UPSTREAM=http://127.0.0.1:43177 QWENPAW_UPSTREAM_BASE=/app/qwenpaw/web \
//     DSH_WEB_ASSUME_NO_AUTH=1 node serve.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 18877);
const HOST = process.env.HOST || '127.0.0.1';
const UPSTREAM = process.env.QWENPAW_UPSTREAM || 'http://127.0.0.1:8088';
const UPSTREAM_BASE = process.env.QWENPAW_UPSTREAM_BASE || '';
const DIST = process.env.DSH_WEB_DIST || path.join(HERE, 'dist');
const ASSUME_NO_AUTH = process.env.DSH_WEB_ASSUME_NO_AUTH === '1';

const upstream = new URL(UPSTREAM);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

function sendFile(req, res, filePath) {
  const stream = fs.createReadStream(filePath);
  stream.on('error', (err) => {
    console.error('[dsh-web] read failed:', filePath, err.message);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Read error');
    } else {
      res.destroy();
    }
  });
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': 'no-store',
  });
  if (req.method === 'HEAD') {
    res.end();
    stream.destroy();
    return;
  }
  stream.pipe(res);
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain' });
    res.end('Method Not Allowed');
    return;
  }
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    rel = pathname;
  }
  if (rel === '/') rel = '/index.html';
  const filePath = path.join(DIST, rel);
  if (!(filePath === DIST || filePath.startsWith(DIST + path.sep))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      // SPA fallback: unknown non-asset paths -> index.html
      if (!path.extname(rel)) {
        const idx = path.join(DIST, 'index.html');
        fs.stat(idx, (e2, st2) => {
          if (e2 || !st2.isFile()) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
          }
          sendFile(req, res, idx);
        });
        return;
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    sendFile(req, res, filePath);
  });
}

function proxy(req, res) {
  const headers = { ...req.headers };
  headers.host = upstream.host;
  delete headers['x-forwarded-for'];
  delete headers['x-real-ip'];
  delete headers['x-forwarded-host'];
  delete headers['x-forwarded-proto'];

  const targetPath = UPSTREAM_BASE.replace(/\/+$/, '') + req.url;
  const upReq = http.request(
    {
      hostname: upstream.hostname,
      port: upstream.port || 80,
      path: targetPath,
      method: req.method,
      headers,
    },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      upRes.on('error', () => res.destroy());
      upRes.pipe(res);
    },
  );
  upReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: `upstream error: ${err.message}` }));
    } else {
      res.end();
    }
  });
  req.on('aborted', () => upReq.destroy());
  req.pipe(upReq);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  // QwenPaw trusts loopback requests without auth; when this proxy is the
  // loopback client, the SPA can skip its login gate.
  if (
    ASSUME_NO_AUTH &&
    (req.method === 'GET' || req.method === 'HEAD') &&
    url.pathname === '/api/auth/status'
  ) {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ enabled: false, has_users: true }));
    return;
  }
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    proxy(req, res);
  } else {
    serveStatic(req, res, url.pathname);
  }
});

server.on('clientError', (_err, socket) => {
  try {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  } catch {
    /* ignore */
  }
});

server.listen(PORT, HOST, () => {
  console.log(
    `[dsh-web] http://${HOST}:${PORT}  dist=${DIST}  api->${UPSTREAM}${UPSTREAM_BASE}`,
  );
});
