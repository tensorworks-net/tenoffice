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

test('the space above, below and between paragraphs of a style is said together, for one of them resets the others', async () => {
  const List = { type: 'paragraph', name: 'List', paragraph: { spaceBefore: 3, contextualSpacing: true, indentStart: 36, indentFirst: -18 } };
  const document = createDocument([paragraph('a', { style: 'List', spaceAfter: 6 }), paragraph('b', { style: 'List', indentStart: 72 })]);
  const root = await written({ ...document, styles: { ...document.styles, List } as WordDocument['styles'] });
  const [one, two] = [...all(root, 'text:p')].map(({ attributes }) => styleOf(root, attributes['text:style-name'], 'paragraph'));
  expect(one).toMatchObject({ 'fo:margin-top': '3pt', 'fo:margin-bottom': '6pt', 'style:contextual-spacing': 'true' });
  expect(two).toMatchObject({ 'fo:margin-left': '72pt', 'fo:text-indent': '-18pt' });
});

test('a table with a share of the width as its own is as wide in a box of its own', async () => {
  const floating = { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 } }, document = createDocument([grid({ width: { percent: 0.5 }, floating } as Table['props']), paragraph('')]);
  const root = await written(document), { width, marginLeft, marginRight } = document.section, half = (width - marginLeft - marginRight) / 2;
  const [frame] = all(root, 'draw:frame'), [table] = all(root, 'table:table');
  expect(Number.parseFloat(frame!.attributes['svg:width'] ?? '')).toBeCloseTo(half, 1);
  expect(Number.parseFloat(styleOf(root, table!.attributes['table:style-name'], 'table')['style:width'] ?? '')).toBeCloseTo(half, 1);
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
