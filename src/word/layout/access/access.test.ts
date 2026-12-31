import { expect, test } from 'vitest';
import { nodesIn, textIn, trailTo, type AccessNode, type AccessRole } from '../../../core/access/index.ts';
import { applyAll } from '../../../core/document/op.ts';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import type { Scene, Tag } from '../../../core/paint/scene.ts';
import { embedded, paragraph, richText, run, type Block, type RichText } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { paintPage } from '../paint.ts';
import { lay, wordDocument, type Parts } from '../testing.ts';
import { pages } from '../index.ts';
import { accessPage } from './index.ts';

const read = (body: string | readonly Block[], parts: Parts = {}, page = 0): AccessNode => accessPage(lay(wordDocument(body, parts)), page)!;
const all = (node: AccessNode, role: AccessRole): AccessNode[] => [...nodesIn(node)].filter((one) => one.role === role);
const only = (node: AccessNode, role: AccessRole): AccessNode => { const found = all(node, role); expect(found).toHaveLength(1); return found[0]!; };
const marker = (type: string, more: object = {}) => embedded({ type, ...more } as never);
const table = (columns: number[], rows: readonly (readonly string[])[], more: Partial<Table> = {}, header = false): Block => ({
  type: 'table', block: true, columns, props: { layout: 'fixed' }, rows: rows.map((cells, i) => ({ props: { ...(header && i === 0 && { header }) }, cells: cells.map((cell) => ({ props: {}, content: richText(cell) })) })), ...more,
}) as unknown as Block;
const picture = (more: object = {}) => embedded({ type: 'drawing', drawing: { type: 'picture', id: '1', image: { type: 'image' }, frame: { x: 0, y: 0, width: 30, height: 20 }, ...more } } as never);

test('headings with their levels, paragraphs with the language that is another than that of the page', () => {
  const page = read([paragraph([run('Title', { language: 'en-US' })], { outlineLevel: 1 }), paragraph([run('Voil\u00e0', { language: 'fr-FR' })]), paragraph('', { outlineLevel: 0 })]);
  expect(only(page, 'heading')).toMatchObject({ level: 2, start: 0 });
  expect(page.language).toBe('en-US');
  expect(all(page, 'paragraph').map(({ language, start }) => [language, start])).toEqual([['fr-FR', 6], [undefined, 12]]);
});

test('a paragraph is one text in as many pieces as it has lines, each in its place', () => {
  const { children = [], box } = only(read('one two three four five six'), 'paragraph'); // twenty letters fit into a line
  expect(children.map(({ text, start, box }) => [text, start, box!.x, box!.y])).toEqual([['one two three four ', 0, 0, 0], ['five six', 19, 0, 10]]);
  expect(box).toMatchObject({ x: 0, y: 0, height: 20 });
});

test('a vertical paragraph is read in its own order, with the first line at the left after turning', () => {
  const drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 60, height: 70 },
    text: richText([paragraph('ab\vcd\vef')]), body: { direction: 'mongolian' } };
  const page = read([paragraph([marker('drawing', { drawing })])]);
  const inside = all(page, 'paragraph').at(-1)!;
  expect(inside.box).toMatchObject({ y: 0, height: 30 });
  expect(inside.children!.filter(({ text }) => text && text !== '\n').map(({ text, start, box }) => [text, start, box!.y]))
    .toEqual([['ab', 0, 20], ['cd', 3, 10], ['ef', 6, 0]]);
});

test('lists are lists in lists, with the bullets that are shown', () => {
  const levels = [{ format: 'bullet', text: '\uf0b7' }, { format: 'decimal', text: '%2.', start: 1 }].map((level) => ({ ...level, paragraph: { indentStart: 10, indentFirst: -10 } }));
  const item = (text: string, level: number) => paragraph(text, { list: { id: '1', level } });
  const page = read([item('a', 0), item('b', 1), item('c', 1), item('d', 0)], { listDefinitions: { 1: { levels } }, lists: { 1: { definition: '1' } } } as unknown as Parts);
  const [outer, inner] = all(page, 'list');
  expect([outer!.children!.length, inner!.children!.length, inner!.ordered]).toEqual([2, 2, true]);
  expect(textIn(outer!.children![0]!)).toBe('• a\n1. b\n2. c');
});

test('a list says that it goes on from the page before', () => {
  const item = (text: string, list: string, more: object = {}) => paragraph(text, { list: { id: list, level: 0 }, ...more }), next = { pageBreakBefore: true };
  const levels = [{ start: 1, format: 'decimal', text: '%1.', align: 'left' }], definition = { definition: '1' };
  const layout = lay(wordDocument([item('a', '1'), item('b', '1', next), item('c', '1'), item('d', '2', next), paragraph('e'), item('f', '2')], { listDefinitions: { 1: { levels } }, lists: { 1: definition, 2: definition } } as unknown as Parts));
  expect([0, 1, 2].map((page) => all(accessPage(layout, page)!, 'list').map(({ continued }) => continued))).toEqual([[undefined], [true], [undefined, undefined]]);
  const after = layout.update(applyAll(layout.document, [{ path: ['body', 'blocks', 0, 'props', 'list'], set: undefined }])).finish();
  expect(all(accessPage(after, 1)!, 'list').map(({ continued }) => continued)).toEqual([undefined]);
});

test('a table has its size, its heads and the paths of its cells', () => {
  const page = read([paragraph('x'), table([40, 40], [['Name', 'Age'], ['Ann', '30']], {}, true)]), found = only(page, 'table');
  expect(found).toMatchObject({ rows: 2, columns: 2, start: 2 });
  expect(all(found, 'columnHeader').map(textIn)).toEqual(['Name', 'Age']);
  expect(trailTo(page, { path: ['body', 2, 'rows', 1, 'cells', 1, 'content'], offset: 1 })!.map(({ role }) => role)).toEqual(['page', 'group', 'table', 'row', 'cell', 'paragraph', 'text']);
});

test('the first row is a head too if the style of the table sets it apart', () => {
  const styles = { T: { type: 'table', name: 'T', conditions: { firstRow: { character: { bold: true } } } }, U: { type: 'table', name: 'U' } } as unknown as WordDocument['styles'];
  const heads = (style: string, firstRow: boolean): number => all(read([table([40], [['a'], ['b']], { props: { style, look: { firstRow } } })], { styles }), 'columnHeader').length;
  expect([heads('T', true), heads('T', false), heads('U', true)]).toEqual([1, 0, 0]);
});

test('merged cells say how many they cover', () => {
  const cell = (text: string, props: object = {}) => ({ props, content: richText(text) });
  const merged = { type: 'table', block: true, columns: [30, 30], props: { layout: 'fixed' }, rows: [{ props: {}, cells: [cell('a', { span: 2 })] }, { props: {}, cells: [cell('b', { merge: 'start' }), cell('c')] }, { props: {}, cells: [cell('', { merge: 'continue' }), cell('d')] }] } as unknown as Block;
  expect(all(read([merged]), 'cell').map(({ rows, columns, column, children }) => [children!.map(textIn).join(), rows, columns, column])).toEqual([['a', undefined, 2, 0], ['b', 2, undefined, 0], ['c', undefined, undefined, 1], ['d', undefined, undefined, 1]]);
});

test('pictures have the name their author gave them, and decoration none at all', () => {
  const page = read([paragraph([run('a'), picture({ description: 'A cat' }), picture({ id: '2' }), picture({ id: '3', decorative: true })])]);
  expect(all(page, 'picture').map(({ name, start, path }) => [name, start, path])).toEqual([['A cat', 1, ['drawing']], ['Picture', 2, ['drawing']]]);
  expect(trailTo(page, { path: ['body', 1, 'drawing'] })!.at(-1)).toMatchObject({ name: 'A cat', box: { width: 30, height: 20 } });
});

test('a text box is a group with its text, and the way into it is known', () => {
  const box = embedded({ type: 'drawing', anchor: { x: { relativeTo: 'page', offset: 50 }, y: { relativeTo: 'page', offset: 60 }, wrap: 'none' },
    drawing: { type: 'shape', id: '1', textBox: true, frame: { x: 0, y: 0, width: 50, height: 20 }, text: richText('inside') } } as never);
  const page = read([paragraph([run('ab'), box]), paragraph('after')]), group = all(page, 'group').find(({ name }) => name === 'Text box')!;
  expect(textIn(group)).toBe('inside');
  expect(group.box).toEqual({ x: 40, y: 50, width: 50, height: 20 }); // from the column, which is 10 points from the edge
  expect(trailTo(page, { path: ['body', 2, 'drawing', 'text'], offset: 3 })!.at(-1)).toMatchObject({ role: 'text', text: 'inside' });
  expect(textIn(page)).toBe('ab\ninside\nafter');
});

test('a multi-column text box is read once in column order, with offsets in the shared text', () => {
  const box = marker('drawing', { drawing: { type: 'shape', id: '1', textBox: true, frame: { x: 0, y: 0, width: 90, height: 10 },
    body: { columns: 2, columnGap: 10, insetLeft: 0, insetRight: 0, insetTop: 0, insetBottom: 0 }, text: richText('one\ntwo') } });
  const page = read([paragraph([box])]), group = all(page, 'group').find(({ name }) => name === 'Text box')!;
  expect(textIn(group)).toBe('one\ntwo');
  expect(trailTo(page, { path: ['body', 0, 'drawing', 'text'], offset: 5 })!.at(-1)).toMatchObject({ role: 'text', text: 'two' });
});

test('a section in a table cell has one accessible cell with a group for each column', () => {
  const content = richText([{ type: 'controlStart', block: true, kind: 'richText', columns: { count: 2, gap: 10 } } as never,
    paragraph('one'), paragraph('two'), { type: 'controlEnd', block: true } as never]);
  const block = { type: 'table', block: true, columns: [90], props: { layout: 'fixed' },
    rows: [{ props: {}, cells: [{ props: {}, content }] }] } as unknown as Block;
  const page = read([block, paragraph('after')]), cell = only(page, 'cell');
  expect(textIn(cell)).toBe('one\ntwo');
  expect(cell.children).toHaveLength(2);
  expect(trailTo(page, { path: ['body', 0, 'rows', 0, 'cells', 0, 'content'], offset: 6 })!.at(-1)).toMatchObject({ text: 'two' });
});

test('links, and only what is in them', () => {
  const link = only(read([paragraph([run('see '), run('this', { link: { url: 'https://example.com' } }), run('.')])]), 'link');
  expect([link.url, textIn(link)]).toEqual(['https://example.com', 'this']);
});

test('what a HYPERLINK field shows is a link as well', () => {
  const field = (instruction: string, text: string) => [marker('fieldStart', { instruction }), run(text), marker('fieldEnd')];
  const links = all(read([paragraph([...field('HYPERLINK "https://example.com"', 'one'), run(' '), ...field('HYPERLINK \\l "there"', 'two'), run(' three')])]), 'link');
  expect(links.map((link) => [textIn(link), link.url, link.anchor])).toEqual([['one', 'https://example.com', undefined], ['two', undefined, 'there']]);
});

test('a footnote is linked with its number', () => {
  const note = { type: 'footnote', content: { blocks: [paragraph([marker('noteMark'), run(' why')])] } };
  const page = read([paragraph([run('so'), embedded(note as never)])]), link = only(page, 'noteLink'), found = only(page, 'note');
  expect(link).toMatchObject({ name: 'Footnote 1', refers: found.id });
  expect([found.name, textIn(found)]).toEqual(['Footnote 1', ' why']);
  expect(textIn(page)).toContain('so1');
});

test('also with one that is in a cell', () => {
  const note = { type: 'footnote', content: richText('why') }, cells = [{ props: {}, content: { blocks: [paragraph([run('so'), embedded(note as never)])] } }];
  const page = read([{ type: 'table', block: true, columns: [100], props: { layout: 'fixed' }, rows: [{ props: {}, cells }] } as unknown as Block, paragraph('')]);
  expect(only(page, 'noteLink').refers).toBe(only(page, 'note').id);
});

test('comments are marked in the text and stand behind it with who made them and their answers', () => {
  const comments = { 1: { author: 'Ann', content: richText('Really?') }, 2: { author: 'Bob', content: richText('Yes.'), parent: '1' } };
  const page = read([paragraph([run('It is '), marker('commentStart', { id: '1' }), run('true'), marker('commentEnd', { id: '1' }), run('.')])], { comments });
  expect(textIn(only(page, 'marked'))).toBe('true');
  const [first, answer] = all(page, 'comment');
  expect([first!.name, first!.id, answer!.name]).toEqual(['Comment by Ann on \u201ctrue\u201d', only(page, 'marked').refers, 'Comment by Bob']);
  expect(textIn(only(page, 'comments'))).toBe('Really?\nYes.');
});

test('a comment on nothing is on the word before it', () => {
  const page = read([paragraph([run('one two '), marker('commentEnd', { id: '1' }), run('three')])], { comments: { 1: { author: '', content: richText('?') } } });
  expect(textIn(only(page, 'marked'))).toBe('two ');
});

test('tracked changes say what has been done and by whom', () => {
  const page = read([paragraph([run('a '), run('new ', { inserted: { author: 'Ann' } }), run('old', { deleted: { author: 'Bob' } })])]);
  expect([only(page, 'inserted').name, textIn(only(page, 'inserted'))]).toEqual(['Inserted by Ann', 'new ']);
  expect([only(page, 'deleted').name, textIn(only(page, 'deleted'))]).toEqual(['Deleted by Bob', 'old']);
});

test('fields of a form have their state, and the name of the text beside them', () => {
  const field = (form: object, ...result: ReturnType<typeof run>[]) => [marker('fieldStart', { instruction: 'FORM', form }), ...result, marker('fieldEnd')];
  const page = read([
    paragraph([run('Your name: '), ...field({ type: 'text' }, run('Eve'))]), paragraph([...field({ type: 'checkbox', checked: true }), run(' I agree')]),
    paragraph([run('Color '), marker('controlStart', { kind: 'dropdown', alias: 'Favorite', lock: 'content' }), run('red'), marker('controlEnd')]),
  ], { section: { width: 300 } });
  expect(only(page, 'field')).toMatchObject({ name: 'Your name' });
  expect(textIn(only(page, 'field'))).toBe('Eve');
  expect(only(page, 'checkbox')).toMatchObject({ name: 'I agree', checked: true });
  expect(only(page, 'choice')).toMatchObject({ name: 'Favorite', locked: true });
});

test('equations are spoken', () => {
  const omml = '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath>';
  expect(only(read([paragraph([marker('math', { omml })])]), 'math').name).toBe('x squared');
});

test('headers and footers are told apart from the text', () => {
  const headers = { h: richText('Top'), f: richText('Bottom') } as Record<string, RichText>, section = { headers: { default: 'h' }, footers: { default: 'f' }, marginTop: 20, marginBottom: 20 };
  const page = read('x', { headers, section });
  expect(page.children!.map(({ role, path }) => [role, path])).toEqual([['header', ['headers', 'h']], ['group', ['body']], ['footer', ['headers', 'f']]]);
});

test('what has not changed is the same object after an edit, so that nobody has to look at it again', () => {
  const layout = lay(wordDocument([paragraph('one'), paragraph('two'), paragraph('three')])), before = all(accessPage(layout, 0)!, 'paragraph');
  const { body } = layout.document, edited = layout.update({ ...layout.document, body: { blocks: [body.blocks[0]!, paragraph('two and more'), body.blocks[2]!] } });
  const after = all(accessPage(edited, 0)!, 'paragraph');
  expect(after.map(({ start }) => start)).toEqual([0, 4, 17]);
  expect(after.map(({ children }, i) => children === before[i]!.children)).toEqual([true, false, true]);
  expect(accessPage(edited, 0)).toBe(accessPage(edited, 0));
});

test('a page that an edit before it has not changed knows where it begins now', () => {
  const layout = lay(wordDocument(Array.from({ length: 30 }, (_, i) => paragraph(`p${i}`)))).finish(), { blocks } = layout.document.body, starts = (node: AccessNode) => all(node, 'paragraph').map(({ start }) => start);
  const before = accessPage(layout, 1)!, edited = layout.update({ ...layout.document, body: { blocks: [paragraph('p0 and more'), ...blocks.slice(1)] } }).finish(), after = accessPage(edited, 1)!;
  expect(starts(after)).toEqual(starts(before).map((start) => start! + 9));
  expect(all(after, 'paragraph').map(({ children }) => children)).toEqual(all(before, 'paragraph').map(({ children }) => children));
});

test('what the tree says of a page has the tag of the group that shows it, which a PDF goes by', () => {
  const note = marker('footnote', { content: richText('note') }), figure = marker('drawing', { drawing: { type: 'shape', id: '1', description: 'A cat', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, frame: { x: 0, y: 0, width: 30, height: 20 } } });
  const layout = lay(wordDocument([paragraph('head', { outlineLevel: 0 }), paragraph([run('a'), note]), table([40], [['x']]), paragraph([figure])]));
  const inScene = (items: Scene): Tag[] => items.flatMap((item) => (item.type === 'group' && item.tag?.role !== 'Artifact' ? [...(item.tag?.id ? [item.tag] : []), ...inScene(item.items)] : []));
  const roles = new Map(inScene(paintPage(layout.context, layout.pages[0]!).scene).map(({ id, role }) => [id, role]));
  const found = [...nodesIn(accessPage(layout, 0)!)].flatMap(({ role, tag }) => (tag ? [`${role} ${roles.get(tag) ?? 'nowhere'}`] : []));
  expect(found).toEqual(['heading H1', 'paragraph P', 'table Table', 'row TR', 'cell TD', 'paragraph P', 'paragraph P', 'picture Figure', 'note Note', 'paragraph P']);
  const told = new Set([...nodesIn(accessPage(layout, 0)!)].map(({ tag }) => tag));
  expect([...roles].filter(([id]) => !told.has(id))).toEqual([]);
});

test('pages say what is on them if they are given what reads them', () => {
  const document = wordDocument('one'), environment = { fonts: fixedFonts() };
  expect([...pages(document, environment)][0]).not.toHaveProperty('access');
  expect(textIn([...pages(document, { ...environment, access: accessPage })][0]!.access!)).toBe('one');
});
