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
  if (path === '/host') {
    result = result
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
    );
}

// Pin the public source explicitly. A private template copy may have a different commit.
const SETUP_PROMPT =
  'Set up WatchSesh for me in my authorized browser. Take the actions you can safely complete, then report verified results. Do not give me a generic tutorial, use a terminal unless I choose it, or ask for passwords, codes, tokens or keys in chat. Pause for private sign-in, password entry or a required decision. Never send the invitation to anyone. Share a room password separately if one is set.\n\nThis is a setup preview. Only perform the read-only checks below until the release owner has verified the deployment permissions and enabled new setups. Never use this preview as permission to write to GitHub or Cloudflare.\n\nFirst do these checks without creating anything. If a check fails, stop before writes, say which screen or setting blocked setup and give the smallest safe next step.\n• Use only https://github.com/Golps/WatchSesh/releases/tag/v1.4.0, commit 35d43e0590462fcea7e6c804f169a437d06ddf5c, source tree c71900b6784f20160ce328c67a6d8f3f97082172. GitHub’s https://github.com/Golps/WatchSesh/generate copies the default branch, not a selected tag. Confirm the default tree is an exact match before using it. If it differs, stop unless I already have an authorized, fresh private copy of that exact tree. Do not use a fork, copy every branch or silently substitute main.\n• Confirm the intended Cloudflare Free account by name and ID, and confirm a workers.dev address exists in Workers & Pages → Account details → Subdomain at https://dash.cloudflare.com/?to=/:account/workers-and-pages. If absent, never register or change an account address for me. Ask me to choose an address there privately, then repeat all read-only checks on the same account. Do not change account settings, plans, billing, DNS, custom domains, calls or existing Workers. Confirm the name in wrangler.jsonc, watchsesh-community, is unused in that account. If taken, stop. Never rename or overwrite an installation.\n• Require a pre-existing GitHub connection that will permit selecting only the authorized private copy, and an independently verified, already-approved Workers Builds credential limited to this account and this deployment, with no access to other accounts or zones. Do not change app permissions or create, copy, reveal or request a token. Never choose “Create new token”. In testing, that option granted edits to all zones across all accounts despite an account-specific preview. If you cannot verify the effective permissions in advance, stop. Do not use a broader grant even temporarily. If the automatic option cannot be turned off, leave the wizard without submitting.\n\nOnce the verified flow is available and I have authorized setup, follow these steps only if all checks pass.\n1. Create a new private GitHub repository from the verified template, with an unused name and “Include all branches” off, or use the verified new private copy. Confirm Private, owner, main, and the exact source tree again, allowing the generated commit ID to differ. Record that copy’s commit for the build. Do not publish, edit the source or change an existing repository.\n2. In https://dash.cloudflare.com/ choose the confirmed account → Workers & Pages → Create application → Continue with GitHub → Select a repository. Select only that private copy → Next. Confirm main, root /, Worker watchsesh-community, previews off, no custom routes, Node 24 and pnpm 11.25.0. Use pnpm run build as the build command. Under Advanced select only the prechecked credential. Recheck the account, permissions and source immediately before submission.\n3. The build settings page can expose an unmasked input before saving. Pause screen capture and let me privately generate and save a unique random 64-character alphanumeric dashboard password in my password manager, then enter it myself as the encrypted build variable SERVICE_ADMIN_KEY. Have me choose Encrypt. Resume only when the input is hidden, verifying the encrypted state without reading the value. The build can read it, so stop if the branch, dependencies, build commands or access differ. Never record it in links, logs, source, screenshots or messages. Build variables alone do not set runtime secrets. Use this exact deploy command in the dashboard, not in a local terminal. This command has only been checked in a local dry run.\numask 077 && f=$(mktemp) && trap \'rm -f "$f"\' EXIT && node -e \'const k=process.env.SERVICE_ADMIN_KEY;if(!/^[A-Za-z0-9]{32,256}$/.test(k||""))process.exit(1);require("node:fs").writeFileSync(process.argv[1],JSON.stringify({SERVICE_ADMIN_KEY:k}))\' "$f" && unset SERVICE_ADMIN_KEY && pnpm run deploy --secrets-file "$f"\n\n4. Before submitting, confirm that I authorized this exact deployment. Submit once only if all safeguards hold. After a timeout or lost response, inspect the existing build and Worker before considering any further action. Never duplicate a write or redeploy to fix pairing. Check the exact new HTTPS origin without redirects. Retry only readiness reads for transient 404s. Verify /api/health identifies WatchSesh, /api/instance reports community, protocol 1, admission invite-only, guestAccess room-code and calls false, and /api/extension/build agrees with /downloads/build.json on the private build commit and time. Check the three /downloads/watchsesh-{chrome,firefox,safari}.zip manifests are 1.4.0. Check /install, /owner and /join show the correct pages.\n5. Open that origin’s /install#host on desktop. Reuse the connected extension if detected. Otherwise use the official site ZIP instructions. In Chrome or Edge, load the unpacked extension in Developer mode. In Firefox, install the temporary add-on again after restart. On Mac Safari, add the temporary extension again after quitting or 24 hours. Mobile is for chat. In the toolbar confirm the exact new HTTPS address, choose Connect to host, and allow only that site. Open Host dashboard (/owner#first-room), let me unlock it privately, choose the video, Create first room, connect the host video, then Copy invite link.\n6. Use a separate clean guest browser with the full invite (/join#room=…) and no hosting account. Install or reuse the extension for that same origin. Verify both players play and pause together, then reload the guest and verify it rejoins the same room and follows playback. Distinguish actual playback from a lobby status. Return the verified site, setup and dashboard links. Leave the private invite in the dashboard for me to copy, and list anything still unverified. Do not share them elsewhere.';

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
