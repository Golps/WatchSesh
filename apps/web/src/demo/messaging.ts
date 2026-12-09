// Stands in for the extension's messaging in the demo build: what the chat
// asks of the background goes to the demo script instead.
import { demoHost } from './host';

export const sendMessage = (type: string, data?: unknown): Promise<unknown> =>
  demoHost().send(type, data);

export const onMessage = (): (() => void) => () => {};
