// One end of a way between a room and somebody who is in it: a WebSocket, a MessagePort, server-sent events with fetch.
// What is sent comes in the order in which it was sent, whole, or the connection is closed. Nothing else is asked of it.
export interface Connection {
  send(message: Uint8Array): void;
  close(): void;
  onmessage: ((message: Uint8Array) => void) | undefined; // set by who uses it, as is this:
  onclose: (() => void) | undefined;                      // it was closed, by whomever. Called once
  // Whether much of what was sent is still on its way. Then nothing more is sent for a while, and later all at once.
  readonly isBusy?: boolean;
}

// Two ends in the same program.
export function pair(delay = 0): readonly [Connection, Connection] {
  let isOpen = true;
  const end = (other: () => Connection): Connection => ({
    send: (message) => void (isOpen && setTimeout(() => isOpen && other().onmessage?.(message), delay)),
    close: () => {
      if (!isOpen) return;
      isOpen = false;
      setTimeout(() => { one.onclose?.(); two.onclose?.(); });
    },
    onmessage: undefined, onclose: undefined,
  });
  const one = end(() => two), two: Connection = end(() => one);
  return [one, two];
}
