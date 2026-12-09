import { SERVICES, type ServiceId } from '@watchsesh/shared';

/** A title fit to show: the page title without the service's own name tacked on. */
export function showTitle(title: string, fallback: string, service: ServiceId | null): string {
  const trimmed = title.trim();
  if (!trimmed) return fallback;
  if (!service) return trimmed;
  const suffix = new RegExp(`\\s*[-|–—]\\s*${SERVICES[service].name}$`, 'i');
  return trimmed.replace(suffix, '') || trimmed;
}

/** A position the way players show it: 4:05 or 1:02:03. */
export function clockTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}
