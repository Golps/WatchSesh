import assert from 'node:assert/strict';
import test from 'node:test';
import { callPreflight, withCallCors } from '../apps/server/src/call-cors';

const origin = 'safari-web-extension://12345678-abcd';
function preflight(headers: Record<string, string> = {}) {
  return new Request('https://watchsesh.com/parties/rooms/ABCD2345EF/call/sessions/new', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization, content-type',
      ...headers,
    },
  });
}

test('extension preflight succeeds without authentication for every call method', () => {
  for (const scheme of ['safari-web-extension', 'chrome-extension', 'moz-extension']) {
    for (const method of ['GET', 'POST', 'PUT']) {
      const allowed = `${scheme}://12345678-abcd`;
      const response = callPreflight(
        preflight({ Origin: allowed, 'Access-Control-Request-Method': method }),
      );
      assert.equal(response.status, 204);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), allowed);
      assert.equal(
        response.headers.get('Access-Control-Allow-Headers'),
        'Authorization, Content-Type, X-WatchSesh-Access',
      );
      assert.match(response.headers.get('Vary')!, /Origin/);
      assert.match(response.headers.get('Vary')!, /Access-Control-Request-Headers/);
    }
  }
});

test('preflight refuses websites, opaque origins and extension origin lookalikes', () => {
  for (const value of [
    'https://evil.example',
    'null',
    `${origin}.evil.example`,
    `${origin}/path`,
  ]) {
    const response = callPreflight(preflight({ Origin: value }));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.equal(
    callPreflight(new Request('https://watchsesh.com', { method: 'OPTIONS' })).status,
    403,
  );
});

test('preflight only allows call methods and the required request headers', () => {
  for (const headers of [
    { 'Access-Control-Request-Method': 'DELETE' },
    { 'Access-Control-Request-Method': '' },
    { 'Access-Control-Request-Headers': 'authorization, x-untrusted' },
  ]) {
    const response = callPreflight(preflight(headers));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('Access-Control-Allow-Methods'), null);
  }
  assert.equal(
    callPreflight(preflight({ 'Access-Control-Request-Headers': ' Authorization , CONTENT-TYPE ' }))
      .status,
    204,
  );
});

test('CORS preserves real response status, body and headers, including errors', async () => {
  const request = new Request('https://watchsesh.com', { headers: { Origin: origin } });
  for (const status of [200, 401, 403, 404, 429, 502]) {
    const response = withCallCors(
      request,
      new Response('original', { status, headers: { Vary: 'Accept', 'Retry-After': '60' } }),
    );
    assert.equal(response.status, status);
    assert.equal(await response.text(), 'original');
    assert.equal(response.headers.get('Retry-After'), '60');
    assert.equal(response.headers.get('Vary'), 'Accept, Origin');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(response.headers.get('Access-Control-Allow-Credentials'), null);
  }
});

test('CORS does not expose real call responses to websites or change no-Origin clients', () => {
  for (const headers of [{}, { Origin: 'https://evil.example' }]) {
    const response = new Response('private', { status: 401 });
    assert.equal(
      withCallCors(new Request('https://watchsesh.com', { headers }), response),
      response,
    );
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
});
