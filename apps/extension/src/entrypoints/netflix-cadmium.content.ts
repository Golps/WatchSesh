import { SERVICES } from '@watchsesh/shared';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { listenForCadmiumAsks } from '../player/netflix-cadmium';

// In the page's own world, where Netflix's player can be reached.
export default defineContentScript({
  matches: [...SERVICES.netflix.pages],
  runAt: 'document_start',
  world: 'MAIN',
  main: listenForCadmiumAsks,
});
