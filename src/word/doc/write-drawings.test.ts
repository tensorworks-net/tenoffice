// Pictures, shapes, charts and embedded documents, written and read again.
import { expect, it } from 'vitest';
import { createChart } from '../../core/chart/create.ts';
import { RECORD, RecordWriter, writeBof } from '../../core/ole/biff/records.ts';
import { C } from '../../core/ole/chart/records.ts';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import type { Block, Inline, Paragraph, RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing } from '../model.ts';
import { open } from './open.ts';
import { read } from './read.ts';
import { PIXEL, embed, inlines, media, paragraph, picture, run, text, trip, words } from './testing.ts';
import { write } from './write.ts';

it('keeps the room for a shape in a line with a picture, and the room around the children of a group with a shape', () => {
  const file = (frame: object): Uint8Array => write(createDocument(text(paragraph([embed({ type: 'drawing', drawing: { type: 'group', id: 'g', frame: box, inner: box, children: [{ type: 'shape', id: 's', frame, geometry: { preset: 'rect' } }] } })]))));
  const box = { x: 0, y: 0, width: 60, height: 40 }, loose = file({ x: 10, y: 10, width: 20, height: 20 }), shapes = (data: Uint8Array): number => Buffer.from(data).toString('latin1').split('\x04\xf0').length;
  expect(Buffer.from(open(loose, {}).streams.main).includes(Buffer.from('\x14\x08\x01\x15', 'utf16le'))).toBe(true);
  expect(shapes(loose) - shapes(file(box))).toBe(1);
  expect((read(loose).body.blocks[0] as Paragraph).content).toMatchObject([{ embed: { drawing: { type: 'group', frame: { width: 60, height: 40 }, children: [{ frame: { width: 20, height: 20 } }] } } }]);
});
it('writes a line across the column, and the link of a picture in the line around it, as Word does', () => {
  const line = { type: 'shape', id: 'l', geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 0, height: 1.5 }, fill: { type: 'solid', color: { rgb: 'A0A0A0' } } } as const, link = { url: 'https://example.com/' };
  for (const [rule, width] of [[{ align: 'center' }, 0], [{ align: 'left', percent: 0.5 }, 0], [{ align: 'right' }, 100]] as const) {
    const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: { ...line, frame: { ...line.frame, width } }, rule })])]));
    expect(made!.embed).toMatchObject({ type: 'drawing', rule, drawing: { type: 'shape', frame: { width, height: 1.5 }, fill: line.fill } });
  }
  expect(inlines(trip([paragraph([run('a'), embed({ type: 'drawing', drawing: { ...picture('p'), link } }), run('b')])], { media }))).toMatchObject([
    { text: 'a' }, { embed: { type: 'fieldStart', instruction: `HYPERLINK "${link.url}"` } }, { embed: { type: 'drawing' } }, { embed: { type: 'fieldEnd' } }, { text: 'b' },
  ]);
});
it('keeps the links of floating pictures and shapes, also of those in a group, as Word has them', () => {
  const link = { url: 'https://example.com/', tooltip: 'Tip' }, frame = { x: 0, y: 0, width: 40, height: 30 }, geometry = { preset: 'rect' };
  const float = (drawing: object): Inline => embed({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'page', offset: 0 }, wrap: 'none' } });
  const group = { type: 'group', id: '3', frame, inner: frame, children: [{ type: 'shape', id: '4', frame, geometry, link }, { type: 'shape', id: '5', frame, geometry }] };
  const found = inlines(trip([paragraph([float({ ...picture('1'), link }), float({ type: 'shape', id: '2', frame, geometry, link: { anchor: 'place' } }), float(group)])], { media }));
  expect(found.map(({ embed: made }) => (made as InlineDrawing).drawing)).toMatchObject([{ type: 'picture', link }, { type: 'shape', link: { anchor: 'place' } }, { type: 'group', children: [{ link }, {}] }]);
});
it('writes what a theme says of a shape as it is, for the file has no theme', () => {
  const shape = { type: 'shape', id: 's', frame: { x: 0, y: 0, width: 20, height: 20 }, geometry: { preset: 'star5' }, fill: { type: 'solid', color: { theme: 'accent1' } }, style: { line: { index: 1, color: { theme: 'accent2' } } }, effects: { glow: { radius: 5, color: { theme: 'bg2' } } } };
  const { theme, settings } = createDocument(), colors = { ...theme.colors, accent1: { rgb: '112233' }, accent2: { rgb: '445566' }, dk2: { rgb: '778899' } };
  const { content } = trip([paragraph([embed({ type: 'drawing', drawing: shape })])], { theme: { ...theme, colors }, settings: { ...settings, colorMap: { bg2: 'dk2' } } }).body.blocks[0] as Paragraph;
  expect((content[0]!.embed as InlineDrawing).drawing).toMatchObject({ fill: { color: { rgb: '112233' } }, line: { fill: { color: { rgb: '445566' } } }, effects: { glow: { color: { rgb: '778899' } } } });
});
it('keeps what is behind a canvas, and what is newer in the shapes on it', () => {
  const box = { x: 0, y: 0, width: 60, height: 40 }, effects = { glow: { radius: 5, color: { rgb: 'FFFF00' } } }, background = { fill: { type: 'solid', color: { rgb: 'C0C0C0' } } };
  const canvas = { type: 'group', id: 'g', frame: box, inner: box, background, children: [{ type: 'shape', id: 's', frame: { x: 10, y: 10, width: 20, height: 20 }, geometry: { preset: 'star5' }, effects }] };
  const { content } = trip([paragraph([embed({ type: 'drawing', drawing: canvas })])]).body.blocks[0] as Paragraph;
  expect((content[0]!.embed as InlineDrawing).drawing).toMatchObject({ background, children: [{ geometry: { preset: 'star5' }, effects }] });
});
it('writes the line around a picture in the text as a border, and beside it what a border cannot say', () => {
  const picture = (line: object): Uint8Array => write(createDocument(text(paragraph([embed({ type: 'drawing', drawing: { type: 'picture', id: '1', frame: { x: 0, y: 0, width: 20, height: 10 }, image: { type: 'image', media: 'p' }, line } })])), { media }));
  const lineOf = (file: Uint8Array): unknown => ((read(file).body.blocks[0] as Paragraph).content[0]!.embed as InlineDrawing).drawing, black = { width: 1, fill: { type: 'solid', color: { rgb: '000000' } } }, odd = { width: 2, dash: 'sysDot', fill: { type: 'solid', color: { rgb: '123456' } } };
  expect(lineOf(picture(black))).toMatchObject({ line: black });
  expect(lineOf(picture(odd))).toMatchObject({ line: odd });
  expect(Buffer.from(open(picture(black), {}).streams.data!).subarray(46, 62).toString('hex')).toBe('08010100'.repeat(4));
});
it('writes a linked document as a field with its picture', () => {
  const drawing = { type: 'object', id: '1', frame: { x: 0, y: 0, width: 20, height: 10 }, program: 'Excel.Sheet.12', url: 'file:///C:\\My%20files\\a.xlsx!Sheet1!R1C1', image: { type: 'image', media: 'p' } };
  const { content } = trip([paragraph([embed({ type: 'drawing', drawing })])], { media }).body.blocks[0] as Paragraph;
  expect(content.map((inline) => inline.embed)).toMatchObject([{ type: 'fieldStart', instruction: 'LINK Excel.Sheet.12 "C:\\\\My files\\\\a.xlsx" "Sheet1!R1C1" \\a \\p' }, { type: 'drawing', drawing: { type: 'picture' } }, { type: 'fieldEnd' }]);
});
it('keeps what is on top on top, also if it is anchored earlier in the text', () => { // HappyBirthdayCard_TP10169560.dotx
  const at = (id: string, x: number, z: number): Inline => embed({ type: 'drawing', drawing: picture(id), anchor: { x: { relativeTo: 'page', offset: x }, y: { relativeTo: 'page', offset: 0 }, wrap: 'none', z } });
  const found = inlines(trip([paragraph([at('1', 10, 900), at('2', 20, 5), at('3', 30, 70)])], { media })).map(({ embed: made }) => (made as unknown as { anchor: { x: { offset: number }; z: number } }).anchor);
  expect(found.map(({ x }) => x.offset)).toEqual([10, 20, 30]);
  expect(found.toSorted((a, b) => a.z - b.z).map(({ x }) => x.offset)).toEqual([20, 30, 10]);
});
it('keeps a picture in the line that is only a link', () => { // shp-inline-shape-access.docx
  const image = { type: 'image', url: 'file:///truth.png' }, linked = { type: 'picture', id: '1', frame: { x: 0, y: 0, width: 77, height: 110 }, image };
  expect(inlines(trip([paragraph([embed({ type: 'drawing', drawing: linked })])]))).toMatchObject([{ embed: { drawing: { type: 'picture', frame: { width: 77, height: 110 }, image } } }]);
});
it('keeps the sides of a picture in the line that lies on its side: there is no anchor for the box it covers', () => { // tdf143475_rotatedWord2007imageInline.docx
  const frame = { x: 0, y: 0, width: 170, height: 57, rotation: 75 }, [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: { ...picture('1'), frame } })])], { media }));
  expect(made).toMatchObject({ embed: { drawing: { frame } } });
});
it('writes pictures in the line and beside the text', () => {
  const document = trip([paragraph([
    embed({ type: 'drawing', drawing: picture('1') }), embed({ type: 'drawing', drawing: picture('2'), anchor: { x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'square' } }),
  ])], { media });
  const [inline, floating] = inlines(document).map((made) => made.embed as unknown as { drawing: { frame: object; image: { media: string } }; anchor?: object });
  expect(inline).toMatchObject({ drawing: { type: 'picture', frame: { width: 40, height: 30 } } });
  expect(inline!.anchor).toBeUndefined();
  expect(floating).toMatchObject({ drawing: { type: 'picture', frame: { width: 40, height: 30 } }, anchor: { x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'square' } });
  for (const { drawing } of [inline!, floating!]) expect(document.media[drawing.image.media]!.data).toEqual(PIXEL);
});
it('writes shapes with text in them, in the text and in headers', () => {
  const box = (id: string, inside: string): Inline => embed({ type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, text: text(inside) }, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' } });
  const document = trip([paragraph([run('a'), box('1', 'first'), box('2', 'second')])], { section: { ...createDocument().section, headers: { default: 'h' } }, headers: { h: text(paragraph([box('3', 'third')])) } });
  const boxes = (content: readonly Inline[]): string[] => content.flatMap(({ embed: made }) => (made?.type === 'drawing' ? words((made as unknown as { drawing: { text: RichText } }).drawing.text) : []));
  expect(boxes(inlines(document))).toEqual(['first', 'second']);
  const [header] = Object.values(document.headers);
  expect(boxes((header!.blocks[0] as Extract<Block, { type: 'paragraph' }>).content)).toEqual(['third']);
});
it('keeps every text box attached to its own shape when a group repeats id zero (tdf#147126)', () => {
  const frame = { x: 0, y: 0, width: 200, height: 40 }, labels = ['one', 'two', 'three'];
  const children = labels.map((label, i) => ({ type: 'shape', id: '0', frame: { ...frame, x: i * 70, width: 60 }, geometry: { preset: 'rect' }, text: text(label) }));
  const group = { type: 'group', id: '0', frame, inner: frame, children }, anchor = { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' };
  const [box] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: group, anchor })])]));
  expect(box!.embed).toMatchObject({ drawing: { type: 'group', children: labels.map((label) => ({ text: { blocks: [{ content: [{ text: label }] }] } })) } });
});
it('gives repeated shapes separate records and keeps a label even when it fits the group exactly', () => {
  const frame = { x: 0, y: 0, width: 200, height: 40 }, shape = { type: 'shape', id: '0', frame, geometry: { preset: 'rect' }, text: text('label') };
  const effects = { glow: { radius: 5, color: { rgb: 'FFFF00' } } };
  const group = { type: 'group', id: 'g', frame, inner: frame, children: [{ ...shape, effects, textFrame: frame, textFlow: { id: 'f', part: 0 } }, shape, shape] };
  const anchor = { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' };
  const next = { type: 'shape', id: 'next', frame, geometry: shape.geometry, textFlow: { id: 'f', part: 1 } };
  const [box, end] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: group, anchor }), embed({ type: 'drawing', drawing: next, anchor })])]));
  const label = { text: { blocks: [{ content: [{ text: 'label' }] }] } };
  expect(box!.embed).toMatchObject({ drawing: { type: 'group', children: [{ effects }, { ...label, textFlow: { part: 0 } }, label, label] } });
  expect(end!.embed).toMatchObject({ drawing: { textFlow: { part: 1 } } });
});
it('writes shapes on their side, of a size that depends on the page, and letters one can see through', () => {
  const anchor = { x: { relativeTo: 'column', offset: 50 }, y: { relativeTo: 'paragraph', offset: 90 }, wrap: 'none', width: { relativeTo: 'margin', percent: 0.5 }, height: { relativeTo: 'page', percent: 0.25 } };
  const color = { rgb: 'C0C0C0', changes: [['alpha', 0.5]] }, shape = {
    type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 30, rotation: 90 }, geometry: { preset: 'rect' }, body: { warp: { preset: 'textPlain' }, fromWordArt: true },
    text: text(paragraph([run('DRAFT', { color: color as never })])),
  };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: shape, anchor })])])), content = [{ text: 'DRAFT', props: { color } }];
  expect(made!.embed).toMatchObject({ drawing: { frame: shape.frame, text: { blocks: [{ content }] } }, anchor });
});
it('ends the text of a shape with a mark more, and does not read it as a paragraph', () => {
  const box = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 30 }, geometry: { preset: 'rect' }, text: text('Boxed') }, anchor = { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' };
  const blocks = [paragraph([embed({ type: 'drawing', drawing: box, anchor })])], [made] = inlines(trip(blocks));
  expect(words((made!.embed as unknown as { drawing: { text: RichText } }).drawing.text)).toEqual(['Boxed']);
  expect(Buffer.from(write(createDocument(text(...blocks)))).includes(Buffer.from('Boxed\r\r\r\r', 'utf16le'))).toBe(true); // these, that of the text without a shape, and the last of the file
});
it('says of a drawing with text around it that nothing is kept free, which would not be so otherwise', () => {
  const anchor = { x: { relativeTo: 'column', offset: 50 }, y: { relativeTo: 'paragraph', offset: 90 }, wrap: 'square' }, drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 30 }, geometry: { preset: 'rect' } };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing, anchor })])]));
  expect(made!.embed).toMatchObject({ margin: { top: 0, right: 0, bottom: 0, left: 0 } });
});
it('writes charts as shapes, with the chart beside them', () => {
  const chart = createChart('column', { series: [{ name: { values: ['Sold'] }, values: { values: [1, 2, 3] } }], categories: { values: ['a', 'b', 'c'] } }), drawing = { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 300, height: 200 }, chart };
  const lost: string[] = [], data = write(createDocument(text(paragraph([embed({ type: 'drawing', drawing })]))), false, { onWarning: ({ message }) => lost.push(message) });
  expect(inlines(read(data)).find(({ embed: own }) => own?.type === 'drawing')?.embed).toMatchObject({ drawing: { type: 'chart', frame: drawing.frame, chart: { series: [{}] } } });
  expect(Buffer.from(data).includes(Buffer.from('Sold', 'utf16le'))).toBe(true);
  expect(lost).toEqual([]);
});
it('gives a chart the theme of the document as its own, for the colors that it does not say', () => {
  const drawing = { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 300, height: 200 }, chart: createChart('column', { series: [{ values: { values: [1] } }] }) }, { theme, settings } = createDocument();
  const colors = { ...theme.colors, accent1: { rgb: '112233' } }, colorMap = { bg1: 'dk1', tx1: 'lt1' } as const;
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing })])], { theme: { ...theme, colors }, settings: { ...settings, colorMap } }));
  expect(made!.embed).toMatchObject({ drawing: { chart: { theme: { colors: { accent1: { rgb: '112233' } }, minor: { latin: theme.minor.latin } }, colorMap } } });
});
it('writes a shape that is not seen for ink without a picture, with the ink beside it', () => {
  const lost: string[] = [], drawing = { type: 'ink', id: '1', frame: { x: 0, y: 0, width: 30, height: 20 }, data: 'ink' };
  const data = write(createDocument(text(paragraph([embed({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' } })])), { media: { ink: { type: 'application/inkml+xml', data: new Uint8Array(4) } } } as never), false, { onWarning: ({ message }) => lost.push(message) });
  expect(inlines(read(data))).toMatchObject([{ embed: { drawing: { frame: drawing.frame } } }]);
  expect(lost).toHaveLength(1);
});
it('writes the looks and the color of text that a shape has from its style', () => {
  const style = { line: { index: 1, color: { rgb: '112233' } }, fill: { index: 1, color: { rgb: 'AABBCC' } }, effect: { index: 0 }, font: { role: 'minor', color: { theme: 'lt1' } } };
  const drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, style, text: text(paragraph([run('white'), run('red', { color: { rgb: 'FF0000' } })])) };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' } })])]));
  expect(made!.embed).toMatchObject({ drawing: { style: { ...style, font: { role: 'minor', color: { rgb: 'FFFFFF' } } }, text: { blocks: [{ content: [{ props: { color: { rgb: 'FFFFFF' } } }, { props: { color: { rgb: 'FF0000' } } }] }] } } });
});
it('writes nothing where there can be no shape, and says so', () => {
  const lost: string[] = [], shape = embed({ type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' } } });
  const [, made] = inlines(read(write(createDocument(text(paragraph([run('a'), embed({ type: 'footnote', content: text(paragraph([run('b'), shape])) })]))), false, { onWarning: ({ message }) => lost.push(message) })));
  expect((made!.embed as unknown as { content: RichText }).content.blocks).toMatchObject([{ content: [{ text: 'b' }] }]);
  expect(lost).toHaveLength(1);
});
it('writes a picture beside the text of a note into that text, for there it has no other place', () => {
  const beside = embed({ type: 'drawing', drawing: picture('1'), anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' } });
  const [, note] = inlines(trip([paragraph([run('a'), embed({ type: 'footnote', content: text(paragraph([beside])) })])], { media }));
  expect((note!.embed as unknown as { content: RichText }).content.blocks).toMatchObject([{ content: [{ embed: { drawing: { type: 'picture' } } }] }]);
});
it('says where drawings are by the numbers that Word uses, not by those of the specification', () => {
  const at = (x: object, y: object): Inline => embed({ type: 'drawing', drawing: picture('1'), anchor: { x, y, wrap: 'square' } });
  const data = write(createDocument(text(paragraph([at({ relativeTo: 'page', align: 'center' }, { relativeTo: 'line', offset: 5 })])), { media }));
  const where = (): object => (inlines(read(data))[0]!.embed as InlineDrawing).anchor!, posrelh = Buffer.from(data).indexOf(Buffer.from([0x90, 3, 1, 0, 0, 0]));
  expect(where()).toMatchObject({ x: { relativeTo: 'page', align: 'center' }, y: { relativeTo: 'line', offset: 5 } });
  data[posrelh + 2] = 0;
  expect(where()).toMatchObject({ x: { relativeTo: 'margin', align: 'center' } });
  data[posrelh + 2] = 5;
  expect(where()).toMatchObject({ x: { relativeTo: 'rightMargin', align: 'center' } });
});
it('writes shapes that share a text', () => {
  const box = (id: string, part: number): Inline => embed({ type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, textFlow: { id: 'f', part }, ...(part === 0 && { text: text('shared') }) }, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' } });
  const made = inlines(trip([paragraph([box('2', 1), box('1', 0)])])).map((own) => (own.embed as unknown as { drawing: { textFlow: { id: string; part: number }; text?: RichText } }).drawing);
  expect(made.map(({ textFlow, text: own }) => [textFlow.part, own && words(own)])).toEqual([[1, undefined], [0, ['shared']]]);
  expect(made[0]!.textFlow.id).toBe(made[1]!.textFlow.id);
});
it('links the surviving boxes consecutively in reading order without crossing between the text and headers', () => {
  const frame = { x: 0, y: 0, width: 100, height: 40 }, geometry = { preset: 'rect' };
  const box = (id: string, part: number, z: number): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame, geometry, textFlow: { id: 'flow', part }, ...(part === 0 && { text: text('start') }) },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none', z },
  });
  const doc = trip([paragraph([box('a', 0, 1), box('c', 65535, 0), box('b', 7, 2)])], {
    section: { ...createDocument().section, headers: { default: 'h' } }, headers: { h: text(paragraph([box('d', 1, 0)])) },
  });
  expect(inlines(doc).map(({ embed: made }) => (made as InlineDrawing).drawing)).toMatchObject([{ textFlow: { part: 0 } }, { textFlow: { part: 2 } }, { textFlow: { part: 1 } }]);
  const [header] = Object.values(doc.headers);
  expect((header!.blocks[0] as Paragraph).content[0]!.embed).not.toHaveProperty('drawing.textFlow');
});
it('takes a box that is its own next one, as Word writes them, for one alone', () => {
  const box = (id: string, part: number): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, textFlow: { id: 'f', part }, ...(part === 0 && { text: text('shared') }) },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' },
  });
  const data = write(createDocument(text(paragraph([box('1', 0), box('2', 1)])))), at = Buffer.from(data).indexOf(Buffer.from([0x8a, 0, 2, 4, 0, 0])); // hspNext: 0x402
  const first = (): object => (inlines(read(data))[0]!.embed as unknown as { drawing: object }).drawing;
  expect(first()).toHaveProperty('textFlow');
  data[at + 2] = 1;
  expect(first()).not.toHaveProperty('textFlow');
});
it('writes the text of each box that begins a flow, though a copied box has the same id', () => {
  const box = (id: string, part: number, content?: string): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, textFlow: { id: 'f', part }, ...(content && { text: text(content) }) },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' },
  });
  const made = inlines(trip([paragraph([box('1', 0, 'one'), box('2', 0, 'two'), box('3', 1)])])).map((own) => (own.embed as unknown as { drawing: { textFlow?: { part: number }; text?: RichText } }).drawing);
  expect(made.map(({ textFlow, text: own }) => [textFlow?.part, own && words(own)])).toEqual([[undefined, ['one']], [0, ['two']], [1, undefined]]);
});
it('puts the text of a shape into the line where no shape can be', () => {
  const box = (id: string, content: RichText): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, text: content },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' },
  });
  const [made] = inlines(trip([paragraph([box('1', text(paragraph([run('before '), box('2', text('one', '', 'two')), run('after')])))])]));
  expect(words((made!.embed as unknown as { drawing: { text: RichText } }).drawing.text)).toEqual(['before one\vtwo\vafter']);
});
it('writes the drawings of a header once for each section that has it', () => {
  const headers = { default: 'h' }, { headers: made } = trip([paragraph('one', { section: { ...createDocument().section, width: 400, height: 500, headers } } as never), 'two'], {
    section: { ...createDocument().section, headers }, headers: { h: text(paragraph([embed({ type: 'drawing', drawing: picture('1'), anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' } })])) }, media,
  });
  expect(Object.values(made).map(({ blocks }) => (blocks[0] as Extract<Block, { type: 'paragraph' }>).content.length)).toEqual([1, 1]);
});
it('reads the chart of an embedded graph', () => {
  const records = new RecordWriter(), nested = (write: () => void): void => { records.record(C.Begin); write(); records.record(C.End); };
  writeBof(records, 5);
  records.record(RECORD.EOF);
  writeBof(records, 0x8000);
  records.record(0x1052, (out) => out.u32(0)); // the sheet of the graph, and a number in it
  records.record(RECORD.Number, (out) => out.u16(1).u16(1).u8(0).u16(0).f64(12));
  records.record(C.Chart, (out) => out.zeros(16));
  nested(() => {
    records.record(C.Series, (out) => out.zeros(12));
    nested(() => records.record(C.BRAI, (out) => out.u8(1).u8(2).u16(0).u16(0).u16(1)));
    records.record(C.AxisParent, (out) => out.zeros(18));
    nested(() => { records.record(C.ChartFormat, (out) => out.zeros(20)); nested(() => records.record(C.Bar, (out) => out.zeros(6))); });
  });
  records.record(RECORD.EOF);
  const graph = { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: writeCfb({ entries: [['Workbook', records.out.copy()]] }) };
  const object = { type: 'object', id: '1', frame: { x: 0, y: 0, width: 40, height: 30 }, program: 'MSGraph.Chart.8', data: 'graph', image: { type: 'image', media: 'p' } };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: object })])], { media: { ...(media as object), graph } as never }));
  expect(made!.embed).toMatchObject({ drawing: { type: 'object', program: 'MSGraph.Chart.8', chart: { plots: [{ type: 'bar' }], series: [{ values: { values: [12] } }] } } });
});
it('writes embedded documents, old and new, with their picture', () => {
  const old = writeCfb({ clsid: '00020820-0000-0000-C000-000000000046', entries: [['Workbook', new Uint8Array([1, 2, 3])]] });
  const object = (id: string, data: string, program: string): Inline => embed({ type: 'drawing', drawing: { type: 'object', id, frame: { x: 0, y: 0, width: 40, height: 30 }, program, data, image: { type: 'image', media: 'p' } } });
  const document = trip([paragraph([object('1', 'o', 'Excel.Sheet.8'), object('2', 'n', 'Excel.Sheet.12')])], {
    media: { ...(media as object), o: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: old }, n: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: new Uint8Array([80, 75, 3, 4]) } } as never,
  });
  const made = inlines(document).map((own) => (own.embed as unknown as { drawing: { program: string; data: string; image: { media: string } } }).drawing);
  expect(made.map(({ program }) => program)).toEqual(['Excel.Sheet.8', 'Excel.Sheet.12']);
  expect(readStream(readCfb(document.media[made[0]!.data]!.data), 'Workbook')).toEqual(new Uint8Array([1, 2, 3]));
  expect(document.media[made[1]!.data]!.data).toEqual(new Uint8Array([80, 75, 3, 4]));
  expect(document.media[made[0]!.image.media]!.data).toEqual(PIXEL);
});
it('writes files of Office since 2007 as what they are, also of a program that is not known', () => {
  const office = 'application/vnd.openxmlformats-officedocument', kinds = [['PowerPoint.Slide.12', `${office}.presentationml.slide`], ['Excel.SheetMacroEnabled.12', 'application/vnd.ms-excel.sheet.macroEnabled.12'], ['Some.Program', `${office}.package`]] as const;
  const objects = kinds.map(([program], i) => embed({ type: 'drawing', drawing: { type: 'object', id: `${i}`, frame: { x: 0, y: 0, width: 40, height: 30 }, program, data: `d${i}`, image: { type: 'image', media: 'p' } } }));
  const document = trip([paragraph(objects)], { media: { ...(media as object), ...Object.fromEntries(kinds.map(([, type], i) => [`d${i}`, { type, data: new Uint8Array([80, 75, 3, i]) }])) } as never });
  const made = inlines(document).map((own) => (own.embed as unknown as { drawing: { program: string; data: string } }).drawing);
  expect(made.map(({ program, data }) => [program, document.media[data]!.type])).toEqual(kinds);
});
it('writes embedded documents beside the text as pictures whose text they are', () => {
  const old = writeCfb({ entries: [['Workbook', new Uint8Array([1, 2, 3])]] }), frame = { x: 0, y: 0, width: 40, height: 30 };
  const drawing = { type: 'object', id: '1', frame, program: 'Excel.Sheet.8', data: 'o', image: { type: 'image', media: 'p' } }, anchor = { x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'square' };
  const document = trip([paragraph([run('a'), embed({ type: 'drawing', drawing, anchor })])], { media: { ...(media as object), o: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: old } } as never });
  const made = inlines(document)[1]!.embed as unknown as { drawing: { data: string }; anchor: object };
  expect(made).toMatchObject({ drawing: { type: 'object', program: 'Excel.Sheet.8', frame: { width: 40, height: 30 } }, anchor: { wrap: 'square' } });
  expect(readStream(readCfb(document.media[made.drawing.data]!.data), 'Workbook')).toEqual(new Uint8Array([1, 2, 3]));
});
