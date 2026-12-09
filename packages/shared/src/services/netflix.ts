import type { StreamingService } from './service';

export const netflix: StreamingService = {
  id: 'netflix',
  name: 'Netflix',
  brand: { color: '#e50914', onColor: '#ffffff', letter: 'N' },
  pages: ['*://*.netflix.com/*'],
  owns: (url) => url.hostname === 'netflix.com' || url.hostname.endsWith('.netflix.com'),
  // Episodes and films share one numeric title id in the watch path.
  mediaIn: (url) => /^\/watch\/(\d+)/.exec(url.pathname)?.[1] ?? null,
  validMedia: (id) => /^\d+$/.test(id),
  watchUrl: (id) => `https://www.netflix.com/watch/${id}`,
};
