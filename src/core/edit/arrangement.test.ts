import { expect, test } from 'vitest';
import { applyAll, type Op } from '../document/op.ts';
import { paragraph, plainText, richText, textLength } from '../text/text.ts';
import { arranged } from './arrangement.ts';
import { Replica } from './replica.ts';

// ---- the rules ----

test('what is moved is shown behind its place, and all others stay', () => {
  // 0123 456 789, and 456 goes behind the place at 2.
  const { cuts, order } = arranged([{ from: 4, to: 7, place: 2 }]);
  expect([cuts, order]).toEqual([[2, 4, 7], [0, 2, 1, 3]]);
});

test('nobody notices a move that another one has come after', () => {
  expect(arranged([{ from: 4, to: 7, place: 2 }, { from: 4, to: 7, place: 9 }]).cuts).toEqual([4, 7, 9]);
});

// ---- several people ----

// Three paragraphs of which each says what it is, and what people make of them who hear of each other only afterwards.
const START = { body: richText(['one', 'two', 'three', 'four'].map((text) => paragraph(text))) };
type Start = typeof START;
const offsetOf = ({ body }: Start, text: string): number => plainText(body).indexOf(text);
const lineAt = (document: Start, text: string): readonly [at: number, count: number] => {
  const all = plainText(document.body), at = all.lastIndexOf('\n', all.indexOf(text)) + 1, end = all.indexOf('\n', at);
  return [at, (end < 0 ? textLength(document.body) : end + 1) - at];
};
type Doing = (document: Start) => Op;
// Puts the paragraph with a text before the one with another, or at the end.
const puts = (text: string, before?: string): Doing => (document) => {
  const [move, count] = lineAt(document, text), at = before === undefined ? textLength(document.body) : lineAt(document, before)[0];
  return { path: ['body'], move, count, to: at > move ? at - count : at };
};
const types = (behind: string, insert: string): Doing => (document) => ({ path: ['body'], delta: [{ retain: offsetOf(document, behind) + behind.length }, { insert }] });
const deletes = (text: string): Doing => (document) => ({ path: ['body'], delta: [{ retain: offsetOf(document, text) }, { delete: text.length }] });
const both = (...people: readonly (readonly Doing[])[]): string => {
  const all = people.map((doings, i) => {
    const one = new Replica(START, { client: i + 1 });
    for (const doing of doings) one.commit([doing(one.document)]);
    return one;
  });
  for (const from of all) for (const to of all) {
    const before = to.document, { ops, refused } = to.merge(from.changes(to.version));
    expect(refused).toEqual([]);
    expect(applyAll(before, ops)).toEqual(to.document);
  }
  for (const one of all) expect(one.document).toEqual(all[0]!.document);
  return plainText(all[0]!.document.body).trim().replaceAll('\n', ' ');
};

test('what somebody writes into a paragraph goes along with it, wherever in it that is', () => {
  expect(both([puts('two', 'one')], [types('two', '!'), types('two!', '\nand'), types('tw', 'x')])).toBe('twxo! and one three four');
  expect(both([puts('three')], [types('two\n', 'x')])).toBe('one two four xthree');
});

test('and what somebody has deleted in it is gone', () => {
  expect(both([puts('three', 'one')], [deletes('hre')])).toBe('te one two four');
});

test('a paragraph that two people move is there once, where the later one has put it', () => {
  expect(both([puts('two', 'one')], [puts('two')])).toBe('one three four two');
  expect(both([puts('two', 'four')], [puts('two'), puts('two', 'one')])).toBe('two one three four');
});

test('who moves two paragraphs does not bring back the one that somebody else has moved out of them', () => {
  const two: Doing = (document) => {
    const [at] = lineAt(document, 'two');
    return { path: ['body'], move: at, count: lineAt(document, 'three')[0] + lineAt(document, 'three')[1] - at, to: 0 };
  };
  expect(both([puts('three')], [two])).toBe('two one four three');
  expect(both([two], [puts('three')])).toBe('two one four three');
});

test('if each is put into what the other one moves, one of them is not moved', () => {
  const into = (text: string, other: string): Doing => (document) => {
    const [move, count] = lineAt(document, text), at = offsetOf(document, other) + 1;
    return { path: ['body'], move, count, to: at > move ? at - count : at };
  };
  expect(both([into('one', 'three')], [into('three', 'one')])).toBe('two tone hree four');
});

test('what is moved again together with what it was put beside keeps the order that it is seen in', () => {
  const pair: Doing = (document) => {
    const [at, count] = lineAt(document, 'four');
    return { path: ['body'], move: at, count: count + lineAt(document, 'one')[1], to: 0 };
  };
  // `one` was the first in the sequence and is seen last, so this is moved in two parts to one place.
  expect(both([puts('one'), pair], [types('tw', 'x')])).toBe('four one twxo three');
});

test('a move is undone, and what others have written in it since stays in it', () => {
  const [ann, bob] = [new Replica(START, { client: 1 }), new Replica(START, { client: 2 })];
  const { changes } = ann.commit([puts('three', 'one')(ann.document)]);
  bob.merge(changes);
  bob.commit([types('thr', 'x')(bob.document)]);
  ann.merge(bob.changes());
  ann.toggle(changes.map(({ client, seq }) => [client, seq, 1]), true);
  expect(plainText(ann.document.body)).toBe('one\ntwo\nthrxee\nfour');
});
