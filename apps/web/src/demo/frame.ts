// Runs first in the demo's chat and call frames. The demo only plays: its
// frames never take focus from the visitor's page. The chat focuses its
// composer after sending, which would pull keyboard focus into the frame
// and, on phones, can scroll the page to it.
HTMLElement.prototype.focus = function focus(): void {};
