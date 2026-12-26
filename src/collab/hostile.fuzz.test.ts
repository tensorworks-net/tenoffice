// Anything at all, to a room and from one: messages that are cut, bent, said twice, made of whatever comes to hand, with changes
// that are nearly right. Those who mean well write meanwhile, and in the end have the same, and all that they wrote.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { decodeChanges, encodeChanges } from '../core/edit/binary/index.ts';
import type { Change } from '../core/edit/change.ts';
import { Editor } from '../core/edit/editor.ts';
import { damaged, random, type Dice } from '../core/edit/testing.ts';
import { pair } from './connection.ts';
import { pack, unpack, type Message } from './message.ts';
import { Browser, doneWhile, Server, START, textOf, write, type Page } from './testing.ts';
import { speaks } from './words.ts';

const RUNS = Number(process.env['FUZZ'] ?? 15), FIRST = Number(process.env['SEED'] ?? 1);
beforeEach(() => void vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const wait = (ms = 200) => vi.advanceTimersByTimeAsync(ms);
const during = <T>(promise: Promise<T>): Promise<T> => doneWhile(promise, () => wait(5));
const wordsIn = (text: string): string[] => [...text.matchAll(/<\d+>/g)].map(([word]) => word).sort();

// Something in the place of something, somewhere in a message.
function bent(value: unknown, dice: Dice, own: readonly number[]): unknown {
  const pick = <T>(all: readonly T[]): T => all[dice(all.length)]!;
  if (typeof value === 'object' && value !== null && Object.keys(value).length && dice(4)) {
    const keys = Object.keys(value), key = pick(keys), inner = bent((value as Record<string, unknown>)[key], dice, own);
    if (Array.isArray(value)) return value.map((item: unknown, i) => (i === Number(key) ? inner : item));
    return { ...value, [key]: inner, ...(dice(10) === 0 && { [pick(['x', 'epoch', 'client', 'constructor', 'all'])]: pick([1, 'x', null]) }) };
  }
  return pick<unknown>([undefined, null, 0, 1, -1, 1e300, 2 ** 53, 'x', '', [], {}, [[]], [[1, 1]], [['ann', 5]], { x: 1 }, true, false, ...own, dice(2 ** 32)]);
}

// A change that cannot be: for a letter that is another on the way nobody would see. A connection has to see to that.
function impossible(change: Change, dice: Dice): Change {
  const wrong: readonly Change[] = [
    { ...change, seq: change.seq + 7 }, { ...change, after: { ...change.after, 77: 3 } }, { ...change, ops: [{ object: '/nothing', after: null, before: null, write: [{ insert: 'x' }] }] },
  ];
  return wrong[dice(wrong.length)]!;
}

const NAMES = ['base', 'changes', 'changes.0', 'base.0', 'base.1', 'changes.1'];
function anything(message: Uint8Array, dice: Dice, own: readonly number[], isFromRoom: boolean): readonly Uint8Array[] {
  const kind = dice(8), bytes = message.slice();
  if (kind === 0) return [bytes.subarray(0, dice(bytes.length))];
  if (kind === 1) {
    const end = isFromRoom ? 4 : bytes.length;
    for (let i = 0; i <= dice(5); i++) bytes[dice(end)] = dice(256);
    return [bytes];
  }
  if (kind === 2) return Array.from({ length: 2 + dice(20) }, () => message);
  let said: Message;
  try { said = unpack(message); } catch { return [message]; }
  const { head, parts } = said, blobs = Object.fromEntries(NAMES.map((name) => [name, parts(name)]).filter(([, all]) => all!.length));
  if (kind === 3) return [pack(head, Object.fromEntries(Object.entries(blobs).map(([name, all]) => [dice(2) ? NAMES[dice(NAMES.length)]! : name, all as Uint8Array[]])))];
  if (kind < 6 && parts('changes').length) {
    const changes = parts('changes').flatMap(decodeChanges), wrong = changes.map((change) => (dice(3) ? change : isFromRoom ? impossible(change, dice) : damaged(change, changes, dice)));
    try { return [pack(head, { changes: [encodeChanges(wrong)] })]; } catch { return [message]; }
  }
  // That something is stored one has to believe, so nobody lies about that.
  const other = bent(head, dice, own), isLie = (head: object): boolean => isFromRoom && ('stored' in head || 'refused' in head);
  return typeof other === 'object' && other && !isLie(other) ? [pack(other, blobs as Record<string, Uint8Array[]>)] : [message];
}

async function session(seed: number): Promise<{ readonly isBad: number }> {
  const dice = random(seed), pick = <T>(all: readonly T[]): T => all[dice(all.length)]!;
  vi.spyOn(Math, 'random').mockImplementation(() => dice(2 ** 32) / 2 ** 32);
  const server = new Server({ limits: { inAll: 3e6 } }), browsers = [new Browser(server, 'ann'), new Browser(server, 'bob')] as const;
  const [ann, bob] = [(await during(browsers[0].page())).link, (await during(browsers[1].page())).link];
  // Ann's number, once the room has heard of it: before that nobody else can know it, and one of four billion is not guessed.
  const own = (): number[] => (server.room?.personOf(ann.editor?.client ?? 1) === undefined ? [] : [ann.editor!.client]);
  await wait();
  let words = 0, isBad = 0;
  const { epoch } = server.room!.editor.session, isEvil = seed % 2 === 0;
  // To Ann comes what the room says, or something else.
  if (!isEvil) browsers[0].onTheWay = (message) => {
    if (dice(3)) return [message];
    isBad++;
    return anything(message, dice, own(), true);
  };
  let near = pair()[0], eve = new Editor<Page>(START, { client: 3000, epoch: epoch! }), sent = 0;
  const came = (): void => {
    const [one, two] = pair();
    near = one;
    server.room?.join(two, { person: 'eve' });
    near.send(pack({ hello: { speaks: speaks({}), version: {} } }));
    eve = new Editor<Page>(START, { client: 3000 + dice(5), epoch: epoch! });
    sent = 0;
  };
  for (let step = 0; step < 60; step++) {
    for (const link of [ann, bob]) if (link.editor && !dice(3)) write(link, 0, `<${++words}>`);
    if (isEvil && !dice(20)) came();
    if (isEvil && dice(2)) {
      for (let i = 0; i < dice(4); i++) eve.apply({ path: ['list'], at: 0, remove: 0, insert: ['x'] });
      const changes: Change[] = eve.changes({ [eve.client]: sent }), honest = pack({ sign: { client: eve.client, time: step } }, { changes: [encodeChanges(changes)] });
      if (dice(3) === 0) near.send(honest);
      else {
        isBad++;
        for (const message of anything(honest, dice, own(), false)) near.send(message);
      }
      sent = eve.version[eve.client] ?? 0;
    }
    await wait(pick([1, 10, 100, 1000]));
  }
  browsers[0].onTheWay = undefined;
  browsers[0].cut();
  browsers[0].isOffline = false;
  await wait(120_000);
  const [text, ...others] = [server.room, ann.editor, bob.editor].map(textOf), lists = [server.room, ann.editor, bob.editor].map((from) => from!.document.list);
  expect(others).toEqual([text, text]);
  expect(lists).toEqual([lists[0], lists[0], lists[0]]);
  expect([ann.state.unsaved, bob.state.unsaved]).toEqual([0, 0]);
  const all = [...new Set(wordsIn([text, ...browsers.flatMap(({ lost }) => lost)].join('')))], twice = wordsIn(text!).filter((word, i, all) => word === all[i - 1]);
  expect({ all, twice }).toEqual({ all: Array.from({ length: words }, (_, i) => `<${i + 1}>`).sort(), twice: [] });
  if (isEvil) expect(browsers.flatMap(({ lost }) => lost)).toEqual([]);
  return { isBad };
}

test(`${RUNS} sessions with somebody who says anything`, { timeout: 600_000 }, async () => {
  let isBad = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    vi.clearAllTimers(); // of those before, whose pages would go on for ever
    try {
      isBad += (await session(seed)).isBad;
    } catch (error) {
      throw new Error(`SEED=${seed} FUZZ=1: ${String(error).slice(0, 1500)}`, { cause: error });
    }
  }
  expect(isBad).toBeGreaterThan(5 * RUNS); // it would all be true of a server and guests that do nothing wrong
});
