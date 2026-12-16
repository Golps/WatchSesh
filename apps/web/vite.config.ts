import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { buildStamp } from '../../scripts/build-stamp.mjs';
import { seoPlugin } from './seo';
import { bundledLicenses } from '../../scripts/bundled-licenses';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const extension = here('../extension/src/');

// The homepage demo (src/demo/) runs the extension's real chat frame.
// Its link to the browser and the WatchSesh background is swapped for the
// demo's stand-ins; everything on screen is the extension's own code.
const STAND_INS: Record<string, string> = {
  [`${extension}messaging.ts`]: here('src/demo/messaging.ts'),
  [`${extension}utils/notification-sounds.ts`]: here('src/demo/notification-sounds.ts'),
};

function demoStandIns(): Plugin {
  return {
    name: 'watchsesh-demo-stand-ins',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source === 'wxt/browser' || source === '@wxt-dev/browser')
        return here('src/demo/browser.ts');
      if (!importer?.startsWith(extension) || !source.startsWith('.')) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return (resolved && STAND_INS[resolved.id]) ?? null;
    },
  };
}

const edition = process.env.WATCHSESH_EDITION ?? 'community';
if (edition !== 'community' && edition !== 'hosted') throw new Error('Unknown WATCHSESH_EDITION.');
const community = edition === 'community';
const staticSite = process.env.WATCHSESH_STATIC_SITE === '1';
if (staticSite && !community) throw new Error('A static site requires the portable extension.');
const railway = process.env.WATCHSESH_RAILWAY === '1';
if (railway && (staticSite || !community || process.env.WATCHSESH_PUBLIC_SITE_URL))
  throw new Error('Use a separate portable community build for Railway.');
const rawSite = staticSite
  ? 'https://watchsesh.com'
  : community
    ? process.env.WATCHSESH_PUBLIC_SITE_URL
    : process.env.SITE_URL;
if (!community && !rawSite) throw new Error('Set SITE_URL for a fixed-host build.');
const site = rawSite
  ? new URL(rawSite.includes('://') ? rawSite : 'https://' + rawSite)
  : undefined;
if (
  site &&
  (site.username ||
    site.password ||
    site.pathname !== '/' ||
    site.search ||
    site.hash ||
    (site.protocol !== 'https:' &&
      !(site.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(site.hostname))))
)
  throw new Error('The site URL must be your HTTPS origin or a loopback origin');
const origin = site?.origin ?? '';

// Links are provided by the release owner only once a public project or listing exists.
function checkedLink(value: string | undefined, hosts: string[], path: RegExp): string {
  if (!value) return '';
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !hosts.includes(url.hostname) ||
    !path.test(url.pathname) ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid public source or store link');
  return url.href;
}
const packageHomepage = community
  ? JSON.parse(readFileSync(here('../../package.json'), 'utf8')).homepage
  : undefined;
const repository = checkedLink(
  process.env.WATCHSESH_TEMPLATE_URL ?? packageHomepage,
  ['github.com', 'gitlab.com'],
  /^\/[\w.-]+(?:\/[\w.-]+)+\/?$/,
);
if (repository) {
  const { hostname, pathname } = new URL(repository);
  if (
    (hostname === 'github.com' && !/^\/[\w.-]+\/[\w.-]+\/?$/.test(pathname)) ||
    (hostname === 'gitlab.com' && pathname.includes('/-/'))
  )
    throw new Error('Use the GitHub or GitLab repository address for WATCHSESH_TEMPLATE_URL.');
}
const stores = {
  chrome: checkedLink(
    process.env.WATCHSESH_CHROME_STORE_URL,
    ['chromewebstore.google.com'],
    /^\/detail\/(?:[\w%-]+\/)?[a-p]{32}\/?$/,
  ),
  firefox: checkedLink(
    process.env.WATCHSESH_FIREFOX_STORE_URL,
    ['addons.mozilla.org'],
    /^\/(?:[\w-]+\/)?firefox\/addon\/[\w%-]+\/?$/,
  ),
  safari: checkedLink(
    process.env.WATCHSESH_SAFARI_STORE_URL,
    ['apps.apple.com'],
    /^\/(?:[a-z]{2}\/)?app\/(?:[\w%-]+\/)?id\d+\/?$/,
  ),
};
export default defineConfig({
  plugins: [
    seoPlugin(origin, repository, staticSite, railway ? buildStamp(here('../../')).commit : ''),
    demoStandIns(),
    // The demo imports the extension’s chat frame. Keep scoped CSS names independent of checkout paths.
    svelte({ compilerOptions: { rootDir: here('../../') } }),
    {
      name: 'watchsesh:bundled-licenses',
      generateBundle(_, output) {
        const modules = Object.values(output).flatMap((chunk) =>
          chunk.type === 'chunk' ? chunk.moduleIds : [],
        );
        this.emitFile({
          type: 'asset',
          fileName: 'THIRD-PARTY-LICENSES.txt',
          source: bundledLicenses(modules),
        });
      },
    },
  ],
  define: {
    __SITE_ORIGIN__: 'location.origin',
    __PAIR_LOOPBACK__: 'false',
    __COMMUNITY__: JSON.stringify(community),
    __RAILWAY__: JSON.stringify(railway),
    __STATIC_SITE__: JSON.stringify(staticSite),
    __STORE_LINKS__: JSON.stringify(stores),
  },
  build: {
    // Keep official output away from the deployment directory until the public template matches.
    ...(community && !staticSite && origin === 'https://watchsesh.com'
      ? { outDir: here('../../dist/official/site'), emptyOutDir: true }
      : {}),
    ...(railway ? { outDir: here('../../dist/railway-site'), emptyOutDir: true } : {}),
    ...(staticSite ? { outDir: here('../../dist/site'), emptyOutDir: true } : {}),
    // Icons get hashed /assets/ names so browsers pick up a new logo; never inline them as data URLs.
    assetsInlineLimit: (file) => (file.includes('/icons/') ? false : undefined),
    rollupOptions: {
      // The site and the demo's chat frame.
      input: {
        main: 'index.html',
        'demo-chat': 'demo/chat.html',
      },
    },
  },
});
