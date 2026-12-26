// Several processes that measure something together: the script forks itself with the name of a role, and a child that has said
// that it is ready waits until it is told to begin, and to end.
import { fork, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Connection, Room } from '../src/collab/index.ts';
import { Seats } from '../examples/together/seats.ts';

export type Figures = Readonly<Record<string, number>>;

// ---- in a child ----

export const told = (): Promise<void> => new Promise((done) => { process.once('message', () => done()); });
export const tell = (figures: Figures): void => void process.send!(figures);
export const pause = (milliseconds: number): Promise<void> => new Promise((done) => { setTimeout(done, milliseconds); });

// Says how much of the processor it took since it was asked for, in milliseconds.
export function spent(): () => number {
  const start = process.cpuUsage();
  return () => {
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  };
}

// The one in the middle, that which 95 of 100 are below, and the longest.
export function spread(name: string, all: readonly number[]): Figures {
  const sorted = all.toSorted((x, y) => x - y);
  return { [`${name}: half`]: sorted[sorted.length >> 1]!, [`${name}: most`]: sorted[Math.floor(sorted.length * 0.95)]!, [`${name}: all`]: sorted.at(-1)! };
}

// Who hears of everything that goes over a connection.
export interface Ears { up(message: Uint8Array): void; down(message: Uint8Array): void }
export function heardBy(connection: Connection, { up, down }: Ears): Connection {
  const { send } = connection;
  let listener: Connection['onmessage'];
  connection.send = (message) => { up(message); send(message); };
  Object.defineProperty(connection, 'onmessage', {
    get: () => (message: Uint8Array) => { down(message); listener?.(message); },
    set: (run: Connection['onmessage']) => { listener = run; },
  });
  return connection;
}

// A room with the connections of examples/together. Returns its port.
export function serve(room: Pick<Room<unknown>, 'join'>): Promise<number> {
  const seats = new Seats();
  return new Promise((done) => {
    const server = createServer((request, response) => {
      const { pathname, searchParams } = new URL(request.url!, 'http://here');
      if (request.method === 'GET') room.join(seats.open(response), { person: searchParams.get('person')! });
      else void seats.take(pathname.split('/').at(-1)!, request).then((isTaken) => response.writeHead(isTaken ? 204 : 410).end());
    }).listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port));
  });
}

// ---- in the one that has them ----

export interface Child {
  readonly child: ChildProcess;
  readonly said: Figures;                  // when it was ready
  next(): Promise<Figures>;
  ask(): void;
}
export async function start(file: string, ...args: readonly string[]): Promise<Child> {
  const child = fork(file, args), next = (): Promise<Figures> => new Promise((done, fail) => {
    child.once('message', (figures) => done(figures as Figures));
    child.once('exit', () => fail(new Error(`${args[0]} has ended`)));
  });
  return { child, next, said: await next(), ask: () => { child.send({}); } };
}

export const show = (what: string, value: number, unit: string): void => console.log(`${what.padEnd(64)} ${value.toFixed(value < 10 ? 2 : 0).padStart(8)} ${unit}`);
