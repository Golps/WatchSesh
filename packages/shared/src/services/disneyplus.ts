import type { StreamingService } from './service';

// Watch pages are /play/<id> (current) or /video/<id> (older links), with an
// optional locale first. The two kinds of id differ, so the kind is kept.
const media = /^(play|video)\/[A-Za-z0-9-]{8,64}$/;
export const disneyplus: StreamingService = {
  id: 'disneyplus',
  name: 'Disney+',
  brand: { color: '#0e2a8a', onColor: '#ffffff', letter: 'D' },
  pages: ['*://*.disneyplus.com/*'],
  owns: (url) => url.hostname === 'disneyplus.com' || url.hostname.endsWith('.disneyplus.com'),
  mediaIn(url) {
    const found = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(play|video)\/([A-Za-z0-9-]+)\/?$/i.exec(
      url.pathname,
    );
    const id = found ? `${found[1]!.toLowerCase()}/${found[2]}` : null;
    return id && media.test(id) ? id : null;
  },
  validMedia: (id) => media.test(id),
  watchUrl: (id) => `https://www.disneyplus.com/${id}`,
};
