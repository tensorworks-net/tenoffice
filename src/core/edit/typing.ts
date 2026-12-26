// Changes that are only one more letter behind the one before, as nearly all are. They are kept, sent and taken in as a
// stretch: a change with the letters that follow it. Nobody can tell from what comes of them how they were cut.
import { equal } from '../equal.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import { opLength, type Change, type ChangeOp, type Heard, type Version } from './change.ts';
import type { Id } from './sequence.ts';

export type WriteOp = Extract<ChangeOp, { write: unknown }>;
export interface Letters {
  readonly insert: string;
  readonly props?: CharacterProps;
  readonly paragraph?: ParagraphProps;
}

export const NOTHING_NEW: Version = Object.freeze({});

// Letters of two halves begin a stretch of their own, so within one there is a change for each place in the string. And a
// line break is no letter but the end of a paragraph.
const LETTERS = /^[^\n\p{Surrogate}]+$/u;
export const areLetters = (text: string): boolean => LETTERS.test(text);

export const countOf = ({ typed = '' }: Change): number => 1 + typed.length;
export const lastSeqOf = (change: Change): number => change.seq + countOf(change) - 1;

// What the operations of a change bring in.
export const lengthOf = (ops: readonly ChangeOp[]): number => ops.reduce((sum, op) => sum + opLength(op), 0);

// The operation of a change that letters can follow.
export function writingOf(ops: readonly ChangeOp[]): (WriteOp & { readonly write: readonly [Letters] }) | undefined {
  const [op] = ops;
  if (ops.length !== 1 || !op || !('write' in op) || op.write.length !== 1) return undefined;
  const { insert } = op.write[0]!;
  return typeof insert === 'string' && !insert.includes('\n') ? op as WriteOp & { readonly write: readonly [Letters] } : undefined;
}

// What it is to type these letters behind the last one of such an operation.
export const typing = (op: WriteOp & { readonly write: readonly [Letters] }, last: Id, letters: string): ChangeOp =>
  ({ ...op, after: last, write: [{ ...op.write[0], insert: letters }] });

// The letter that a change adds to the ones before, the last of which is `last`, if that is all it does.
export function nextLetter(before: readonly ChangeOp[], last: Id, ops: readonly ChangeOp[]): string | undefined {
  const op = writingOf(before), next = writingOf(ops);
  if (!op || !next) return undefined;
  const { insert } = next.write[0];
  return insert.length === 1 && areLetters(insert) && equal(next, typing(op, last, insert)) ? insert : undefined;
}

export const versionOf = (news: readonly Heard[]): Version =>
  (news.length ? Object.fromEntries(news.map(([, client, count]) => [client, count])) : NOTHING_NEW);

// Some of the changes in a stretch: from one of them, counted from 0, up to another. `start` is the counter of the first
// letter of all.
export function partOf(change: Change, start: number, from: number, to = countOf(change)): Change {
  const { client, seq, after, ops, typed = '', heard = [] } = change;
  const letters = typed.slice(from, to - 1), later = heard.filter(([at]) => at >= from && at < to - 1);
  const rest = {
    ...(letters && { typed: letters }), ...(later.length && { heard: from ? later.map(([at, ...news]): Heard => [at - from, ...news]) : later }),
  };
  if (!from) return { client, seq, after, ops, ...rest };
  const op = writingOf(ops)!, first = start + opLength(op) + from - 1, news = heard.filter(([at]) => at === from - 1);
  return {
    client, seq: seq + from, after: versionOf(news),
    ops: [typing(op, [client, first - 1], typed[from - 1]!)], ...rest,
  };
}
