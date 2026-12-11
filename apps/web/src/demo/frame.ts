// The demo uses the extension's actual focus and keyboard handling. A visitor
// sharing the preview can only share the demo itself, never a bogus room.
import { demoHost } from './host';

document.addEventListener(
  'click',
  (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('button.copy')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void demoHost().send('demo:share', undefined);
  },
  true,
);
