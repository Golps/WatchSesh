import { hostItem, hostRevision } from '../storage/host';
import type { ChatLine } from '@watchsesh/shared';

// The room hands over only its latest lines on joining, so each browser keeps
// what it saw. Enough to scroll back through a movie night, small enough to
// rewrite on every message.
const MAX_ENTRIES = 150;

export type ChatEntry =
  | ({ kind: 'message' } & ChatLine)
  | { kind: 'activity'; id: string; text: string; at: number };

export type ChatLog = {
  readonly code: string | null;
  readonly entries: readonly ChatEntry[];
};

export const emptyChatLog: ChatLog = { code: null, entries: [] };

export const chatLog = hostItem<ChatLog>('local:watchsesh-chat', {
  fallback: emptyChatLog,
});

let writeQueue = Promise.resolve();

function updateChatLog(updater: (log: ChatLog) => ChatLog): Promise<void> {
  const revision = hostRevision();
  const write = async () => {
    if (revision !== hostRevision()) return;
    const log = await chatLog.getValue();
    if (revision === hostRevision()) await chatLog.setValue(updater(log));
  };
  const next = writeQueue.then(write, write);
  writeQueue = next.catch(() => undefined);
  return next;
}

function append(code: string, entries: ChatEntry[]): Promise<void> {
  if (!entries.length) return Promise.resolve();
  return updateChatLog((log) =>
    log.code === code ? { code, entries: [...log.entries, ...entries].slice(-MAX_ENTRIES) } : log,
  );
}

/** Starts the timeline for a sesh, keeping it when rejoining the same one. */
export function startChatLog(code: string): Promise<void> {
  return updateChatLog((log) => (log.code === code ? log : { code, entries: [] }));
}

/**
 * Adds the room's latest chat that this browser hasn't seen, such as lines
 * sent while it was reconnecting, in the order they were said.
 */
export function mergeChatLines(code: string, lines: readonly ChatLine[]): Promise<void> {
  return updateChatLog((log) => {
    if (log.code !== code) return log;
    const seen = new Set(log.entries.map((entry) => entry.id));
    const missed = lines.filter((line) => !seen.has(line.id));
    if (!missed.length) return log;
    const entries = [
      ...log.entries,
      ...missed.map((line) => ({ kind: 'message' as const, ...line })),
    ]
      .toSorted((a, b) => a.at - b.at)
      .slice(-MAX_ENTRIES);
    return { code, entries };
  });
}

export function clearChatLog(): Promise<void> {
  return updateChatLog(() => emptyChatLog);
}

export function appendChatLine(code: string, line: ChatLine): Promise<void> {
  return append(code, [{ kind: 'message', ...line }]);
}

/** Adds what happened in the sesh. `at` is room time, like the messages around it. */
export function appendActivity(code: string, lines: string[], at = Date.now()): Promise<void> {
  return append(
    code,
    lines.map((text) => ({ kind: 'activity', id: crypto.randomUUID(), text, at })),
  );
}
