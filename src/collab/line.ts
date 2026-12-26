// The way from a page to its room: a connection that is made again and again, whenever it is lost or nothing has come for a while.
import type { Connection } from './connection.ts';
import { pack, type Blobs } from './message.ts';
import type { ToRoom } from './words.ts';

export interface LineOptions {
  readonly connect: () => Connection | Promise<Connection>;
  readonly begun: () => void;              // there is one: somebody has to say hello
  // One after the other, for opening a document takes a while. If it fails, the message is damaged, or nonsense: the connection is
  // closed, and next time comes what is missing.
  readonly receive: (message: Uint8Array) => Promise<void>;
  readonly ended: () => void;
}

export const ALIVE = 15_000;               // milliseconds: something is said so often, if only that one is there
const SILENCE = 45_000, SLOW = 30_000;

export class Line {
  readonly #options: LineOptions;
  #connection: Connection | undefined;
  #began = 0;                              // when it was connected
  #heard = 0;                              // when something last came
  #told = 0;                               // and went
  #tries = 0;
  #again: ReturnType<typeof setTimeout> | undefined;
  #turn: Promise<void> = Promise.resolve();
  #isClosed = false;

  constructor(options: LineOptions) {
    this.#options = options;
  }

  // The present one, for who wants to know later whether it is still the same.
  get connection(): Connection | undefined {
    return this.#connection;
  }

  async connect(): Promise<void> {
    clearTimeout(this.#again);
    this.#again = undefined;
    if (this.#isClosed || this.#connection) return;
    let connection: Connection;
    try {
      connection = await this.#options.connect();
    } catch {
      return this.#tryAgain();
    }
    if (this.#isClosed || this.#connection) return this.disconnect(connection);
    this.#connection = connection;
    this.#began = this.#heard = performance.now();
    connection.onclose = () => this.#disconnected(connection);
    connection.onmessage = (message) => {
      this.#heard = performance.now();
      this.#turn = this.#turn.then(async () => {
        if (this.#connection === connection) await this.#options.receive(message);
      }).catch(() => this.disconnect(connection));
    };
    this.#options.begun();
  }

  // Now, and not when it would be time for it.
  retry(): void {
    this.#tries = 0;
    if (!this.#connection) void this.connect();
  }

  // A connection is the application's, and may already be gone.
  disconnect(connection = this.#connection): void {
    try { connection?.close(); } catch { /* as it should be */ }
    if (connection) this.#disconnected(connection);
  }

  close(): void {
    this.#isClosed = true;
    clearTimeout(this.#again);
    this.disconnect();
  }

  // When all that has come so far has been dealt with.
  settle(): Promise<void> {
    return this.#turn;
  }

  send(head: ToRoom, blobs: Blobs = {}): void {
    this.#told = performance.now();
    try {
      this.#connection?.send(pack(head, blobs));
    } catch {
      this.disconnect();
    }
  }

  // To be called every second. `sent`: when something was that has not been answered yet.
  look(sent: number | undefined): void {
    const now = performance.now();
    if (!this.#connection) return;
    if (now - this.#heard > SILENCE || (sent !== undefined && now - sent > SLOW && now - this.#heard > SLOW)) this.disconnect();
    else if (now - this.#told > ALIVE) this.send({});
  }

  #disconnected(connection: Connection): void {
    if (this.#connection !== connection) return;
    this.#connection = undefined;
    if (performance.now() - this.#began > ALIVE) this.#tries = 0; // or it goes well for a moment and then does not, for ever
    this.#options.ended();
    this.#tryAgain();
  }

  // Longer and longer, up to half a minute, and not all at the same moment if it is the server that was gone.
  #tryAgain(): void {
    if (this.#isClosed || this.#again !== undefined) return;
    const wait = Math.min(30_000, 250 * 2 ** this.#tries++) * (0.5 + Math.random() / 2);
    this.#again = setTimeout(() => void this.connect(), wait);
  }
}
