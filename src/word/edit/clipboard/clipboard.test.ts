import { expect, test } from 'vitest';
import { select } from '../../../core/text/edit/index.ts';
import { embedded, paragraph, run, type Embed, type Paragraph } from '../../../core/text/text.ts';
import type { ControlStart, List, ListDefinition, Note, Style, WordDocument } from '../../model.ts';
import { resolveParagraph } from '../../resolve/index.ts';
import { validate } from '../check.ts';
import { addComment, commentsIn } from '../comments.ts';
import { bulletLevels, numberLevels, toggleList } from '../lists.ts';
import { at, document, done, shown, table, tableIn } from '../testing.ts';
import { copy, cut, writeFragment } from './copy.ts';
import { readFragment } from './read.ts';
import { drop } from './drop.ts';
import { asFragment, paste, type PasteMode } from './paste.ts';

const png = { type: 'image/png', data: new Uint8Array([1, 2, 3]) };
const heading: Style = { type: 'paragraph', name: 'heading 1', basedOn: 'Normal', character: { bold: true } }, normal: Style = { type: 'paragraph', name: 'Normal', default: true };
const block = ({ body }: WordDocument, index = 0): Paragraph => body.blocks[index] as Paragraph;
const pasted = (into: WordDocument, where: string, fragment: WordDocument, mode?: PasteMode, end?: string): WordDocument => {
  const after = done(into, paste(into, at(into, where, end), fragment, mode)).document;
  expect(validate(after)).toEqual([]);
  return after;
};

test('a copy has what it needs and nothing else', () => {
  const start = document([paragraph('One', { style: 'H' }), paragraph('two')], {
    styles: { H: heading, Normal: normal, Other: { type: 'character', name: 'Other' } }, media: { 'a.png': png },
  });
  const part = copy(start, at(start, '[One\ntw]o'))!;
  expect([shown(part), Object.keys(part.styles), part.media]).toEqual(['One\ntw…', ['H', 'Normal'], {}]);
  expect(copy(start, at(start, 'O|ne'))).toBeUndefined();
});

test('text goes into the text, paragraphs between the paragraphs', () => {
  const start = document([paragraph([run('ab', { bold: true })], { align: 'end' }), paragraph('cd')]);
  expect(block(pasted(start, 'c|d', copy(start, at(start, 'a[b]'))!), 1)).toEqual(paragraph([run('c'), run('b', { bold: true }), run('d')]));
  const two = pasted(start, 'c|d', copy(start, at(start, 'a[b\nc]d'))!);
  expect([shown(two), block(two, 2).props]).toEqual(['ab\ncb\ncd', {}]);
});

test('halves of pairs stay behind, and pairs get ids of their own', () => {
  const link = [embedded({ type: 'bookmarkStart', id: '1', name: 'here' } as Embed), run('ab'), embedded({ type: 'bookmarkEnd', id: '1' } as Embed), embedded({ type: 'controlStart', kind: 'text', id: '7' } as ControlStart), run('cd'), embedded({ type: 'controlEnd' })];
  const start = document([paragraph(link)]);
  expect(shown(copy(start, at(start, 'a[b', 'c]d'))!)).toBe('bc…');
  const other = pasted(document('x'), 'x|', copy(start, select(['body'], 0, 7))!);
  expect(shown(other)).toBe('x <bookmarkStart>ab<bookmarkEnd>cd');
  expect((block(other).content[1]!.embed as { id?: string }).id).not.toBe('1');
  // There cannot be two of one name.
  expect(shown(pasted(start, 'cd|', copy(start, select(['body'], 0, 4))!)).match(/bookmarkStart/g)).toHaveLength(1);
});

test('all that a field shows is the field', () => {
  const start = document([paragraph([run('a'), embedded({ type: 'fieldStart', instruction: 'PAGE' } as Embed), run('12'), embedded({ type: 'fieldEnd' })])]);
  expect(shown(copy(start, at(start, '[12]'))!)).toBe('<fieldStart>12<fieldEnd>…');
  expect(shown(copy(start, at(start, '[1]2'))!)).toBe('1…');
});

test('styles are found by their names, or come along', () => {
  const from = document([paragraph('One', { style: 'H' }), paragraph([run('x', { style: 'C' })], { style: 'Own' })], { styles: { H: heading, Normal: normal, Own: { type: 'paragraph', name: 'Own', basedOn: 'H' }, C: { type: 'character', name: 'Code' } } });
  const into = document('z', { styles: { Titel1: { ...heading, character: { italic: true } }, Standard: { ...normal }, C: { type: 'character', name: 'Else' } } }), all = copy(from, at(from, '[One\nx]'))!;
  const after = pasted(into, '|z', all);
  expect([block(after).props.style, block(after, 1).props.style, block(after, 1).content[0]!.props.style]).toEqual(['Titel1', undefined, 'C1']);
  expect(after.styles['Titel1']).toBe(into.styles['Titel1']);
  const whole = pasted(into, '|z', copy(from, { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 6 } })!);
  expect([block(whole, 1).props.style, whole.styles['Own']!.basedOn]).toEqual(['Own', 'Titel1']);
});

test('or keep their look beside those that are here', () => {
  const from = document([paragraph('One', { style: 'H' }), paragraph('two')], { styles: { H: heading, Normal: normal }, defaults: { character: { size: 9 }, paragraph: {} } });
  const into = document('z', { styles: { H: { ...heading, character: { italic: true } }, Normal: normal }, defaults: { character: { size: 20 }, paragraph: {} } });
  const after = pasted(into, '|z', copy(from, { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 8 } })!, 'keepLook');
  expect([block(after).props.style, block(after, 1).props.style, block(after, 2).props.style]).toEqual(['H1', 'Normal1', undefined]);
  expect(after.styles['H1']).toMatchObject({ name: 'heading 1 (2)', basedOn: 'Normal1', character: { bold: true } });
  expect(after.styles['Normal1']).toMatchObject({ character: { size: 9 } });
  expect(pasted(from, '|One', copy(from, at(from, '[two]'))!, 'keepLook').styles).toBe(from.styles);
});

test('renamed styles reserve later names and keep both ends of a link across ID collisions', () => {
  const into = document('x', { styles: { S: { type: 'paragraph', name: 'Title' } } });
  const from = document([paragraph([run('a', { style: 'S1' })], { style: 'S' }), paragraph('b', { style: 'T' })], { styles: {
    S: { type: 'paragraph', name: 'TITLE', linked: 'S1', character: { bold: true } },
    S1: { type: 'character', name: 'Title Char', linked: 'S' },
    T: { type: 'paragraph', name: 'Title (2)', basedOn: 'S' },
  } });
  const after = pasted(into, '|x', from, 'keepLook');
  expect(after.styles).toMatchObject({
    S: { name: 'Title' }, S1: { name: 'TITLE (3)', linked: 'S11' },
    S11: { name: 'Title Char', linked: 'S1' }, T: { name: 'Title (2)', basedOn: 'S1' },
  });
  expect(block(after).props.style).toBe('S1');
  expect(block(after).content[0]!.props.style).toBe('S11');
});

test('colors of another theme become what they are', () => {
  const from = document([paragraph([run('a', { color: { theme: 'accent1' }, font: { latin: '+mj-lt' } })])]), { theme } = from;
  const into = { ...document('z'), theme: { ...theme, colors: { ...theme.colors, accent1: { rgb: '00FF00' } } } };
  expect(block(pasted(into, '|z', copy(from, at(from, '[a]'))!, 'keepLook')).content[0]!.props).toEqual({ color: { rgb: '156082' }, font: { latin: 'Aptos Display' } });
  expect(block(pasted(into, '|z', copy(from, at(from, '[a]'))!)).content[0]!.props.color).toEqual({ theme: 'accent1' });
});

test('merged, only emphasis, links and lists stay', () => {
  const from = document([paragraph([run('a', { bold: true, size: 30 }), run('b', { size: 30 })], { align: 'center' })]), into = document([paragraph([run('xy', { size: 8 })], { align: 'end' })]);
  expect(block(pasted(into, 'x|y', copy(from, at(from, '[ab]'))!, 'merge'))).toEqual(paragraph([run('x', { size: 8 }), run('a', { size: 8, bold: true }), run('by', { size: 8 })], { align: 'end' }));
  expect(block(pasted(into, 'x|y', copy(from, at(from, '[ab]'))!, 'text'))).toEqual(paragraph([run('xaby', { size: 8 })], { align: 'end' }));
});

test('lists: the same one goes on, that of another document comes along', () => {
  const one = document('a\nb'), numbered = done(one, toggleList(one, at(one, '[a\nb]'), 'number')).document, whole = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 2 } };
  const again = pasted(numbered, '|b', copy(numbered, whole)!);
  expect(again.lists).toBe(numbered.lists);
  const other = pasted(document('z'), '|z', copy(numbered, whole)!), id = Object.keys(other.lists)[0]!;
  expect([block(other).props.list, other.listDefinitions[other.lists[id]!.definition]!.levels]).toEqual([{ id, level: 0 }, numberLevels()]);
  // Bullets are not counted: any list with the same ones will do.
  const lists = { definition: { x: { levels: bulletLevels() } satisfies ListDefinition }, list: (id: string) => ({ [id]: { definition: 'x' } satisfies List }) };
  const bullets = (id: string) => document([paragraph('q', { list: { id, level: 0 } }), paragraph('r')], { lists: lists.list(id), listDefinitions: lists.definition });
  expect(block(pasted(bullets('1'), '|r', copy(bullets('2'), whole)!), 1).props.list).toEqual({ id: '1', level: 0 });
});

test('items pasted into a list of the same kind become some of it, one of another kind stays its own', () => {
  const numbered = (text: string, levels = numberLevels()) => { const start = document(text); return done(start, toggleList(start, at(start, `[${text}]`), 'number', levels)).document; };
  const into = numbered('a\nb', numberLevels(['upperRoman'])), from = numbered('x\ny'), items = copy(from, at(from, '[x\ny]'))!, { body: { blocks }, lists } = pasted(into, 'b|', items), one = block({ ...into }).props.list;
  expect([blocks.map((_, i) => block({ ...into, body: { blocks } }, i).props.list), Object.keys(lists)]).toEqual([blocks.map(() => one), Object.keys(into.lists)]);
  expect(Object.keys(pasted(into, 'b|', items, 'keepLook').lists)).toHaveLength(2);
  const start = document('q'), bullets = done(start, toggleList(start, at(start, '[q]'), 'bullet')).document;
  expect(Object.keys(pasted(bullets, 'q|', items).lists)).toHaveLength(2);
});

test('pictures and comments', () => {
  const picture = embedded({ type: 'drawing', drawing: { type: 'picture', id: '1', image: { type: 'image', media: 'a.png' } } } as Embed);
  const from = document([paragraph([run('a'), picture, run('b')])], { media: { 'a.png': png } }), noted = done(from, addComment(from, at(from, '[a]'), { author: 'A', text: 'why' })).document;
  const same = pasted(noted, 'b|', copy(noted, select(['body'], 0, 5))!);
  expect([Object.keys(same.media), commentsIn(same)]).toMatchObject([['a.png'], [{ comment: { author: 'A' } }, { comment: { author: 'A' } }]]);
  const other = pasted(document('z', { media: { 'a.png': { ...png, data: new Uint8Array([9]) } } }), '|z', copy(from, at(from, '[a', 'b]'))!), [, added] = Object.keys(other.media);
  expect(JSON.stringify(other.body)).toContain(added);
  expect(JSON.stringify(other.body)).not.toContain('"a.png"');
});

test('cells over cells, with more rows and columns if there are not enough', () => {
  const start = document([table([['a', 'b'], ['c', 'd']])]), cells = copy(start, at(start, '[a', 'd]'))!;
  expect(shown(cells)).toBe('[a|b / c|d]');
  expect(shown(pasted(start, 'd|', cells))).toBe('[a|b| / c|a|b / |c|d]\n');
  const one = copy(start, at(start, '[a', 'c]'))!;
  expect(shown(pasted(start, '[b', one, undefined, 'd]'))).toBe('[a|a / c|c]\n');
  expect(tableIn(pasted(document('x'), '|x', one)).columns).toHaveLength(1);
  expect(shown(pasted(document('x\ty'), 'x|', cells, 'text'))).toBe('xa\tb\nc\td\n\ty');
});

test('no notes in notes, no ends of sections in cells', () => {
  const note: Note = { type: 'footnote', content: { blocks: [paragraph('n')] } }, from = document([paragraph([run('a'), embedded(note)], { section: document('').section }), paragraph('b')]);
  const all = copy(from, { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 3 } })!, into = document([table([['x']]), paragraph('y')]);
  expect(shown(pasted(from, 'n|', all))).toBe('a<footnote>\nb');
  expect((tableIn(pasted(into, '|x', all)).rows[0]!.cells[0]!.content.blocks[0] as Paragraph).props.section).toBeUndefined();
  expect(block(pasted(into, '|y', all), 1).props.section).toBeDefined();
});

test('through the clipboard as text', () => {
  const start = document([paragraph([run('a', { bold: true })])], { media: { 'a.png': png } }), fragment = { ...copy(start, at(start, '[a]'))!, media: { 'a.png': png } };
  expect(readFragment(writeFragment(fragment))).toEqual(fragment);
  for (const wrong of ['', '[]', 'null', '{"tenoffice":1,"kind":"word"}', '{"tenoffice":1,"kind":"word","body":{"blocks":[null]}}', '{"tenoffice":2}']) expect(readFragment(wrong)).toBeUndefined();
});

test('a page that says it has copied something of ours, and has not', () => {
  const block = (props: unknown): unknown => ({ type: 'paragraph', props, content: [{ type: 'run', text: 'a', props: {} }] });
  const own = (props: unknown, more = {}): WordDocument | undefined => readFragment(JSON.stringify({ tenoffice: 1, kind: 'word', body: { blocks: [block(props)] }, ...more }));
  expect(own({ align: 'center' })).toBeDefined();
  for (const wrong of [{ align: 5 }, { spaceBefore: 'much' }, { shading: { fill: 'red' } }]) expect(own(wrong)).toBeUndefined();
  expect(own({}, { styles: { a: 'b' } })).toBeUndefined();
  expect(own({}, { media: { a: { type: 5, data: '' } } })).toBeUndefined();
});

test('one paragraph that has been read from elsewhere joins the one here', () => {
  expect(shown(pasted(document('xy'), 'x|y', asFragment(document('ab'))))).toBe('xaby');
  expect(shown(pasted(document('xy'), 'x|y', asFragment(document('ab\ncd'))))).toBe('xab\ncd\ny');
});

test('what is dragged goes where it is let go, or a copy of it, and is selected there', () => {
  const start = document([paragraph([run('one '), run('two', { bold: true }), run(' three')]), paragraph('x')]), selection = at(start, '[two]'), place = at(start, 'x|').focus;
  const moved = done(start, drop(start, selection, place));
  expect([moved.text, moved.selection]).toEqual(['one three\nx two', select(['body'], 12, 15)]);
  expect(block(moved.document, 1).content[1]!.props.bold).toBe(true);
  expect(done(start, drop(start, selection, at(start, '|one').focus, true)).text).toBe('two one two three\nx');
  expect(done(start, drop(start, at(start, 't[w]o'), place)).text).toBe('one to three\nxw');
  expect(drop(start, selection, at(start, 't|wo').focus).ops).toEqual([]);
});

test('words that are cut take the space with them that would be left over, and get one where they go', () => {
  const start = document([paragraph('one two, three'), paragraph('four')]), { fragment, edit } = cut(start, at(start, '[two]')), rest = done(start, edit);
  expect(rest.text).toBe('one, three\nfour');
  const through = readFragment(writeFragment(fragment!))!;
  expect(done(rest.document, paste(rest.document, at(rest.document, 'four|'), through))).toMatchObject({ text: 'one, three\nfour two', selection: select(['body'], 19) });
  expect(done(start, paste(start, at(start, '[four]'), copy(start, at(start, '[one ]two'))!)).text).toBe('one two, three\none');
});

test('text is dragged into a cell, and out of one', () => {
  const start = document([paragraph('ab'), table([['c', 'd']])]), into = done(start, drop(start, at(start, 'a[b]'), at(start, 'd|').focus));
  expect(into.text).toBe('a\n[c|db]\n');
  expect(done(into.document, drop(into.document, at(into.document, 'd[b]'), at(into.document, 'a|').focus)).text).toBe('ab\n[c|d]\n');
});

test('keeping the look, what goes without saying there is said where the defaults here say something else', () => {
  const here = document('ab', { styles: { Normal: { type: 'paragraph', name: 'Normal', default: true } }, defaults: { character: {}, paragraph: { spaceAfter: 8 } } }), from = document([paragraph('x'), paragraph('y')], { styles: here.styles, defaults: { character: {}, paragraph: {} } });
  const after = pasted(here, 'a|b', from, 'keepLook'), { props } = after.body.blocks[1] as Paragraph;
  expect(resolveParagraph(after, props).props.spaceAfter).toBe(0);
});

test('a paragraph without an end of its own makes an empty one like itself', () => {
  const heading = asFragment(document([paragraph('Title', { align: 'center' })])), two = asFragment(document([paragraph('a'), paragraph('b', { align: 'center' })]), false);
  expect(pasted(document(''), '|', heading).body.blocks).toEqual([paragraph('Title', { align: 'center' })]);
  expect(pasted(document('xy'), 'x|y', heading).body.blocks).toEqual([paragraph('xTitley')]);
  expect(pasted(document(''), '|', two).body.blocks).toEqual([paragraph('a'), paragraph('b', { align: 'center' })]);
  expect(shown(pasted(document('xy'), 'x|y', two))).toBe('xa\nby');
});

test('the end of a section and a comment that go into a header leave nothing of theirs behind', () => {
  const { section } = document(''), start = document([paragraph('one', { section: { ...section, headers: { default: 'h' } } }), paragraph('two')], { headers: { h: { blocks: [paragraph('header')] } } });
  const noted = done(start, addComment(start, at(start, '[one]'), { author: 'Ann', text: 'why' })).document;
  const pasted = done(noted, paste(noted, select(['headers', 'h'], 0), copy(noted, select(['body'], 0, 7))!)).document;
  expect([Object.keys(pasted.headers), Object.keys(pasted.comments).length]).toEqual([['h'], 1]);
  expect(validate(pasted)).toEqual([]);
});

test('half a pair that is copied stays behind also if its other half is in a header', () => {
  const start = embedded({ type: 'bookmarkStart', id: '1', name: 'here' } as Embed), end = embedded({ type: 'bookmarkEnd', id: '1' } as Embed);
  const source = document([paragraph([run('one '), end, run('two')])], { headers: { h: { blocks: [paragraph([start, run('above')])] } } });
  const copied = copy(source, select(['body'], 0, 8))!;
  expect([shown(copied), copied.headers]).toEqual(['one two…', {}]);
});

test('words take the place of the prompt in a control, with the spaces they need there', () => {
  const words = document([paragraph('one two three')]), { fragment } = cut(words, at(words, 'one [two] three')), control: ControlStart = { type: 'controlStart', kind: 'richText', placeholder: true };
  const start = document([paragraph([run('a'), embedded(control), run('Click here'), embedded({ type: 'controlEnd' })])]);
  expect(done(start, paste(start, at(start, 'here|'), fragment!)).text).toBe('a<controlStart> two<controlEnd>');
});
