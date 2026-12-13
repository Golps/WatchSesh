import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const SOCIAL_IMAGE = {
  url: `/images/watchsesh-social-c28162a945ac.png`,
  alt: 'WatchSesh — retro gold play symbol and cream wordmark with orange shadows',
};
// Invite links (/join#room=CODE) keep the code in the fragment, so every invite
// shares this one static preview and the code never reaches a crawler's request.
const INVITE_IMAGE = {
  url: `/images/watchsesh-invite-737b3cb7470c.png`,
  alt: 'You’re invited to a WatchSesh: three toy robots watching a retro TV at night',
};
const NO_INDEX = 'noindex, nofollow';
const PAGES = {
  '/': {
    view: 'home',
    title: 'WatchSesh — Movie night. From anywhere.',
    description:
      'Watch in sync with up to nine friends. Host your own watch party on Cloudflare, or join a friend’s room to chat and watch together.',
  },
  '/install': {
    view: 'install',
    title: 'Set up WatchSesh — Watch together with friends',
    description:
      'Set up WatchSesh in your desktop browser for synchronized streaming playback and chat with friends.',
  },
  '/host': {
    view: 'host',
    title: 'Host your own — WatchSesh',
    description: 'Set up WatchSesh in your own Cloudflare account and invite your friends.',
  },
  '/owner': {
    view: 'owner',
    title: 'Host dashboard — WatchSesh',
    description: 'Create a room on your WatchSesh server and share its invite.',
  },
  '/privacy': {
    view: 'privacy',
    title: 'Privacy policy — WatchSesh',
    description:
      'Learn how WatchSesh handles your profile, private watch sessions, messages, and browser permissions.',
  },
  '/errors': {
    view: 'errors',
    title: 'Error codes — WatchSesh',
    description: 'Find help with WatchSesh connection, playback, and browser setup errors.',
  },
  '/join': {
    view: 'home',
    title: 'You’re invited to a WatchSesh',
    description: 'Join the sesh and watch together with friends, in sync, with chat.',
  },
} as const;
type PagePath = keyof typeof PAGES;
const PUBLIC_PAGES: PagePath[] = ['/', '/host', '/install', '/privacy'];
const escape = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

export function renderSeo(
  html: string,
  path: PagePath,
  indexable: boolean,
  origin: string,
  installerOrigin = '',
): string {
  const page = PAGES[path];
  const image = path === '/join' ? INVITE_IMAGE : SOCIAL_IMAGE;
  const url = origin + (path === '/' ? '/' : path);
  const robots =
    indexable && PUBLIC_PAGES.includes(path) ? 'index, follow, max-image-preview:large' : NO_INDEX;
  const structured =
    path === '/'
      ? {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'Organization',
              '@id': `${origin}/#organization`,
              name: 'WatchSesh',
              url: `${origin}/`,
              logo: `${origin}/images/watchsesh-logo-14ef78392f76.png`,
            },
            {
              '@type': 'WebSite',
              '@id': `${origin}/#website`,
              name: 'WatchSesh',
              url: `${origin}/`,
              publisher: { '@id': `${origin}/#organization` },
            },
          ],
        }
      : {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.title,
          description: page.description,
          url,
          isPartOf: { '@id': `${origin}/#website` },
        };
  const tags = `<!-- watchsesh:seo:start -->
    <title>${escape(page.title)}</title>
    <meta name="description" content="${escape(page.description)}" />
    <meta name="robots" content="${robots}" />
    ${origin ? `<link rel="canonical" href="${url}" />` : ''}
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="WatchSesh" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="${escape(page.title)}" />
    <meta property="og:description" content="${escape(page.description)}" />
    ${origin ? `<meta property="og:url" content="${url}" />` : ''}
    <meta property="og:image" content="${origin}${image.url}" />
    <meta property="og:image:secure_url" content="${origin}${image.url}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="2400" />
    <meta property="og:image:height" content="1260" />
    <meta property="og:image:alt" content="${escape(image.alt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escape(page.title)}" />
    <meta name="twitter:description" content="${escape(page.description)}" />
    <meta name="twitter:image" content="${origin}${image.url}" />
    <meta name="twitter:image:alt" content="${escape(image.alt)}" />
    <script type="application/ld+json">${JSON.stringify(structured).replaceAll('<', '\\u003c')}</script>
    <!-- watchsesh:seo:end -->`;
  let result = html
    .replace(/<!-- watchsesh:seo:start -->[\s\S]*?<!-- watchsesh:seo:end -->/g, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<meta\s+name="description"[\s\S]*?\/>/g, '');
  result = result
    .replace('</head>', `${tags}\n  </head>`)
    .replace(/<body data-view="[^"]+">/, `<body data-view="${page.view}">`);
  for (const view of ['home', 'install', 'privacy', 'errors', 'owner', 'host']) {
    result = result.replace(new RegExp(`<section\\b[^>]*\\bid="${view}"[^>]*>`, 'g'), (tag) => {
      const clean = tag.replace(/\s+hidden(?:="")?/g, '');
      return view === page.view ? clean : clean.replace(/>$/, ' hidden>');
    });
  }
  if (path === '/host') {
    if (installerOrigin) result = installerEntry(result, installerOrigin);
    result = result
      .replace(/<a data-source\b[^>]*>[^<]*<\/a>/, '')
      .replace(
        /(<textarea\s+id="host-prompt"[^>]*>)[\s\S]*?<\/textarea>/,
        (_, tag) => tag + escape(SETUP_PROMPT) + '</textarea>',
      );
  }
  return result;
}

export function seoArtifacts(indexable: boolean, headers: string, origin: string) {
  return {
    headers: indexable
      ? headers +
        ['/errors', '/owner', '/join', '/api/*', '/downloads/*']
          .map((path) => '\n' + path + '\n  X-Robots-Tag: noindex, nofollow\n')
          .join('')
      : headers.replace('/*\n', '/*\n  X-Robots-Tag: noindex, nofollow\n'),
    robots: `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /downloads/\n${indexable && origin ? `Sitemap: ${origin}/sitemap.xml\n` : ''}`,
    sitemap: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${indexable && origin ? PUBLIC_PAGES.map((path) => `\n  <url><loc>${origin}${path}</loc></url>`).join('') + '\n' : ''}</urlset>\n`,
  };
}

// Only the isolated build or rehearsal server may inject this route. No visitor
// input, account, invite or dynamic "next" location is used to construct it.
export function installerEntry(html: string, origin: string): string {
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'https:' || url.hostname !== 'setup.watchsesh.test')
    throw new Error('Requires an isolated HTTPS installer');
  const marker = /<button\s+id="copy-host-prompt"/;
  if (!marker.test(html) || html.includes('id="deploy-host"'))
    throw new Error('Unexpected hosting template');
  return html.replace(
    marker,
    (button) =>
      '<a id="deploy-host" class="button button-accent" href="' +
      url.href +
      '" rel="noreferrer">Deploy with Cloudflare</a>' +
      button,
  );
}

// Only a clean release checkout can supply a reproducible pin. Local previews
// describe the checks but tell the agent to stop before using any authority.
const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function checkout(): string {
  try {
    const value = git('rev-parse', 'HEAD');
    if (/^[0-9a-f]{40}$/.test(value) && !git('status', '--porcelain')) return value;
  } catch {
    // An exported source tree has no verified revision.
  }
  return '';
}
const pin = checkout();
const SETUP_PROMPT = `Set up a new WatchSesh 1.4.0 site for me on Cloudflare Workers Free. Use plain language. I will approve the destination and sign in myself.
${pin ? '' : 'This preview has no verified release pin. Stop now without signing in, building or making changes. Use the prompt from the released site.'}

Check capabilities first. You need a local workspace with Git, Node.js 24 and pnpm 11.25.0, a previously authorized Cloudflare connection scoped to the account I choose, plus a local interactive tool with a masked prompt I control privately and no input or request logging. If any step is unavailable, stop before making changes. Tell me what is missing and the smallest safe next step, such as opening this prompt in a local coding agent. Never request or expose passwords, tokens, sign-in codes, private URLs or screenshots of secrets. Do not print credentials, put them in files or commands, or ask me to paste them in chat.

Use the public Golps/WatchSesh repository linked in the footer of https://watchsesh.com/. Fetch that repository anonymously over HTTPS into a fresh directory. Require the exact public project name, no fork, and verify a clean detached checkout of commit ${pin || '[unavailable]'}. Verify that the commit belongs to the official published release. A development or unmerged commit is not eligible. Stop if the source or commit does not match. Review docs/self-hosting.md, scripts/installer/ and wrangler.jsonc there. Use only the pinned dependencies and repository Wrangler.

Use an authorized connection with private browser sign-in I control. Explain any retained access before I sign in. Stop if it needs a new grant or a broader scope. No source hosting account or API token copying. Use read-only checks to confirm Workers Free, my account name and ID, its workers.dev address and the unused Worker name watchsesh. Check for another partial or existing installation before continuing. Pin CLOUDFLARE_ACCOUNT_ID to that verified account on every Cloudflare command. Stop if the target is unclear, an installation exists, rate limit IDs conflict or a paid service, billing, DNS or permission change is required. Leave voice and video calls off.

If the account has no workers.dev address, pause without writing. Direct me to Workers & Pages at https://dash.cloudflare.com/?to=/:account/workers-and-pages in the same account. Have me check Your subdomain and choose a free first address myself only if Cloudflare prompts me. This address is shared across the account. Never register or change an account address for me. Do not use Change, create an application or buy a domain. If no setup option appears, stop and explain that I need a usable workers.dev address. After I confirm, repeat all read-only checks on the same account. Stop if its ID changed or the address is still unverified.

Show me the verified account and ID, destination, planned changes and permissions. Wait for my explicit confirmation before any Cloudflare write.

Build from the empty clean checkout with node scripts/installer/release.mjs ${pin || '[unavailable]'}. It runs pnpm install --frozen-lockfile, pnpm build and pnpm run deploy --dry-run. Verify the local bundle digest, pinned commit and version, the private community defaults, assets, three SQLite Durable Object classes and three distinct rate limits. Stop on any mismatch.

Proceed only if a private local tool can use the reviewed install and verify functions in scripts/installer/cloudflare.mjs with a secure connection bound to the confirmed account and existing address. Have me generate and save a fresh 64-character random alphanumeric dashboard password in my password manager and enter it privately at the masked prompt. Require the tool to put that exact value into plan.password in memory after prepare() and before install(), as the SERVICE_ADMIN_KEY secret in the first version. Stop if it cannot do this privately. Never read my input in chat, expose it to the agent, put it in a shell command, log it or store it on disk. If a private input path is missing, stop before reserving anything. Never overwrite a Worker, deploy by name or run secret put. Reserve a new Worker once, then use only its verified immutable ID for the new version. If a request is interrupted, check for partial creation. Stop on a conflict or uncertain outcome. Never delete or create a second site.

Verify the HTTPS site without redirects. Check /api/health, /api/instance for invite-only with calls off, /api/access for private mode, matching /api/extension/build and /downloads/build.json, all three ZIP hashes, /install, /join and /owner. Give me my verified personal link ending in /install#host. Explain how to end any setup-only access. Guide me through connecting the extension, opening the dashboard privately, creating a room, connecting my video first and copying only the room invite. Share any room password privately, never the dashboard password.`;

export function seoPlugin(origin: string, repository = '', installerOrigin = ''): Plugin {
  const indexable = process.env.WATCHSESH_INDEXABLE !== 'false';
  if (installerOrigin && (indexable || origin))
    throw new Error('Installer rehearsal must use a private portable build');
  return {
    name: 'watchsesh-seo',
    transformIndexHtml(html, { path, originalUrl }) {
      // The embedded demo frames already declare their own titles and noindex.
      if (path.startsWith('/demo/')) return html;
      if (repository) {
        html = html.replace(
          /data-source(?:="")?\s+hidden(?:="")?/,
          `data-source href="${escape(repository)}"`,
        );
      }
      const host = /^\/host\/?(?:[?#]|$)/.test(originalUrl ?? path);
      return renderSeo(html, host ? '/host' : '/', indexable, origin, installerOrigin);
    },
    async writeBundle(options) {
      const output = resolve(options.dir ?? 'dist');
      const html = await readFile(resolve(output, 'index.html'), 'utf8');
      for (const path of ['/install', '/privacy', '/errors', '/join', '/host', '/owner'] as const) {
        await writeFile(
          resolve(output, `${path.slice(1)}.html`),
          renderSeo(html, path, indexable, origin, installerOrigin),
        );
      }
      let headers = await readFile('public/_headers', 'utf8');
      const sockets = origin ? origin.replace(/^http/, 'ws') : '';
      headers = headers.replace(' __INSTANCE_WEBSOCKET__', sockets ? ` ${sockets}` : '');
      const artifacts = seoArtifacts(indexable, headers, origin);
      await Promise.all([
        writeFile(resolve(output, '_headers'), artifacts.headers),
        writeFile(resolve(output, 'robots.txt'), artifacts.robots),
        writeFile(resolve(output, 'sitemap.xml'), artifacts.sitemap),
      ]);
    },
  };
}
