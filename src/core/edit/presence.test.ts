import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { caret, select, type TextSelection } from '../text/edit/selection.ts';
import { richText, type RichText } from '../text/text.ts';
import { Editor } from './editor.ts';
import { isDrawingSelection, isTextSelection } from './shapes/selection.ts';
import { Presence, type PresenceOptions, type Sign } from './presence.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

interface Page { readonly body: RichText; readonly shapes: readonly { readonly name: string }[] }
const START: Page = { body: richText('Hello world'), shapes: [{ name: 'a' }, { name: 'b' }] };
const ANN = { name: 'Ann', color: '#c2185b' }, BOB = { name: 'Bob', color: '#1976d2' };
const write = (offset: number, insert: string) => ({ path: ['body'], delta: [...(offset ? [{ retain: offset }] : []), { insert }] });

// Two people who hear of each other at once, signs before changes if `isEarly`.
function two<S = TextSelection>(options: PresenceOptions = {}) {
  const [ann, bob] = [new Editor<Page, S>(START, { client: 1 }), new Editor<Page, S>(START, { client: 2 })];
  const signs: Sign[] = [];
  const seen = new Presence(bob, BOB, () => {}, options);
  const shown = new Presence(ann, ANN, (sign) => { signs.push(sign); seen.receive(JSON.parse(JSON.stringify(sign))); }, options);
  const type = (offset: number, insert: string): void => {
    ann.apply(write(offset, insert), { selection: caret(['body'], offset + insert.length) as S });
    bob.merge(ann.changes(bob.version));
  };
  return { ann, bob, shown, seen, signs, type };
}

test('others see who is here and what they have selected, wherever it goes', async () => {
  const { ann, bob, shown, seen } = two({ isSelection: isTextSelection });
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.others).toEqual([{ client: 1, ...ANN }]);
  ann.selection = select(['body'], 6, 11);
  shown.update();
  await vi.advanceTimersByTimeAsync(100);
  expect(seen.others).toEqual([{ client: 1, ...ANN, selection: select(['body'], 6, 11) }]);
  bob.apply(write(0, 'Oh! '));
  expect(seen.others[0]!.selection).toEqual(select(['body'], 10, 15));
});

test('nothing is sent for a caret that is behind what is being written, and it is there all the same', async () => {
  const { seen, signs, type, shown, ann } = two();
  type(5, ',');
  await vi.advanceTimersByTimeAsync(200);
  const { length } = signs;
  for (let i = 0; i < 20; i++) {
    type(6 + i, 'x');
    expect(seen.others[0]!.selection).toEqual(caret(['body'], 7 + i));
    await vi.advanceTimersByTimeAsync(200);
  }
  expect(signs).toHaveLength(length);
  ann.selection = caret(['body'], 0);
  shown.update();
  await vi.advanceTimersByTimeAsync(200);
  expect(signs).toHaveLength(length + 1);
  expect(seen.others[0]!.selection).toEqual(caret(['body'], 0));
});

test('a caret behind a letter that has not come yet stays where it was until it comes', async () => {
  const { ann, bob, seen, shown } = two();
  ann.selection = caret(['body'], 3);
  shown.update();
  await vi.advanceTimersByTimeAsync(100);
  ann.apply([write(11, '!'), { path: ['shapes', 0, 'name'], set: 'c' }], { selection: caret(['body'], 12) });
  await vi.advanceTimersByTimeAsync(100);
  expect(seen.others[0]!.selection).toEqual(caret(['body'], 3));
  bob.merge(ann.changes());
  expect(seen.others[0]!.selection).toEqual(caret(['body'], 12));
});

test('of many selections in a moment the last is sent', async () => {
  const { ann, shown, signs, seen } = two();
  await vi.advanceTimersByTimeAsync(100);
  signs.length = 0;
  for (let i = 0; i < 10; i++) {
    ann.selection = caret(['body'], i);
    shown.update();
    await vi.advanceTimersByTimeAsync(10);
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(signs.length).toBeLessThanOrEqual(2);
  expect(seen.others[0]!.selection).toEqual(caret(['body'], 9));
});

test('somebody who goes is gone, and somebody of whom nothing is heard after a while', async () => {
  const { seen, shown, signs } = two(), told: number[] = [];
  seen.subscribe((others) => void told.push(others.length));
  await vi.advanceTimersByTimeAsync(300_000);
  expect(seen.others).toHaveLength(1); // they are heard of now and then, though they do nothing
  expect(signs.length).toBeLessThanOrEqual(21);
  const last = signs.at(-1)!;
  shown.close();
  expect(seen.others).toEqual([]);
  seen.receive({ ...last, time: last.time + 10 });
  expect(seen.others).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(seen.others).toHaveLength(1); // a page that is out of sight may be let speak once a minute
  await vi.advanceTimersByTimeAsync(60_000);
  expect(seen.others).toEqual([]);
  expect(told).toEqual([0, 1, 0, 1, 0]);
});

test('one of several can be forgotten, and is there again with the next that is heard of them', async () => {
  const { seen, signs } = two(), CAT = { name: 'Cat', color: '#388e3c' };
  await vi.advanceTimersByTimeAsync(0);
  const cat: Sign = { client: 3, time: 1, who: CAT, at: undefined };
  seen.receive(cat);
  expect(seen.others.map(({ name }) => name)).toEqual(['Ann', 'Cat']);
  seen.forget(1);
  expect(seen.others.map(({ name }) => name)).toEqual(['Cat']);
  seen.forget(7);                          // nobody
  seen.receive({ ...signs.at(-1)!, time: 1 });
  expect(seen.others.map(({ name }) => name)).toEqual(['Cat', 'Ann']);
  seen.forget();
  expect(seen.others).toEqual([]);
});

test('a sign that comes too late says nothing', async () => {
  const { ann, shown, signs, seen } = two();
  for (const at of [1, 2]) {
    ann.selection = caret(['body'], at);
    shown.update();
    await vi.advanceTimersByTimeAsync(100);
  }
  seen.receive(signs[0]!);
  expect(seen.others[0]!.selection).toEqual(caret(['body'], 2));
});

test('shapes stay selected when others come before them', async () => {
  const { ann, bob, shown, seen } = two<{ readonly drawings: readonly { readonly path: readonly (string | number)[] }[] }>({ isSelection: isDrawingSelection });
  ann.selection = { drawings: [{ path: ['shapes', 1] }] };
  shown.update();
  await vi.advanceTimersByTimeAsync(100);
  bob.apply({ path: ['shapes'], at: 0, remove: 0, insert: [{ name: 'new' }] });
  expect(seen.others[0]!.selection).toEqual({ drawings: [{ path: ['shapes', 2] }] });
});

test('where somebody writes in an equation is told as well', () => {
  const at = { anchor: { path: ['a'], offset: 1 }, focus: { path: ['a'], offset: 2 } }, place = { row: [0, 1, 0], offset: 2 };
  expect(isTextSelection({ ...at, equation: { anchor: place, focus: place } })).toBe(true);
  expect(isTextSelection({ ...at, equation: { anchor: place, focus: { row: '0', offset: 2 } } })).toBe(false);
});

test('a stranger can send anything', async () => {
  const { bob } = two(), seen = new Presence(bob, BOB, () => {}, { isSelection: isTextSelection }), who = ANN;
  const deep = (depth: number): unknown => (depth ? [deep(depth - 1)] : 1);
  const nobody = [
    undefined, null, 7, [], {}, { client: 5 }, { client: -1, time: 1, who }, { client: 5, time: NaN, who }, { client: 5, time: 1, who: { name: 1, color: '#000000' } },
    { client: 5, time: 1, who: { name: 'x', color: 'red;background:url(//evil)' } }, { client: 5, time: 1, who, at: deep(5000) },
    { client: 5, time: 1, who, at: { anchor: { path: ['nowhere'], offset: 1 }, focus: { path: ['nowhere'], offset: 1 } } },
  ];
  for (const sign of nobody) seen.receive(sign);
  expect(seen.others).toEqual([]);
  const nonsense = [
    1, 'x', [], {}, { anchor: 1, rest: 1 }, { anchor: null, rest: {} }, { anchor: 'writing', rest: {} }, { anchor: { object: 7 }, rest: {} },
    { anchor: { anchor: { object: '/shapes' }, rest: {} }, focus: { anchor: { object: '/shapes' }, rest: {} } },
    { anchor: { anchor: { object: '/body', element: [1, 1e15] }, rest: {} }, focus: {} },
  ];
  nonsense.forEach((at, i) => seen.receive({ client: 5, time: i + 1, who, at }));
  expect(seen.others).toEqual([{ client: 5, ...ANN }]);
});
