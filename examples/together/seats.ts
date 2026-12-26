// The end of a connection that is in the server: see connect.ts.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LIMITS, type Connection } from '@tensorworks-net/tenoffice/collab';
import { framed, Frames } from './connect.ts';

const BUSY = 1 << 20;                      // bytes that wait to be sent to somebody who is slow

export class Seats {
  readonly #all = new Map<string, { readonly connection: Connection; readonly frames: Frames }>();

  // Begins an answer that goes on, and says in it where to send what is for the room. Nobody else can know that address.
  open(response: ServerResponse): Connection {
    const id = randomUUID();
    let isOpen = true;
    const connection: Connection = {
      onmessage: undefined,
      onclose: undefined,
      send: (message) => void (isOpen && response.write(framed(message))),
      close: () => {
        if (!isOpen) return;
        isOpen = false;
        this.#all.delete(id);
        response.end();
        setTimeout(() => response.destroy(), 5000).unref(); // if they do not listen
        connection.onclose?.();
      },
      get isBusy() { return response.writableLength > BUSY; },
    };
    this.#all.set(id, { connection, frames: new Frames(LIMITS.message) });
    response.on('close', connection.close).on('error', connection.close);
    response.writeHead(200, {
      'content-type': 'application/octet-stream', 'x-seat': `/seats/${id}`,
      'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', // no proxy may keep it until there is more of it
    });
    response.flushHeaders();
    return connection;
  }

  // Takes what somebody says. False: they are not here, or not any more.
  async take(id: string, request: IncomingMessage): Promise<boolean> {
    const seat = this.#all.get(id);
    if (!seat) return false;
    try {
      for await (const piece of request as AsyncIterable<Uint8Array>) {
        for (const message of seat.frames.add(piece)) seat.connection.onmessage?.(message);
      }
    } catch {
      seat.connection.close(); // it was cut off, or too long
    }
    return this.#all.has(id);
  }
}
