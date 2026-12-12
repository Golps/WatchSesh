import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderSeo, seoArtifacts, seoPlugin } from '../apps/web/seo';

const html =
  '<html><head><title>Old title</title><meta name="description" content="Old description" /></head><body data-view="home"><section id="home"></section><section id="install" hidden></section><section id="privacy" hidden></section><section id="errors" hidden></section></body></html>';
const headers =
  '/*\n  X-Content-Type-Options: nosniff\n/check\n  Content-Type: text/html; charset=utf-8\n  Content-Disposition: inline\n';

test('demo frames retain their own titles and noindex directive', async () => {
  const transform = seoPlugin('https://watch.example').transformIndexHtml;
  assert.ok(typeof transform === 'function');
  for (const name of ['chat', 'call']) {
    const path = `/demo/${name}.html`;
    const frame = `<head><meta name="robots" content="noindex" /><title>${name}</title></head>`;
    assert.equal(await transform(frame, { path, filename: path }), frame);
  }
  const homepage = await transform(html, { path: '/index.html', filename: 'index.html' });
  assert.ok(typeof homepage === 'string');
  assert.ok(homepage.includes('<title>WatchSesh — Movie night. From anywhere.</title>'));
});

test('non-indexed pages expose rich previews while every page remains noindex', () => {
  for (const path of ['/', '/install', '/privacy', '/errors'] as const) {
    const page = renderSeo(html, path, false, 'https://watch.example');
    assert.match(page, /name="robots" content="noindex, nofollow"/);
    assert.match(
      page,
      /property="og:image" content="https:\/\/watch.example\/images\/watchsesh-social-c28162a945ac.png"/,
    );
    assert.match(page, /name="twitter:card" content="summary_large_image"/);
    assert.equal((page.match(/<title>/g) ?? []).length, 1);
    assert.ok(page.includes(`rel="canonical" href="https://watch.example${path}"`));
  }
  const result = seoArtifacts(false, headers, 'https://watch.example');
  assert.match(result.headers, /^\/\*\n  X-Robots-Tag: noindex, nofollow/);
  assert.match(result.headers, /Content-Disposition: inline/);
  assert.match(result.robots, /Allow: \//);
  assert.doesNotMatch(result.robots, /Disallow: \/\s*$/m);
  assert.doesNotMatch(result.robots, /^Sitemap:/m);
  assert.doesNotMatch(result.sitemap, /<url>/);
});

test('public sites index only public pages and preserve private-page restrictions', () => {
  for (const path of ['/', '/host', '/install', '/privacy'] as const)
    assert.match(
      renderSeo(html, path, true, 'https://watch.example'),
      /content="index, follow, max-image-preview:large"/,
    );
  assert.match(
    renderSeo(html, '/errors', true, 'https://watch.example'),
    /content="noindex, nofollow"/,
  );
  const install = renderSeo(
    renderSeo(html, '/', false, 'https://watch.example'),
    '/install',
    true,
    'https://watch.example',
  );
  assert.match(install, /<section id="home" hidden>/);
  assert.match(install, /<section id="install">/);
  assert.equal((install.match(/name="robots"/g) ?? []).length, 1);
  const result = seoArtifacts(true, headers, 'https://watch.example');
  assert.doesNotMatch(result.headers, /^\/\*\n  X-Robots-Tag/);
  assert.match(result.headers, /\/owner\n  X-Robots-Tag: noindex, nofollow/);
  assert.match(result.robots, /Sitemap: https:\/\/watch.example\/sitemap.xml/);
  assert.equal((result.sitemap.match(/<url>/g) ?? []).length, 4);
  assert.doesNotMatch(result.sitemap, /errors|check|downloads/);
});

test('invite links share the invite preview and are never indexed', () => {
  for (const indexable of [false, true]) {
    const page = renderSeo(html, '/join', indexable, 'https://watch.example');
    assert.match(page, /name="robots" content="noindex, nofollow"/);
    assert.match(page, /property="og:title" content="You’re invited to a WatchSesh"/);
    assert.match(
      page,
      /property="og:image" content="https:\/\/watch.example\/images\/watchsesh-invite-737b3cb7470c.png"/,
    );
    assert.match(
      page,
      /name="twitter:image" content="https:\/\/watch.example\/images\/watchsesh-invite-737b3cb7470c.png"/,
    );
    assert.match(page, /<body data-view="home">/);
  }
});

test('an unconfigured community instance never points people back to the private site', () => {
  const invite = renderSeo(html, '/join', false, '');
  assert.doesNotMatch(invite, /watchsesh\.com|rel="canonical"/);
  assert.match(invite, /property="og:image" content="\/images\/watchsesh-invite/);
  const own = renderSeo(html, '/owner', false, 'https://watch.example');
  assert.match(own, /rel="canonical" href="https:\/\/watch\.example\/owner"/);
  assert.match(own, /content="noindex, nofollow"/);
});

test('host setup needs no client script and only links a configured template', async () => {
  const markup = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  const source = 'https://gitlab.com/example/watch';
  for (const repository of [source, '']) {
    const transform = seoPlugin('', repository).transformIndexHtml;
    assert.ok(typeof transform === 'function');
    const result = await transform(markup, { path: '/index.html', filename: 'index.html' });
    assert.ok(typeof result === 'string');
    const page = renderSeo(result, '/host', false, '');
    assert.match(page, /<section id="host"[^>]*aria-labelledby="host-title">/);
    const prompt = page.match(/<textarea id="host-prompt"[^>]*>([\s\S]*?)<\/textarea>/)?.[1];
    assert.ok(prompt !== undefined);
    if (repository) {
      const deploy = 'https://deploy.workers.cloudflare.com/?url=' + encodeURIComponent(source);
      assert.ok(page.includes(`data-deploy href="${deploy}"`));
      assert.ok(prompt.includes(source) && prompt.includes(deploy));
      assert.match(prompt, /SERVICE_ADMIN_KEY/);
      assert.match(prompt, /Never ask me to share passwords/);
      assert.match(prompt, /open \/owner/);
      assert.match(prompt, /room password/);
      assert.ok(page.includes(`data-source href="${source}"`));
      assert.match(page, /<details id="host-walkthrough" data-template-copy>/);
      assert.match(page, /<details id="host-local">/);
      assert.doesNotMatch(page, /data-host-start hidden/);
    } else {
      assert.equal(prompt, '');
      assert.match(page, /data-host-start hidden/);
      assert.doesNotMatch(page, /data-deploy href/);
      assert.match(page, /<details id="host-local" open>/);
    }
  }
});
