import assert from 'node:assert/strict';
import test from 'node:test';
import { renderSeo, seoArtifacts } from '../apps/web/seo';

const html =
  '<html><head><title>Old title</title><meta name="description" content="Old description" /></head><body data-view="home"><section id="home"></section><section id="install" hidden></section><section id="privacy" hidden></section><section id="errors" hidden></section></body></html>';
const headers =
  '/*\n  X-Content-Type-Options: nosniff\n/check\n  Content-Type: text/html; charset=utf-8\n  Content-Disposition: inline\n';

test('prelaunch pages expose rich previews while every page remains noindex', () => {
  for (const path of ['/', '/install', '/privacy', '/errors'] as const) {
    const page = renderSeo(html, path, false);
    assert.match(page, /name="robots" content="noindex, nofollow"/);
    assert.match(
      page,
      /property="og:image" content="https:\/\/watchsesh.com\/images\/watchsesh-social-c28162a945ac.png"/,
    );
    assert.match(page, /name="twitter:card" content="summary_large_image"/);
    assert.equal((page.match(/<title>/g) ?? []).length, 1);
    assert.ok(page.includes(`rel="canonical" href="https://watchsesh.com${path}"`));
  }
  const result = seoArtifacts(false, headers);
  assert.match(result.headers, /^\/\*\n  X-Robots-Tag: noindex, nofollow/);
  assert.match(result.headers, /Content-Disposition: inline/);
  assert.match(result.robots, /Allow: \//);
  assert.doesNotMatch(result.robots, /Disallow: \/\s*$/m);
  assert.doesNotMatch(result.robots, /^Sitemap:/m);
  assert.doesNotMatch(result.sitemap, /<url>/);
});

test('launch mode indexes only public pages and preserves private-page restrictions', () => {
  for (const path of ['/', '/install', '/privacy'] as const)
    assert.match(renderSeo(html, path, true), /content="index, follow, max-image-preview:large"/);
  assert.match(renderSeo(html, '/errors', true), /content="noindex, nofollow"/);
  const install = renderSeo(renderSeo(html, '/', false), '/install', true);
  assert.match(install, /<section id="home" hidden>/);
  assert.match(install, /<section id="install">/);
  assert.equal((install.match(/name="robots"/g) ?? []).length, 1);
  const result = seoArtifacts(true, headers);
  assert.doesNotMatch(result.headers, /^\/\*\n  X-Robots-Tag/);
  assert.match(result.headers, /\/check\n  X-Robots-Tag: noindex, nofollow/);
  assert.match(result.robots, /Sitemap: https:\/\/watchsesh.com\/sitemap.xml/);
  assert.equal((result.sitemap.match(/<url>/g) ?? []).length, 3);
  assert.doesNotMatch(result.sitemap, /errors|check|downloads/);
});

test('invite links share the invite preview and are never indexed', () => {
  for (const indexable of [false, true]) {
    const page = renderSeo(html, '/join', indexable);
    assert.match(page, /name="robots" content="noindex, nofollow"/);
    assert.match(page, /property="og:title" content="You’re invited to a WatchSesh"/);
    assert.match(
      page,
      /property="og:image" content="https:\/\/watchsesh.com\/images\/watchsesh-invite-737b3cb7470c.png"/,
    );
    assert.match(
      page,
      /name="twitter:image" content="https:\/\/watchsesh.com\/images\/watchsesh-invite-737b3cb7470c.png"/,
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
