// Stands in for `wxt/browser` in the demo build: extension storage and URLs
// come from the demo page (host.ts).
import { demoHost } from './host';

export const browser = demoHost().browser;
