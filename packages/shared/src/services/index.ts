import { disneyplus } from './disneyplus';
import { hbomax } from './hbomax';
import { hulu } from './hulu';
import { netflix } from './netflix';
import { paramountplus } from './paramountplus';
import { peacock } from './peacock';
import { primevideo } from './primevideo';
import { serviceIdSchema, type ServiceId, type StreamingService } from './service';
import { youtube } from './youtube';

export { serviceIdSchema, type ServiceId, type StreamingService };

export const SERVICES: Readonly<Record<ServiceId, StreamingService>> = {
  netflix,
  youtube,
  disneyplus,
  hbomax,
  hulu,
  primevideo,
  paramountplus,
  peacock,
};

/** Extension match patterns for every supported service. */
export const SERVICE_PAGES: readonly string[] = serviceIdSchema.options.flatMap(
  (id) => SERVICES[id].pages,
);

export type ServicePage = { service: StreamingService; mediaId: string | null };

/** Which service a page belongs to, and the media it plays if it is a watch page. */
export function servicePage(href: string | null | undefined): ServicePage | null {
  let url: URL;
  try {
    url = new URL(href ?? '');
  } catch {
    return null;
  }
  for (const id of serviceIdSchema.options) {
    const service = SERVICES[id];
    if (service.owns(url)) return { service, mediaId: service.mediaIn(url) };
  }
  return null;
}
