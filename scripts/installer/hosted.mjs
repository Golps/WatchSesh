// A private rehearsal server for a registered HTTPS callback. It never binds a
// public interface or forwards a browser-provided host, account or credential.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { checked, handler, headers } from './preview.mjs';
import { session, originFor } from './session.mjs';

export function hosted(config, release, send = fetch, pause) {
  if (!config.hostedOrigin || config.httpLoopback) throw new Error('HTTPS origin required');
  const origin = originFor(config);
  const host = new URL(origin).host;
  const sessions = new Map();
  const stopping = new Set();
  const lifetime = 15 * 60 * 1000;
  let closed = false;

  function retire(entry) {
    sessions.delete(entry.flow.id);
    clearTimeout(entry.timer);
    const done = entry.flow.cancel().then(() => entry.flow.settled());
    stopping.add(done);
    void done.finally(() => stopping.delete(done));
  }

  function request(req, res) {
    const fail = (code, message) => {
      res.writeHead(code, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(message);
    };
    if (closed || !req.socket.encrypted || req.headers.host !== host) {
      return fail(400, 'Use the original secure setup address.');
    }
    const cookies = (req.headers.cookie ?? '')
      .split(/;\s*/)
      .filter((c) => c.startsWith('__Host-setup='));
    if (cookies.length > 1) return fail(400, 'Check your setup tab.');
    const id = cookies[0]?.slice('__Host-setup='.length);
    let entry = sessions.get(id);
    if (entry && Date.now() >= entry.expires) {
      retire(entry);
      entry = undefined;
    }
    if (!entry) {
      if (req.method !== 'GET' || req.url !== '/') {
        return fail(
          400,
          'Setup expired. Check Workers & Pages and Connected Applications before restarting.',
        );
      }
      if (id) {
        res.writeHead(410, {
          ...headers,
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': '__Host-setup=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=None',
        });
        return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Setup expired</title></head><body><main><h1>Setup expired</h1>
          <p>Cloudflare may have saved a site or kept an authorization. Check Workers &amp; Pages
          and revoke only the WatchSesh installer in Connected Applications before starting again.</p>
          <a href="/">Start a new setup</a></main></body></html>`);
      }
      if (sessions.size + stopping.size >= 8) {
        return fail(503, 'This private preview is busy. Try again shortly.');
      }
      const flow = session(config, release, send, pause);
      const expires = Date.now() + lifetime;
      const live = () => !closed && Date.now() < expires && sessions.has(flow.id);
      entry = { flow, expires, serve: handler(flow, live) };
      entry.timer = setTimeout(() => retire(entry), lifetime).unref();
      sessions.set(flow.id, entry);
    }
    return entry.serve(req, res);
  }

  async function close() {
    closed = true;
    for (const entry of sessions.values()) retire(entry);
    await Promise.all(stopping);
  }
  return { request, close };
}

if (import.meta.main) {
  const config = JSON.parse(readFileSync('.private/hosted.json', 'utf8'));
  const release = checked(readFileSync(config.bundle), config.sha256, config.commit);
  const app = hosted(config, release);
  const server = createServer(
    {
      cert: readFileSync(config.cert),
      key: readFileSync(config.key),
      requestTimeout: 15000,
      headersTimeout: 10000,
    },
    app.request,
  );
  server.listen(Number(new URL(config.hostedOrigin).port || 443), '127.0.0.1');
  const stop = async () => {
    server.close();
    server.closeAllConnections();
    await app.close();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
