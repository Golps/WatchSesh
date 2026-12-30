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
      'Watch in sync with up to nine friends. Install WatchSesh, open your friend’s invite and chat while you watch.',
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
    description: 'Check what you need to host a movie night or join a friend with an invite link.',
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
  if (path === '/host') result = result.replace(/<a data-source\b[^>]*>[^<]*<\/a>/, '');
  if (path !== '/' && path !== '/host')
    result = result.replace(/\s*<link\b[^>]*\bdata-hero-art-preload\b[^>]*>/g, '');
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
    );
}

// A Railway image is already the host's site. Stamp its host view separately
// so packaging cannot accept a marketing build or a page from another release.
export function seoPlugin(
  origin: string,
  repository = '',
  staticSite = false,
  railwayRevision = '',
  analytics = false,
): Plugin {
  if (
    railwayRevision &&
    (staticSite || origin || !/^(?:local|[0-9a-f]{7,40})$/.test(railwayRevision))
  )
    throw new Error('Railway needs a portable server build and its Git revision.');
  if (analytics && (staticSite || railwayRevision || origin !== 'https://watchsesh.com'))
    throw new Error('Only WatchSesh.com may count product use.');
  const indexable = process.env.WATCHSESH_INDEXABLE !== 'false';
  return {
    name: 'watchsesh-seo',
    transformIndexHtml(html, { path, originalUrl }) {
      // The demo chat frame declares its own title and noindex.
      if (path.startsWith('/demo/')) return html;
      // Keep this host’s privacy notice, including links within a paragraph.
      html = html.replace(
        /<(p|span)\s+data-(standard|railway)(?:="")?\s*>([\s\S]*?)<\/\1\s*>/g,
        (_, tag, provider, body) =>
          (provider === 'railway') === !!railwayRevision
            ? '<' + tag + '>' + body + '</' + tag + '>'
            : '',
      );
      // Describe the counting on WatchSesh.com only in a build that does it.
      html = html.replace(
        /<(h2|p|ul)\s+data-(analytics|no-analytics)(?:="")?\s*>([\s\S]*?)<\/\1\s*>/g,
        (_, tag, kind, body) =>
          (kind === 'analytics') === analytics ? '<' + tag + '>' + body + '</' + tag + '>' : '',
      );
      if (railwayRevision) {
        html = html
          .replace(
            'class="host-welcome"',
            'class="host-welcome" id="railway-instance" data-revision="' + railwayRevision + '"',
          )
          .replace(
            /<p id="host-description">[\s\S]*?<\/p>/,
            '<p id="host-description">This site is ready. Connect your extension, then open the host dashboard to create a room.</p>',
          )
          .replace(/<a id="start-host"[^>]*>[^<]*<\/a\s*>/, '')
          .replace(/(<a id="continue-host"[^>]*?) hidden(?:="")?/, '$1')
          .replace(/<dialog id="direct-preview"[\s\S]*?<\/form>\s*<\/div>/, '');
      }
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
