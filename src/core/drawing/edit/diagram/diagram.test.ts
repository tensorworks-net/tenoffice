import { expect, test } from 'vitest';
import { fixedFonts } from '../../../fonts/fixed-fonts.ts';
import type { Media } from '../../../document/document.ts';
import { applyAll, type Edit } from '../../../document/op.ts';
import { serialize } from '../../../package/xml.ts';
import { paragraphTag } from '../../../paint/tags.ts';
import { isParagraph, plainText, richText, type RichText } from '../../../text/text.ts';
import { diagramShapes } from '../../diagram/index.ts';
import { pointAt, placesOf, shownIn } from '../../diagram/showing.ts';
import { loadPresets } from '../../geometry/presets.ts';
import type { DiagramFrame, DiagramPoint, Drawing, Shape, ShapeStyle } from '../../model.ts';
import { OFFICE_THEME } from '../../office-theme.ts';
import { dataOf, openDiagram, readContent } from '../../ooxml/diagram-data.ts';
import type { DrawingEnvironment } from '../../paint/environment.ts';
import { asListStyle, shapeParagraphs } from '../../paint/paragraphs.ts';
import { textBox, ungroup } from '../index.ts';
import { addPoint, DIAGRAM_COLORS, DIAGRAM_LAYOUTS, DIAGRAM_STYLES, diagramFromText, insertDiagram, looksOf, pointPath, pointsOfText, resetDiagram, setColors, setLayout, setPointLook, setReversed, setStyle, textFromDiagram, textOfPoints, type DiagramSelection } from './index.ts';

interface Page { readonly media: Readonly<Record<string, Media>>; readonly shapes: readonly Drawing[] }
const EMPTY: Page = { media: {}, shapes: [] }, FRAME = { x: 50, y: 50, width: 400, height: 300 }, environment: DrawingEnvironment = {
  fonts: fixedFonts(), theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors }, presets: await loadPresets(),
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle(defaults)], box }, environment),
};
const points = (...names: string[]): DiagramPoint[] => names.map((name) => { const level = name.lastIndexOf('>') + 1; return { id: name, level, text: richText(name.slice(level)) }; });
const inserted = (layout: string, ...names: string[]) => { const { ops, selection } = insertDiagram(EMPTY, ['shapes'], FRAME, { layout }, points(...names)); return { page: applyAll(EMPTY, ops), selection }; };
const diagramOf = ({ shapes: [shape] }: Page): DiagramFrame => shape as DiagramFrame;
const shown = (page: Page) => diagramShapes(diagramOf(page), page.media, environment);
const after = <S>(page: Page, { ops }: Edit<S>): Page => applyAll(page, ops);
const textsIn = (page: Page): string[] => shown(page).flatMap(({ text }) => (text ? [plainText(text)] : []));

test('every layout shows what a new diagram says, in every color and style', () => {
  for (const { id } of DIAGRAM_LAYOUTS) expect(textsIn(inserted(id, 'One', '>Two', '>Three').page).join('\n').split('\n').sort(), id).toEqual(['One', 'Three', 'Two']);
  const { page, selection } = inserted('default', 'One', 'Two');
  for (const { id } of DIAGRAM_COLORS) expect(shown(after(page, setColors(page, selection, id))), id).toHaveLength(2);
  for (const { id } of DIAGRAM_STYLES) expect(shown(after(page, setStyle(page, selection, id)))[0]!.style?.fill?.index, id).toBeGreaterThan(0);
});

test('hexagons fit into each other, for each row is as wide as the whole and not as what is in it', () => {
  // As PowerPoint draws them, on a page of 288 by 216.
  const theirs = [121.8, 198.7, 46.6, 84.1, 0, 159.2, 121.8, 198.7, 46.6];
  shown(inserted('AlternatingHexagons', 'One', 'Two', 'Three').page).forEach(({ frame }, i) => { expect((frame!.x * 288) / FRAME.width).toBeCloseTo(theirs[i]!, 0); });
});

test('letters are never so large that a word would be broken', () => {
  // At one of these widths the word, eight letters half as wide as high, is as wide as there is room, or a little wider.
  for (let width = 400; width < 440; width++) {
    const { page } = inserted('hProcess3', 'One', 'Building', 'Two'), place = shown({ ...page, shapes: [{ ...diagramOf(page), frame: { ...FRAME, width } }] })[2]! as Shape;
    const size = place.text!.blocks.filter(isParagraph)[0]!.content[0]!.props!.size!;
    expect(4 * size, `${width}`).toBeLessThanOrEqual(place.frame!.width + 0.01);
  }
});

test('along an arrow the words are at its height, also where there is more below them', () => {
  const middle = (page: Page) => (place: number): number => { const { y, height } = shown(page)[place]!.frame!; return Math.round(y + height / 2); };
  for (const names of [['One', 'Two'], ['One', '>Three', 'Two']]) {
    const at = middle(inserted('hProcess3', ...names).page), below = names.length - 2;
    expect([at(1), at(2 + below)], names.join()).toEqual([at(0), at(0)]);
  }
});

test('generated SmartArt paragraphs keep distinct tags across layouts of the same drawing', () => { // SmartArt.docx, SmartArt1.docx
  const { page } = inserted('default', 'One', 'Two');
  const tags = (sheet: Page) => shown(sheet).flatMap(({ text }) => text?.blocks.map(paragraphTag) ?? []);
  const first = tags(page);
  expect(first).toHaveLength(2);
  expect(new Set(first).size).toBe(2);
  expect(tags(page)).toEqual(first);
  expect(tags({ ...page, shapes: [{ ...diagramOf(page) }] }).some((tag) => first.includes(tag))).toBe(false);
});

test('a new diagram has empty points to begin with, and the first is selected', () => {
  const { ops, selection } = insertDiagram(EMPTY, ['shapes'], FRAME, { layout: 'orgChart1' }), { content } = diagramOf(applyAll(EMPTY, ops));
  expect(content!.points.map(({ level, assistant }) => `${level}${assistant ? '*' : ''}`)).toEqual(['0', '1*', '1', '1', '1']);
  expect(selection).toEqual({ diagram: { path: ['shapes', 0] }, points: [{ path: ['shapes', 0, 'content', 'points', 0] }] });
});

test('layout, colors and direction are changed, and nothing happens where they are the same', () => {
  const { page, selection } = inserted('default', 'One', 'Two');
  const changed = after(page, setLayout(page, selection, 'process1'));
  expect(looksOf(changed, selection)).toEqual({ layout: 'process1', colors: 'accent1_2', style: 'simple1' });
  expect(shown(changed)).toHaveLength(3); // with an arrow
  expect(setLayout(changed, selection, 'process1').ops).toEqual([]);
  const red = after(changed, setColors(changed, selection, 'accent2_2'));
  expect(shown(red)[0]!.style!.fill!.color).toEqual({ theme: 'accent2' });
  const [first, , second] = shown(after(red, setReversed(red, selection, true)));
  expect(first!.frame!.x).toBeGreaterThan(second!.frame!.x);
});

test('looks of single points and of letters are taken back', () => {
  const { page, selection } = inserted('default', 'One', 'Two'), fill = { type: 'solid', color: { rgb: 'FF0000' } } as const;
  const colored = after(page, setPointLook(page, selection, { fill }));
  expect(shown(colored).map((shape) => shape.fill)).toEqual([fill, undefined]);
  const bold: RichText = { blocks: [{ type: 'paragraph', props: { align: 'end' }, content: [{ text: 'One', props: { bold: true, link: { url: 'http://a.b' } } }] }] };
  const loud = applyAll(colored, [{ path: [...pointPath(['shapes', 0], 0), 'text'], set: bold }]);
  const plain = diagramOf(after(loud, resetDiagram(loud, selection))).content!.points[0]!;
  expect(plain).toEqual({ id: 'One', level: 0, text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'One', props: { link: { url: 'http://a.b' } } }] }] } });
});

test('the style chosen for a single point is what its shape has, and is in the data', () => {
  const { page, selection } = inserted('default', 'One', 'Two'), accent = { theme: 'accent4' } as const, style: ShapeStyle = { line: { index: 3, color: accent }, fill: { index: 2, color: accent }, effect: { index: 1, color: accent }, font: { role: 'minor', color: { theme: 'dk1' } } };
  const styled = after(page, setPointLook(page, selection, { style })), [one, two] = shown(styled), open = openDiagram(diagramOf(styled), styled.media);
  expect([one!.style, one!.line]).toEqual([style, undefined]);
  expect(two!.style).not.toEqual(style);
  expect(readContent(dataOf(diagramOf(styled), open), open.read).points.map(({ look }) => look)).toEqual([{ style }, undefined]);
  const plain = after(styled, setPointLook(styled, selection, { style: null }));
  expect(serialize(dataOf(diagramOf(plain), openDiagram(diagramOf(plain), plain.media))!)).not.toContain('dgm:style');
});

test('a text becomes a diagram and the diagram a text', () => {
  const text: RichText = { blocks: [['One', 0], ['', 0], ['Deep', 3], ['Two', 0]].map(([word, level]) => ({ type: 'paragraph', props: level ? { level: level as number } : {}, content: word ? [{ text: word as string, props: {} }] : [] })) };
  expect(pointsOfText(text).map(({ level, text: said }) => `${level} ${plainText(said)}`)).toEqual(['0 One', '1 Deep', '0 Two']);
  const page: Page = { media: {}, shapes: [{ ...textBox(FRAME, text), id: '7' }] }, edit = diagramFromText(page, ['shapes', 0], { layout: 'vList2' })!, made = after(page, edit);
  expect(diagramOf(made)).toMatchObject({ type: 'diagram', id: '7', frame: FRAME });
  expect(textsIn(made)).toEqual(['One', 'Deep', 'Two']);
  const back = after(made, textFromDiagram(made, edit.selection)).shapes[0] as Extract<Drawing, { type: 'shape' }>;
  expect(back.text!.blocks.filter(isParagraph).map(({ props: { level = 0 } }) => level)).toEqual([0, 1, 0]);
  expect(diagramFromText(page, ['shapes', 1])).toBeUndefined();
  expect(textOfPoints(points('A', '>B')).blocks).toMatchObject([{ props: {} }, { props: { level: 1 } }]);
});

test('an edited diagram is taken apart into the shapes it is laid out as', () => {
  const { page, selection } = inserted('default', 'One', 'Two'), more = after(page, addPoint(page, selection, 'after', richText('New')));
  expect(ungroup(more, { drawings: [{ path: ['shapes', 0] }] }).ops).toEqual([]);
  const [group] = after(more, ungroup(more, { drawings: [{ path: ['shapes', 0] }] }, { shapesOf: () => shown(more) })).shapes;
  expect(group).toMatchObject({ type: 'group', frame: FRAME, children: [{ type: 'shape' }, { text: richText('New') }, {}].map(({ type }) => ({ type: type ?? 'shape' })) });
});

test('places in the text of a shape and in the points it shows lead to each other', () => {
  const { page } = inserted('vList5', 'One', '>Two', '>Three', 'Four'), diagram = diagramOf(page), shapes = shown(page), list = shapes.find(({ text }) => text && plainText(text) === 'Two\nThree')!, map = shownIn(diagram, page.media);
  expect(pointAt(diagram, map, { shape: list.id, offset: 2 })).toEqual({ point: 1, offset: 2 });
  expect(pointAt(diagram, map, { shape: list.id, offset: 5 })).toEqual({ point: 2, offset: 1 });
  expect(placesOf(diagram, map, { point: 2, offset: 1 })).toEqual([{ shape: list.id, offset: 5 }]);
  expect(shapes.filter(({ text }) => text).every(({ id }) => map.has(id))).toBe(true);
});

test('nothing happens to what is not a diagram', () => {
  const page: Page = { media: {}, shapes: [{ ...textBox(FRAME, 'a'), id: '7' }] }, selection: DiagramSelection = { diagram: { path: ['shapes', 0] }, points: [] };
  for (const edit of [addPoint(page, selection), setLayout(page, selection, 'default'), setReversed(page, selection, true), resetDiagram(page, selection), textFromDiagram(page, selection)]) expect(edit.ops).toEqual([]);
  expect(() => setLayout(inserted('default', 'A').page, selection, 'nonsense')).toThrow("There is no layout 'nonsense'");
});
