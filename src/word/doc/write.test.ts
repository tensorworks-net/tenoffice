// What the writer puts into a file, the reader gets out of it again, and the file keeps to the rules of the format
// (test/strict). Whether other programs read it, test/doc-write.corpus.ts is for.
import { expect, it } from 'vitest';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import { NO_LIST, type CharacterProps, type ParagraphProps } from '../../core/text/properties.ts';
import type { Block, Inline, Paragraph, RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import { docx } from '../docx/index.ts';
import type { BookmarkStart, ListLevel, WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';
import { readPermissions } from './anchored.ts';
import { Characters, WORD_97 } from './characters.ts';
import { MACROS, VBA } from './fib.ts';
import { doc } from './index.ts';
import { open } from './open.ts';
import { LONGEST_PARAGRAPH } from './pages.ts';
import { readParagraph } from './paragraph.ts';
import { read } from './read.ts';
import { readSettings, writeSettings } from './settings.ts';
import { readStyleHeads } from './styles.ts';
import { PIXEL, RED, cell, embed, inlines, media, paragraph, picture, run, table, text, trip, words } from './testing.ts';
import { write } from './write.ts';

it('writes text of any language, with tabs and breaks', () => {
  const lines = ['A\tb\vc', 'Ünïcödé — 日本語 😀', '', 'x'.repeat(3000)];
  expect(words(trip(lines).body)).toEqual(lines);
});
it('keeps text positions across noncharacters in a damaged DOC when converting to DOCX', async () => {
  const line = paragraph([run('A\ufffe\uffff😀'), run('B', { bold: true })]);
  const warnings: string[] = [];
  const document = read(write(createDocument(text(line))), { onWarning: ({ message }) => warnings.push(message) });
  const saved = await docx.read!(await docx.write!(document));
  for (const { body } of [document, saved]) {
    expect(words(body)).toEqual(['A\ufffd\ufffd😀B']);
    expect(body.blocks[0]).toMatchObject({ content: [{ text: 'A\ufffd\ufffd😀' }, { text: 'B', props: { bold: true } }] });
  }
  expect(warnings).toHaveLength(1);
});
it('writes the same document the same way', () => {
  const document = createDocument(text('One', 'Two'));
  expect(write(document)).toEqual(write(document));
});
it('repeats the last paragraph and mark formatting after the headers, where Word reads it', () => {
  const last = { ...paragraph('Last', { pageBreakBefore: true, indentStart: 30 }), mark: { italic: true } };
  const { fib, streams } = open(write(createDocument(text('First', last), { header: 'Head' })), {});
  const chars = new Characters(streams, fib, WORD_97, () => {}), mark = fib.lengths.main - 1, end = chars.text.length - 1;
  expect(end).toBeGreaterThan(mark);
  expect(chars.paragraph(end)).toEqual(chars.paragraph(mark));
  const look = (at: number) => chars.runs(at, at + 1).next().value?.prls;
  expect(look(end)).toEqual(look(mark));
});
it('writes formatting of characters and paragraphs', () => {
  const look: CharacterProps = { bold: true, italic: false, size: 13.5, color: { rgb: '336699' }, underline: 'wave', font: { latin: 'Arial' }, script: 'super' };
  const layout: ParagraphProps = { align: 'center', indentStart: 36, indentFirst: -18, spaceBefore: 6, spaceAfter: 12, keepWithNext: true, frameDirection: 'up', tabs: [{ at: 72, align: 'end' }] };
  const { body } = trip([paragraph([run('a', look), run('b')], layout), 'c']);
  expect(body.blocks[0]).toMatchObject({ props: layout, content: [{ text: 'a', props: look }, { text: 'b' }] });
  expect(body.blocks[1]).toMatchObject({ props: {} });
});
it('writes text that was moved as deleted and inserted, and left and right by the direction of the text', () => {
  const revision = { author: 'A', date: '2026-01-02T03:04:00Z' }, { body } = trip([
    paragraph([run('a', { movedFrom: revision }), run('b', { movedTo: revision })]), paragraph('c', { align: 'right' }), paragraph('d', { align: 'left', rtl: true }), paragraph('e', { align: 'left' }),
  ]);
  expect(body.blocks[0]).toMatchObject({ content: [{ text: 'a', props: { deleted: revision } }, { text: 'b', props: { inserted: revision } }] });
  expect(body.blocks.slice(1).map((block) => (block as Paragraph).props.align)).toEqual(['end', 'end', 'start']);
});
it('combines coincident tab stops after converting their positions to twips', () => {
  const tabs = [{ at: 20 }, { at: 10, align: 'end' }, { at: 20.01, align: 'center', leader: 'dot' }, { at: 10, align: 'clear' }, { at: 1590 }, { at: 1600, align: 'decimal' }] as const;
  const { body } = trip([paragraph('tabs', { tabs })]);
  expect((body.blocks[0] as Paragraph).props.tabs).toEqual([{ at: 10, align: 'clear' }, { at: 20, align: 'center', leader: 'dot' }, { at: 1584, align: 'decimal' }]);
});
it('can clear and replace all 64 stops without damaging what follows in the paragraph', () => {
  const tabs = Array.from({ length: 64 }, (_, i) => [{ at: i * 10, align: 'clear' as const }, { at: i * 10 + 5 }]).flat();
  const { body } = trip([paragraph('tabs', { tabs, spaceAfter: 14 })]);
  expect((body.blocks[0] as Paragraph).props).toMatchObject({ tabs, spaceAfter: 14 });
});
it('writes formatting that is too long for a page into the Data stream', () => {
  const tabs = Array.from({ length: 60 }, (_, i) => ({ at: 10 + i * 10, align: 'start' as const })), layout: ParagraphProps = {
    tabs, borderTop: RED, borderBottom: RED, borderStart: RED, borderEnd: RED, shading: { fill: { rgb: 'EEEEEE' } },
  };
  const file = write(createDocument(text(...Array.from({ length: 30 }, (_, i) => paragraph(`${i}`, { ...layout, indentStart: i })))));
  expect(LONGEST_PARAGRAPH).toBeLessThan(512);
  read(file).body.blocks.forEach((block) => expect((block as Extract<Block, { type: 'paragraph' }>).props.tabs).toHaveLength(60));
});
it('writes styles with what they are based on, and names Word knows by its numbers', () => {
  const { styles, body } = trip([paragraph([run('T', { style: 'Mine' })], { style: 'Heading1' })], {
    styles: {
      Normal: { type: 'paragraph', name: 'Normal', default: true, character: { size: 11 } },
      Heading1: { type: 'paragraph', name: 'heading 1', basedOn: 'Normal', next: 'Normal', priority: 9, quick: true, paragraph: { outlineLevel: 0 }, character: { bold: true } },
      Mine: { type: 'character', name: 'Mine', custom: true, character: { italic: true } },
    },
  });
  expect(styles).toMatchObject({
    Normal: { default: true, character: { size: 11 } }, Heading1: { basedOn: 'Normal', next: 'Normal', priority: 9, quick: true, paragraph: { outlineLevel: 0 }, character: { bold: true } },
    Mine: { custom: true, character: { italic: true } },
  });
  expect(body.blocks[0]).toMatchObject({ props: { style: 'Heading1' }, content: [{ props: { style: 'Mine' } }] });
});
it('puts what is said about all text into the styles that are based on nothing', () => {
  const { styles, defaults } = trip(['a'], { defaults: { character: { font: { latin: 'Georgia' }, size: 12 }, paragraph: { spaceAfter: 8 } }, styles: { Normal: { type: 'paragraph', name: 'Normal', default: true } } });
  expect(defaults.character.font?.latin).toBe('Georgia');
  expect(styles['Normal']).toMatchObject({ character: { size: 12 }, paragraph: { spaceAfter: 8 } });
});
it('keeps nonempty style aliases and leaves illegal outline levels to the paragraph style', () => {
  const style = { type: 'paragraph', name: 'Base', aliases: 'one,,two,', paragraph: { outlineLevel: 2 } } as const;
  const doc = trip([paragraph('x', { style: 'Base', outlineLevel: -2 })], { styles: { ...createDocument().styles, Base: style } });
  expect(doc.styles['Base']?.aliases).toBe('one,two');
  expect(resolveParagraph(doc, (doc.body.blocks[0] as Paragraph).props).props.outlineLevel).toBe(2);
});
it('writes distinct LISTNUM names, keeping the first and leaving existing names free (tdf#153613)', () => {
  const names = ['List', 'List', 'List 2', '', '', 'x'.repeat(254) + '𐐀y', 'x'.repeat(254) + '𐐀z'];
  const listDefinitions = Object.fromEntries(names.map((name, i) => [i, { name, levels: [{ format: 'decimal', text: '%1.' }] }]));
  const after = Object.values(trip(['a'], { listDefinitions }).listDefinitions).map(({ name }) => name);
  expect(after.slice(0, 5)).toEqual(['List', 'List 3', 'List 2', undefined, undefined]);
  expect(after.slice(5)).toEqual(['x'.repeat(254), 'x'.repeat(253) + ' 2']);
});
it('uses UTF-16 positions for number placeholders and treats a bullet as literal text', () => {
  const levels = [{ format: 'decimal', text: '😀%1.' }, { format: 'bullet', text: '%2' }];
  const doc = trip(['a'], { listDefinitions: { a: { type: 'multi', levels } } });
  expect(Object.values(doc.listDefinitions)[0]!.levels.slice(0, 2)).toMatchObject([levels[0], { format: 'none', text: '%2' }]);
});
it('writes lists with their levels and what single ones change', () => {
  const levels = [{ start: 3, format: 'upperRoman', text: '%1.', paragraph: { indentStart: 36, indentFirst: -18 } }, { start: 1, format: 'decimal', text: '%1-%2)', follow: 'space' as const, room: { width: 18, distance: 6 }, character: { bold: true } }];
  const { listDefinitions, lists, body } = trip([paragraph('a', { list: { id: '2', level: 1 } })], {
    listDefinitions: { a: { type: 'multi', levels } }, lists: { 1: { definition: 'a' }, 2: { definition: 'a', overrides: { 0: { start: 5 } } } },
  });
  const [definition] = Object.values(listDefinitions);
  expect(definition!.type).toBe('multi');
  expect(definition!.levels.slice(0, 2)).toMatchObject(levels);
  expect(Object.values(lists)).toMatchObject([{}, { overrides: { 0: { start: 5 } } }]);
  expect(body.blocks[0]).toMatchObject({ props: { list: { id: Object.keys(lists)[1], level: 1 } } });
});
it('limits OpenDocument lists and their overrides to the nine levels in Word', () => {
  const level = { format: 'decimal', text: '%1.' };
  const { lists, body } = trip([paragraph('a', { list: { id: '1', level: 9 } })], {
    listDefinitions: { a: { type: 'multi', levels: Array.from({ length: 10 }, () => level) } },
    lists: { 1: { definition: 'a', overrides: { 8: { start: 5 }, 9: { level } } }, 2: { definition: 'a', overrides: { 0: { start: 3 } } } },
  });
  expect(Object.values(lists).map(({ overrides }) => overrides)).toEqual([{ 8: { start: 5 } }, { 0: { start: 3 } }]);
  expect(body.blocks[0]).toMatchObject({ props: { list: { id: Object.keys(lists)[0], level: 8 } } });
});
it('skips a paragraph with sprmPIlvl 0xC in either its own or its style’s list', () => {
  const context = { fonts: [], authors: [], styles: [], lists: [undefined, '1'], warn: () => {} };
  const level = { code: 0x260a, value: Uint8Array.of(12) }, list = { code: 0x460b, value: Uint8Array.of(1, 0) };
  for (const prls of [[level], [level, list]]) expect(readParagraph(prls, context).props.list).toBeNull();
});
it('switches capitals off before it switches small ones on, which are one thing to some programs', () => {
  const data = Buffer.from(write(createDocument(text(paragraph([run('a', { caps: 'small' }), run('b', { caps: 'all' }), run('c', { strike: 'single' })])))));
  for (const bytes of [[0x3b, 0x08, 0, 0x3a, 0x08, 1], [0x3a, 0x08, 0, 0x3b, 0x08, 1], [0x53, 0x2a, 0, 0x37, 0x08, 1]]) expect(data.includes(Buffer.from(bytes))).toBe(true);
});
it('switches automatic space off before a plain number and on after it, if a style has any', () => {
  const blocks = text(paragraph('a', { spaceBefore: 6 }), paragraph('b', { spaceBefore: 'auto' })), Web = { type: 'paragraph', name: 'Web', paragraph: { spaceBefore: 'auto' } } as const;
  const data = Buffer.from(write(createDocument(blocks, { styles: { ...createDocument().styles, Web } })));
  expect(Buffer.from(write(createDocument(blocks))).includes(Buffer.from([0x5b, 0x24, 0]))).toBe(false);
  for (const bytes of [[0x5b, 0x24, 0, 0x13, 0xa4, 120, 0], [0x13, 0xa4, 100, 0, 0x5b, 0x24, 1]]) expect(data.includes(Buffer.from(bytes))).toBe(true);
});
it('has each of the styles that Word knows once, whatever they are called', () => {
  const { styles } = createDocument(), twice = { ...styles, A: { type: 'paragraph', name: 'heading 7' }, B: { type: 'paragraph', name: 'Heading 7' } } as WordDocument['styles'];
  const { fib, streams } = open(write(createDocument(text(paragraph('a')), { styles: twice })), {}), [at, length] = fib.parts.get('styles')!;
  expect(readStyleHeads(streams.table.subarray(at, at + length)).heads.flatMap((head) => (head?.style.name.toLowerCase() === 'heading 7' ? [head!.number] : []))).toEqual([7, 0xffe, 0xffe]);
});
it('ends the text with a paragraph, also after the end of a section', () => {
  const { section } = createDocument(), { body } = trip([paragraph('a', { section } as ParagraphProps)]);
  expect(body.blocks.map((block) => (block as Paragraph).content.length)).toEqual([1, 0]);
});
it('cuts long names of bookmarks, also where a link and a field refer to them, and writes each name once', () => {
  const name = `${'long'.repeat(11)}!`, start = (id: string): Inline => embed({ type: 'bookmarkStart', id, name }), end = (id: string): Inline => embed({ type: 'bookmarkEnd', id });
  const { content } = trip([paragraph([start('1'), run('a'), end('1'), start('2'), end('2'), run('b', { link: { anchor: name } }), embed({ type: 'fieldStart', instruction: `REF ${name} \\h` }), embed({ type: 'fieldEnd' })])]).body.blocks[0] as Paragraph;
  const found = content.flatMap((inline) => (inline.embed?.type === 'bookmarkStart' ? [(inline.embed as BookmarkStart).name] : [])), [short = ''] = found;
  expect([found.length, short.length]).toEqual([1, 40]);
  expect(JSON.stringify(content)).toContain(`REF ${short} `);
  expect(JSON.stringify(content)).toMatch(new RegExp(`"anchor":"${short}"|HYPERLINK [^"]*..${short}`));
});
it('leaves the place in another file as it is, however long', () => {
  const link = { url: 'https://example.com/a.pdf', anchor: 'x'.repeat(50) };
  expect(JSON.stringify(inlines(trip([paragraph([run('a', { link })])])))).toContain(link.anchor);
});
it('writes equations in one line', () => {
  const omml = '<m:oMath><m:f><m:num><m:r><m:t>x+y</m:t></m:r></m:num><m:den><m:sSup><m:e><m:r><m:t>z</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:den></m:f></m:oMath>';
  expect(words(trip([paragraph([run('a '), embed({ type: 'math', omml })])]).body)).toEqual(['a (x+y)/z^2']);
});
it('writes no grid that does not say how high its lines are', () => {
  const { section } = createDocument(), gridOf = (grid: WordDocument['section']['grid']): unknown => read(write(createDocument(text('a'), { section: { ...section, grid } as never }))).section.grid;
  expect([gridOf({ type: 'lines', linePitch: 18 }), gridOf({ type: 'lines' })]).toEqual([{ type: 'lines', linePitch: 18 }, undefined]);
});
it('fits narrow spacer columns into the available width and preserves the next position when possible', () => {
  const widths = [{ width: 247.5, gap: 4.5 }, { width: 7.2, gap: 28.8 }, { width: 182.9, gap: 0 }];
  const save = (items: typeof widths) => trip(['x'], { section: { ...createDocument().section, columns: { count: items.length, gap: 0, widths: items } } }).section.columns!.widths;
  expect(save(widths)).toEqual([widths[0], { width: 35.9, gap: 0.1 }, widths[2]]);
  expect(save([{ width: 100, gap: 0 }, { width: 10, gap: 0 }])).toEqual([{ width: 74.1, gap: 0 }, { width: 35.9, gap: 0 }]);
  expect(save(Array.from({ length: 45 }, () => ({ width: 36, gap: 0 })))).toHaveLength(44);
});
it('writes a section first of all as it is, and that it was changed', () => {
  const now = { width: 500, height: 700 }, formatChange = { author: 'Ann', before: { width: 300, height: 400 } }, data = write(createDocument(text('a'), { section: { ...now, formatChange } as never }));
  expect(read(data).section).toMatchObject({ ...now, formatChange: { author: 'Ann' } });
  expect(Buffer.from(data).includes(Buffer.from([0x1f, 0xb0, 300 * 20 & 255, 300 * 20 >> 8]))).toBe(false);
});
it('writes notes, with numbers and with marks of their own', () => {
  const note = (type: string, content: string, mark?: string): Inline => embed({ type, content: text(paragraph([...(mark === undefined ? [embed({ type: 'noteMark' })] : []), run(content)])), ...(mark !== undefined && { mark }) });
  const content = inlines(trip([[run('a'), note('footnote', 'first'), run('b'), note('endnote', 'last'), note('footnote', 'star', '*')]].map((own) => paragraph(own))));
  expect(content).toMatchObject([
    { text: 'a' }, { embed: { type: 'footnote', content: { blocks: [{ content: [{ embed: { type: 'noteMark' } }, { text: 'first' }] }] } } }, { text: 'b' },
    { embed: { type: 'endnote' } }, { embed: { type: 'footnote', mark: '*', content: { blocks: [{ content: [{ text: 'star' }] }] } } },
  ]);
});
it('reads the word after a note as its own mark, or a symbol', () => {
  const note = (mark: string): Inline => embed({ type: 'footnote', content: text('one'), mark }), marks = (...content: readonly Inline[]): unknown[] => inlines(trip([paragraph(content)])).map(({ embed: made, text: own }) => (made as { mark?: string } | undefined)?.mark ?? own);
  expect(marks(note('4'), run(' and more'))).toEqual(['4', ' and more']);
  expect(marks(note(' '), run('more'))).toEqual([' ', 'more']);
  expect(marks(note(''), run('\uf0b7', { font: { symbol: 'Symbol' } }))).toEqual(['', '\uf0b7']);
});
it('writes a note with an empty mark on a character of its own', () => {
  const note = embed({ type: 'footnote', content: text('one'), mark: '' }), start = embed({ type: 'fieldStart', instruction: 'PAGE' }), end = embed({ type: 'fieldEnd' });
  expect(inlines(trip([paragraph([note, start, run('7'), end])])).map(({ embed: made, text: own }) => made?.type ?? own)).toEqual(['footnote', 'fieldStart', '7', 'fieldEnd']);
});
it('writes fields, in each other too, and links', () => {
  const content = inlines(trip([paragraph([
    embed({ type: 'fieldStart', instruction: 'PAGE', locked: true }), run('7'), embed({ type: 'fieldEnd' }), run('link', { link: { url: 'https://example.com/' } }),
  ])]));
  expect(content).toMatchObject([
    { embed: { type: 'fieldStart', instruction: 'PAGE', locked: true } }, { text: '7' }, { embed: { type: 'fieldEnd' } },
    { embed: { type: 'fieldStart', instruction: 'HYPERLINK "https://example.com/"' } }, { text: 'link' }, { embed: { type: 'fieldEnd' } },
  ]);
});
it('ends fields that nothing ends with their text', () => {
  const open = [embed({ type: 'fieldStart', instruction: 'PAGE' }), run('7')], types = (document: WordDocument, index: number): readonly unknown[] => inlines(document, index).map(({ text: own, embed: made }) => own ?? made!.type);
  const made = trip([paragraph(open), paragraph('last')]);
  expect([types(made, 0), types(made, 1)]).toEqual([['fieldStart', '7'], ['last', 'fieldEnd']]);
  expect(types(trip([paragraph(open), table([[cell('a')]])]), 2)).toEqual(['fieldEnd']);
});
it('writes bookmarks and comments around what they are about', () => {
  const { body, comments } = trip([
    paragraph([embed({ type: 'bookmarkStart', id: 'b', name: 'here' }), run('one'), embed({ type: 'commentStart', id: '1' }), run('two'), embed({ type: 'bookmarkEnd', id: 'b' })]),
    paragraph([run('three'), embed({ type: 'commentEnd', id: '1' })]),
  ], { comments: { 1: { author: 'A. Writer', initials: 'AW', date: '2026-01-02T03:04:00Z', content: text('Why?') } } });
  const seen = body.blocks.flatMap((block) => (block as Extract<Block, { type: 'paragraph' }>).content.map(({ text: own, embed: made }) => own ?? made!.type));
  expect(seen).toEqual(['bookmarkStart', 'one', 'commentStart', 'two', 'bookmarkEnd', 'three', 'commentEnd']);
  const [comment] = Object.values(comments);
  expect(comment).toMatchObject({ author: 'A. Writer', initials: 'AW', date: '2026-01-02T03:04:00Z' });
  expect(words(comment!.content)).toEqual(['Why?']);
});
it('writes who inserted and deleted what', () => {
  const change = { author: 'B', date: '2026-05-06T07:08:00Z' };
  expect(inlines(trip([paragraph([run('in', { inserted: change }), run('out', { deleted: change }), run('stays')])]))).toMatchObject([{ props: { inserted: change } }, { props: { deleted: change } }, {}]);
});
it('writes settings, variables and properties', () => {
  const { settings, properties } = trip(['a'], {
    settings: { ...createDocument().settings, defaultTabSize: 30, evenAndOddHeaders: true, zoom: 1.5, variables: { v: '1' }, lineBreakRules: { strict: true } }, properties: { title: 'Title', author: 'Someone' },
  });
  expect(settings).toMatchObject({ defaultTabSize: 30, evenAndOddHeaders: true, zoom: 1.5, variables: { v: '1' }, lineBreakRules: { strict: true } });
  expect(settings.mirrorMargins).toBeUndefined();
  expect(properties).toMatchObject({ title: 'Title', author: 'Someone' });
});
it('has the streams of a Word document', () => {
  expect([...readCfb(write(createDocument('a'))).entries.keys()].sort()).toEqual(['\x05DocumentSummaryInformation', '\x05SummaryInformation', '1Table', 'WordDocument'].sort());
});
it('reads a height of lines below nothing as an exact one, even where it is said to be a multiple', () => {
  const data = write(createDocument(text(paragraph('a', { lineSpacing: { exactly: 14 } })))), at = Buffer.from(data).indexOf(Buffer.from([0x12, 0x64, 0xe8, 0xfe, 0, 0]));
  data[at + 4] = 1;
  expect(read(data).body.blocks[0]).toMatchObject({ props: { lineSpacing: { exactly: 14 } } });
});
it('marks the fields that only mark something, as programs show their code otherwise', () => {
  const field = (instruction: string): Uint8Array => write(createDocument(text(paragraph([embed({ type: 'fieldStart', instruction }), embed({ type: 'fieldEnd' }), run('b')]))));
  const marked = (instruction: string): boolean => Buffer.from(field(instruction)).includes(Buffer.from([0x02, 0x08, 0x81]));
  expect([marked('XE "a"'), marked('PAGE')]).toEqual([true, false]);
  expect(read(field('XE "a"')).body.blocks[0]).toMatchObject({ content: [{ embed: { type: 'fieldStart', instruction: 'XE "a"' } }, { embed: { type: 'fieldEnd' } }, { text: 'b' }] });
});
it('keeps that lines are at least 0 high, which is not to say nothing where the style has another height', () => {
  expect(read(write(createDocument(text(paragraph('a', { lineSpacing: { atLeast: 0 } }))))).body.blocks[0]).toMatchObject({ props: { lineSpacing: { atLeast: 0 } } });
});
it('leaves the distance of line numbers to who shows them where Word does', () => {
  const { section } = createDocument(), data = write(createDocument(text(paragraph('a')), { section: { ...section, lineNumbers: { every: 1, distance: 10 } } })), distance = (): number | undefined => read(data).section.lineNumbers?.distance;
  expect(distance()).toBe(10);
  data.set([0x01, 0x80], Buffer.from(data).indexOf(Buffer.from([0x16, 0x90, 200, 0])) + 2);
  expect(distance()).toBeUndefined();
});
it('keeps the theme and which of its colors text and background take', () => {
  const { theme, settings } = createDocument(), own = { ...theme, name: 'Own', colors: { ...theme.colors, accent1: { rgb: '112233' } } }, colorMap = { bg1: 'dk1', tx1: 'lt1' } as const;
  const made = trip([paragraph('a')], { theme: own, settings: { ...settings, colorMap } });
  expect(made.theme).toEqual(own);
  expect(made.settings.colorMap).toMatchObject(colorMap);
});
it('says that a space is a number where the style says it is automatic, which else would win', () => {
  const styles = { ...createDocument().styles, Web: { type: 'paragraph', name: 'Web', custom: true, paragraph: { spaceBefore: 'auto' } } } as never;
  const data = write(createDocument(text(paragraph('a', { style: 'Web', spaceBefore: 0 })), { styles })), space = (): object => (read(data).body.blocks[0] as Extract<Block, { type: 'paragraph' }>).props;
  expect(space()).toMatchObject({ spaceBefore: 0 });
  const at = Buffer.from(data).lastIndexOf(Buffer.from([0x5b, 0x24, 0])); // sprmPFDyaBeforeAuto becomes sprmPFKeep
  data[at] = 0x05;
  expect(space()).toMatchObject({ spaceBefore: 'auto' });
});
it('writes symbols, and reads those of Unicode as characters in that font', () => {
  const data = write(createDocument(text(paragraph([run('\uf0a7', { font: { symbol: 'Wingdings' } })])))), at = Buffer.from(data).indexOf(Buffer.from([0xa7, 0xf0]));
  expect(inlines(read(data))).toMatchObject([{ text: '\uf0a7', props: { font: { symbol: 'Wingdings' } } }]);
  data.set([0xc4, 0x03], at);
  expect(inlines(read(data))).toMatchObject([{ text: 'τ', props: { font: { latin: 'Wingdings', other: 'Wingdings' } } }]);
});
// Both were files that Word 2021 said have a problem. The rules of test/strict, which every file here has to keep to, know why.
it('writes a list of one level whose text is of any length, and a thick line as a single one', () => {
  for (const words of ['%1', '%1.', '(%1)']) {
    const { listDefinitions } = trip([paragraph('a', { list: { id: '1', level: 0 } })], { lists: { 1: { definition: 'd' } }, listDefinitions: { d: { type: 'single', levels: [{ start: 1, format: 'decimal', text: words }] } } });
    expect(Object.values(listDefinitions)).toMatchObject([{ type: 'single', levels: [{ text: words }] }]);
  }
  expect(trip([paragraph('a', { borderTop: { ...RED, style: 'thick', width: 3 } })]).body.blocks[0]).toMatchObject({ props: { borderTop: { style: 'single', width: 3 } } });
});
it('writes the plain list of documents that define none, and reads a list without a definition as none', () => {
  const items = ['One', 'Two'].map((words) => paragraph(words, { list: { id: '7', level: 0 } })), { body, lists, listDefinitions } = trip(items, { lists: {}, listDefinitions: {} });
  const listsOf = (blocks: readonly Block[]): unknown[] => blocks.map((block) => (block as Paragraph).props.list);
  expect(listsOf(body.blocks)).toEqual([{ id: '1', level: 0 }, { id: '1', level: 0 }]);
  expect(listDefinitions[lists['1']!.definition]!.levels[0]).toMatchObject({ format: 'decimal', text: '%1.' });
  const other = { listDefinitions: { a: { levels: [{ format: 'decimal', text: '%1' }] } }, lists: { 7: { definition: 'gone' }, 8: { definition: 'a' } } } as const;
  expect(listsOf(trip(items, other).body.blocks)).toEqual([null, null]);
});
it('writes the levels of a list that leaves them to a list style', () => {
  const { lists, listDefinitions } = trip(['a'], {
    listDefinitions: { a: { levels: [], numberingStyle: 'Mine' }, b: { levels: [{ format: 'upperLetter', text: '%1)' }], styleLink: 'Mine' } }, lists: { 1: { definition: 'a' }, 2: { definition: 'b' } },
    styles: { Mine: { type: 'list', name: 'Mine', paragraph: { list: { id: '2', level: 0 } } } },
  });
  expect(listDefinitions[lists['1']!.definition]!.levels[0]).toMatchObject({ format: 'upperLetter', text: '%1)' });
});
it('says when numbers have a format that there is none of', () => {
  const told: string[] = [], levels = [{ format: 'custom', customFormat: '001, 002, 003, ...', text: '%1.' }] as const;
  write({ ...createDocument(), listDefinitions: { a: { levels } }, lists: { 1: { definition: 'a' } } }, false, { onWarning: ({ message }) => told.push(message) });
  expect(told).toEqual(['Numbers in a format of their own cannot be written in this format']);
});
it('writes a style as it is now, and says that a tracked change of it is lost', () => {
  const told: string[] = [], was = { author: 'A', date: '2020-01-01T00:00:00Z' }, styles = {
    ...createDocument().styles,
    S: { type: 'paragraph', name: 'S', basedOn: 'Normal', paragraph: { spaceAfter: 24, formatChange: { ...was, before: { spaceAfter: 8 } } }, character: { bold: true, formatChange: { ...was, before: { italic: true } } } },
  } as const;
  const { S } = read(write(createDocument([paragraph('a', { style: 'S' })], { styles }), false, { onWarning: ({ message }) => told.push(message) })).styles;
  expect([S!.paragraph, S!.character, told]).toEqual([{ spaceAfter: 24 }, { bold: true }, ['What styles were like before a tracked change cannot be written in this format']]);
});
it('writes the sides of paragraphs that only their style turns right to left', () => {
  const styles = { ...createDocument().styles, Rtl: { type: 'paragraph', name: 'Rtl', paragraph: { rtl: true } }, More: { type: 'paragraph', name: 'More', basedOn: 'Rtl', paragraph: { indentStart: 20 } } } as const;
  const { body, styles: made } = trip([paragraph('a', { style: 'More', align: 'end' }), paragraph('b', { style: 'Rtl', indentEnd: 10 })], { styles });
  expect(made['More']!.paragraph).toEqual({ indentStart: 20 });
  expect(body.blocks.map((block) => (block as Paragraph).props)).toEqual([{ style: 'More', align: 'end' }, { style: 'Rtl', indentEnd: 10 }]);
});
it('writes that a paragraph is in no list, whichever way it is said', () => {
  const { body } = trip([paragraph('a', { list: null }), paragraph('b', { list: NO_LIST })]);
  expect(body.blocks.map((block) => (block as Extract<Block, { type: 'paragraph' }>).props.list)).toEqual([null, null]);
});
it('writes the pictures of lists', () => {
  const level = { format: 'bullet', text: '\u2022', picture: 'p', pictureSize: { width: 12, height: 10 } }, document = trip([paragraph('a', { list: { id: '1', level: 0 } })], { media, listDefinitions: { a: { type: 'single', levels: [level] } }, lists: { 1: { definition: 'a' } } });
  const [made] = Object.values(document.listDefinitions)[0]!.levels;
  expect(made).toMatchObject({ format: 'bullet', pictureSize: { width: 12, height: 10 } });
  expect(document.media[made!.picture!]!.data).toEqual(PIXEL);
  expect(inlines(document)).toMatchObject([{ text: 'a' }]);
});
it('uses and updates the bibliography in the binary data store without replacing unrelated items or issuing another ID', async () => {
  const source = { type: 'Book', tag: 'example', title: 'A book', year: '1986', extra: '<x/>' } as const;
  const other = new TextEncoder().encode('<other/>');
  const first = read(write({ ...createDocument('Sample'), bibliography: { style: 'APA', sources: [source] },
    kept: { format: 'docx', parts: { '/customXml/item1.xml': { type: 'application/xml', data: other,
      from: { source: '/word/document.xml', id: 'rPrivate', type: 'customXml' } } } } }));
  expect(first.bibliography).toEqual({ style: 'APA', sources: [source] });
  const updated = { style: 'IEEE', sources: [{ ...source, title: 'Changed' }] } as const;
  const edited = { ...first, bibliography: updated }, same = read(write(edited)), modern = await docx.read!(await docx.write!(edited));
  for (const document of [same, modern, read(write(modern))]) {
    expect(document.bibliography).toEqual(updated);
    expect(Object.values(document.kept!.parts).map(({ data }) => data)).toContainEqual(other);
  }
  for (const [name, part] of Object.entries(first.kept!.parts)) {
    if (part.type.endsWith('.customXmlProperties+xml')) expect(same.kept!.parts[name]?.data).toEqual(part.data);
  }
  const { bibliography, ...without } = first;
  expect(read(write(without)).bibliography).toBeUndefined();
  expect((await docx.read!(await docx.write!(without))).bibliography).toBeUndefined();
});
it('keeps macros, also those of .docm', () => {
  const project = writeCfb({ entries: [['PROJECT', new Uint8Array([7])]] }), { kept } = trip(['a'], { kept: { format: 'docx', parts: { 'word/vbaProject.bin': { type: VBA, data: project } } } });
  expect(readStream(readCfb(kept!.parts[MACROS]!.data), 'PROJECT')).toEqual(new Uint8Array([7]));
});
it('keeps the XML data store beside macros, including the properties which controls use in DOCX', async () => {
  const bytes = (xml: string) => new TextEncoder().encode(xml);
  const item = bytes('<map xmlns="urn:test">Ω</map>');
  const props = bytes('<ds:datastoreItem xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml" ds:itemID="{6347C903-4981-46D7-AA70-E7BA0E261354}"/>');
  const docFile = readCfb(write(createDocument('Sample'))), project = { entries: [['PROJECT', bytes('Project')]] } as const;
  const store = { entries: [['unusual-name', { entries: [['Item', item], ['Properties', props]] }]] } as const;
  const document = read(writeCfb({ entries: [...docFile.entries, [MACROS, project], ['MsoDataStore', store]] }));
  const saved = read(write(document)), converted = await docx.read!(await docx.write!(saved));
  for (const { kept } of [document, saved, converted]) {
    expect(kept?.parts['/customXml/item1.xml']).toMatchObject({ data: item, from: { source: '/word/document.xml', type: 'customXml' },
      relationships: [{ type: 'customXmlProps', target: '/customXml/itemProps1.xml' }] });
    expect(kept?.parts['/customXml/itemProps1.xml']?.data).toEqual(props);
  }
  expect(saved.kept?.parts[MACROS]?.type).toBe(VBA);
  expect(Object.values(converted.kept!.parts).map(({ type }) => type)).not.toContain(VBA);
  const warnings: string[] = [];
  const protectedFile = write(converted, false, { password: 'test', onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toContainEqual(expect.stringMatching(/^Custom XML/));
  expect(read(protectedFile, { password: 'test' }).kept?.parts['/customXml/item1.xml']?.data).toEqual(item);
});
it('writes who may edit what, and the color of the pages', () => {
  const document = trip([paragraph([embed({ type: 'permissionStart', id: '1', group: 'everyone' }), run('a'), embed({ type: 'permissionEnd', id: '1' }), embed({ type: 'permissionStart', id: '2', editor: 'x@example.com' }), run('b'), embed({ type: 'permissionEnd', id: '2' })])], {
    background: { rgb: 'FFEECC' }, settings: { ...createDocument().settings, showBackground: true },
  });
  expect(inlines(document)).toMatchObject([
    { embed: { type: 'permissionStart', group: 'everyone' } }, { text: 'a' }, { embed: { type: 'permissionEnd' } }, { embed: { type: 'permissionStart', editor: 'x@example.com' } }, { text: 'b' }, { embed: { type: 'permissionEnd' } },
  ]);
  expect(document.background).toEqual({ rgb: 'FFEECC' });
  expect(trip(['a'], { background: { rgb: 'FFEECC' } }).background).toEqual({ rgb: 'FFEECC' }); // Word says it also where it shows it on the web only
});
it('reads who may edit what as Word writes it, with a number of its own in the names', () => {
  const file = write(createDocument(text(paragraph([embed({ type: 'permissionStart', id: '1', group: 'everyone' }), run('a'), embed({ type: 'permissionEnd', id: '1' })])))), at = Buffer.from(file).indexOf(Buffer.from('ffff01000000080000 00ffff0100'.replace(' ', ''), 'hex'));
  expect(at).toBeGreaterThan(0);
  const whom = { permissionNames: Uint8Array.from([0xff, 0xff, 1, 0, 0, 0, 8, 0, 2, 0, 0xa0, 0x18, 0xf7, 0x5c, 0xff, 0xff, 1, 0, 0, 0, 0, 0]), permissionStarts: Uint8Array.from([2, 0, 0, 0, 13, 0, 0, 0, 0, 0, 0, 0, 0, 0]), permissionEnds: Uint8Array.from([8, 0, 0, 0, 13, 0, 0, 0]) } as Partial<Record<string, Uint8Array>>;
  expect(readPermissions((part) => whom[part], { next: 1 })).toMatchObject([{ start: 2, end: 8, open: { group: 'everyone' } }]);
});
it('writes the fonts of the theme by the names they have there', () => {
  const { defaults } = trip(['a'], { defaults: { character: { font: { latin: '+mn-lt' } }, paragraph: {} } });
  expect(defaults.character.font?.latin).toBe('Aptos');
});
it('writes smart tags, in each other too', () => {
  const start = (name: string, extra?: string): Inline => embed({ type: 'controlStart', kind: 'smartTag', element: { name, uri: 'urn:x' }, ...(extra && { extra }) }), end = embed({ type: 'controlEnd' });
  const content = [start('address'), start('Street', '<w:attr w:name="ProductID" w:val="1 &amp; &quot;2&quot;"/>'), run('Main St'), end, run(', '), start('place'), start('City'), run('Rome'), end, end, end, run('.')];
  expect(inlines(trip([paragraph(content)]))).toMatchObject(content);
});
it('reads a file whose header is wrong about its own size', () => {
  const file = readCfb(write(createDocument(text('Still there')))), main = readStream(file, 'WordDocument')!.slice();
  for (const at of [32, 62, 152]) main.set([0xff, 0], at); // the counts of numbers of two, four and eight bytes
  expect(words(read(writeCfb({ entries: [...file.entries, ['WordDocument', main]] })).body)).toEqual(['Still there']);
});
// [MS-OFFCRYPTO] 2.3.7.4 to 2.3.7.6, worked out for the password "pass".
const KEY = 0x7910cb83, ARRAY = Buffer.from('300cb105d543f7e1f743d4fc08e38fbc', 'hex');
it('opens files that were only obfuscated', () => {
  const file = readCfb(write(createDocument(text('Not much of a secret')))), obfuscate = (stream: Uint8Array, plain = 0): Uint8Array =>
    stream.map((byte, i) => (i < plain || byte === 0 || byte === ARRAY[i % 16] ? byte : byte ^ ARRAY[i % 16]!));
  const main = readStream(file, 'WordDocument')!.slice(), view = new DataView(main.buffer);
  view.setUint16(10, view.getUint16(10, true) | 0x8100, true);
  view.setUint32(14, KEY, true);
  const data = writeCfb({ entries: [['WordDocument', obfuscate(main, 68)], ['1Table', obfuscate(readStream(file, '1Table')!)]] });
  expect(Buffer.from(data).includes(Buffer.from('secret', 'utf16le'))).toBe(false);
  expect(words(read(data, { password: 'pass' }).body)).toEqual(['Not much of a secret']);
  expect(() => read(data, { password: 'word' })).toThrow(/password/i);
});
it('protects everything with a password but macros, of which it warns', async () => {
  const image = { type: 'image', media: 'p' }, book = writeCfb({ entries: [['Workbook', new TextEncoder().encode('secret sheet')]] }), vba = writeCfb({ entries: [['VBA', { entries: [['dir', new Uint8Array(4)]] }]] });
  const object = embed({ type: 'drawing', drawing: { type: 'object', id: '1', frame: { x: 0, y: 0, width: 40, height: 30 }, program: 'Excel.Sheet.8', data: 'o', image } });
  const document = createDocument(text('secret text', paragraph([object])), {
    properties: { title: 'secret title' }, media: { ...(media as object), o: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: book } }, kept: { format: 'doc', parts: { [MACROS]: { type: VBA, data: vba } } },
  } as never), told: string[] = [];
  const data = await doc.write!(document, { password: 'pass', onWarning: ({ message }) => told.push(message) }), bytes = Buffer.from(data);
  for (const word of ['secret text', 'secret sheet', 'secret title']) expect([bytes.includes(word), bytes.includes(Buffer.from(word, 'utf16le'))]).toEqual([false, false]);
  expect(told).toEqual([expect.stringMatching(/^Macros/)]);
  expect(() => read(data)).toThrow(expect.objectContaining({ reason: 'password' }));
  expect(() => read(data, { password: 'other' })).toThrow(expect.objectContaining({ reason: 'password' }));

  const opened = read(data, { password: 'pass' }), [found] = inlines(opened, 1);
  expect([words(opened.body)[0], opened.properties.title]).toEqual(['secret text', 'secret title']);
  const { drawing } = found!.embed as unknown as { drawing: { type: string; data: string } };
  expect(drawing.type).toBe('object');
  expect(new TextDecoder().decode(readStream(readCfb(opened.media[drawing.data]!.data), 'Workbook'))).toBe('secret sheet');
});
it('writes phonetic guides as the fields that Word has for them', () => {
  const open = (own: string): RichText => ({ blocks: [{ type: 'paragraph', props: {}, content: [run(own)], open: true }] });
  const ruby = { type: 'ruby', base: open('漢字'), text: open('かんじ'), align: 'distributeSpace', raise: 9, size: 5 };
  expect(inlines(trip([paragraph([run('a'), embed(ruby), run('b')])]))).toMatchObject([{ text: 'a' }, { embed: ruby }, { text: 'b' }]);
});
it('says what it cannot write, each thing once', () => {
  const told: string[] = [], note = embed({ type: 'footnote', content: text(paragraph([embed({ type: 'footnote', content: text('b') }), embed({ type: 'footnote', content: text('c') })])) });
  const math = embed({ type: 'math', omml: '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>' });
  write(createDocument(text(paragraph([note, math, math]))), false, { onWarning: ({ message }) => told.push(message) });
  expect(told).toEqual(['Notes on anything but the main text cannot be written in this format', 'What equations look like, which are written in one line, cannot be written in this format']);
});
it('switches on in older documents what Word does, and writes what the document says', () => {
  const on = (size: number): readonly string[] => Object.keys(readSettings(new Uint8Array(size), 0).compatibility), [oldest, older, newer] = [500, 616, 674].map(on) as [string[], string[], string[]];
  expect([oldest, older, newer].map((names) => ['layoutRawTableWidth', 'splitPgBreakAndParaMark'].map((name) => names.includes(name)))).toEqual([[true, true], [false, true], [false, false]]);
  const { settings } = createDocument(), dates = { created: 0, modified: 0, printed: 0 }, bit = (compatibility: object): number => writeSettings({ settings: { ...settings, compatibility: { ...compatibility } }, mathFont: 0, dates })[515]! & 8;
  expect([bit({}), bit({ splitPgBreakAndParaMark: true })]).toEqual([0, 8]);
});
it('says that tracked changes are shown, unless they are not', () => {
  const extra = '<w:revisionView w:markup="0"/>';
  expect(trip(['a']).settings.extra).toBeUndefined();
  expect(trip(['a'], { settings: { ...createDocument().settings, extra } }).settings.extra).toBe(extra);
});
it('reads the label of a button from its code, where it is formatted', () => {
  const label = run('o', { size: 16 }), code: RichText = { blocks: [paragraph([run('MACROBUTTON Tick '), label])] };
  const [start, result, end] = inlines(trip([paragraph([embed({ type: 'fieldStart', instruction: 'MACROBUTTON Tick o', code }), embed({ type: 'fieldEnd' })])]));
  expect(start!.embed).toMatchObject({ instruction: 'MACROBUTTON Tick o', code: { blocks: [{ content: [{ text: 'MACROBUTTON Tick ' }, label] }] } });
  expect([result, end]).toMatchObject([label, { embed: { type: 'fieldEnd' } }]);
});
it('shows nothing for a button that has only switches', () => {
  const instruction = 'GOTOBUTTON  \\* MERGEFORMAT ', content = trip([paragraph([embed({ type: 'fieldStart', instruction }), embed({ type: 'fieldEnd' })])]);
  expect(words(content.body)).toEqual(['··']); // its two ends
});
it('gives text without a style the default one, also where that is not Normal', () => {
  const styles = { Normal: { type: 'paragraph', name: 'Normal' }, Body: { type: 'paragraph', name: 'Body', custom: true, default: true, basedOn: 'Normal', paragraph: { spaceAfter: 10 } } } as const;
  const before = { style: 'Normal' }, { body } = trip(['a', paragraph('b', { style: 'Normal' }), paragraph('c', { formatChange: { author: 'A', before } })], { styles });
  expect(body.blocks.map((block) => (block as Paragraph).props.style)).toEqual(['Body', undefined, 'Body']);
});
it('takes the frame of a paragraph for all of it, and an empty one for none, whatever the style has', () => {
  const at = { x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'page', offset: 20 } }, styles = { ...createDocument().styles, Boxed: { type: 'paragraph', name: 'Boxed', custom: true, paragraph: { frame: { ...at, width: 90, marginX: 7, wrap: 'around' } } } } as const;
  const { body } = trip([paragraph('a', { style: 'Boxed' }), paragraph('b', { style: 'Boxed', frame: {} }), paragraph('c', { style: 'Boxed', frame: { ...at, wrap: 'notBeside' } })], { styles } as never);
  expect(body.blocks.map((block) => (block as Paragraph).props.frame)).toEqual([undefined, {}, { ...at, wrap: 'notBeside' }]);
});
it('keeps frames apart in documents and templates unless the paragraph overrides its style', () => {
  const apart = { frame: { width: 90 }, suppressOverlap: true };
  const styles = { ...createDocument().styles, Boxed: { type: 'paragraph', name: 'Boxed', custom: true, paragraph: apart } } as const;
  const document = createDocument(text(paragraph('a', apart), paragraph('b', { style: 'Boxed' }), paragraph('c', { style: 'Boxed', suppressOverlap: false })), { styles });
  for (const template of [false, true]) {
    const back = read(write(document, template));
    expect(back.body.blocks.map((block) => resolveParagraph(back, (block as Paragraph).props).props))
      .toMatchObject([apart, apart, { ...apart, suppressOverlap: false }]);
  }
});
it('writes styles that are based on each other so that one is based on none', () => {
  const style = (name: string, basedOn: string): object => ({ type: 'paragraph', name, custom: true, basedOn }), { styles } = trip(['a'], { styles: { ...createDocument().styles, One: style('One', 'Two'), Two: style('Two', 'One') } as never });
  expect([styles['One']!.basedOn, styles['Two']!.basedOn]).toEqual([undefined, 'One']);
});
it('writes levels of lists only as the format has them', () => {
  const level = (format: string, words: string): ListLevel => ({ start: 1, format, text: words });
  const { listDefinitions } = trip([paragraph('a', { list: { id: '1', level: 0 } })], {
    lists: { 1: { definition: '0' } }, listDefinitions: { 0: { type: 'multi', levels: [level('decimalFullWidth2', '%1%3.'), level('bullet', '->'), level('bullet', '-')] } },
  });
  expect(Object.values(listDefinitions)[0]!.levels.slice(0, 3)).toMatchObject([{ format: 'decimalFullWidth', text: '%1.' }, { format: 'none', text: '->' }, { format: 'bullet', text: '-' }]);
});
