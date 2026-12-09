import type { StreamingService } from './service';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const media = new RegExp(`^${uuid}/${uuid}$`);
// Watch pages are /video/watch/<edit id>/<video id>; max.com links still redirect here.
export const hbomax: StreamingService = {
  id: 'hbomax',
  name: 'HBO Max',
  brand: { color: '#002be7', onColor: '#ffffff', letter: 'M' },
  pages: ['*://*.hbomax.com/*', '*://*.max.com/*'],
  owns: (url) =>
    ['hbomax.com', 'max.com'].some(
      (host) => url.hostname === host || url.hostname.endsWith('.' + host),
    ),
  mediaIn(url) {
    const found = new RegExp(`^/video/watch/(${uuid})/(${uuid})/?$`, 'i').exec(url.pathname);
    return found ? `${found[1]!.toLowerCase()}/${found[2]!.toLowerCase()}` : null;
  },
  validMedia: (id) => media.test(id),
  watchUrl: (id) => `https://play.hbomax.com/video/watch/${id}`,
};
