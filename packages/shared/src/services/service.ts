import { z } from 'zod';

/** What WatchSesh needs to know about a streaming site. */
export type StreamingService = {
  readonly id: ServiceId;
  readonly name: string;
  /** Badge colours and letter for the service's mark. */
  readonly brand: { readonly color: string; readonly onColor: string; readonly letter: string };
  /** Extension match patterns for the service's pages. */
  readonly pages: readonly string[];
  /** Whether a URL belongs to this service at all. */
  owns(url: URL): boolean;
  /** The media id of a watch page, or null on any other page. */
  mediaIn(url: URL): string | null;
  validMedia(id: string): boolean;
  /** The canonical page that plays `id`. */
  watchUrl(id: string): string;
};

/** The services WatchSesh can sync, in the order they are listed. */
export const serviceIdSchema = z.enum([
  'netflix',
  'youtube',
  'disneyplus',
  'hbomax',
  'hulu',
  'primevideo',
  'paramountplus',
  'peacock',
]);
export type ServiceId = z.output<typeof serviceIdSchema>;
