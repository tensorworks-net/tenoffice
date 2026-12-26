import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { caret } from '../../core/text/edit/index.ts';
import { deleteSelection } from './text.ts';
import { addComment, commentsAt, commentsIn, nextComment, removeAllComments, removeComment, replyToComment, resolveComment } from './comments.ts';
import { at, document, done, shown, table } from './testing.ts';

const said = (text: string, day = 1) => ({ author: 'Ann van Bee', text, date: new Date(Date.UTC(2024, 0, day, 10)) });
const start = document('one two\nthree'), first = addComment(start, at(start, 'one [two]'), said('Why?')), one = applyAll(start, first.ops), here = caret(['body'], 0);

test('about the selection', () => {
  expect(shown(one)).toBe('one <commentStart>two<commentEnd>\nthree');
  expect(commentsIn(one)).toMatchObject([{ id: first.id, from: 5, to: 8, comment: { author: 'Ann van Bee', initials: 'AVB', utc: '2024-01-01T10:00:00Z' }, answers: [] }]);
  expect(shown(one.comments[first.id]!.content)).toBe('Why?');
});

test('at a caret, about the word', () => {
  expect(shown(applyAll(start, addComment(start, at(start, 'th|ree'), said('x')).ops))).toBe('one two\n<commentStart>three<commentEnd>');
});

test('an answer to an answer is one in the same thread', () => {
  const answer = replyToComment(one, here, first.id, said('So', 2)), two = applyAll(one, answer.ops);
  const again = applyAll(two, replyToComment(two, here, answer.id, said('I see', 3)).ops);
  expect(commentsIn(again).map(({ answers }) => answers.map(({ comment }) => [shown(comment.content), comment.parent]))).toEqual([[['So', first.id], ['I see', first.id]]]);
  expect(applyAll(again, resolveComment(again, here, answer.id).ops).comments[first.id]!.resolved).toBe(true);
  const gone = applyAll(again, removeComment(again, here, answer.id).ops);
  expect(commentsIn(gone)[0]!.answers).toHaveLength(1);
  const none = applyAll(again, removeComment(again, here, first.id).ops);
  expect([none.comments, shown(none), applyAll(again, removeAllComments(again, here).ops)]).toEqual([{}, 'one two\nthree', none]);
});

test('the caret stays where it is, or goes to where the comment was that it was in', () => {
  const three = at(one, 'thr|ee'), answered = done(one, replyToComment(one, three, first.id, said('So')));
  expect(answered.selection).toEqual(at(answered.document, 'thr|ee'));
  const { document, selection } = done(answered.document, removeComment(answered.document, answered.selection, first.id));
  expect(selection).toEqual(at(document, 'thr|ee'));
  expect(removeComment(one, caret(['comments', first.id, 'content'], 1), first.id).selection).toEqual(at(start, 'one |two'));
  for (const command of [() => replyToComment(one, three, 'no', said('So')), () => resolveComment(one, three, 'no'), () => removeComment(one, three, 'no')]) expect(command).toThrow("There is no comment 'no'");
});

test('what is said of deleted text is not listed', () => {
  expect(commentsIn(done(one, deleteSelection(one, at(one, '[one', 'two\ufffc]'))).document)).toEqual([]);
});

test('about cells', () => {
  const cells = document([table([['a', 'b']])]), { ops, id } = addComment(cells, at(cells, '[a', 'b]'), said('x')), after = applyAll(cells, ops);
  expect(shown(after)).toBe('[<commentStart>a|b<commentEnd>]\n');
  expect(commentsIn(after).map((comment) => comment.id)).toEqual([id]);
});

test('from one to the next', () => {
  const second = addComment(one, at(one, '[three]'), said('y')), two = applyAll(one, second.ops);
  const go = (notation: string, direction: -1 | 1): number | undefined => nextComment(two, at(two, notation), direction)?.anchor.offset;
  expect([go('o|ne', 1), go('t|wo', 1), go('thr|ee', 1), go('thr|ee', -1), go('o|ne', -1)]).toEqual([5, 11, undefined, 5, undefined]);
  expect(commentsAt(two, at(two, 't|wo')).map(({ id }) => id)).toEqual([first.id]);
});
