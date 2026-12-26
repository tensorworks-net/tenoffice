import { expect, test } from 'vitest';
import { applyAll } from '../../../core/document/op.ts';
import { select, type TextSelection } from '../../../core/text/edit/index.ts';
import { embedded, paragraph, run, type Block, type Embed, type Inline, type Paragraph } from '../../../core/text/text.ts';
import type { Table, WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { acceptRevisions, rejectRevisions } from '../revisions.ts';
import { document, shown, table } from '../testing.ts';
import { compareDocuments, type CompareOptions } from './index.ts';
import { headersOf } from './sections.ts';

const HOME: TextSelection = select(['body'], 0), who = { author: 'Ann' };

// What goes in braces, what comes in parentheses; ends of paragraphs that do either are ¶, those that stay lines; a ~ before what only looks different.
function told(blocks: readonly Block[]): string {
  const said = (text: string, { deleted, inserted, formatChange }: { deleted?: unknown; inserted?: unknown; formatChange?: unknown } = {}): string => {
    const one = (formatChange ? '~' : '') + text;
    return deleted && inserted ? `{(${one})}` : deleted ? `{${one}}` : inserted ? `(${one})` : one;
  };
  return blocks.map((block) => {
    if (block.type === 'table') return `[${(block as Table).rows.map(({ props, cells }) => said(cells.map(({ props, content }) => said(told(content.blocks).replace(/\n$/, ''), props)).join('|'), props)).join(' / ')}]`;
    if (block.type !== 'paragraph') return `<${block.type}>`;
    const { content, mark, props } = block as Paragraph, isMarked = mark?.deleted || mark?.inserted;
    return content.map(({ text, embed, props }) => said(text ?? `<${embed!.type}>`, props)).join('') + (props.formatChange ? '~' : '') + (isMarked ? said('¶', mark) : '\n');
  }).join('');
}

const plain = (value: WordDocument): unknown => value.body.blocks;
function compared(first: string | readonly Block[] | WordDocument, second: string | readonly Block[] | WordDocument, options?: CompareOptions): string {
  const [a, b] = [first, second].map((one) => (typeof one === 'string' || Array.isArray(one) ? document(one as string) : one as WordDocument)), { document: both } = compareDocuments(a!, b!, who, options);
  expect(validate(both)).toEqual([]);
  expect(plain(applyAll(both, acceptRevisions(both, HOME).ops))).toEqual(plain(b!));
  expect(plain(applyAll(both, rejectRevisions(both, HOME).ops))).toEqual(plain(a!));
  return told(both.body.blocks);
}

test('words', () => {
  expect(compared('one two three', 'one 2 three')).toBe('one {two}(2) three\n');
  expect(compared('the quick brown fox', 'the slow red fox')).toBe('the {quick brown}(slow red) fox\n');
  expect(compared('same', 'same')).toBe('same\n');
  expect(compared('', 'new')).toBe('(new)\n');
  expect(compared('東京都に住む', '京都に住む')).toBe('{東}京都に住む\n');
  expect(compared('colour', 'color', { by: 'letter' })).toBe('colo{u}r\n');
});

test('paragraphs', () => {
  expect(compared('first one\nlast one', 'first one\nnew in between\nlast one')).toBe('first one\n(new in between)(¶)last one\n');
  expect(compared('first one\nto go\nlast one', 'first one\nlast one')).toBe('first one\n{to go}{¶}last one\n');
  expect(compared('first one', 'first one\nsecond one')).toBe('first one\n(second one)(¶)');
  expect(compared('first one\nsecond one', 'first one')).toBe('first one\n{second one}{¶}');
  expect(compared('about cats\nabout dogs', 'about cats about dogs')).toBe('about cats{¶}( )about dogs\n');
  expect(compared('about cats about dogs', 'about cats\nabout dogs')).toBe('about cats{ }(¶)about dogs\n');
});

test('two paragraphs that are joined look like the second version says', () => {
  const a = [paragraph('one', { align: 'center' }, { bold: true }), paragraph('two', { align: 'end' })];
  for (const align of ['center', 'end', 'justify'] as const) compared(a, [paragraph('onetwo', { align })]);
  compared(a, [paragraph('two', { align: 'justify' })]);
  compared(a, [paragraph('xtwo', { align: 'justify' }, { italic: true })]);
});

test('what only looks different', () => {
  const a = [paragraph([run('one '), run('two', { bold: true })])], b = [paragraph([run('on'), run('e two', { italic: true })], { align: 'end' })];
  expect(compared(a, b)).toBe('on~e ~two~\n');
  const { document: both } = compareDocuments(document(a), document(b), who, { formatting: false });
  expect(told(both.body.blocks)).toBe('one two\n');
});

test('rows, cells and columns of tables', () => {
  const start = [['name', 'price'], ['apple', '1.00'], ['pear', '2.00'], ['plum', '3.00']];
  expect(compared([table(start)], [table([['name', 'price'], ['apple', '1.50'], ['plum', '3.00'], ['fig', '4.00']])])).toBe('[name|price / apple|{1.00}(1.50) / {pear|2.00} / plum|3.00 / (fig|4.00)]\n');
  expect(compared([table(start)], [table(start.map(([name, price], i) => [name!, `kind ${i}`, price!]))])).toBe('[name|((kind 0))|price / apple|((kind 1))|1.00 / pear|((kind 2))|2.00 / plum|((kind 3))|3.00]\n'.replaceAll('((', '(').replaceAll('))', ')'));
  expect(compared([table(start)], [table(start.map(([name]) => [name!]))])).toBe('[name|{price} / apple|{1.00} / pear|{2.00} / plum|{3.00}]\n');
});

test('a table that is another one now, and one instead of text', () => {
  expect(compared([table([['a', 'b']])], [table([['x', 'y', 'z']])])).toBe('[{a|b}]{(¶)}[(x|y|z)]\n');
  expect(compared('before\ntext\nafter', [paragraph('before'), table([['cell']]), paragraph('after')])).toBe('before\n[(cell)]{text}{¶}after\n');
  expect(compared([paragraph('before'), table([['cell']]), paragraph('after')], 'before\ntext\nafter')).toBe('before\n[{cell}](text)(¶)after\n');
});

test('fields go and come as a whole', () => {
  const inline = (type: string, more: object = {}): Inline => embedded({ type, ...more } as Embed), field = (instruction: string, ...result: Inline[]): Inline[] => [inline('fieldStart', { instruction }), ...result, inline('fieldEnd')];
  expect(compared([paragraph([run('page '), ...field('PAGE', run('1')), run(' of')])], [paragraph([run('page '), ...field('PAGE', run('2')), run(' of')])])).toBe('page <fieldStart>{1}(2)<fieldEnd> of\n');
  expect(compared([paragraph([run('some '), ...field('TITLE', run('title')), run(' here')])], [paragraph([run('some title here')])])).toBe('some {<fieldStart>}{title}{<fieldEnd>}(title) here\n');
});

test('notes are compared within', () => {
  const note = (text: string): Paragraph => paragraph([run('see'), embedded({ type: 'footnote', content: { blocks: [paragraph(text)] } } as unknown as Embed), run(' this')]);
  const { document: both } = compareDocuments(document([note('a note')]), document([note('the note')]), who), { content } = (both.body.blocks[0] as Paragraph).content[1]!.embed as Embed & { content: WordDocument['body'] };
  expect(told(content.blocks)).toBe('{a}(the) note\n');
  compared([note('a note')], [note('the note')]);
});

test('sections, headers and lists that have other ids', () => {
  const { section } = document(''), header = (text: string) => ({ blocks: [paragraph(text)] });
  const a = document([paragraph('one', { section }), paragraph('two')], { section: { ...section, headers: { default: 'h1' } }, headers: { h1: header('old top') } });
  const b = document([paragraph('one', { section: { ...section, landscape: true } }), paragraph('two')], { section: { ...section, headers: { default: 'x9' } }, headers: { x9: header('new top') } });
  const { document: both } = compareDocuments(a, b, who);
  expect([told(both.headers['h1']!.blocks), both.section.headers]).toEqual(['{old}(new) top\n', { default: 'h1' }]);
  expect((both.body.blocks[0] as Paragraph).props.section).toMatchObject({ landscape: true, formatChange: { before: section } });
  compared(a, { ...b, section: { ...section, headers: { default: 'h1' } }, headers: { h1: header('new top') } });

  const definition = { levels: [{ format: 'decimal', text: '%1.' }] }, item = (id: string) => [paragraph('item', { list: { id, level: 0 } })];
  const same = compareDocuments(document(item('1'), { lists: { 1: { definition: 'd' } }, listDefinitions: { d: definition } }), document(item('7'), { lists: { 7: { definition: 'e' } }, listDefinitions: { e: definition } }), who);
  expect(told(same.document.body.blocks)).toBe('item\n');
});

test('a section keeps its header when the one before, that had it as well, comes or goes', () => {
  const { section } = document(''), h1 = { blocks: [paragraph('top')] }, own = { ...section, headers: { default: 'h1' } };
  const one = document([paragraph('one', { section: own }), paragraph('two')], { headers: { h1 } }), more = document([paragraph('new', { section: own }), paragraph('one', { section }), paragraph('two')], { headers: { h1 } });
  const shown = (document: WordDocument): unknown => headersOf(document).map(({ shows }) => document.headers[shows.headers.default ?? '']);
  for (const [first, second] of [[one, more], [more, one]] as const) {
    const { document: both } = compareDocuments(first, second, who);
    expect([both, applyAll(both, acceptRevisions(both, HOME).ops), applyAll(both, rejectRevisions(both, HOME).ops)].map(shown)).toEqual([[h1, h1, h1], shown(second), shown(first)]);
  }
});

test('a control that comes around paragraphs of which the last has gone', () => {
  const marker = (type: string): Block => ({ type, block: true, id: '1' } as unknown as Block);
  const a = document('one two\nthree four, five.\n\nsix'), b = document([marker('controlStart'), paragraph('one two, five.x'), marker('controlEnd'), paragraph('xsix')]), { document: both } = compareDocuments(a, b, who);
  expect(validate(both)).toEqual([]);
  expect(plain(applyAll(both, acceptRevisions(both, HOME).ops))).toEqual(plain(b));
  // Controls are not tracked, so they stay. The paragraphs are those of before.
  expect(applyAll(both, rejectRevisions(both, HOME).ops).body.blocks.filter(({ type }) => type === 'paragraph')).toEqual(plain(a));
});

test('a control that comes at the end goes with its paragraph', () => {
  const ending = (...before: Paragraph[]) => (text: string): WordDocument => ({
    ...document(''), body: { blocks: [...before, { type: 'controlStart', block: true, id: '1' } as unknown as Block, paragraph(text), { type: 'controlEnd', block: true } as unknown as Block] },
  });
  expect(compared('one', ending(paragraph('one'))(''))).toBe('one\n<controlStart>(¶)<controlEnd>');
  expect(compared('one', ending(paragraph('one'))('two'))).toBe('one\n<controlStart>(two)(¶)<controlEnd>');
  expect(compared('one\n', ending(paragraph('one'), paragraph(''))(''))).toBe('one\n\n<controlStart>(¶)<controlEnd>');
});

test('a section that comes to an end behind the end of a bookmark, and before a control', () => {
  const { section } = document(''), control = [{ type: 'controlStart', block: true, id: '1' } as unknown as Block, paragraph('two'), { type: 'controlEnd', block: true } as unknown as Block, paragraph('')];
  const line = [embedded({ type: 'bookmarkStart', id: '1', name: 'a' } as Embed), run('one'), embedded({ type: 'bookmarkEnd', id: '1' } as Embed)];
  compared([paragraph(line), ...control], [paragraph(line, { section: { ...section, start: 'continuous' } }), ...control]);
  // Behind a table that goes, the end would be all that is left of the paragraphs that come.
  compared([paragraph(line), paragraph('three'), table([['four']]), ...control], [paragraph(line, { section }), paragraph('new'), ...control]);
});

test('the code of a field stays a piece of its line', () => {
  const field = (code: string, bold = false): Inline[] => [embedded({ type: 'fieldStart', instruction: code, code: { blocks: [{ ...paragraph([run(code, bold ? { bold } : {})]), open: true }] } } as Embed), run('1'), embedded({ type: 'fieldEnd' } as Embed)];
  const { document: both } = compareDocuments(document([paragraph(field('PAGE'))]), document([paragraph(field('PAGE', true))]), who), { code } = (both.body.blocks[0] as Paragraph).content[0]!.embed as Embed & { code: { blocks: Paragraph[] } };
  expect(code.blocks).toMatchObject([{ open: true, content: [{ text: 'PAGE', props: { bold: true, formatChange: { before: {} } } }] }]);
});

test('a phonetic guide with a paragraph of its own keeps the style of that for whoever rejects', () => {
  const guide = (text: Paragraph): WordDocument => document([paragraph([embedded({ type: 'ruby', base: { blocks: [{ ...paragraph('a'), open: true }] }, text: { blocks: [text] } } as Embed)])]);
  compared(guide(paragraph('b', { align: 'end' })), guide(paragraph('b c')));
  const { document: both } = compareDocuments(guide(paragraph('b', { align: 'end' })), guide({ ...paragraph('c'), open: true }), who);
  const { text } = (applyAll(both, rejectRevisions(both, HOME).ops).body.blocks[0] as Paragraph).content[0]!.embed as Embed & { text: { blocks: Paragraph[] } };
  expect(text.blocks).toEqual([paragraph('b', { align: 'end' })]);
});

test('unknown XML between paragraphs is that of the second', () => {
  const raw = (xml: string): Block => ({ type: 'raw', block: true, xml } as unknown as Block), { document: both } = compareDocuments(document([raw('<w:a/>'), paragraph('one')]), document([paragraph('one'), raw('<w:b/>'), paragraph('two')]), who);
  expect([validate(both), applyAll(both, acceptRevisions(both, HOME).ops).body.blocks.map((block) => (block as unknown as { xml?: string }).xml)]).toEqual([[], [undefined, '<w:b/>', undefined]]);
});

test('bookmarks and comments of both', () => {
  const mark = (type: string, more: object): Inline => embedded({ type, ...more } as Embed), bookmark = (id: string, name: string, text: string): Inline[] => [mark('bookmarkStart', { id, name }), run(text), mark('bookmarkEnd', { id })];
  const { document: both } = compareDocuments(document([paragraph([...bookmark('1', 'a', 'one'), run(' '), ...bookmark('2', 'b', 'two')])]), document([paragraph([run('one '), ...bookmark('1', 'b', 'two')])]), who);
  expect(validate(both)).toEqual([]);
  expect(shown(both)).toBe('<bookmarkStart>one<bookmarkEnd> <bookmarkStart>two<bookmarkEnd>');
});
