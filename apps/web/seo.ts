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
  staticSite = false,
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
      .replace(
        /(<textarea\s+id="direct-command"[^>]*>)[\s\S]*?<\/textarea>/,
        (_, tag) => tag + escape(command) + '</textarea>',
      )
      .replace(/<a data-source\b[^>]*>[^<]*<\/a>/, '')
      .replace(
        /(<textarea\s+id="host-prompt"[^>]*>)[\s\S]*?<\/textarea>/,
        (_, tag) => tag + escape(SETUP_PROMPT) + '</textarea>',
      );
  }
  return staticSite ? publicMarkup(result) : result;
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

// The dedicated static build offers no pairable instance or public dashboard.
function publicMarkup(html: string): string {
  return html
    .replace(/<a\b[^>]*\bhref="\/owner"[^>]*>[\s\S]*?<\/a\s*>/g, '')
    .replace(
      /<section id="owner"[^>]*>[\s\S]*?<\/section>\s*(?=<!-- Start \/ join -->|<section id="setup")/,
      '<section id="owner" hidden></section>',
    )
    .replace('Invite link or room code', 'Paste your full invite link')
    .replace(
      'Paste an invite or use a code on your friend’s site.',
      'Paste your full invite link. Use short codes on your friend’s site.',
    )
    .replace('Room code or invite link</label>', 'Full invite link</label>');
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
const command = pin
  ? `git clone --depth 1 --no-checkout --branch v1.4.0 https://github.com/Golps/WatchSesh.git watchsesh-1.4.0 && cd watchsesh-1.4.0 && git checkout --detach ${pin} && node scripts/setup.mjs ${pin}`
  : '';
const SETUP_PROMPT = `Help me set up WatchSesh 1.4.0 on Cloudflare Workers Free from a clean detached checkout of commit ${pin || '[unavailable]'}.
${pin ? '' : 'This preview has no verified release. Stop now without signing in, building or making changes.'}
Check for Git, Node 24, pnpm 11.25.0 and a private terminal on my computer. Explain any missing prerequisites and stop before making changes. Use only the published official release matching this commit. No fork, extra accounts, paid upgrade, billing change or optional calls. No changes to DNS or existing sites. Never request or expose passwords, tokens, device codes or login links. Do not read my credentials or run my sign-in in an agent session.

Explain this command, then let me run it myself in a private terminal. Use the helper in the release for all setup steps. It runs pnpm install --frozen-lockfile, builds and checks the release with --dry-run, then uses Wrangler device login in an isolated temporary folder.
${command}

I will choose my account and give explicit confirmation before any Cloudflare write. If no workers.dev address appears, direct me to https://dash.cloudflare.com/?to=/:account/workers-and-pages for that account. Check Account details → Subdomain. Wait for it to settle or choose a first address only if prompted. Never register or change an account address for me. Let the helper repeat all read-only checks on the same account. Stop if Workers Free, the site or the account is uncertain.

I will save a new random dashboard password in my password manager and enter it in the helper’s masked prompt for SERVICE_ADMIN_KEY. Never overwrite a Worker. The helper reserves a fresh Worker and deploys by verified immutable ID. After interruption, retry only from the same checkout using node scripts/setup.mjs ${pin || '[unavailable]'}. Do not retry by name or remove a reservation.

Wait for the helper to verify /api/instance, /downloads/build.json, all ZIPs, /owner, /install and /join. Only use the verified HTTPS link ending in /install#host. Explain how to connect the desktop extension to that exact address, unlock the dashboard privately, create a room, connect my video first and copy the invite. Share any room password separately. Never include the dashboard password. If setup cannot finish safely, explain the exact stop and do not improvise another deployment.`;

export function seoPlugin(origin: string, repository = '', staticSite = false): Plugin {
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
      return renderSeo(html, host ? '/host' : '/', indexable, origin, staticSite);
    },
    async writeBundle(options) {
      const output = resolve(options.dir ?? 'dist');
      const html = await readFile(resolve(output, 'index.html'), 'utf8');
      for (const path of ['/install', '/privacy', '/errors', '/join', '/host', '/owner'] as const) {
        if (staticSite && path === '/owner') continue;
        await writeFile(
          resolve(output, `${path.slice(1)}.html`),
          renderSeo(html, path, indexable, origin, staticSite),
        );
      }
      let headers = await readFile('public/_headers', 'utf8');
      const sockets = origin && !staticSite ? origin.replace(/^http/, 'ws') : '';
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
