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

test('static pages remove the dashboard and keep full invite entry without affecting self-hosts', () => {
  const markup = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  const site = renderSeo(markup, '/', true, 'https://watchsesh.com', true);
  assert.doesNotMatch(site, /href="\/owner"|id="owner-key"|id="owner-auth"/);
  assert.match(site, /Paste your full invite link/);
  const host = renderSeo(markup, '/owner', false, '');
  assert.match(host, /id="owner-key"/);
});
test('host guidance can only copy the pinned credential-free local check', async () => {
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
    const prompt = page.match(/<textarea\s+id="host-prompt"[^>]*>([\s\S]*?)<\/textarea>/)?.[1];
    assert.ok(prompt);
    assert.match(page, /id="start-ai"/);
    assert.doesNotMatch(result, /id="host-prompt"|id="direct-preview"|scripts\/setup\.mjs/);

    assert.doesNotMatch(page, /direct-command|Other hosting options|Host Your Own Review Setup/);
    assert.match(page, /id="guest-join"[^>]*href="\/join"/);
    assert.match(page, /id="guest-install"[^>]*href="\/install"/);
    assert.match(page, /New site setup is paused/);
    assert.match(page, /Connect my site/);
    assert.match(page, /Check the software locally/);
    assert.doesNotMatch(
      page,
      /copy-create|host-create|free Cloudflare account|Sign in to Cloudflare|Choose your first workers\.dev|Create your site|dash\.cloudflare\.com/,
    );
    const raw = readFileSync(new URL('../apps/web/host-setup.txt', import.meta.url), 'utf8').trim();
    assert.equal(
      prompt.trim(),
      raw.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'),
    );
    assert.doesNotMatch(
      raw,
      /wrangler secret put|pnpm run deploy --name|deploy\.workers\.cloudflare|Cloudflare Builds/i,
    );
    if (source) assert.ok(result.includes('href="' + source + '"'));
    for (const part of [
      'v1.4.0',
      '35d43e0590462fcea7e6c804f169a437d06ddf5c',
      'c71900b6784f20160ce328c67a6d8f3f97082172',
      'https://github.com/Golps/WatchSesh.git',
      'Normal chat is enough',
      'one step at a time',
      'Never request passwords, tokens, device codes',
      'Don’t create accounts or tokens',
      'Only if I ask and your tools allow',
      'New site setup is paused',
      'Don’t try to publish a site',
      'Mac or Linux',
      'Node.js 24.x and pnpm 11.25.0',
      'No GitHub login or Cloudflare account',
      'Keep both CI=true and --check',
      'Checked release package',
      '/install#host',
      'Connect to host',
      'full invite',
    ])
      assert.ok(raw.includes(part), part);
    const commands = [...raw.matchAll(/^```sh\n([\s\S]*?)\n```$/gm)].map((match) => match[1]);
    assert.equal(commands.length, 2);
    assert.match(commands[0], /git rev-parse 'HEAD\^\{tree\}'/);
    const check = 'CI=true node scripts/setup.mjs 35d43e0590462fcea7e6c804f169a437d06ddf5c --check';
    assert.equal(commands[1], check);
    assert.ok(page.includes(check));
    assert.deepEqual(
      raw.split('\n').filter((line) => line.includes('scripts/setup.mjs')),
      [check],
    );
    assert.doesNotMatch(
      raw,
      /SERVICE_ADMIN_KEY|workers_scripts|offline access|account-owned token|\.gitignore|process\.env|dash\.cloudflare|wrangler login|workers\.dev|pnpm deploy|Copy setup command/i,
    );
    const dev = await transform(markup, {
      path: '/index.html',
      originalUrl: '/host?test=never-include-this',
      filename: 'index.html',
    });
    assert.ok(
      typeof dev === 'string' && dev.includes(prompt) && !dev.includes('never-include-this'),
    );
  }
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const guide = readFileSync(new URL('../docs/self-hosting.md', import.meta.url), 'utf8');
  for (const doc of [readme, guide]) {
    assert.match(doc, /Copy AI prompt/);
    assert.match(doc, /New site setup is paused/);
    assert.match(doc, /Connect my site/);
    assert.match(doc, /Check the software locally/);
    assert.doesNotMatch(
      doc,
      /deploy\.workers\.cloudflare\.com|trusted AI agent|Copy setup command|Set it up yourself/,
    );
    for (const line of doc
      .split('\n')
      .filter((value) => value.includes('node scripts/setup.mjs'))) {
      assert.match(line, /CI=true node scripts\/setup\.mjs [^\n]+ --check/);
    }
  }
  assert.match(guide, /every Worker in the account/);
  assert.match(guide, /GitHub or GitLab/);
  assert.match(guide, /## Manual deployment and local development/);
});
