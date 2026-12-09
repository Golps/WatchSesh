import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const HOSTED_ORIGIN = 'https://watchsesh.com';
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
const PRELAUNCH = 'noindex, nofollow';
const PAGES = {
  '/': {
    view: 'home',
    title: 'WatchSesh — Movies, shows, videos together',
    description:
      'A browser extension to watch movies, shows and videos together with friends. Share a link, sync playback and chat on Netflix, YouTube, Disney+, Prime Video and more.',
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
    title: 'Manage access — WatchSesh',
    description: 'Manage invitations to your WatchSesh server.',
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
const PUBLIC_PAGES: PagePath[] = ['/', '/install', '/privacy'];
const escape = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

export function renderSeo(
  html: string,
  path: PagePath,
  indexable: boolean,
  origin = HOSTED_ORIGIN,
): string {
  const page = PAGES[path];
  const image = path === '/join' ? INVITE_IMAGE : SOCIAL_IMAGE;
  const url = origin + (path === '/' ? '/' : path);
  const robots =
    indexable && PUBLIC_PAGES.includes(path) ? 'index, follow, max-image-preview:large' : PRELAUNCH;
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
  return result;
}

export function seoArtifacts(indexable: boolean, headers: string, origin = HOSTED_ORIGIN) {
  return {
    headers: indexable
      ? headers.replace('/check\n', '/check\n  X-Robots-Tag: noindex, nofollow\n') +
        '\n/errors\n  X-Robots-Tag: noindex, nofollow\n/api/*\n  X-Robots-Tag: noindex, nofollow\n/downloads/*\n  X-Robots-Tag: noindex, nofollow\n'
      : headers.replace('/*\n', '/*\n  X-Robots-Tag: noindex, nofollow\n'),
    robots: `# Pages remain fetchable so crawlers can read noindex and sharing previews work.\nUser-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /check\nDisallow: /downloads/\n${indexable ? `Sitemap: ${origin}/sitemap.xml\n` : '# Search indexing is disabled by meta tags and X-Robots-Tag headers.\n'}`,
    sitemap: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${indexable ? PUBLIC_PAGES.map((path) => `\n  <url><loc>${origin}${path}</loc></url>`).join('') + '\n' : ''}</urlset>\n`,
  };
}

export function seoPlugin(community: boolean, origin: string): Plugin {
  // Fail closed: only an explicit launch build enables search indexing.
  const indexable = !community && process.env.WATCHSESH_INDEXABLE === 'true';
  return {
    name: 'watchsesh-seo',
    transformIndexHtml(html, context) {
      return context.filename.endsWith('/check.html')
        ? html
        : renderSeo(html, '/', indexable, origin);
    },
    async writeBundle(options) {
      const output = resolve(options.dir ?? 'dist');
      const html = await readFile(resolve(output, 'index.html'), 'utf8');
      for (const path of ['/install', '/privacy', '/errors', '/join'] as const) {
        await writeFile(
          resolve(output, `${path.slice(1)}.html`),
          renderSeo(html, path, indexable, origin),
        );
      }

      if (community || process.env.WATCHSESH_TEMPLATE_URL)
        await writeFile(resolve(output, 'host.html'), renderSeo(html, '/host', false, origin));
      if (community)
        await writeFile(resolve(output, 'owner.html'), renderSeo(html, '/owner', false, origin));
      let headers = await readFile('public/_headers', 'utf8');
      const sockets = origin ? origin.replace(/^http/, 'ws') : '';
      headers = headers.replace(' __INSTANCE_WEBSOCKET__', sockets ? ` ${sockets}` : '');
      if (community)
        headers = headers
          .replaceAll('frame-src https://challenges.cloudflare.com;', "frame-src 'none';")
          .replaceAll(' https://challenges.cloudflare.com', '');
      const artifacts = seoArtifacts(indexable, headers, origin);
      await Promise.all([
        writeFile(resolve(output, '_headers'), artifacts.headers),
        writeFile(resolve(output, 'robots.txt'), artifacts.robots),
        writeFile(resolve(output, 'sitemap.xml'), artifacts.sitemap),
      ]);
    },
  };
}
