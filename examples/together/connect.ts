// A connection to a room over HTTP, with nothing but `fetch`, so it is the same in a browser and in Node. What the room says
// is one answer that goes on for as long as both are there. What is said to it goes in requests, one at a time so that all of
// it comes in order. The other end is in seats.ts. A WebSocket would do as well: nothing else here knows which it is.
import type { Connection } from '@tensorworks-net/tenoffice/collab';

export async function connect(url: string): Promise<Connection> {
  const leaving = new AbortController(), { signal } = leaving;
  const answer = await fetch(url, { signal, cache: 'no-store' }), seat = answer.headers.get('x-seat');
  if (!answer.ok || !answer.body || !seat) {
    leaving.abort();
    throw new Error(`${url}: ${answer.status}`);
  }
  let isOpen = true, isSending = false, waiting: Uint8Array<ArrayBuffer>[] = [];
  const connection: Connection = {
    onmessage: undefined,
    onclose: undefined,
    send(message) {
      if (!isOpen) return;
      waiting.push(framed(message));
      if (!isSending) void send();
    },
    close() {
      if (!isOpen) return;
      isOpen = false;
      leaving.abort();
      connection.onclose?.();
    },
  };

  // What is said while a request is on its way goes with the next one.
  const send = async (): Promise<void> => {
    isSending = true;
    try {
      while (waiting.length && isOpen) {
        const body = new Blob(waiting);
        waiting = [];
        const { ok } = await fetch(new URL(seat, url), { method: 'POST', body, signal });
        if (!ok) throw new Error('Nobody is there any more');
      }
    } catch {
      connection.close();
    }
    isSending = false;
  };

  const listen = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> => {
    const frames = new Frames();
    try {
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        for (const message of frames.add(read.value)) connection.onmessage?.(message);
      }
    } catch { /* the network is gone, or we are */ }
    connection.close();
  };
  void listen(answer.body.getReader());
  return connection;
}

// Messages one behind the other, each with its length before it, whose bytes come in pieces of any size.
export function framed(message: Uint8Array): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(4 + message.length);
  new DataView(frame.buffer).setUint32(0, message.length);
  frame.set(message, 4);
  return frame;
}

export class Frames {
  readonly #longest: number;
  #pieces: Uint8Array[] = [];
  #length = 0;

  constructor(longest = Infinity) {
    this.#longest = longest;
  }

  // The messages that are whole now.
  add(piece: Uint8Array): Uint8Array[] {
    this.#pieces.push(piece);
    this.#length += piece.length;
    const messages: Uint8Array[] = [];
    for (let size; (size = this.#size()) !== undefined && this.#length >= 4 + size; ) messages.push(this.#take(4 + size).subarray(4));
    return messages;
  }

  // Of the next message, as soon as that is known.
  #size(): number | undefined {
    if (this.#length < 4) return undefined;
    if (this.#pieces[0]!.length < 4) this.#pieces = [this.#all()];
    const { buffer, byteOffset } = this.#pieces[0]!, size = new DataView(buffer, byteOffset).getUint32(0);
    if (size > this.#longest) throw new RangeError('This message is too long');
    return size;
  }

  #take(length: number): Uint8Array {
    const all = this.#pieces.length > 1 ? this.#all() : this.#pieces[0]!, rest = all.subarray(length);
    this.#pieces = rest.length ? [rest] : [];
    this.#length = rest.length;
    return all.subarray(0, length);
  }

  #all(): Uint8Array {
    const all = new Uint8Array(this.#length);
    let at = 0;
    for (const piece of this.#pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }
}
