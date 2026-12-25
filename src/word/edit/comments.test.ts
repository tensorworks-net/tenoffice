import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { deleteSelection } from './text.ts';
import { addComment, answerComment, by, commentsAt, commentsIn, deleteComments, nextComment, resolveComment } from './comments.ts';
import { at, document, done, shown, table } from './testing.ts';

const who = { author: 'Ann Bee', initials: 'AB', date: '2024-01-01T10:00:00Z' };
const start = document('one two\nthree'), first = addComment(start, at(start, 'one [two]'), who, 'Why?'), one = applyAll(start, first.ops);

test('about the selection', () => {
  expect(shown(one)).toBe('one <commentStart>two<commentEnd>\nthree');
  expect(commentsIn(one)).toMatchObject([{ id: first.id, from: 5, to: 8, comment: who, answers: [] }]);
  expect(shown(one.comments[first.id]!.content)).toBe('Why?');
});

test('at a caret, about the word', () => {
  expect(shown(applyAll(start, addComment(start, at(start, 'th|ree'), who, 'x').ops))).toBe('one two\n<commentStart>three<commentEnd>');
});

test('an answer to an answer is one in the same thread', () => {
  const answer = answerComment(one, first.id, { ...who, date: '2024-01-02T10:00:00Z' }, 'So'), two = applyAll(one, answer.ops);
  const again = applyAll(two, answerComment(two, answer.id, { ...who, date: '2024-01-03T10:00:00Z' }, 'I see').ops);
  expect(commentsIn(again).map(({ answers }) => answers.map(({ comment }) => [shown(comment.content), comment.parent]))).toEqual([[['So', first.id], ['I see', first.id]]]);
  expect(applyAll(again, resolveComment(again, answer.id)).comments[first.id]!.resolved).toBe(true);
  const gone = applyAll(again, deleteComments(again, answer.id));
  expect(commentsIn(gone)[0]!.answers).toHaveLength(1);
  const none = applyAll(again, deleteComments(again, first.id));
  expect([none.comments, shown(none)]).toEqual([{}, 'one two\nthree']);
});

test('what is said of deleted text is not listed', () => {
  expect(commentsIn(done(one, deleteSelection(one, at(one, '[one', 'two\ufffc]'))).document)).toEqual([]);
});

test('about cells', () => {
  const cells = document([table([['a', 'b']])]), { ops, id } = addComment(cells, at(cells, '[a', 'b]'), who, 'x'), after = applyAll(cells, ops);
  expect(shown(after)).toBe('[<commentStart>a|b<commentEnd>]\n');
  expect(commentsIn(after).map((comment) => comment.id)).toEqual([id]);
});

test('from one to the next', () => {
  const second = addComment(one, at(one, '[three]'), who, 'y'), two = applyAll(one, second.ops);
  const go = (notation: string, direction: -1 | 1): number | undefined => nextComment(two, at(two, notation), direction)?.anchor.offset;
  expect([go('o|ne', 1), go('t|wo', 1), go('thr|ee', 1), go('thr|ee', -1), go('o|ne', -1)]).toEqual([5, 11, undefined, 5, undefined]);
  expect(commentsAt(two, at(two, 't|wo')).map(({ id }) => id)).toEqual([first.id]);
});

test('who and when, as Word writes it', () => {
  expect(by('Ann van Bee', new Date('2024-05-06T07:08:09.123Z'))).toMatchObject({ initials: 'AVB', utc: '2024-05-06T07:08:09Z' });
});
