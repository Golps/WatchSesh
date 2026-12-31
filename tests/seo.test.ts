import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderSeo, seoArtifacts, seoPlugin } from '../apps/web/seo';

const html =
  '<html><head><title>Old title</title><meta name="description" content="Old description" /></head><body data-view="home"><section id="home"></section><section id="install" hidden></section><section id="privacy" hidden></section><section id="errors" hidden></section></body></html>';
const headers =
  '/*\n  X-Content-Type-Options: nosniff\n/check\n  Content-Type: text/html; charset=utf-8\n  Content-Disposition: inline\n';

test('the demo chat frame keeps its own title and noindex directive', async () => {
  const transform = seoPlugin('https://watch.example').transformIndexHtml;
  assert.ok(typeof transform === 'function');
  const path = '/demo/chat.html';
  const frame = readFileSync(new URL('../apps/web/demo/chat.html', import.meta.url), 'utf8');
  assert.match(frame, /name="robots" content="noindex"/);
  assert.match(frame, /<title>WatchSesh chat<\/title>/);
  assert.equal(await transform(frame, { path, filename: path }), frame);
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

test('only the home and hosting pages preload the robot artwork', () => {
  const markup = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  for (const staticSite of [false, true]) {
    const homepage = renderSeo(markup, '/', staticSite, '', staticSite);
    const host = renderSeo(homepage, '/host', staticSite, '', staticSite);
    for (const page of [homepage, host]) {
      for (const theme of ['light', 'dark']) {
        const preload = new RegExp(
          `<link\\b[^>]*rel="preload"[^>]*href="/images/bots-${theme}\\.webp"[^>]*media="\\(prefers-color-scheme: ${theme}\\)"`,
        );
        assert.match(page, preload);
      }
    }
    for (const path of ['/install', '/owner', '/privacy', '/errors', '/join'] as const) {
      const page = renderSeo(homepage, path, staticSite, '', staticSite);
      assert.doesNotMatch(page, /<link\b[^>]*href="\/images\/bots-(?:light|dark)\.webp"/, path);
    }
  }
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

test('static pages remove the dashboard and keep full invite entry without affecting self-hosts', () => {
  const markup = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  const site = renderSeo(markup, '/', true, 'https://watchsesh.com', true);
  assert.doesNotMatch(site, /href="\/owner"|id="owner-key"|id="owner-auth"/);
  assert.match(site, /Paste your full invite link/);
  const host = renderSeo(markup, '/owner', false, '');
  assert.match(host, /id="owner-key"/);
});
test('the public hosting page never links to a speculative template or offers broad account permissions', async () => {
  const markup = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  for (const source of [
    'https://github.com/Golps/WatchSesh',
    'https://gitlab.com/example/watch',
    '',
  ]) {
    const transform = seoPlugin('', source).transformIndexHtml;
    assert.ok(typeof transform === 'function');
    const result = await transform(markup, { path: '/index.html', filename: 'index.html' });
    assert.ok(typeof result === 'string');
    const page = renderSeo(result, '/host', false, '');
    assert.match(page, /<section id="host"[^>]*aria-labelledby="host-title">/);
    assert.doesNotMatch(
      page,
      /href="https:\/\/(?:github|gitlab)|deploy\.workers\.cloudflare\.com|data-deploy|id="deploy-host"/i,
    );
    assert.match(page, /id="start-host"/);
    if (source) assert.ok(result.includes('href="' + source + '"'));
    assert.match(page, /id="guest-join"[^>]*href="\/join"/);
    assert.match(page, /id="guest-install"[^>]*href="\/install"/);
    assert.match(page, /id="host-description">[^<]*Railway account[^<]*reuse[^<]*Free plan limits/);
    const help = page.match(/id="owner-key-help">([\s\S]*?)<\/p>/)?.[1] ?? '';
    assert.match(help, /dashboard password/);
    assert.doesNotMatch(help, /Railway|SERVICE_ADMIN_KEY/);
    assert.match(page, /On Cloudflare, the key/);
    assert.doesNotMatch(page, /older-versions\.txt|errors-older|older extensions/i);
    assert.doesNotMatch(
      page,
      /owner-calls|enable calls|voice and video|join voice|camera and microphone/i,
    );
    assert.doesNotMatch(page, /runs in its host’s Railway account|data-railway|data-standard/);
    assert.match(page, /Railway account/);
    assert.match(page, /id="direct-limits">[\s\S]*?\$5/);
    assert.match(page, /https:\/\/docs\.railway\.com\/pricing\/free-plan/);
    assert.doesNotMatch(
      page,
      /id="host-prompt"|copy-host-prompt|free Cloudflare account|Workers Scripts Edit|railway\.com\/(?:deploy|new\/template)\//i,
    );
    const dev = await transform(markup, {
      path: '/index.html',
      originalUrl: '/host?test=never-include-this',
      filename: 'index.html',
    });
    assert.ok(
      typeof dev === 'string' &&
        dev.includes('Railway account') &&
        !dev.includes('never-include-this'),
    );
  }
});

test('the built Railway variant is a host, with both entry points and no provisioning UI', async () => {
  const markup = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  assert.throws(() => seoPlugin('', '', true, '1234567'));
  assert.throws(() => seoPlugin('https://watchsesh.com', '', false, '1234567'));
  assert.throws(() => seoPlugin('', '', false, 'not-a-revision'));
  const plugin = seoPlugin('', '', false, 'a1b2c3d');
  const transform = plugin.transformIndexHtml;
  assert.ok(typeof transform === 'function');
  const built = await transform(markup, { path: '/index.html', filename: 'index.html' });
  assert.ok(typeof built === 'string');
  assert.match(built, /This site runs in its host’s Railway account/);
  const help = built.match(/id="owner-key-help">([\s\S]*?)<\/p>/)?.[1] ?? '';
  assert.match(help, /SERVICE_ADMIN_KEY/);
  assert.match(help, /WatchSesh → Variables on Railway/);
  assert.doesNotMatch(help, /dashboard password/);
  assert.match(built, /Demo messages stay in this tab/);
  assert.doesNotMatch(
    built,
    /owner-calls|enable calls|voice and video|join voice|camera and microphone/i,
  );
  assert.doesNotMatch(
    built,
    /Cloudflare|command-line helper|data-standard|data-railway|older-versions\.txt/,
  );
  const host = renderSeo(built, '/host', false, '').match(
    /<section id="host"[\s\S]*?<\/section>/,
  )?.[0];
  assert.ok(host);
  assert.match(host, /id="railway-instance" data-revision="a1b2c3d"/);
  assert.match(host, /id="continue-host"[^>]*href="\/install#host"\s*>/);
  assert.match(host, /id="guest-install"[^>]*href="\/install"/);
  assert.match(host, /id="guest-join"[^>]*href="\/join"/);
  assert.doesNotMatch(
    host,
    /direct-guide|start-host|host-prompt|<textarea|Cloudflare|railway\.com\/deploy/,
  );
});

test('the legacy Cloudflare release and account-scope warnings stay pinned for existing hosts', () => {
  const raw = readFileSync(new URL('../apps/web/host-setup.txt', import.meta.url), 'utf8').trim();
  assert.doesNotMatch(
    raw,
    /wrangler secret put|pnpm run deploy --name|deploy\.workers\.cloudflare|Cloudflare Builds/i,
  );
  for (const part of [
    'v1.4.0',
    '35d43e0590462fcea7e6c804f169a437d06ddf5c',
    'c71900b6784f20160ce328c67a6d8f3f97082172',
    'https://github.com/Golps/WatchSesh.git',
    'Cloudflare Free',
    'https://dash.cloudflare.com/?to=/:account/workers-and-pages',
    'Account details → Subdomain',
    'Never register or change an account address for me',
    'Repeat the read-only checks on the same account',
    'account-owned token',
    'Workers Scripts Edit',
    'edit ALL Workers',
    'Never ask for secrets in chat',
    'revoke only the new token',
    'SERVICE_ADMIN_KEY',
    'reconcile',
    '/api/instance',
    '/downloads/build.json',
    '/owner#first-room',
    '/install#host',
    'full invite',
    'rejoins the same room',
  ])
    assert.ok(raw.includes(part), part);

  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const guide = readFileSync(new URL('../docs/self-hosting.md', import.meta.url), 'utf8');
  for (const doc of [readme, guide]) {
    assert.match(doc, /Deploy on Railway/);
    assert.match(doc, /Connect this site/);
    assert.match(doc, /Cloudflare/);
    assert.doesNotMatch(
      doc,
      /choose \*\*Copy AI setup prompt\*\*|railway\.com\/(?:deploy|new\/template)\//i,
    );
  }
  assert.match(guide, /every Worker in that account/);
  assert.match(guide, /GitHub or GitLab/);
  assert.match(guide, /## Manual deployment and local development/);
});

test('current privacy, release and help docs describe the current product', () => {
  for (const path of [
    'README.md',
    'PRIVACY.md',
    'docs/reliability.md',
    'docs/session-quality.md',
    'docs/youtube.md',
    'docs/railway.md',
    'docs/self-hosting.md',
    'docs/release-notes.md',
  ]) {
    const doc = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const current = path === 'docs/release-notes.md' ? doc.split('\n# WatchSesh ')[0] : doc;
    assert.doesNotMatch(
      current,
      /older-versions\.txt|compatibility-for-server-operators|microphone|voice (?:and|or) video|video calls?|legacy-calls|call access|setCalls/i,
      path,
    );
  }
});
