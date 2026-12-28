// Enumerate short sequences lazily. During reduction we can only remove events
// from the failing sequence, never add one or change their relative order.
function* sequences<T>(events: readonly T[], length: number, removeOnly = false): Generator<T[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (let i = 0; i < events.length; i++) {
    const next = removeOnly ? events.slice(i + 1) : events;
    for (const rest of sequences(next, length - 1, removeOnly)) yield [events[i]!, ...rest];
  }
}

// Removing a prerequisite can trigger a different assertion.
function sameFailure(original: unknown, candidate: unknown): boolean {
  if (original instanceof Error && candidate instanceof Error)
    return original.name === candidate.name && original.message === candidate.message;
  return Object.is(original, candidate);
}

/**
 * Check every ordering, including repetitions. Each replay must start fresh
 * and accept shorter traces. Only failures pay the cost of reduction.
 */
export async function checkSequences<T extends string>(
  events: readonly T[],
  length: number,
  replay: (trace: readonly T[]) => void | Promise<void>,
): Promise<void> {
  if (!events.length || !Number.isSafeInteger(length) || length < 0)
    throw new RangeError('Expected events and a nonnegative sequence length');
  for (const trace of sequences(events, length)) {
    try {
      await replay(trace);
    } catch (error) {
      // Shortest first, even when removing any single event hides the failure.
      for (let size = 0; size < trace.length; size++) {
        for (const shorter of sequences(trace, size, true)) {
          try {
            await replay(shorter);
          } catch (cause) {
            if (!sameFailure(error, cause)) continue;
            const reduced = `${JSON.stringify(shorter)} (from ${JSON.stringify(trace)})`;
            throw new Error(`Failing events: ${reduced}`, { cause });
          }
        }
      }
      throw new Error(`Failing events: ${JSON.stringify(trace)}`, { cause: error });
    }
  }
}
