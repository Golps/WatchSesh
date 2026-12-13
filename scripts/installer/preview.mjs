import { readFileSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { loopback, label, random } from './cloudflare.mjs';
import { session } from './session.mjs';
import { page } from './page.mjs';
import { commit, digest } from './release.mjs';

const assets = new Map([
  ['/brand.css', ['text/css', '../../packages/shared/src/brand/brand.css']],
  ['/allo-friendly.woff2', ['font/woff2', '../../packages/shared/src/brand/allo-friendly.woff2']],
  ['/mark.svg', ['image/svg+xml', '../../apps/web/public/images/logo-mark.svg']],
  ['/setup.css', ['text/css', './setup.css']],
]);
export const headers = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'none'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "form-action 'self' https://dash.cloudflare.com",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
};

export function checked(bytes, expected) {
  if (digest(bytes) !== expected) throw new Error('Release checksum mismatch');
  const release = JSON.parse(bytes);
  if (release.commit !== commit) throw new Error('Wrong release');
  return release;
}

async function fieldsOf(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new Error('Expected form');
  }
  let data = '';
  for await (const chunk of request) {
    data += chunk;
    if (data.length > 8192) throw new Error('Form too large');
  }
  return new URLSearchParams(data);
}

// Single browser session. No access logs or persistence. The callback is a POST,
// so the browser never puts the authorization code or the host password in a URL.
export function handler(flow, live = () => true) {
  const { origin } = flow;
  const cookie = '__Host-setup=' + flow.id;
  let claimed = false;
  let ticket;
  return async (req, res) => {
    const reply = (status, type, body, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': type, ...extra });
      res.end(body);
    };
    const redirect = (location = '/') => reply(303, 'text/plain', '', { Location: location });
    const stop = () => reply(400, 'text/plain', 'Return to the original setup tab and try again.');
    try {
      if (
        !live() ||
        req.headers.host !== new URL(origin).host ||
        (flow.hosted && !req.socket.encrypted)
      )
        return stop();
      const asset = assets.get(req.url);
      if (asset && req.method === 'GET') {
        return reply(200, asset[0], readFileSync(new URL(asset[1], import.meta.url)));
      }
      const bound = req.headers.cookie?.split(/;\s*/).includes(cookie);
      if (req.method === 'GET' && req.url === '/') {
        if (claimed && !bound) return stop();
        claimed = true;
        const view = flow.view();
        if (flow.hosted && ticket?.stage !== view.stage)
          ticket = { stage: view.stage, code: random() };
        return reply(200, 'text/html; charset=utf-8', page(view, ticket?.code), {
          'Set-Cookie': cookie + '; Path=/; Secure; HttpOnly; SameSite=None',
        });
      }
      if (!bound || req.method !== 'POST') return stop();
      if (req.url === '/callback') {
        // A secure provider returning to native HTTP loopback can send Origin: null.
        // A navigation alone does not identify Cloudflare. Keep the session cookie,
        // one-time state and PKCE mandatory. No exception for HTTPS or action forms.
        const nativePost =
          origin === loopback &&
          req.socket.remoteAddress === '127.0.0.1' &&
          req.headers.origin === 'null' &&
          req.headers['sec-fetch-site'] === 'cross-site' &&
          req.headers['sec-fetch-mode'] === 'navigate' &&
          req.headers['sec-fetch-dest'] === 'document';
        if (!nativePost && req.headers.origin !== 'https://dash.cloudflare.com') return stop();
        const fields = await fieldsOf(req);
        return live() && flow.callback(fields) ? redirect() : stop();
      }
      if (req.url !== '/' || req.headers.origin !== origin) return stop();
      const fields = await fieldsOf(req);
      const view = flow.view();
      if (!live() || fields.getAll('action').length !== 1) return stop();
      if (flow.hosted) {
        if (
          !ticket ||
          ticket.stage !== view.stage ||
          fields.getAll('ticket').length !== 1 ||
          fields.get('ticket') !== ticket.code
        )
          return stop();
        ticket = undefined;
      }
      switch (fields.get('action')) {
        case 'start': {
          const url = flow.start();
          return url ? redirect(url) : stop();
        }
        case 'cancel':
          await flow.cancel();
          break;
        case 'choose': {
          const address = view.current ?? fields.get('address');
          if (!address || !label.test(address) || !flow.choose(address)) return stop();
          break;
        }
        case 'install':
          if (
            view.stage === 'save' &&
            (fields.getAll('saved').length !== 1 || fields.get('saved') !== 'on')
          )
            return stop();
          if (!flow.proceed()) return stop();
          break;
        default:
          return stop();
      }
      return redirect();
    } catch {
      return stop();
    }
  };
}

if (import.meta.main) {
  const config = JSON.parse(readFileSync('.private/installer.json', 'utf8'));
  if (config.hostedOrigin !== undefined)
    throw new Error('Use the hosted preview for a hosted origin');
  const release = checked(readFileSync(config.bundle), config.sha256);
  const flow = session(config, release);
  const server =
    flow.origin === loopback
      ? httpServer(handler(flow))
      : httpsServer(
          { cert: readFileSync(config.cert), key: readFileSync(config.key) },
          handler(flow),
        );
  server.listen(8789, '127.0.0.1', () =>
    console.log('Private WatchSesh preview at ' + flow.origin),
  );
  const close = async () => {
    server.close();
    await flow.cancel();
    await flow.settled();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
