import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { addComment, removeComment, replyToComment, resolveComment, type CommentSelection } from './comments.ts';
import { selectSlides } from './context.ts';
import { setTransition, transitionForAll } from './transitions.ts';
import { addSlide } from './slides.ts';

const blank = createPresentation(), date = new Date(0), ann = { name: 'Ann Lee' }, bob = { name: 'Bob', user: 'bob@example.com' };
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const at = (index: number): CommentSelection => ({ comment: { path: ['slides', 0, 'comments', index] } });

test('comments make threads, with their authors entered once', () => {
  let document = after(blank, addComment(blank, { path: ['slides', 0, 'shapes', 0] }, { author: ann, text: 'Why?', date }));
  document = after(document, addComment(document, { path: ['slides', 0] }, { author: ann, text: 'Other', date }, { x: 5, y: 6 }));
  const reply = replyToComment(document, at(0), { author: bob, text: 'Because', date });
  document = after(document, reply);
  const comments = document.slides[0]!.comments!, [first, second, third] = comments;
  expect(reply.selection).toEqual(at(1));
  expect(first).toMatchObject({ shape: '2', date: '1970-01-01T00:00:00.000Z' });
  expect(second!.parent).toBe(first!.id);
  expect(third).toMatchObject({ x: 5, author: first!.author });
  expect(Object.values(document.commentAuthors!)).toEqual([{ name: 'Ann Lee', initials: 'AL' }, { ...bob, initials: 'B' }]);
  expect(after(document, resolveComment(document, at(1))).slides[0]!.comments!.map((comment) => comment.resolved)).toEqual([true, undefined, undefined]);
  expect(after(document, removeComment(document, at(1))).slides[0]!.comments).toEqual([first, third]);
  document = after(document, removeComment(document, at(0)));
  expect(document.slides[0]!.comments).toEqual([third]);
  expect(after(document, removeComment(document, at(0))).slides[0]).not.toHaveProperty('comments');
});

test('an answer to a comment of the older kind is of that kind', () => {
  const document: Presentation = { ...blank, commentAuthors: { 0: ann }, slides: [{ ...blank.slides[0]!, comments: [{ id: '0.1', author: '0', text: richText('x'), x: 7, y: 8 }] }] };
  const [, mine] = after(document, replyToComment(document, at(0), { author: ann, text: 'y' })).slides[0]!.comments!;
  expect(mine).toMatchObject({ author: '0', parent: '0.1', x: 7, y: 8, id: expect.stringMatching(/^0\.\d+$/) as string });
  const other = after(document, replyToComment(document, at(0), { author: bob, text: 'y' }));
  expect(other.slides[0]!.comments![1]!.author).toMatch(/^\d+$/);
  expect(Object.keys(other.commentAuthors!)).toHaveLength(2);
});

test('a thread of the older kind becomes one of the newer when it is settled, for only that can say so', () => {
  const comments = [{ id: '0.1', author: '0', text: richText('x') }, { id: '0.2', author: '0', text: richText('other') }, { id: '0.3', author: '0', text: richText('y'), parent: '0.1' }];
  const document: Presentation = { ...blank, commentAuthors: { 0: ann }, slides: [{ ...blank.slides[0]!, comments }] }, settled = after(document, resolveComment(document, at(2)));
  const [first, second, third] = settled.slides[0]!.comments!;
  expect([first!.resolved, second, third!.parent]).toEqual([true, comments[1], first!.id]);
  expect([first!.id, first!.author, third!.id].every((id) => id.startsWith('{'))).toBe(true);
  expect(settled.commentAuthors![first!.author]!.name).toBe('Ann Lee');
});

test('transitions change in part, and another type begins anew', () => {
  const slide = selectSlides(0), pushed = after(blank, setTransition(blank, slide, { type: 'push', options: { dir: 'l' }, duration: 1 }));
  expect(setTransition(pushed, slide, { duration: 2 }).ops).toEqual([{ path: ['slides', 0, 'transition', 'duration'], set: 2 }]);
  expect(after(pushed, setTransition(pushed, slide, { type: 'fade', after: 3 })).slides[0]!.transition).toEqual({ type: 'fade', duration: 1, after: 3 });
  expect(after(pushed, setTransition(pushed, slide, null)).slides[0]).not.toHaveProperty('transition');
  const two = after(pushed, addSlide(pushed, slide));
  expect(after(two, transitionForAll(two, slide)).slides[1]!.transition).toEqual(pushed.slides[0]!.transition);
});
