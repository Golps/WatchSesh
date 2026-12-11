// The demo uses the extension's actual focus and keyboard handling. A visitor
// sharing the preview can only share the demo itself, never a bogus room.
import { demoHost } from './host';

document.addEventListener(
  'click',
  (event) => {
    if (!(event.target instanceof Element)) return;
    const label = event.target.closest('button.copy')?.querySelector('span');
    if (!label) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void demoHost()
      .send('demo:share', undefined)
      .then((message) => {
        if (!label.isConnected || typeof message !== 'string') return;
        label.textContent = message;
        setTimeout(() => {
          if (label.isConnected) label.textContent = 'Copy invite link';
        }, 1_500);
      });
  },
  true,
);
