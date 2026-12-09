import type { StreamingService } from './service';

// On-demand titles play at /watch/playback/vod/<content id>/<variant id>.
const media = /^[A-Za-z0-9_-]{4,40}\/[A-Za-z0-9-]{4,40}$/;
export const peacock: StreamingService = {
  id: 'peacock',
  name: 'Peacock',
  brand: { color: '#000000', onColor: '#ffffff', letter: 'P' },
  pages: ['*://*.peacocktv.com/*'],
  owns: (url) => url.hostname === 'peacocktv.com' || url.hostname.endsWith('.peacocktv.com'),
  mediaIn(url) {
    const found = /^\/watch\/playback\/vod\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
    const id = found ? `${found[1]}/${found[2]}` : null;
    return id && media.test(id) ? id : null;
  },
  validMedia: (id) => media.test(id),
  watchUrl: (id) => `https://www.peacocktv.com/watch/playback/vod/${id}`,
};
