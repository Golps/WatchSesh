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

// Use one reviewed public release. Never interpolate the visitor's URL, account or invite.
const SETUP_PROMPT = `Set up a new WatchSesh 1.3.2 site for me on Cloudflare Workers Free. Use plain language. I will approve the destination and sign in myself.

Check capabilities first. You need a local workspace with Git, Node.js 24 and pnpm 11.25.0, authorized Cloudflare API and Wrangler access, and a masked input I can control privately. If any step is unavailable, stop before making changes. Tell me what is missing and the smallest safe next step, such as opening this prompt in a local coding agent. Never request or expose passwords, tokens, sign-in codes, private URLs or screenshots of secrets. Do not print credentials, put them in files or commands, or ask me to paste them in chat.

Use the public Golps/WatchSesh repository linked in the footer of https://watchsesh.com/. Fetch that repository anonymously over HTTPS into a fresh directory. Require the exact public project name, no fork, and verify a clean detached checkout of commit 6e3a93e89e79b2ef852507357cc8099228331a06. Stop if the source or commit does not match. Review docs/self-hosting.md and wrangler.jsonc there. Use only the pinned dependencies and repository Wrangler. Run pnpm install --frozen-lockfile.

Use authorized Cloudflare tools or a browser sign-in I control. Explain any retained access before I sign in. No source hosting account or API token copying. Use read-only checks to confirm Workers Free, my account name and ID, its workers.dev address and an unused random Worker name. Pin CLOUDFLARE_ACCOUNT_ID to that verified account on every Cloudflare command. Stop if the target is unclear, an installation exists, rate limit IDs conflict or a paid service, billing, DNS or permission change is required. Leave voice and video calls off.

If the account has no workers.dev address, pause without writing. Direct me to Workers & Pages at https://dash.cloudflare.com/?to=/:account/workers-and-pages in the same account. Have me check Your subdomain and choose a free first address myself only if Cloudflare prompts me. This address is shared across the account. Never register or change an account address for me. Do not use Change, create an application or buy a domain. If no setup option appears, stop and explain that I need a usable workers.dev address. After I confirm, repeat all read-only checks on the same account. Stop if its ID changed or the address is still unverified.

Show me the verified account and ID, destination, planned changes and permissions. Wait for my explicit confirmation before any Cloudflare write.

Replace NAME below with the approved name. For the build, set WATCHSESH_INDEXABLE=false and WATCHSESH_PUBLIC_SITE_URL to the intended HTTPS origin. Run pnpm build and pnpm run deploy --dry-run --name NAME --strict with the new name. Check that the community build includes the assets, three SQLite Durable Object classes, three rate limits and no extra services. Reserve the new name using Cloudflare API POST /accounts/{account_id}/workers/workers with previews and logging disabled. Verify the returned immutable ID and empty history before writing to it. Never overwrite an existing Worker. Stop on a collision.

Have me save a random 32-character alphanumeric dashboard password in my password manager and enter it privately at the masked prompt for pnpm --filter @watchsesh/server exec wrangler secret put SERVICE_ADMIN_KEY --config ../../wrangler.jsonc --name NAME. Use an interactive terminal under my control with input capture and logging off. Never read or capture my input. Stop on any unexpected request to create or replace a Worker. Recheck ownership and expected state before each write, then run pnpm run deploy --name NAME --strict. On any failure, stop, report only verified progress and give me one safe recovery step. Check for a partial install before retrying. Do not delete anything or create a second site.

Only report success after verifying the new HTTPS origin without redirects. Check /api/health, /api/instance for community invite-only with calls off, /api/access for private mode, /api/extension/build and /downloads/build.json for matching 6e3a93e stamps, all three extension ZIPs at version 1.3.2, and the /owner dashboard. Give me my verified personal link. Explain how to end any setup-only authorization. Help me open /owner, unlock it privately, create a room, connect my video first and share only the room invite. Remind me to share any room password privately with guests.`;

export function seoPlugin(origin: string, repository = ''): Plugin {
  const indexable = process.env.WATCHSESH_INDEXABLE !== 'false';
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
      return renderSeo(html, host ? '/host' : '/', indexable, origin);
    },
    async writeBundle(options) {
      const output = resolve(options.dir ?? 'dist');
      const html = await readFile(resolve(output, 'index.html'), 'utf8');
      for (const path of ['/install', '/privacy', '/errors', '/join', '/host', '/owner'] as const) {
        await writeFile(
          resolve(output, `${path.slice(1)}.html`),
          renderSeo(html, path, indexable, origin),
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
