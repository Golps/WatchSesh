import type { StreamingService } from './service';

// Episodes play at /shows/video/<id>/, films at /movies/video/<id>/.
const media = /^(shows|movies)\/[A-Za-z0-9_-]{6,60}$/;
export const paramountplus: StreamingService = {
  id: 'paramountplus',
  name: 'Paramount+',
  brand: { color: '#0064ff', onColor: '#ffffff', letter: 'P' },
  pages: ['*://*.paramountplus.com/*'],
  owns: (url) =>
    url.hostname === 'paramountplus.com' || url.hostname.endsWith('.paramountplus.com'),
  mediaIn(url) {
    const found = /^\/(?:[a-z]{2}\/)?(shows|movies)\/video\/([^/]+)\/?/.exec(url.pathname);
    const id = found ? `${found[1]}/${found[2]}` : null;
    return id && media.test(id) ? id : null;
  },
  validMedia: (id) => media.test(id),
  watchUrl: (id) => {
    const [kind, content] = id.split('/');
    return `https://www.paramountplus.com/${kind}/video/${content}/`;
  },
};
