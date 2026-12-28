// Only for a dedicated, single-service Railway environment with validated public
// HTTP ingress. Header syntax alone cannot authenticate the ingress peer.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream';
// The standalone asset server ignores Range. Limit support to the one pinned demo
// asset, getting its real headers from workerd before streaming a bounded slice.
const film = '/media/tears-of-steel-e21563e57d4d.mp4';
const clip = new URL('../payload/site' + film, import.meta.url);
function filmRange(range, length) {
  const [, start, end] = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(range) ?? [];
  if (!start && !end) return null;
  const from = start ? Number(start) : Math.max(0, length - Number(end));
  const to = start && end ? Math.min(Number(end), length - 1) : length - 1;
  return from <= to && from < length ? [from, to] : null;
}
import { isIP } from 'node:net';
const healthName = 'healthcheck.railway.app';
const passthrough = new Set([
  'accept',
  'accept-language',
  'accept-encoding',
  'authorization',
  'cache-control',
  'content-type',
  'content-length',
  'if-modified-since',
  'if-none-match',
  'if-range',
  'range',
  'user-agent',
  'access-control-request-headers',
  'access-control-request-method',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
]);
function canonicalAddress(input) {
  if (!input || input.includes('%') || !isIP(input)) return null;
  if (isIP(input) === 4) return input;
  const normalized = new URL('http://[' + input + ']/').hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f\d]+):([a-f\d]+)$/.exec(normalized);
  if (!mapped) return normalized;
  return mapped
    .slice(1)
    .flatMap((x) => [parseInt(x, 16) >> 8, parseInt(x, 16) & 255])
    .join('.');
}

export function route(req, host, internal, upgrade = false) {
  const vals = req.headersDistinct;
  const single = (k) => (vals[k]?.length === 1 ? vals[k][0] : undefined);
  const actual = single('host');
  const target = req.url;
  if (
    !actual ||
    !target.startsWith('/') ||
    target.startsWith('//') ||
    target.includes('\\') ||
    target.includes('#')
  )
    return null;
  // A deployment probe gets just readiness. No application headers or routes.
  if (actual === healthName)
    return !upgrade && req.method === 'GET' && target === '/_railway/ready'
      ? { probe: true }
      : null;
  if (
    actual !== host ||
    single('x-forwarded-host') !== host ||
    single('x-forwarded-proto') !== 'https'
  )
    return null;
  const client = canonicalAddress(single('x-real-ip'));
  if (!client || !['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS'].includes(req.method)) return null;
  if (vals.origin && !single('origin')) return null;
  const origin = single('origin');
  if (
    origin &&
    origin !== 'https://' + host &&
    !/^(chrome|moz|safari-web)-extension:\/\/[a-z0-9-]+$/i.test(origin)
  )
    return null;
  if (new URL(target, internal).origin !== internal) return null;
  const headers = { host: new URL(internal).host, 'cf-connecting-ip': client };
  if (origin) headers.origin = origin === 'https://' + host ? internal : origin;
  // Never pass a caller-provided forwarding chain, cookies, CF headers, or hop fields.
  for (const key of passthrough) if (single(key) !== undefined) headers[key] = single(key);
  if (upgrade) {
    if (
      req.method !== 'GET' ||
      single('upgrade')?.toLowerCase() !== 'websocket' ||
      !single('sec-websocket-key') ||
      single('sec-websocket-version') !== '13' ||
      vals['sec-websocket-protocol'] ||
      !/^\/parties\/rooms\/[A-Za-z0-9]{10}\/?(?:\?|$)/.test(target)
    )
      return null;
    headers.connection = 'Upgrade';
    headers.upgrade = 'websocket';
    headers['sec-websocket-key'] = single('sec-websocket-key');
    headers['sec-websocket-version'] = '13';
  }
  return { headers, path: target, method: req.method };
}
export function gateway(host, port, ready) {
  const internal = 'http://127.0.0.1:' + port;
  function checked(req, upgrade) {
    try {
      return route(req, host, internal, upgrade);
    } catch {
      return null;
    }
  }
  function request(options) {
    return http
      .request({ hostname: '127.0.0.1', port, ...options, timeout: 30000 })
      .on('timeout', function () {
        this.destroy();
      });
  }
  const server = http.createServer({ maxHeaderSize: 32768 }, (req, res) => {
    const pass = checked(req, false);
    function end(status) {
      if (res.headersSent) return res.destroy();
      res.writeHead(status, { 'cache-control': 'no-store' }).end();
    }
    if (!pass) return end(403);
    if (!ready()) return end(503);
    if (pass.probe) return end(200);
    const range = pass.path === film && pass.method === 'GET' ? pass.headers.range : undefined;
    const ifRange = pass.headers['if-range'];
    const readHeaders = range && !ifRange;
    if (readHeaders) {
      pass.method = 'HEAD';
      delete pass.headers.range;
    }
    const up = request(pass);
    up.on('error', () => end(502));
    req.on('error', () => up.destroy());
    res.on('close', () => {
      if (!res.writableEnded) up.destroy();
    });
    up.on('response', (r) => {
      const headers = { ...r.headers };
      for (const h of [
        'transfer-encoding',
        'connection',
        'keep-alive',
        'upgrade',
        'trailer',
        'proxy-connection',
      ])
        delete headers[h];
      if (readHeaders && r.statusCode !== 200 && r.statusCode !== 304) {
        r.resume();
        return end(502);
      }
      // Preserve cache responses and serve the full film when the seek's validator is stale.
      if (
        range &&
        r.statusCode === 200 &&
        (!ifRange ||
          (ifRange.startsWith('"') && ifRange === headers.etag) ||
          ifRange === headers['last-modified'])
      ) {
        if (readHeaders) r.resume();
        else r.destroy();
        const size = Number(headers['content-length']);
        if (
          headers['content-type'] !== 'video/mp4' ||
          !Number.isSafeInteger(size) ||
          size < 1 ||
          headers['content-encoding']
        )
          return end(502);
        headers['accept-ranges'] = 'bytes';
        const bounds = filmRange(range, size);
        if (!bounds) {
          res
            .writeHead(416, { 'content-range': 'bytes */' + size, 'cache-control': 'no-store' })
            .end();
          return;
        }
        const [start, endByte] = bounds;
        headers['content-length'] = String(endByte - start + 1);
        headers['content-range'] = 'bytes ' + start + '-' + endByte + '/' + size;
        res.writeHead(206, headers);
        pipeline(createReadStream(clip, { start, end: endByte }), res, () => {});
        return;
      }
      if (headers.location) {
        const to = new URL(headers.location, internal);
        if (to.origin !== internal) {
          r.resume();
          return end(502);
        }
        headers.location = 'https://' + host + to.pathname + to.search + to.hash;
      }
      res.writeHead(r.statusCode, headers);
      r.on('error', () => res.destroy());
      r.pipe(res);
    });
    req.pipe(up);
  });
  server.on('upgrade', (req, client, first) => {
    client.on('error', () => client.destroy());
    const reject = (code) =>
      client.end(
        'HTTP/1.1 ' + code + ' Request refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
    const pass = checked(req, true);
    if (!pass) return reject(403);
    if (!ready()) return reject(503);
    const up = request(pass);
    up.on('response', (r) => {
      r.resume();
      reject(r.statusCode);
    });
    up.on('error', () => client.destroy());
    client.once('close', () => up.destroy());
    up.on('upgrade', (reply, socket, head) => {
      const accept = reply.headers['sec-websocket-accept'];
      if (reply.statusCode !== 101 || !accept) {
        socket.destroy();
        return reject(502);
      }
      socket.setTimeout(0);
      socket.on('error', () => client.destroy());
      socket.on('close', () => client.destroy());
      client.on('close', () => socket.destroy());
      client.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
          accept +
          '\r\n\r\n',
      );
      if (head.length) client.write(head);
      if (first.length) socket.write(first);
      socket.pipe(client).pipe(socket);
    });
    up.end();
  });
  return server;
}
