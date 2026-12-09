import type { StreamingService } from './service';

const videoId = /^[A-Za-z0-9_-]{11}$/;
export const youtube: StreamingService = {
  id: 'youtube',
  name: 'YouTube',
  brand: { color: '#ff0033', onColor: '#ffffff', letter: 'Y' },
  pages: ['*://*.youtube.com/*', '*://youtu.be/*'],
  owns: (url) =>
    url.hostname === 'youtube.com' ||
    url.hostname.endsWith('.youtube.com') ||
    url.hostname === 'youtu.be',
  mediaIn(url) {
    const id =
      url.hostname === 'youtu.be'
        ? /^\/([^/]+)\/?$/.exec(url.pathname)?.[1]
        : url.pathname === '/watch'
          ? url.searchParams.get('v')
          : null;
    return id && videoId.test(id) ? id : null;
  },
  validMedia: (id) => videoId.test(id),
  watchUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
};
