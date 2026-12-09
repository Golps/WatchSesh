import type { StreamingService } from './service';

const media = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const hulu: StreamingService = {
  id: 'hulu',
  name: 'Hulu',
  brand: { color: '#1ce783', onColor: '#040405', letter: 'H' },
  pages: ['*://*.hulu.com/*'],
  owns: (url) => url.hostname === 'hulu.com' || url.hostname.endsWith('.hulu.com'),
  mediaIn(url) {
    const id = /^\/watch\/([^/]+)\/?$/.exec(url.pathname)?.[1]?.toLowerCase();
    return id && media.test(id) ? id : null;
  },
  validMedia: (id) => media.test(id),
  watchUrl: (id) => `https://www.hulu.com/watch/${id}`,
};
