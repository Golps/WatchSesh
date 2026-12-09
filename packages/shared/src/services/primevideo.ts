import type { StreamingService } from './service';

// A title's page plays it: amazon.com/gp/video/detail/<id> or
// primevideo.com/(region/xx/)detail/<id>. Ids are ASINs (B0…) or longer
// catalogue ids, and primevideo.com opens both in every region.
const media = /^[A-Za-z0-9.]{10,64}$/;
export const primevideo: StreamingService = {
  id: 'primevideo',
  name: 'Prime Video',
  brand: { color: '#1a98ff', onColor: '#ffffff', letter: 'P' },
  // Only Amazon's video pages, never the rest of the store.
  pages: ['*://*.primevideo.com/*', '*://*.amazon.com/gp/video/*'],
  owns: (url) =>
    url.hostname === 'primevideo.com' ||
    url.hostname.endsWith('.primevideo.com') ||
    ((url.hostname === 'amazon.com' || url.hostname.endsWith('.amazon.com')) &&
      url.pathname.startsWith('/gp/video/')),
  mediaIn(url) {
    const found =
      /^\/gp\/video\/detail\/([^/]+)/.exec(url.pathname) ??
      /^\/(?:region\/[a-z]{2}\/)?detail\/(?:[^/]+\/)?([^/]+)\/?$/.exec(url.pathname);
    const id = found?.[1];
    return id && media.test(id) ? id : null;
  },
  validMedia: (id) => media.test(id),
  watchUrl: (id) => `https://www.primevideo.com/detail/${id}`,
};
