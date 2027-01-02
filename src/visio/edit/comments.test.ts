import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import * as edit from './index.ts';

const P: Path = ['pages', 0], SHAPE: Path = ['pages', 0, 'shapes', 0], DATE = '2026-03-04T05:06:07Z';
const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change).ops);
const start = createDrawing({ pages: [{ shapes: [{ x: 10, y: 10, width: 70, height: 40 }, { x: 200, y: 10, width: 70, height: 40 }] }, {}] }), shape = start.pages[0]!.shapes[0]!.id;
const first = edit.addComment(start, undefined, SHAPE, { author: 'Ann Lee', text: 'Too <small>?\nReally', date: DATE }), one = done(start, first), both = done(one, edit.answerComment(one, undefined, first.id, { author: 'Bob', text: 'No', date: DATE })), all = done(both, edit.addComment(both, undefined, P, { author: 'Bob', initials: 'BB', text: 'Good page', date: DATE }));

describe('comments', () => {
  test('on a shape and on a page, with answers', () => {
    expect(edit.commentsOn(all, '0').map(({ comment, answers }) => [comment.text, comment.shape, answers.map(({ text }) => text)])).toEqual([['Too <small>?\nReally', shape, ['No']], ['Good page', undefined, []]]);
    expect(edit.commentsOn(all, '0', shape).length).toBe(1);
    expect(edit.commentsOn(all, '1')).toEqual([]);
  });

  test('of two people who write the first one at the same moment, both keep theirs', () => {
    const editors = ['Ann Lee', 'Bob'].map((author, i) => {
      const editor = edit.editDrawing(start, { client: i + 1 });
      editor.apply(edit.addComment(editor.document, undefined, P, { author, text: author, date: DATE }).ops);
      return editor;
    });
    const [ann, bob] = editors, changes = editors.map((editor) => editor.changes());
    ann!.merge(changes[1]!);
    bob!.merge(changes[0]!);
    expect(ann!.document).toEqual(bob!.document);
    expect(edit.commentsOn(ann!.document, '0').map(({ comment }) => comment.text).sort()).toEqual(['Ann Lee', 'Bob']);
  });

  test('an answer to an answer is one to what that answers', () => {
    const answer = all.comments![1]!.id, more = done(all, edit.answerComment(all, undefined, answer, { author: 'Ann Lee', text: 'So be it', date: DATE }));
    expect(edit.commentsOn(more, '0', shape)[0]!.answers.map(({ text }) => text)).toEqual(['No', 'So be it']);
  });

  test('are changed, done, and deleted with their answers', () => {
    const changed = done(all, edit.setComment(all, undefined, first.id, 'Fine', '2026-03-05T00:00:00Z')), finished = done(changed, edit.setDone(changed, undefined, all.comments![1]!.id, true));
    expect(finished.comments![0]).toMatchObject({ text: 'Fine', edited: '2026-03-05T00:00:00Z', done: true });
    expect(done(finished, edit.setDone(finished, undefined, first.id, false)).comments![0]!.done).toBeUndefined();
    expect(done(all, edit.deleteComment(all, undefined, first.id)).comments!.map(({ text }) => text)).toEqual(['Good page']);
  });

  test('go with the shape or page that they are about', () => {
    expect(done(all, edit.deleteShapes(all, edit.selectShapes(SHAPE))).comments!.length).toBe(1);
    expect(done(all, edit.deletePages(all, undefined, [0])).comments).toEqual([]);
    expect([...edit.validate({ ...all, pages: [all.pages[1]!] })]).toHaveLength(3);
    expect(applyAll({ ...all, pages: [all.pages[1]!] }, edit.repair({ ...all, pages: [all.pages[1]!] })).comments).toEqual([]);
  });

  test('are in the file once, and come back as they were', async () => {
    const data = await write(all), parts = [...readZip(data).keys()], back = await read(data);
    expect(parts.filter((name) => /comments/.test(name))).toEqual(['visio/comments.xml']);
    expect(back.comments).toEqual(all.comments!.map((comment) => ({ initials: comment.author === 'Bob' ? 'B' : 'AL', ...comment })));
    expect(back.kept).toBeUndefined();
    expect((await read(await write(back))).comments).toEqual(back.comments);
  });

  test('of Visio, where all about one shape are said to one another', async () => {
    const files = [...readZip(await write(all)).values()].map(({ name, read: data }) => ({ name, data: data() })), text = `<Comments xmlns="http://schemas.microsoft.com/office/visio/2012/main"><AuthorList><AuthorEntry ID="1" Name="Ann" Initials="A" ResolutionID="a@b"/></AuthorList><CommentList>${
      [`ShapeID="${shape}" CommentID="4" Done="1"`, `ShapeID="${shape}" CommentID="7" EditDate="2020-01-01T00:00:00Z"`, 'CommentID="9"', 'CommentID="10"'].map((more, i) => `<CommentEntry AuthorID="1" PageID="0" Date="2019-01-01T00:00:00Z" ${more}>c${i}</CommentEntry>`).join('')}</CommentList></Comments>`;
    const { comments } = await read(writeZip(files.map((file) => (file.name === 'visio/comments.xml' ? { ...file, data: new TextEncoder().encode(text) } : file))));
    expect(comments!.map(({ id, parent, done: isDone, edited }) => [id, parent, isDone, edited])).toEqual([['4', undefined, true, undefined], ['7', '4', undefined, '2020-01-01T00:00:00Z'], ['9', undefined, undefined, undefined], ['10', undefined, undefined, undefined]]);
    const again = new TextDecoder().decode(readZip(await write({ ...start, comments: comments! })).get('visio/comments.xml')!.read());
    expect(again).toContain('ResolutionID="a@b"');
  });
});
