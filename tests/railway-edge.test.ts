import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';

const host = 'watchsesh-fixture.up.railway.app';
const film = '/media/tears-of-steel-e21563e57d4d.mp4';
const bytes = Buffer.alloc(3_347_730);
for (let n = 0; n < bytes.length; n++) bytes[n] = n % 251;
const tag = '"demo-current"';
const modified = 'Mon, 28 Dec 2026 10:00:00 GMT';

async function listen(t: TestContext, server: Server): Promise<number> {
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

async function fixture(t: TestContext, failedHead = false) {
  const root = await mkdtemp(join(tmpdir(), 'watchsesh-range-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const runtime = join(root, 'runtime/edge.mjs');
  const content = join(root, 'payload/site', film);
  await mkdir(dirname(runtime), { recursive: true });
  await mkdir(dirname(content), { recursive: true });
  await Promise.all([
    copyFile(new URL('../deploy/railway/runtime/edge.mjs', import.meta.url), runtime),
    writeFile(content, bytes),
  ]);
  const { gateway } = await import(pathToFileURL(runtime).href);
  const upstream = createServer((req, res) => {
    assert.equal(req.url, film);
    res.setHeader('etag', tag);
    res.setHeader('last-modified', modified);
    if (req.headers['if-none-match'] === tag) return res.writeHead(304).end();
    if (failedHead && req.method === 'HEAD')
      return res.writeHead(503, { 'content-length': 10 }).end();
    // Match the standalone asset server's full response to a Range request.
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': bytes.length });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  });
  const upstreamPort = await listen(t, upstream);
  const port = await listen(
    t,
    gateway(host, upstreamPort, () => true),
  );

  return async (condition: Record<string, string> = {}) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path: film,
      signal: AbortSignal.timeout(3000),
      headers: {
        host,
        'x-forwarded-host': host,
        'x-forwarded-proto': 'https',
        'x-real-ip': '192.0.2.1',
        range: 'bytes=512-1023',
        ...condition,
      },
    });
    const received = once(req, 'response');
    req.end();
    const [res] = (await received) as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) };
  };
}

test('Railway serves only the requested demo bytes when a conditional seek matches', async (t) => {
  const get = await fixture(t);
  const conditions: Record<string, string>[] = [{}, { 'if-range': tag }, { 'if-range': modified }];
  for (const condition of conditions) {
    const r = await get(condition);
    assert.equal(r.status, 206);
    assert.equal(r.headers['content-range'], 'bytes 512-1023/' + bytes.length);
    assert.equal(r.headers['content-length'], '512');
    assert.deepEqual(r.body, bytes.subarray(512, 1024));
  }
});

test('Railway sends the full demo for a stale or weak seek validator', async (t) => {
  const get = await fixture(t);
  for (const validator of ['"demo-old"', 'W/' + tag]) {
    const r = await get({ 'if-range': validator });
    assert.equal(r.status, 200);
    assert.equal(r.body.length, bytes.length);
  }
});

test('Railway preserves the demo cache validation response during a seek', async (t) => {
  const get = await fixture(t);
  const r = await get({ 'if-none-match': tag });
  assert.equal(r.status, 304);
  assert.equal(r.headers.etag, tag);
  assert.equal(r.body.length, 0);
});

test('Railway ends a demo seek when upstream cannot describe the film', async (t) => {
  const get = await fixture(t, true);
  const r = await get();
  assert.equal(r.status, 502);
  assert.equal(r.body.length, 0);
});
