import { defineConfig } from 'wxt';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledLicenses } from '../../scripts/bundled-licenses';
import { SERVICE_PAGES } from '@watchsesh/shared';
import { buildStamp } from '../../scripts/build-stamp.mjs';

// Production community installs pair at runtime. Hosted releases explicitly pin their server.
function siteOrigin(): string {
  const edition = process.env['WATCHSESH_EDITION'] ?? 'community';
  if (edition === 'community') return '';
  if (edition !== 'hosted') throw new Error('Unknown WATCHSESH_EDITION.');
  const raw = process.env['SITE_URL']?.trim();
  if (!raw) throw new Error('A hosted build requires SITE_URL.');
  const url = new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`);
  const local = /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
  )
    throw new Error('SITE_URL must be a secure origin.');
  return url.origin;
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  hooks: {
    // Keep the old call modules typechecked for compatibility work, but don't
    // package their pages or device access in any browser or edition.
    'entrypoints:resolved'(_wxt, entries) {
      for (const entry of entries) {
        if (entry.name === 'call' || entry.name === 'call-permission') entry.skipped = true;
      }
    },
    'build:done'(wxt, output) {
      const modules = output.steps.flatMap(({ chunks }) =>
        chunks.flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : [])),
      );
      const fileName = 'THIRD-PARTY-LICENSES.txt';
      writeFileSync(join(wxt.config.outDir, fileName), bundledLicenses(modules));
      output.publicAssets.push({ type: 'asset', fileName });
    },
  },
  vite: () => ({
    define: {
      __SITE_ORIGIN__: JSON.stringify(siteOrigin()),
      __BUILD__: JSON.stringify(buildStamp()),
      __PAIR_LOOPBACK__: JSON.stringify(process.env['WATCHSESH_TEST_LOOPBACK'] === '1'),
    },
  }),
  manifest: (env) => {
    const origin = siteOrigin();
    const site = origin ? new URL(origin) : null;
    const sockets = site ? `${site.protocol === 'https:' ? 'wss' : 'ws'}://${site.host}` : null;
    const local = !site && process.env['WATCHSESH_TEST_LOOPBACK'] === '1';
    const connect = site
      ? `${origin} ${sockets}`
      : 'https: wss:' +
        (local ? ' http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*' : '');
    const optionalHosts = [
      'https://*/*',
      ...(local ? ['http://localhost/*', 'http://127.0.0.1/*'] : []),
    ];
    return {
      name: 'WatchSesh',
      description:
        'Watch shows and movies with friends. Sync Netflix, YouTube, Disney+, HBO Max, Hulu, Prime Video and more, with live chat.',
      icons: {
        16: '/16.png',
        24: '/24.png',
        32: '/32.png',
        48: '/48.png',
        64: '/64.png',
        128: '/128.png',
      },
      permissions: [
        'storage',
        'tabs',
        'clipboardWrite',
        'alarms',
        ...(!site ? ['scripting' as const] : []),
      ],
      minimum_chrome_version: env.browser === 'chrome' ? '120' : undefined,
      browser_specific_settings:
        env.browser === 'firefox'
          ? {
              gecko: {
                id: site ? 'extension@watchsesh.com' : 'community@watchsesh.com',
                strict_min_version: '128.0',
                data_collection_permissions: { required: ['browsingActivity', 'websiteContent'] },
              },
            }
          : undefined,
      host_permissions: [...SERVICE_PAGES, ...(site ? [`${origin}/*`] : [])],
      ...(!site &&
        (env.manifestVersion === 2
          ? { optional_permissions: optionalHosts }
          : { optional_host_permissions: optionalHosts })),
      content_security_policy: {
        extension_pages: `script-src 'self'; object-src 'self'; connect-src 'self' ${connect}`,
      },
      // Only the chat page needs to be embedded over the player.
      // Chrome takes only whole sites here, so Prime Video's amazon.com/gp/video/*
      // becomes amazon.com/*; content scripts still run only on the video pages.
      web_accessible_resources: [
        {
          resources: ['chat.html'],
          matches: [
            ...new Set(SERVICE_PAGES.map((page) => page.replace(/^([^/]*\/\/[^/]+)\/.*$/, '$1/*'))),
          ],
        },
      ],
      action: { default_title: 'WatchSesh' },
    };
  },
});
