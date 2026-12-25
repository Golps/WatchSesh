import { defineConfig } from 'wxt';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledLicenses } from '../../scripts/bundled-licenses';
import { SERVICE_PAGES } from '@watchsesh/shared';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  hooks: {
    // Keep the old call modules typechecked for compatibility work, but don't
    // package their pages or device access in any browser.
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
      __PAIR_LOOPBACK__: JSON.stringify(process.env['WATCHSESH_TEST_LOOPBACK'] === '1'),
    },
  }),
  manifest: (env) => {
    // The host is chosen after installing, so its address can't be named here.
    const local = process.env['WATCHSESH_TEST_LOOPBACK'] === '1';
    const connect =
      'https: wss:' +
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
      permissions: ['storage', 'tabs', 'clipboardWrite', 'alarms', 'scripting'],
      minimum_chrome_version: env.browser === 'chrome' ? '120' : undefined,
      browser_specific_settings:
        env.browser === 'firefox'
          ? {
              gecko: {
                id: 'community@watchsesh.com',
                strict_min_version: '128.0',
                data_collection_permissions: { required: ['browsingActivity', 'websiteContent'] },
              },
            }
          : undefined,
      host_permissions: SERVICE_PAGES,
      ...(env.manifestVersion === 2
        ? { optional_permissions: optionalHosts }
        : { optional_host_permissions: optionalHosts }),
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
