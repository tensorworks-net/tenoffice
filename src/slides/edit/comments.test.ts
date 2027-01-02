import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { addComment, removeComment, replyToComment, resolveComment } from './comments.ts';
import { selectSlides } from './context.ts';
import { editPresentation } from './editor.ts';
import { setTransition, transitionForAll } from './transitions.ts';
import { addSlide } from './slides.ts';

const blank = createPresentation(), date = new Date(0), ann = { name: 'Ann Lee' }, bob = { name: 'Bob', user: 'bob@example.com' };
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const here = selectSlides(0), idAt = ({ slides: [slide] }: Presentation, index: number): string => slide!.comments![index]!.id;

test('comments make threads, with their authors entered once', () => {
  let document = after(blank, addComment(blank, { drawings: [{ path: ['slides', 0, 'shapes', 0] }] }, { author: ann, text: 'Why?', date }));
  document = after(document, addComment(document, here, { author: ann, text: 'Other', date }, { x: 5, y: 6 }));
  const reply = replyToComment(document, here, idAt(document, 0), { author: bob, text: 'Because', date });
  document = after(document, reply);
  const comments = document.slides[0]!.comments!, [first, second, third] = comments;
  expect([reply.selection, reply.id]).toEqual([here, second!.id]);
  expect(first).toMatchObject({ shape: '2', date: '1970-01-01T00:00:00.000Z' });
  expect(second!.parent).toBe(first!.id);
  expect(third).toMatchObject({ x: 5, author: first!.author });
  expect(Object.values(document.commentAuthors!)).toEqual([{ name: 'Ann Lee', initials: 'AL' }, { ...bob, initials: 'B' }]);
  expect(after(document, resolveComment(document, here, idAt(document, 1))).slides[0]!.comments!.map((comment) => comment.resolved)).toEqual([true, undefined, undefined]);
  expect(after(document, removeComment(document, here, idAt(document, 1))).slides[0]!.comments).toEqual([first, third]);
  document = after(document, removeComment(document, here, idAt(document, 0)));
  expect(document.slides[0]!.comments).toEqual([third]);
  expect(after(document, removeComment(document, here, idAt(document, 0))).slides[0]!.comments).toEqual([]);
});

test('of two people who write the first comment on a slide at the same moment, both keep theirs', () => {
  const editors = [ann, bob].map((author, i) => {
    const editor = editPresentation(blank, { client: i + 1 });
    editor.apply(addComment(editor.document, here, { author, text: author.name, date }).ops);
    return editor;
  });
  const [one, other] = editors, changes = editors.map((editor) => editor.changes());
  one!.merge(changes[1]!);
  other!.merge(changes[0]!);
  expect(one!.document).toEqual(other!.document);
  expect(one!.document.slides[0]!.comments!.map(({ text }) => plainText(text)).sort()).toEqual(['Ann Lee', 'Bob']);
});

test('whoever deletes the only comment on a slide leaves what someone else writes there at the same moment', () => {
  const start = after(blank, addComment(blank, here, { author: ann, text: 'Old', date }));
  const editors = [1, 2].map((client) => editPresentation(start, { client })), [one, other] = editors;
  one!.apply(removeComment(start, here, idAt(start, 0)).ops);
  other!.apply(addComment(start, here, { author: bob, text: 'New', date }).ops);
  const changes = editors.map((editor) => editor.changes());
  one!.merge(changes[1]!);
  other!.merge(changes[0]!);
  expect(one!.document).toEqual(other!.document);
  expect(one!.document.slides[0]!.comments!.map(({ text }) => plainText(text))).toEqual(['New']);
});

test('what is selected is what a comment is about', () => {
  const path = ['slides', 0, 'shapes', 0], typed = after(blank, { ops: [{ path: [...path, 'text'], set: richText('some words') }], selection: undefined });
  const about = (selection: Parameters<typeof addComment>[1]) => after(typed, addComment(typed, selection, { author: 'Ann', text: 'x' })).slides[0]!.comments?.[0];
  expect(about({ anchor: { path: [...path, 'text'], offset: 10 }, focus: { path: [...path, 'text'], offset: 5 } })).toMatchObject({ shape: '2', characters: [5, 10] });
  expect(about({ anchor: { path: [...path, 'text'], offset: 5 }, focus: { path: [...path, 'text'], offset: 5 } })).not.toHaveProperty('characters');
  expect(about(here)).not.toHaveProperty('shape');
  expect([about(selectSlides()), about({ drawings: [] })]).toEqual([undefined, undefined]);
});

test('an answer to a comment of the older kind is of that kind', () => {
  const document: Presentation = { ...blank, commentAuthors: { 0: ann }, slides: [{ ...blank.slides[0]!, comments: [{ id: '0.1', author: '0', text: richText('x'), x: 7, y: 8 }] }] };
  const [, mine] = after(document, replyToComment(document, here, idAt(document, 0), { author: ann, text: 'y' })).slides[0]!.comments!;
  expect(mine).toMatchObject({ author: '0', parent: '0.1', x: 7, y: 8, id: expect.stringMatching(/^0\.\d+$/) as string });
  const other = after(document, replyToComment(document, here, idAt(document, 0), { author: bob, text: 'y' }));
  expect(other.slides[0]!.comments![1]!.author).toMatch(/^\d+$/);
  expect(Object.keys(other.commentAuthors!)).toHaveLength(2);
});

test('a thread of the older kind becomes one of the newer when it is settled, for only that can say so', () => {
  const comments = [{ id: '0.1', author: '0', text: richText('x') }, { id: '0.2', author: '0', text: richText('other') }, { id: '0.3', author: '0', text: richText('y'), parent: '0.1' }];
  const document: Presentation = { ...blank, commentAuthors: { 0: ann }, slides: [{ ...blank.slides[0]!, comments }] }, { ops, id } = resolveComment(document, here, '0.3'), settled = applyAll(document, ops);
  const [first, second, third] = settled.slides[0]!.comments!;
  expect([first!.resolved, second, third!.parent, third!.id]).toEqual([true, comments[1], first!.id, id]);
  expect([first!.id, first!.author, third!.id].every((id) => id.startsWith('{'))).toBe(true);
  expect(settled.commentAuthors![first!.author]!.name).toBe('Ann Lee');
});

test('settling an imported thread keeps replies that precede the original comment', () => {
  const comments = [{ id: '0.1', author: '0', text: richText('reply'), parent: '0.2' }, { id: '0.2', author: '0', text: richText('question') }];
  const document = { ...blank, commentAuthors: { 0: ann }, slides: [{ ...blank.slides[0]!, comments }] };
  const settled = after(document, resolveComment(document, here, '0.1'));
  const [reply, original] = settled.slides[0]!.comments!;
  expect(reply!.parent).toBe(original!.id);
});

test('nested imported replies follow their original comment, even in reverse order', () => {
  const items = [{ id: 'c', parent: 'b' }, { id: 'b', parent: 'a' }, { id: 'a' }, { id: 'd' }];
  const comments = items.map((item) => ({ ...item, author: 'ann', text: richText(item.id) }));
  const document = { ...blank, commentAuthors: { ann }, slides: [{ ...blank.slides[0]!, comments }] };
  const reply = after(document, replyToComment(document, here, 'c', { author: ann, text: 'yes', date }));
  expect(reply.slides[0]!.comments![3]!.parent).toBe('a');
  expect(after(document, resolveComment(document, here, 'c')).slides[0]!.comments![2]).toMatchObject({ id: 'a', resolved: true });
  expect(after(document, removeComment(document, here, 'a')).slides[0]!.comments).toEqual([comments[3]]);
  expect(after(document, removeComment(document, here, 'b')).slides[0]!.comments).toEqual(comments.slice(2));
});

test('transitions change in part, and another type begins anew', () => {
  const slide = selectSlides(0), pushed = after(blank, setTransition(blank, slide, { type: 'push', options: { dir: 'l' }, duration: 1 }));
  expect(setTransition(pushed, slide, { duration: 2 }).ops).toEqual([{ path: ['slides', 0, 'transition', 'duration'], set: 2 }]);
  expect(after(pushed, setTransition(pushed, slide, { type: 'fade', after: 3 })).slides[0]!.transition).toEqual({ type: 'fade', duration: 1, after: 3 });
  expect(after(pushed, setTransition(pushed, slide, null)).slides[0]).not.toHaveProperty('transition');
  const two = after(pushed, addSlide(pushed, slide));
  expect(after(two, transitionForAll(two, slide)).slides[1]!.transition).toEqual(pushed.slides[0]!.transition);
});
