// Text that several people have left without a mark before a table, or at the end of a cell: '…' is where one is missing. What is put
// after it stays apart from it, and nothing takes its last letter for a mark.
import { expect, test } from 'vitest';
import { select } from '../../core/text/edit/index.ts';
import { paragraph, type Block, type RichText } from '../../core/text/text.ts';
import type { ControlStart } from '../model.ts';
import { acceptRevisions } from './revisions.ts';
import { addComment } from './comments.ts';
import { controlsAt, removeControl } from './controls.ts';
import { insertCaption } from './fields.ts';
import { tab } from './keys.ts';
import { addBookmark } from './marks.ts';
import { endsOf } from './move.ts';
import { moveParagraphs } from './outline.ts';
import { sectionsOf, setColumns } from './sections.ts';
import { mergeCells } from './tables/merge.ts';
import { tableToText } from './tables/insert.ts';
import { at, document, done, table } from './testing.ts';
import { overtype } from './text.ts';
import { tracked } from './track.ts';

const open = (text: string): Block => ({ ...paragraph(text), open: true });
const cell = (text: string) => ({ props: {}, content: { blocks: [open(text)] } satisfies RichText });
const start = document([open('ab'), { ...table([['']]), rows: [{ props: {}, cells: [cell('c'), cell('d')] }] } as Block, paragraph('ef')]);

test('cells that are merged, a table that becomes text', () => {
  expect(done(start, mergeCells(start, at(start, '[c', 'd]'))).text).toBe('ab…\n[c¶d~2]\nef');
  expect(done(start, tableToText(start, at(start, '|c'), '\n')).text).toBe('ab\nc\nd\nef');
});

test('a caption, a paragraph moved down, columns', () => {
  expect(done(start, insertCaption(start, at(start, 'ab|'), 'Figure')).text).toBe('ab\nFigure <fieldStart>1<fieldEnd>\n[c…|d…]\nef');
  expect(done(start, moveParagraphs(start, at(start, 'ab|'), 1)).text).toBe('[c…|d…]\nab\nef');
  expect(sectionsOf(done(start, setColumns(start, at(start, '[ab]'), { count: 2, gap: 9 })).document).map(({ from, to }) => [from, to])).toEqual([[0, 3], [3, 7]]);
});

test('all of it is selected and marked, and no more than it is written over', () => {
  expect(done(start, addBookmark(start, at(start, '[d]'), 'b')).text).toBe('ab…\n[c…|<bookmarkStart>d<bookmarkEnd>…]\nef');
  expect(done(start, addComment(start, at(start, '[d]'), { author: 'A' }, 'so')).text).toBe('ab…\n[c…|<commentStart>d<commentEnd>…]\nef');
  expect(tab(start, at(start, '|c')).selection).toEqual(select(at(start, '|d').focus.path, 0, 1));
  expect(done(start, overtype(start, at(start, '|d'), 'x')).text).toBe('ab…\n[c…|x…]\nef');
  expect(endsOf(document([paragraph('a'), open('bc')]), ['body'])[1].offset).toBe(4);
});

test('a control is taken away behind it, tracked or not', () => {
  const held = document([open('ab'), { type: 'controlStart', kind: 'richText', block: true } as ControlStart & Block, paragraph('c'), { type: 'controlEnd', block: true }, paragraph('d')]);
  const edit = { ops: removeControl(held, controlsAt(held, at(held, '|c'))[0]!.path), selection: at(held, '|c') }, recorded = done(held, tracked(held, edit.selection, edit, { author: 'A' }));
  expect(done(held, edit).text).toBe('ab\nc\nd');
  expect(done(recorded.document, acceptRevisions(recorded.document, recorded.selection)).text).toBe('ab\nc\nd');
});
