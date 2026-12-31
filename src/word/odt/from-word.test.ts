// What a document of Word's has to say differently as OpenDocument, for LibreOffice to show it as Word does.
import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { child, elements, isElement, parseXml, textContent, type XmlElement } from '../../core/package/xml.ts';
import { paragraph, richText, type Block, type Embed, type Inline, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing, Table, WordDocument } from '../model.ts';
import { fodt, odt } from './index.ts';

const embed = (one: object): Inline => ({ embed: one as Embed, props: {} });
const written = async (document: WordDocument): Promise<XmlElement> => parseXml(new TextDecoder().decode(await fodt.write!(document) as Uint8Array));
function* all(element: XmlElement, name: string): Generator<XmlElement> {
  if (element.name === name) yield element;
  for (const node of element.children) if (isElement(node)) yield* all(node, name);
}
// The properties of the style of that name.
const styleOf = (root: XmlElement, name: string | undefined, part: string): XmlElement['attributes'] => {
  const style = [...all(root, 'style:style')].find(({ attributes }) => attributes['style:name'] === name);
  return child(style, `style:${part}-properties`)?.attributes ?? {};
};
const drawn = (drawing: Drawing): Paragraph => paragraph([embed({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'none' } })]);
const grid = (props: Table['props'] = {}): Table => ({ type: 'table', block: true, props, columns: [20, 20], rows: [{ props: {}, cells: ['a', 'b'].map((said) => ({ props: {}, content: { blocks: [paragraph(said)] } })) }] });

test('linked Word boxes get distinct names in a group even if they shared one (tdf#73499)', async () => {
  const frame = { x: 0, y: 0, width: 60, height: 40 }, inner = { ...frame, width: 120 };
  const box = (part: number): Shape => ({ type: 'shape', id: String(part), frame: { ...frame, x: part ? 60 : 0 }, name: 'Box', geometry: { preset: 'rect' },
    textBox: true, body: { warp: { preset: 'textNoShape' } }, textFlow: { id: 'f', part }, ...(!part && { text: richText('together') }) });
  const group: Drawing = { type: 'group', id: 'g', frame: inner, inner, children: [box(0), box(1)] };
  const document = createDocument([drawn(group)]), root = await written(document), frames = [...all(root, 'draw:frame')];
  expect(frames).toHaveLength(2);
  expect(frames[0]!.attributes['draw:name']).not.toBe(frames[1]!.attributes['draw:name']);
  expect(child(frames[0]!, 'draw:text-box')!.attributes['draw:chain-next-name']).toBe(frames[1]!.attributes['draw:name']);
  const back = await odt.read!(await odt.write!(document));
  expect((back.body.blocks[0] as Paragraph).content[0]!.embed).toMatchObject({ drawing: { type: 'group', children: [{ textFlow: { part: 0 } }, { textFlow: { part: 1 } }] } });
});

test('a field whose text is not what its property says keeps the text', async () => {
  const field = (instruction: string, shown: string): Paragraph => paragraph([embed({ type: 'fieldStart', instruction }), { text: shown, props: {} }, embed({ type: 'fieldEnd' })]);
  const fields = [field('AUTHOR', 'Ada'), field('TITLE', 'Old'), field('DOCPROPERTY Company', 'Works'), field('TITLE', 'New')];
  const write = async (properties: WordDocument['properties']) => {
    const root = await written({ ...createDocument(fields), properties });
    return ['text:initial-creator', 'text:title', 'text:user-defined'].flatMap((name) => [...all(root, name)]).filter(({ children }) => children.length).map((element) => `${textContent(element)} ${element.attributes['text:fixed'] ?? ''}`.trim());
  };
  expect(await write({ title: 'New', author: 'Ada', company: 'Works', created: new Date(0).toISOString() } as WordDocument['properties'])).toEqual(['Ada', 'Old true', 'New', 'Works']);
  expect(await write({ title: 'New', author: 'Ada' })).toEqual(['Ada true', 'Old true', 'New', 'Works true']); // LibreOffice shows no author without a date
});

test('first and last style references in OpenDocument use the style display name', async () => {
  const fields = ['STYLEREF 1 \\s', 'STYLEREF 1 \\w \\l \\t', 'STYLEREF "Body Text"'].map((instruction) =>
    paragraph([embed({ type: 'fieldStart', instruction }), { text: 'old', props: {} }, embed({ type: 'fieldEnd' })]));
  const doc = createDocument(fields);
  const root = await written({ ...doc, styles: { ...doc.styles, BodyText: { type: 'paragraph', name: 'Body Text' } } });
  expect([...all(root, 'text:chapter')][0]!.attributes).toMatchObject({ 'text:display': 'plain-number', 'text:outline-level': '1' });
  expect([...all(root, 'loext:style-ref')].map((node) => node.attributes)).toMatchObject([
    { 'text:ref-name': 'Heading 1', 'text:reference-format': 'number-all-superior', 'loext:reference-from-bottom': 'true', 'loext:reference-hide-non-numerical': 'true' },
    { 'text:ref-name': 'Text body', 'text:reference-format': 'text' },
  ]);
});

test('links in a table of contents do not have the look of links', async () => {
  const Hyperlink = { type: 'character', name: 'Hyperlink', character: { underline: { style: 'single' } } }, link = { url: 'https://example.com' };
  const blocks = [
    paragraph([embed({ type: 'fieldStart', instruction: 'TOC \\h' }), { text: 'One', props: { style: 'Hyperlink', link: { anchor: 'one' } } }]), paragraph([embed({ type: 'fieldEnd' })]), paragraph([{ text: 'Two', props: { style: 'Hyperlink', link } }]),
  ];
  const document = createDocument(blocks), root = await written({ ...document, styles: { ...document.styles, Hyperlink } as unknown as WordDocument['styles'] });
  expect([...all(root, 'text:a')].map((element) => [textContent(element), element.attributes['text:style-name']])).toEqual([['One', ''], ['Two', 'Internet_20_link']]);
});

test('the space above, below and between paragraphs of a style is said together, for one of them resets the others', async () => {
  const List = { type: 'paragraph', name: 'List', paragraph: { spaceBefore: 3, contextualSpacing: true, indentStart: 36, indentFirst: -18 } };
  const document = createDocument([paragraph('a', { style: 'List', spaceAfter: 6 }), paragraph('b', { style: 'List', indentStart: 72 })]);
  const root = await written({ ...document, styles: { ...document.styles, List } as WordDocument['styles'] });
  const [one, two] = [...all(root, 'text:p')].map(({ attributes }) => styleOf(root, attributes['text:style-name'], 'paragraph'));
  expect(one).toMatchObject({ 'fo:margin-top': '3pt', 'fo:margin-bottom': '6pt', 'style:contextual-spacing': 'true' });
  expect(two).toMatchObject({ 'fo:margin-left': '72pt', 'fo:text-indent': '-18pt' });
});

test('automatic space is none at the edges of a cell and between the items of a list', async () => {
  const auto = { spaceBefore: 'auto', spaceAfter: 'auto' } as const, inCell = { ...grid(), rows: [{ props: {}, cells: [{ props: {}, content: { blocks: [paragraph('a', auto), paragraph('b', auto)] } }] }] } as Table;
  const root = await written(createDocument([inCell, paragraph('c', auto)]));
  const spaces = [...all(root, 'text:p')].map(({ attributes }) => styleOf(root, attributes['text:style-name'], 'paragraph')).map((style) => [style['fo:margin-top'], style['fo:margin-bottom']]);
  expect(spaces).toEqual([['0pt', '14pt'], ['14pt', '0pt'], ['14pt', '0pt']]);
});

test('what is at the end of a paragraph, a page break, is before the next', async () => {
  const breaksIn = async (blocks: readonly Block[], compatibility: WordDocument['settings']['compatibility'] = {}) => {
    const document = createDocument(blocks), root = await written({ ...document, settings: { ...document.settings, compatibility } });
    return [...all(root, 'text:p')].map((element) => `${styleOf(root, element.attributes['text:style-name'], 'paragraph')['fo:break-before'] === 'page' ? 'break ' : ''}${textContent(element)}`);
  };
  expect(await breaksIn([paragraph('a'), paragraph('\f'), paragraph('b')])).toEqual(['a', '', 'break b']);
  expect(await breaksIn([paragraph('a\f'), paragraph('b')], { splitPgBreakAndParaMark: true })).toEqual(['a', 'break ', 'b']);
  expect(await breaksIn([paragraph('a\f')])).toEqual(['a', 'break ']);
  expect(await breaksIn([paragraph('\fa'), paragraph('b')])).toEqual(['break a', 'b']);
  const table = await written(createDocument([paragraph('a\f'), grid(), paragraph('b')]));
  expect(styleOf(table, [...all(table, 'table:table')][0]!.attributes['table:style-name'], 'table')['fo:break-before']).toBe('page');
});

test('what the numbers of a list look like is a style, and text of no color takes it from what is behind', async () => {
  const levels = [{ format: 'decimal', text: '%1.', start: 1, character: { bold: true } }, { format: 'decimal', text: '%2.', start: 1, character: { bold: true } }, { format: 'decimal', text: '%3.', start: 1 }];
  const document = createDocument([paragraph('a', { list: { id: '1', level: 0 } })]);
  const root = await written({ ...document, listDefinitions: { 1: { levels } }, lists: { 1: { definition: '1' } } } as unknown as WordDocument);
  const names = [...all(root, 'text:list-level-style-number')].map(({ attributes }) => attributes['text:style-name']);
  expect(names).toEqual(['ListLabel_20_1', 'ListLabel_20_1', undefined]);
  expect(styleOf(root, names[0], 'text')).toMatchObject({ 'fo:font-weight': 'bold' });
  const usual = [...all(root, 'style:default-style')].find(({ attributes }) => attributes['style:family'] === 'paragraph');
  expect(child(usual, 'style:text-properties')?.attributes).toMatchObject({ 'style:use-window-font-color': 'true' });
});

test('a frame that a style puts its paragraphs in is there', async () => {
  const Envelope = { type: 'paragraph', name: 'Envelope', paragraph: { frame: { width: 100, x: { relativeTo: 'page', align: 'center' } } } }, document = createDocument([paragraph('a', { style: 'Envelope' }), paragraph('b')]);
  const root = await written({ ...document, styles: { ...document.styles, Envelope } as WordDocument['styles'] });
  expect([...all(root, 'draw:text-box')].map(textContent)).toEqual(['a']);
});

test('a drawing in a cell goes by the cell and not by the page', async () => {
  const shape: Shape = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 20, height: 9 }, geometry: { preset: 'rect' } };
  const inCell = paragraph([embed({ type: 'drawing', drawing: shape, anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'page', offset: 2 }, wrap: 'square' } })]);
  const root = await written(createDocument([{ ...grid(), rows: [{ props: {}, cells: [{ props: {}, content: { blocks: [inCell] } }] }] } as Table]));
  expect(styleOf(root, [...all(root, 'draw:custom-shape')][0]!.attributes['draw:style-name'], 'graphic')).toMatchObject({ 'style:vertical-rel': 'page-content', 'style:flow-with-text': 'true' });
});

test('the spaces of justified lines may shrink from Word 2013 on', async () => {
  const minimum = async (compatibilityMode: string) => {
    const document = createDocument([paragraph('a', { align: 'justify' })]), root = await written({ ...document, settings: { ...document.settings, compatibility: { compatibilityMode } } });
    return styleOf(root, [...all(root, 'text:p')][0]!.attributes['text:style-name'], 'paragraph')['loext:word-spacing-minimum'];
  };
  expect([await minimum('14'), await minimum('15')]).toEqual([undefined, '75%']);
});

test('a table with a share of the width as its own is as wide in a box of its own', async () => {
  const floating = { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 } }, document = createDocument([grid({ width: { percent: 0.5 }, floating } as Table['props']), paragraph('')]);
  const root = await written(document), { width, marginLeft, marginRight } = document.section, half = (width - marginLeft - marginRight) / 2;
  const [frame] = all(root, 'draw:frame'), [table] = all(root, 'table:table');
  expect(Number.parseFloat(frame!.attributes['svg:width'] ?? '')).toBeCloseTo(half, 1);
  expect(Number.parseFloat(styleOf(root, table!.attributes['table:style-name'], 'table')['style:width'] ?? '')).toBeCloseTo(half, 1);
});

test('a table that floats goes into a box that goes on on the next page, and is one again when it is read', async () => {
  const floating = { x: { relativeTo: 'column', offset: 20 }, y: { relativeTo: 'paragraph', offset: 5 }, margin: { top: 0, bottom: 0, start: 9, end: 9 }, overlap: false } as const;
  const document = createDocument([paragraph('before'), grid({ width: 40, floating, cellMargins: { start: 5.4, end: 5.4 } }), paragraph('after')], { settings: { compatibility: { compatibilityMode: '14' } } } as object);
  const [frame] = all(await written(document), 'draw:frame'), back = await odt.read!(await odt.write!(document));
  expect(frame!.attributes).toMatchObject({ 'text:anchor-type': 'paragraph', 'loext:may-break-between-pages': 'true', 'svg:x': '14.6pt' }); // Word 2010 begins with the text at 20pt
  expect(back.body.blocks.map(({ type }) => type)).toEqual(['paragraph', 'table', 'paragraph']);
  expect((back.body.blocks[1] as Table).props).toMatchObject({ width: 40, floating: { ...floating, x: { relativeTo: 'column', offset: 14.6 } } });
});

test('shapes hold tables and take the styles of the text, as text boxes do', async () => {
  const shape: Shape = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 200, height: 90 }, geometry: { preset: 'ellipse' }, text: { blocks: [paragraph('in'), grid(), paragraph('')] } };
  const document = createDocument([drawn(shape)]), root = await written(document), [element] = all(root, 'draw:custom-shape');
  expect([...elements(element)].map(({ name }) => name)).toEqual(['text:p', 'loext:table', 'text:p', 'draw:enhanced-geometry']);
  expect([...all(root, 'style:style')].find(({ attributes }) => attributes['style:name'] === element!.attributes['draw:style-name'])?.attributes['style:parent-style-name']).toBe('Frame');
  const back = await odt.read!(await odt.write!(document)), [{ embed: one } = {} as Inline] = (back.body.blocks[0] as Paragraph).content;
  const { geometry, text } = (one as InlineDrawing).drawing as Shape;
  expect([geometry, text?.blocks.map((block: Block) => block.type)]).toEqual([expect.objectContaining({ preset: 'ellipse' }), ['paragraph', 'table', 'paragraph']]);
});

test('a shape of OpenDocument that had no text frame gets none', async () => {
  const shape: Shape = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 60, height: 30 }, geometry: { preset: 'ellipse' }, text: richText('in') };
  const root = await written({ ...createDocument([drawn(shape)]), kept: { format: 'odf', parts: {} } });
  const [element] = all(root, 'draw:custom-shape');
  expect([...all(root, 'style:style')].find(({ attributes }) => attributes['style:name'] === element!.attributes['draw:style-name'])?.attributes['style:parent-style-name']).toBeUndefined();
});

test('switches that Word has too are written as the document has them', async () => {
  const document = createDocument(richText('a')), settings = { ...document.settings, compatibility: { ...document.settings.compatibility, ulTrailSpace: true } };
  const items = new Map([...all(await written({ ...document, settings }), 'config:config-item')].map((item) => [item.attributes['config:name'], textContent(item)]));
  expect([items.get('MsWordUlTrailSpace'), items.get('ForceTopAlignmentInCellWithFloatingAnchor')]).toEqual(['true', 'false']);
});

test('drawings are placed from above the space over their paragraph, and the tab after the number of a note stays', async () => {
  const shape: Drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 10, height: 10 }, geometry: { preset: 'rect' } };
  const note = embed({ type: 'footnote', content: { blocks: [paragraph([embed({ type: 'noteMark' }), { text: '\tSaid', props: {} }], { indentStart: 17, indentFirst: -17 })] } });
  const start = createDocument([drawn(shape), paragraph([note])]), root = await written(start);
  expect(styleOf(root, [...all(root, 'draw:custom-shape')][0]!.attributes['draw:style-name'], 'graphic')['style:vertical-rel']).toBe('paragraph');
  const [body] = all(root, 'text:note-body');
  expect([...all(body!, 'text:tab')]).toHaveLength(1);
  // Read again it is there once, and written then as well.
  const back = await fodt.read!(await fodt.write!(start)) as WordDocument, [again] = all(await written(back), 'text:note-body');
  const read: unknown = (back.body.blocks[1] as Paragraph).content[0]!.embed;
  expect((read as { content: { blocks: Paragraph[] } }).content.blocks[0]!.content.map(({ text = '' }) => text).join('')).toBe('\tSaid');
  expect([...all(again!, 'text:tab')]).toHaveLength(1);
});
