import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { Editor } from '../../core/edit/editor.ts';
import { NO_LIST } from '../../core/text/properties.ts';
import { embedded, paragraph, run, type Block, type Embed } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { WordDocument } from '../model.ts';
import { repair, validate } from './check.ts';
import { document, shown, table, tableIn } from './testing.ts';

const marker = (type: string, id?: string) => embedded({ type, ...(id !== undefined && { id }) } as Embed);
function mended(start: WordDocument): WordDocument {
  expect(validate(start)).not.toEqual([]);
  const after = applyAll(start, repair(start));
  expect(validate(after)).toEqual([]);
  // Someone else has mended it too.
  expect(applyAll(after, repair(after))).toBe(after);
  return after;
}

test('halves of pairs go, unless the other is somewhere else', () => {
  expect(shown(mended(document([paragraph([marker('fieldStart'), run('a'), marker('bookmarkStart', '1'), run('b')])])))).toBe('ab');
  const apart = document([table([[{ blocks: [paragraph([marker('bookmarkStart', '1'), run('a')])] }, { blocks: [paragraph([run('b'), marker('bookmarkEnd', '1')])] }]])]);
  expect(validate(apart)).toEqual([]);
});

test('comments: an end is enough, but it has to be there', () => {
  const content = [paragraph([run('a'), marker('commentEnd', '1')])];
  expect(validate(document(content, { comments: { 1: { author: 'A', content: { blocks: [paragraph('x')] } } } }))).toEqual([]);
  expect(shown(mended(document(content)))).toBe('a');
  expect(mended(document('a', { comments: { 1: { author: 'A', parent: '2', content: { blocks: [paragraph('x')] } } } })).comments['1']!.parent).toBeUndefined();
});

test('tables without cells, rows without cells, cells that go on from none', () => {
  expect(shown(mended(document([paragraph('a'), { ...table([['b']]), rows: [] } as Block, paragraph('c')])))).toBe('a\nc');
  const odd = mended(document([table([['a', { props: { merge: 'continue' } }], { cells: [], props: {} }, [{ props: { span: 0 } }]])]));
  expect(tableIn(odd).rows.map(({ cells }) => cells.map(({ props }) => props))).toEqual([[{}, {}], [{}]]);
});

test('the code of a field and a phonetic guide need not end with a paragraph', () => {
  const piece = (text: string) => ({ ...paragraph(text), open: true }), code = { blocks: [paragraph('IF 1 = 1'), piece('"yes"')] }, ruby = { type: 'ruby', base: { blocks: [piece('a')] }, text: { blocks: [piece('b')] } };
  expect(validate(createDocument(paragraph([embedded(ruby as Embed)])))).toEqual([]);
  expect(validate(createDocument(paragraph([embedded({ type: 'fieldStart', instruction: 'IF 1 = 1 "yes"', code } as Embed), run('yes'), embedded({ type: 'fieldEnd' })])))).toEqual([]);
});

test('a text without an end', () => {
  expect(mended(createDocument({ blocks: [] })).body.blocks).toEqual([paragraph('')]);
  expect(shown(mended(createDocument({ blocks: [table([['a']])] })))).toBe('[a]\n');
});

test('headers that are gone, and styles that go around in circles', () => {
  const start = document('a', { styles: { A: { type: 'paragraph', name: 'A', basedOn: 'B' }, B: { type: 'paragraph', name: 'B', basedOn: 'A' } } });
  const after = mended({ ...start, section: { ...start.section, headers: { default: 'h1', first: 'h2' } }, headers: { h1: { blocks: [paragraph('x')] } } });
  expect([after.section.headers, after.styles['A']!.basedOn, after.styles['B']!.basedOn]).toEqual([{ default: 'h1' }, undefined, 'A']);
});

test('no list in spite of the style: a change of that can be undone', () => {
  const start = mended(document([paragraph('a', { list: null })])), editor = new Editor<WordDocument, unknown>(start);
  editor.apply({ path: ['body'], delta: [{ retain: 1 }, { retain: 1, paragraph: { list: null } }] });
  editor.undo();
  expect(editor.document).toEqual(start);
  expect(start.body.blocks[0]).toEqual(paragraph('a', { list: NO_LIST }));
});
