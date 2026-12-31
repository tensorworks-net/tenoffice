import { describe, expect, test } from 'vitest';
import { resolveColor } from '../../color.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { pathBounds } from '../../paint/bounds.ts';
import { IDENTITY, multiply, solid, transformPoint, translation, type GroupItem, type Item, type PathItem, type Scene, type TextItem } from '../../paint/scene.ts';
import { setEquations } from '../../math/in-text.ts';
import { layoutParagraph } from '../../text/layout.ts';
import type { LineSpacing, ParagraphProps } from '../../text/properties.ts';
import { embedded, paragraph, plainText, richText, run } from '../../text/text.ts';
import { loadPresets } from '../geometry/presets.ts';
import type { Drawing, DrawingTable, Fill, Frame, Group, ImageFill, Shape, TableFrame, TextBody } from '../model.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import { viewOf } from './depth/camera.ts';
import { depthOf } from './depth/scene.ts';
import { paintDrawing } from './drawing.ts';
import { outerEffects } from './effects.ts';
import { gradientStops } from './fill.ts';
import { paintingWith } from './load.ts';
import { painters } from './testing.ts';
import type { DrawingEnvironment } from './environment.ts';
import { hitTest, selectionHandles } from './hit.ts';
import { bulletNumber } from './numbering.ts';
import { lineItems } from './outline.ts';
import { asListStyle, shapeParagraphs } from './paragraphs.ts';
import { cellText, layoutTable, paintTable } from './table.ts';
import { builtInTableStyle, builtInTableStyles, DEFAULT_TABLE_STYLE } from './table-styles.ts';
import { grownFrame, layoutText, paintText, setDown, shrinkToFit, textLayout } from './text.ts';

const environment: DrawingEnvironment = {
  ...paintingWith(painters, {}),
  fonts: fixedFonts(), theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors }, presets: await loadPresets(),
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle({ size: 10 }), asListStyle(defaults)], box }, environment),
};
const red: Fill = { type: 'solid', color: { rgb: 'FF0000' } };
const shape = (props: Partial<Shape> = {}, frame: Partial<Frame> = {}): Shape => ({ type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50, ...frame }, ...props });
const flat = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...flat(item.items)] : [item]));
const paint = (drawing: Drawing, own = environment): Item[] => flat(paintDrawing(drawing, own));
const paths = (items: readonly Item[]): PathItem[] => items.filter((item) => item.type === 'path');
const colorOf = (item: PathItem | undefined): unknown => (item?.fill?.type === 'solid' ? item.fill.color : undefined);

test('an optional hyphen is only seen where a line ends with it, as in PowerPoint 2021', () => {
  const lines = (width: number) => layoutParagraph(shapeParagraphs(richText([paragraph('aaaa\u00adbbbb')]), { styles: [asListStyle({ size: 10 })] }, environment)[0]!.paragraph,
    { fonts: environment.fonts, width }).lines.map((line) => line.fragments.map((fragment) => ('text' in fragment ? fragment.text?.replaceAll('\u00ad', '') ?? '' : '')).join('').trim());
  expect([lines(200), lines(30)]).toEqual([['aaaabbbb'], ['aaaa-', 'bbbb']]);
});

test('words are divided in paragraphs that ask for it, if it is known where, but none of less than five letters', () => {
  const lines = (props: ParagraphProps, own: DrawingEnvironment = { ...environment, hyphenate: () => [2] }) => layoutParagraph(shapeParagraphs(richText([paragraph('aa bbbb cccccc', props)]), { styles: [asListStyle({ size: 10 })] }, own)[0]!.paragraph,
    { fonts: own.fonts, width: 25 }).lines.map((line) => line.fragments.map((fragment) => ('text' in fragment ? fragment.text : '')).join('').trim());
  expect(lines({ suppressHyphens: false })).toEqual(['aa', 'bbbb', 'cc-', 'cccc']);
  expect([lines({}), lines({ suppressHyphens: false }, environment)]).toEqual([['aa', 'bbbb', 'ccccc', 'c'], ['aa', 'bbbb', 'ccccc', 'c']]);
});

test('a canvas has its look behind what is in it', () => {
  const canvas: Group = { type: 'group', id: '9', frame: { x: 5, y: 5, width: 30, height: 10 }, inner: { x: 0, y: 0, width: 30, height: 10 }, children: [shape({}, { width: 3, height: 3 })], background: { fill: red } };
  expect(colorOf(paths(paint(canvas))[0])).toEqual([255, 0, 0, 1]);
});

test('a shape takes from its style what it does not say itself', () => {
  const style = { fill: { index: 1, color: { theme: 'accent2' } }, line: { index: 1, color: { theme: 'accent1' } } } as const;
  const [fill, line] = paths(paint(shape({ style })));
  expect(colorOf(fill)).toEqual([237, 125, 49, 1]);
  expect(line!.stroke).toMatchObject({ width: 0.5, paint: { color: [68, 114, 196, 1] } });
  expect(colorOf(paths(paint(shape({ style, fill: red })))[0])).toEqual([255, 0, 0, 1]);
  expect(paths(paint(shape({ style, line: { width: 3 } })))[1]!.stroke).toMatchObject({ width: 3, paint: { color: [68, 114, 196, 1] } });
  expect(paint(shape())).toEqual([]);
});

test('a gradient that names no colors has those of the style, and its own direction', () => { // 63200.pptx
  const stops = [{ at: 0, color: { theme: 'phClr' } }, { at: 1, color: { rgb: '000000' } }] as const;
  const theme = { ...OFFICE_THEME, fills: [{ type: 'gradient', stops, angle: 90 }] } as typeof OFFICE_THEME, look = shape({ style: { fill: { index: 1, color: { theme: 'accent2' } } }, fill: { type: 'gradient', stops: [], angle: 0 } });
  const { fill } = paths(paint(look, { ...environment, theme }))[0]!;
  expect(fill).toMatchObject({ type: 'linear', from: [0, 25], to: [100, 25] });
  expect(fill?.type === 'linear' && [fill.stops[0]!.color, fill.stops.at(-1)!.color]).toEqual([[237, 125, 49, 1], [0, 0, 0, 1]]);
  expect(colorOf(paths(paint(look))[0])).toEqual([237, 125, 49, 1]); // no gradient there either
});

test('parts of a shape are darker', () => {
  const colors = paths(paint(shape({ geometry: { preset: 'cube' }, fill: red }))).map(colorOf);
  expect(colors).toContainEqual([255, 0, 0, 1]);
  expect(colors).toContainEqual([204, 0, 0, 1]);
});

test('children of a group are where the group puts them, in its fill, and are read the right way round', () => {
  const child = shape({ fill: { type: 'group' }, text: richText('ab') }, { x: 10, y: 10, width: 10, height: 10 });
  const group: Group = { type: 'group', id: '9', frame: { x: 100, y: 0, width: 200, height: 200, flipH: true }, inner: { x: 0, y: 0, width: 100, height: 100 }, fill: red, children: [child] };
  const items = paint(group), [fill] = paths(items), holder = items.find((item): item is GroupItem => item.type === 'group' && item.items.includes(fill!))!;
  expect(colorOf(fill)).toEqual([255, 0, 0, 1]);
  expect(holder.transform).toEqual([-1, 0, 0, 1, 280, 20]);
  const text = items.find((item): item is GroupItem => item.type === 'group' && item.items.some((inner) => inner.type === 'group' && inner.tag?.role === 'P'))!;
  expect(text.transform!.slice(0, 4)).toEqual([1, 0, 0, 1]);
});

test('text in a shape that is upside down is turned around', () => {
  const { matrix } = textLayout(shape({ text: richText('a') }, { flipV: true }), environment)!;
  expect(matrix.map((value) => Math.round(value * 10) / 10 || 0)).toEqual([-1, 0, 0, -1, 92.8, 46.4]);
});

test('text in a diagram is no text of the application, unlike that of other shapes', () => {
  const box = shape({ text: richText('a'), style: { line: { index: 0 }, fill: { index: 0 }, effect: { index: 0 }, font: { role: 'minor', color: { theme: 'lt1' } } } });
  const word: DrawingEnvironment = { ...environment, shapeText: () => [] };
  const letters = (drawing: Drawing) => paint(drawing, word).filter((item) => item.type === 'text');
  expect(letters(box)).toEqual([]);
  expect(letters({ type: 'diagram', id: 'd', name: '', frame: box.frame!, parts: {}, shapes: [box] } as Drawing)).toMatchObject([{ text: 'a', fill: { type: 'solid' } }]);
});

test('text shrinks until it fits, or the shape grows', () => {
  const long = shape({ text: richText('one two three four five six seven eight nine ten eleven twelve thirteen'), body: { anchor: 'bottom' } });
  const fit = shrinkToFit(long, environment);
  expect(fit.scale).toBeLessThan(1);
  const { block, room } = textLayout(long, environment, long.frame, fit)!;
  expect(block.height).toBeLessThanOrEqual(room.height + 0.5);
  const grown = grownFrame(long, environment)!;
  expect(grown.y + grown.height).toBeCloseTo(50);
  expect(textLayout(long, environment, grown)!.block.height).toBeLessThan(grown.height - 7.2);
});
test('where a file does not say how far, text shrinks in the steps of LibreOffice, and empty paragraphs at its end need no room', () => {
  const open = (words: string, height: number, body = {}): Shape => shape({ text: richText(words), body: { ...body, fit: { type: 'text', isOpen: true }, insetTop: 0, insetBottom: 0 } }, { height });
  const sizes = (drawing: Shape) => textLayout(drawing, environment)!.block.parts.flatMap(({ lines }) => lines.flatMap(({ fragments }) => fragments.flatMap((one) => ('style' in one ? one.style.size : []))));
  const full = textLayout(shape({ text: richText('a\nb\nc') }), environment)!.block.height;
  expect(sizes(open('a\nb\nc', full))).toEqual([10, 10, 10]);
  expect(sizes(open('a\nb\nc', full * 0.91))).toEqual([10, 10, 10]);   // only the lines are closer together
  expect(sizes(open('a\nb\nc', full * 0.86))).toEqual([9, 9, 9]);
  expect(sizes(open('a\nb\nc', full * 0.1))).toEqual([3, 3, 3]);
  expect(sizes(open('a\n\n', full / 3 + 0.1))[0]).toBe(10);
  const { block, room } = textLayout(open('a\n\n', full / 3 + 0.1, { anchor: 'bottom' }), environment)!;
  expect(block.parts[0]!.y + block.height / 3).toBeCloseTo(room.height, 0);
});

test('a block of text at a side is as wide as its longest line', () => {
  const text = richText([paragraph('aaaaaaaa', { align: 'center' }), paragraph('aa', { align: 'center' }), paragraph('aa', { align: 'right' }), paragraph('aa')]);
  const starts = (anchorSide?: 'left' | 'right') => textLayout(shape({ text, body: { insetLeft: 0, insetRight: 0, ...(anchorSide && { anchorSide }) } }), environment)!.block.parts.map(({ x, lines: [line] }) => Math.round(x + line!.x));
  const [wide, narrow, right, left] = starts() as [number, number, number, number], free = 2 * wide;
  expect(starts('left')).toEqual([0, narrow - free / 2, right - free, left]);
  expect(starts('right')).toEqual([free, narrow + free / 2, right, left + free]);
});

test('PowerPoint cameo posters fill the frame without distortion, including after a resize (PresCameo.pptx)', () => {
  const extra = '<p:pic><p:nvPicPr><p:cNvPicPr><a:extLst><a:ext uri="{51228E76-BA90-4043-B771-695A4F85340A}"><alf:liveFeedProps xmlns:alf="http://schemas.microsoft.com/office/drawing/2021/livefeed"/></a:ext></a:extLst></p:cNvPicPr></p:nvPicPr></p:pic>';
  const image = { type: 'image', media: 'still.png', svg: 'poster.svg' } as const;
  const poster = (width: number, mark = extra, fill: ImageFill = image) =>
    paint({ type: 'picture', id: '1', frame: { x: 0, y: 0, width, height: 90 }, image: fill, extra: mark },
      { ...environment, images: (id) => id === 'still.png' ? { width: 1536, height: 864 } : undefined }).find((item) => item.type === 'image')!;
  expect(poster(90).crop).toEqual({ x: 0.21875, y: 0, width: 0.5625, height: 1 });
  expect(poster(320).crop).toEqual({ x: 0, y: 0.25, width: 1, height: 0.5 });
  expect(poster(90, extra, { ...image, crop: { left: 0, right: 0.5, top: 0, bottom: 0 } }).crop?.x).toBe(0);
  expect(poster(160).crop).toBeUndefined();
  expect(poster(90, '').crop).toBeUndefined();
});

test('a film without a picture is dark, a sound shows nothing', () => {
  const player = (kind: 'video' | 'audio') => paths(paint({ type: 'picture', id: '1', frame: { x: 0, y: 0, width: 10, height: 10 }, image: { type: 'image' }, media: { kind, media: 'm' } })).map(colorOf);
  expect([player('video'), player('audio')]).toEqual([[[67, 67, 67, 1]], []]);
});

test('a shape grows to the height that PowerPoint gives it', () => { // which files have as 369332 and 646331 EMU
  const paragraphs: DrawingEnvironment['paragraphs'] = (text, { box }) => shapeParagraphs(text, { styles: [asListStyle({ size: 18 })], box }, environment)
    .map(({ paragraph, ...rest }) => ({ ...rest, paragraph: { ...paragraph, compatibility: { lineHeight: 'slides' } } }));
  const heights = ['a', 'a\nb'].map((text) => Math.round(grownFrame(shape({ text: richText(text) }), { ...environment, paragraphs })!.height * 12700));
  expect(heights).toEqual([369332, 646331]);
  // Without insets; and with line spacing, where PowerPoint 2021 counts the last line only as far down as its letters reach.
  const fits = (lineSpacing: LineSpacing | undefined, lines = 1) => grownFrame(shape({ body: { insetTop: 0, insetBottom: 0 }, text: { blocks: Array.from({ length: lines }, () => ({ type: 'paragraph', props: lineSpacing ? { lineSpacing } : {}, content: [{ text: 'a', props: { size: 20 } }] })) } }), { ...environment, paragraphs })!.height / (1034 / 1024);
  const natural = 24, { ascent, descent } = environment.fonts.metrics({ family: 'Arial', size: 20 }), below = (natural * descent) / (ascent + descent);
  expect(fits(undefined)).toBeCloseTo(natural, 1);
  expect(fits({ multiple: 2 })).toBeCloseTo(0.75 * 2 * natural + below, 1);
  expect(fits({ multiple: 2 }, 2)).toBeCloseTo(2 * natural + 0.75 * 2 * natural + below, 1);
  expect(fits({ exactly: 40 })).toBeCloseTo(0.75 * 40 + below, 1);
});

test('a line too thin to be seen is as thin as the device can draw it', () => {
  const width = (asked: number) => paths(paint(shape({ line: { fill: red, width: asked } })))[0]!.stroke!.width;
  expect([0.0006, 0, 0.25].map(width)).toEqual([0, 0, 0.25]);
});

test('arrowheads take the place of the end of the line', () => {
  const line = { fill: red, width: 4, tail: { type: 'triangle' } } as const;
  const [shaft, head] = paths(lineItems([[['M', 0, 0], ['L', 100, 0]]], line, environment, { x: 0, y: 0, width: 100, height: 0 }));
  expect(shaft!.path.at(-1)).toEqual(['L', 100 - 12 * 0.9, 0]);
  expect(head!.path).toEqual([['M', 100, 0], ['L', 88, 6], ['L', 88, -6], ['Z']]);
});

test('a double line is two thin ones', () => {
  const two = paths(lineItems([[['M', 0, 0], ['L', 100, 0]]], { fill: red, width: 6, compound: 'double' }, environment, { x: 0, y: 0, width: 100, height: 0 }));
  expect(two.map(({ path, stroke }) => [path[0]![2], stroke!.width])).toEqual([[-2, 2], [2, 2]]);
});

test('a double line with an arrowhead ends as two where the head begins', () => {
  const [one, other, head] = paths(lineItems([[['M', 0, 0], ['L', 100, 0]]], { fill: red, width: 6, compound: 'double', tail: { type: 'triangle' } }, environment, { x: 0, y: 0, width: 100, height: 0 }));
  expect([one, other].map((item) => item!.path.at(-1)!.slice(1).map((value) => Math.round(Number(value))))).toEqual([[84, -2], [84, 2]]);
  expect(head!.path[0]).toEqual(['M', 100, 0]);
});

test('of a picture in tiles what is left of a cropped one is as large as all of it', () => {
  const image = { type: 'image', media: 'a', crop: { left: 0.25, top: 0, right: 0.25, bottom: 0.5 }, tile: { scaleX: 0.5, scaleY: 0.5 } } as const;
  expect(paths(paint(shape({ fill: image }), { ...environment, images: () => ({ width: 40, height: 20 }) }))[0]!.fill).toMatchObject({ type: 'pattern', width: 20, height: 10 });
});

test('a gradient in a part of the shape is repeated, there and back if it says so', () => {
  const gradient = { type: 'gradient', stops: [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { rgb: '0000FF' } }], tile: { left: 0, top: 0, right: 0.75, bottom: 0 } } as const;
  const fill = (props: object): unknown => paths(paint(shape({ fill: { ...gradient, ...props } })))[0]!.fill;
  expect(fill({})).toMatchObject({ type: 'pattern', width: 25, height: 50, tile: [{ fill: { type: 'linear', from: [0, 25], to: [25, 25] } }] });
  expect(fill({ flip: 'x' })).toMatchObject({ type: 'pattern', width: 50, tile: [{}, { transform: [-1, 0, 0, 1, 50, 0] }] });
  expect(fill({ tile: { left: -1, top: 0, right: 0, bottom: 0 } })).toMatchObject({ type: 'linear', from: [-100, 25], to: [100, 25] });
});

// ---- tables ----

const table = (props: Partial<DrawingTable> = {}, texts = [['a', 'b'], ['c', 'd'], ['e', 'f']]): TableFrame => ({
  type: 'table', id: '2', frame: { x: 0, y: 0, width: 100, height: 60 },
  table: { columns: [{ id: 'a', width: 60 }, { id: 'b', width: 40 }], rows: texts.map((row, i) => ({ id: String(i), height: 20, cells: row.map((text) => ({ text: richText(text) })) })), ...props },
});

test('when one cell changes, only its text is laid out again', () => {
  const asked: string[] = [], own: DrawingEnvironment = { ...environment, paragraphs: (text, owner) => { asked.push(plainText(text)); return environment.paragraphs!(text, owner); } };
  const before = table(), rows = before.table.rows.map((row, i) => (i === 1 ? { ...row, cells: [row.cells[0]!, { text: richText('new') }] } : row));
  layoutTable(before, own);
  expect(asked).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  layoutTable({ ...before, table: { ...before.table, rows } }, own);
  expect(asked.slice(6)).toEqual(['new']);
});

test('a table that is only moved is the same in another place, and one of another height or in other surroundings is not', () => {
  const before = table(), inside = (frame: TableFrame, own = environment): unknown => (paintTable(frame, own)[0] as GroupItem).items;
  const at = (x: number, height: number): TableFrame => ({ ...before, frame: { x, y: 0, width: 100, height } });
  expect(inside(at(30, 60))).toBe(inside(before));
  expect(inside(at(30, 90))).not.toBe(inside(before));
  expect(inside(before, { ...environment })).not.toBe(inside(before));
  expect(paintTable(at(30, 60), environment)).toMatchObject([{ transform: translation(30, 0) }]);
});

test('the text of a shape that is only moved is not laid out again', () => {
  const asked: string[] = [], own: DrawingEnvironment = { ...environment, paragraphs: (text, owner) => { asked.push(plainText(text)); return environment.paragraphs!(text, owner); } };
  const frame = { x: 0, y: 0, width: 80, height: 40 }, before = shape({ text: richText('one two'), frame }), first = textLayout(before, own)!;
  const moved = textLayout({ ...before, frame: { ...frame, x: 30, rotation: 90 } }, own)!;
  expect(asked).toEqual(['one two']);
  expect(moved.block).toBe(first.block);
  expect(moved).toEqual(textLayout({ ...before, frame: { ...frame, x: 30, rotation: 90 } }, { ...own }));
  expect((paintText(moved, {}, own)[0] as GroupItem).items).toBe((paintText(first, {}, own)[0] as GroupItem).items);
  for (const more of [{ frame: { ...frame, width: 90 } }, { body: { insetLeft: 9 } }, { textBox: true }]) textLayout({ ...before, ...more }, own);
  expect(asked).toHaveLength(5);
});

test('PowerPoint places both justified and distributed text at the bottom of a shape or cell', () => {
  const text = richText('one\ntwo');
  const at = (anchor: TextBody['anchor']) => textLayout(shape({ text, body: { anchor } }), environment)!.block.parts.map(({ y }) => y);
  expect(at('bottom')[0]).toBeGreaterThan(0);
  expect(at('justify')).toEqual(at('bottom'));
  expect(at('distribute')).toEqual(at('bottom'));
});

test('the text of a cell stands where it would in a shape of that height', () => {
  for (const anchor of ['top', 'center', 'bottom', 'justify'] as const) for (const height of [8, 60]) {
    const body: TextBody = { anchor, insetLeft: 5, insetTop: 4, insetBottom: 1 }, room = { width: 60, height, matrix: translation(7, 9) }, owner = { drawing: table(), defaults: {} }, text = richText('one two three four');
    const natural = layoutText(text, body, { width: 60, matrix: IDENTITY }, owner, environment)!, whole = layoutText(text, body, room, owner, environment);
    expect(setDown(natural, body, room) ?? 'more changes').toEqual(anchor === 'justify' ? 'more changes' : whole);
  }
});

test('rows grow with their text', () => {
  const { rows, columns, cells } = layoutTable(table({}, [['a', 'b'], ['one two three four five six', 'd']]), environment);
  expect(columns).toEqual([0, 60, 100]);
  expect(rows[1]).toBe(20);
  expect(rows[2]! - rows[1]!).toBeGreaterThan(30);
  expect(cells).toHaveLength(4);
});

test('a trace that a text needs beyond its row is a matter of rounding, if the frame says that no row had to grow', () => {
  const heights = (row: number, frame: number): number[] => { // a line of 10 points needs 12 of its own and 7.2 around it
    const { table: { rows, ...rest }, ...others } = table({}, [['a', 'b'], ['c', 'd']]);
    return [...layoutTable({ ...others, frame: { x: 0, y: 0, width: 100, height: frame }, table: { ...rest, rows: rows.map((one) => ({ ...one, height: row })) } }, environment).rows].map((at) => Math.round(at * 100) / 100);
  };
  expect(heights(19, 38)).toEqual([0, 19, 38]);         // as in the tables of PowerPoint 2003
  expect(heights(19, 38.4)).toEqual([0, 19.2, 38.4]);   // in 0041-pptx.pptx rows of a centimeter grow by half a point each
  expect(heights(15, 30)).toEqual([0, 19.2, 38.4]);     // or somebody has written more into it
});

test('the built-in styles are there without being in the file', () => {
  expect(builtInTableStyles().size).toBe(74);
  const styled = table({ style: DEFAULT_TABLE_STYLE, parts: { firstRow: true, bandedRows: true } });
  expect(cellText(styled.table, 0, 0, {})).toMatchObject({ bold: true, color: { theme: 'lt1' } });
  expect(cellText(styled.table, 1, 0, {}).bold).toBeUndefined();
  const fills = paths(paint(styled)).filter(({ fill }) => fill).map(colorOf) as number[][];
  expect(fills[0]).toEqual([68, 114, 196, 1]);
  expect(fills[2]).not.toEqual(fills[4]);
  expect(builtInTableStyle(DEFAULT_TABLE_STYLE.toLowerCase())!.name).toBe('Medium Style 2 - Accent 1');
});

test('a table may have a style of its own', () => {
  const ownStyle = { id: '{1}', name: 'x', parts: { whole: { fill: red } } };
  expect(paths(paint(table({ ownStyle }))).filter(({ fill }) => fill).map(colorOf)).toContainEqual([255, 0, 0, 1]);
  expect(paths(paint(table({ ownStyle, style: DEFAULT_TABLE_STYLE }))).map(colorOf)).not.toContainEqual([255, 0, 0, 1]);
});

test('equal pairs of resolved colors share their sampled stops and different middle positions do not', () => {
  const red = { rgb: 'ff0000' }, blue = { rgb: '0000ff' };
  const stops = (at: number) => gradientStops({ type: 'gradient', stops: [{ at: 0, color: red }, { at, color: blue }, { at: 1, color: red }] }, {});
  expect(stops(0.4)).toBe(stops(0.4));
  expect(stops(0.4)).not.toBe(stops(0.6));
  expect(stops(0.6).some((stop) => stop.at === 0.6 && stop.color[2] === 255)).toBe(true);
});

test('a round gradient that says nothing of its focus spreads from the middle', () => {
  const stops = [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { rgb: '0000FF' } }];
  const fill = paths(paint(shape({ fill: { type: 'gradient', path: 'circle', stops } })))[0]!.fill;
  expect(fill).toMatchObject({ type: 'radial', center: [50, 25], radius: Math.hypot(100, 50) / 2 });
  expect(fill).not.toHaveProperty('focus');
});

test('a round gradient grows from its focus to the circle around the shape, and mixes light', () => {
  const stops = [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FFFFFF' } }];
  const fill = paths(paint(shape({ fill: { type: 'gradient', path: 'circle', focus: { left: 0.5, top: 1, right: 0.5, bottom: 0 }, stops } })))[0]!.fill;
  expect(fill).toMatchObject({ type: 'radial', center: [50, 25], focus: [50, 50] });
  const middle = fill?.type === 'radial' && fill.stops.find(({ at }) => at === 0.5);
  expect(middle && middle.color).toEqual([188, 188, 188, 1]);
});

test('three colors are mixed evenly by their numbers', () => {
  const stops = ['000000', '808080', 'FFFFFF'].map((rgb, i) => ({ at: i / 2, color: { rgb } }));
  const fill = paths(paint(shape({ fill: { type: 'gradient', angle: 0, stops } })))[0]!.fill;
  expect(fill?.type === 'linear' && fill.stops.map(({ at }) => at)).toEqual([0, 0.5, 1]);
});

test('two colors, there and back, mix light on both ways', () => { // measured in tdf154858.pptx
  const stops = ['00B050', 'FFC000', '00B050'].map((rgb, i) => ({ at: i / 2, color: { rgb } }));
  const fill = paths(paint(shape({ fill: { type: 'gradient', angle: 0, stops } })))[0]!.fill;
  const red = (at: number): number => (fill?.type === 'linear' ? fill.stops.reduce((best, stop) => (Math.abs(stop.at - at) < Math.abs(best.at - at) ? stop : best)).color[0] : NaN);
  expect([0, 0.25, 0.5, 0.75, 1].map((at) => Math.round(red(at)))).toEqual([0, 188, 255, 188, 0]);
});

test('a round gradient begins at a point, also where its focus has a size or is outside', () => { // measured with 14 of them
  const stops = [{ at: 0, color: { rgb: '000000' } }, { at: 0.25, color: { rgb: '404040' } }, { at: 1, color: { rgb: 'FFFFFF' } }];
  const fillOf = (left: number, top: number, right: number, bottom: number) => paths(paint(shape({ fill: { type: 'gradient', path: 'circle', focus: { left, top, right, bottom }, stops } })))[0]!.fill;
  const pointOf = (...focus: [number, number, number, number]) => { const fill = fillOf(...focus); return fill?.type === 'radial' && (fill.focus ?? fill.center).map((at) => Math.round(at * 10) / 10); };
  expect(pointOf(0.3, 0.3, 0.3, 0.3)).toEqual([50, 25]);
  expect(pointOf(0.2, 0.2, 0.4, 0.4)).toEqual([33.3, 16.7]);
  expect(pointOf(0.1, 0.1, 0.5, 0.5)).toEqual([16.7, 8.3]);
  expect(pointOf(0.6, 0.6, 0.6, 0.6)).toEqual([60, 30]);
  expect(fillOf(0, 0, 0, 0)).toEqual(fillOf(0, 0, 1, 1)); // the corner
  const far = fillOf(0.5, 3, 0.5, -2), rings = far?.type === 'pattern' ? paths(far.tile).slice(1) : [];
  expect(rings.length).toBeGreaterThan(16);
  expect(pathBounds(rings.at(-1)!.path)!.y).toBeGreaterThan(130);
});

test('boxes that grow from a point outside of the shape are drawn one by one', () => {
  const stops = [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FFFFFF' } }], focus = { left: 0.5, top: -0.8, right: 0.5, bottom: 1.8 };
  const fill = paths(paint(shape({ fill: { type: 'gradient', path: 'rect', focus, stops } })))[0]!.fill, rings = fill?.type === 'pattern' ? paths(fill.tile).slice(1) : [];
  expect(rings.length).toBeGreaterThan(50);
  expect(pathBounds(rings.at(-1)!.path)!.y).toBeCloseTo(-0.8 * 50 + 2, -0.5); // tiles are 2 larger on each side
});

test('two colors that one can see through are mixed evenly', () => {
  const stops = [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FF0000', changes: [['alpha', 0.5]] as const } }];
  const fill = paths(paint(shape({ fill: { type: 'gradient', angle: 0, stops } })))[0]!.fill;
  expect(fill?.type === 'linear' && fill.stops.map(({ at }) => at)).toEqual([0, 1]);
});

test('a gradient along the shape has the form of its outline', () => {
  const stops = [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FFFFFF' } }], fill: Fill = { type: 'gradient', path: 'shape', stops };
  expect(paths(paint(shape({ fill })))[0]!.fill?.type).toBe('box');
  const rings = paths(paint(shape({ fill, geometry: { preset: 'triangle' } }))), last = pathBounds(rings.at(-1)!.path)!;
  expect(rings.length).toBeGreaterThan(50);
  expect(rings.at(-1)!.path).toHaveLength(4);
  expect([last.x + last.width / 2, last.y + last.height / 2].map(Math.round)).toEqual([50, 25]);
});

test('a merged edge takes the border of each cell that begins partway along it', () => {
  const a = { text: richText('') }, across = { ...a, merged: 'across' } as const, down = { ...a, merged: 'down' } as const;
  const red5 = { fill: red, width: 5 }, red7 = { fill: red, width: 7 };
  const lines = (rows: DrawingTable['rows']) => paths(paint(table({ rows }))).flatMap(({ path, stroke }) => stroke ? [[stroke.width, path]] : []);
  const first = { id: '1', height: 20, cells: [{ ...a, columnSpan: 2, borders: { bottom: red5 } }, across] };
  expect(lines([first, { id: '2', height: 20, cells: [a, { ...a, borders: { top: red7 } }] }])).toEqual([
    [5, [['M', 0, 20], ['L', 60, 20]]], [7, [['M', 60, 20], ['L', 100, 20]]],
  ]);
  expect(lines([first, { id: '2', height: 20, cells: [{ ...a, columnSpan: 2 }, across] }])).toEqual([
    [5, [['M', 0, 20], ['L', 100, 20]]],
  ]);
  const grid = table({ style: DEFAULT_TABLE_STYLE, parts: { firstRow: true }, rows: [first, { id: '2', height: 20, cells: [a, a] }] });
  expect(paths(paint(grid))).toContainEqual(expect.objectContaining({
    path: [['M', 60, 20], ['L', 100, 20]], stroke: expect.objectContaining({ width: 3 }),
  }));
  expect(lines([
    { id: '1', height: 20, cells: [{ ...a, rowSpan: 3, borders: { right: red5 } }, a] },
    { id: '2', height: 20, cells: [down, { ...a, borders: { left: red7 } }] },
    { id: '3', height: 20, cells: [down, a] },
  ])).toEqual([[5, [['M', 60, 0], ['L', 60, 20]]], [7, [['M', 60, 20], ['L', 60, 40]]]]);
});

test('where two cells meet there is one line, and that of a cell wins over that of the style', () => {
  const grid = table({ style: '{5940675A-B579-460E-94D1-54222C63F5DA}' });
  const own = { ...grid, table: { ...grid.table, rows: grid.table.rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => (r === 0 && c === 0 ? { ...cell, borders: { bottom: { fill: red, width: 5 } } } : cell)) })) } };
  const lines = paths(paint(own)).filter(({ stroke }) => stroke);
  expect(paths(paint(grid)).filter(({ stroke }) => stroke)).toHaveLength(7);
  expect(lines.filter(({ stroke }) => stroke!.width === 5).map(({ path }) => path)).toEqual([[['M', 0, 20], ['L', 60, 20]]]);
  expect(lines).toHaveLength(8);
});

// ---- text ----

test('numbers go on after deeper levels, and start over below others', () => {
  const item = (level: number, scheme?: string) => paragraph([run('x')], { level, bullet: scheme ? { type: 'number', scheme } : { type: 'none' } });
  const labels = shapeParagraphs({ blocks: [item(0, 'arabicPeriod'), item(1, 'alphaLcParenR'), item(1, 'alphaLcParenR'), item(0, 'arabicPeriod'), item(1, 'alphaLcParenR'), item(0), item(0, 'arabicPeriod')] }, { styles: [] }, environment)
    .map(({ paragraph: { label } }) => label?.text);
  expect(labels).toEqual(['1.', 'a)', 'b)', '2.', 'a)', undefined, '1.']);
});

test('number formats', () => {
  expect([['romanUcPeriod', 14], ['alphaUcParenBoth', 28], ['circleNumDbPlain', 3], ['ea1ChsPeriod', 21], ['arabicPlain', 7], ['thaiNumParenR', 10]].map(([scheme, value]) => bulletNumber(scheme as string, value as number)))
    .toEqual(['XIV.', '(BB)', '③', '二十一.', '7', '๑๐)']);
});

test('stronger styles win, property by property', () => {
  const [{ paragraph: { inlines, indentStart } }] = shapeParagraphs({ blocks: [paragraph([run('a', { italic: true })], { level: 1 })] }, {
    styles: [{ base: { character: { size: 20, bold: true } }, levels: [{}, { paragraph: { indentStart: 9 }, character: { size: 12 } }] }, asListStyle({ font: { latin: '+mj-lt' } })],
  }, environment) as [ReturnType<typeof shapeParagraphs>[0]];
  expect(inlines[0]!.style).toMatchObject({ size: 12, bold: true, italic: true, font: { latin: OFFICE_THEME.major.latin } });
  expect(indentStart).toBe(9);
});

// ---- clicking ----

test('a shape without a fill is hit on its line and its text only', () => {
  const line = { fill: red, width: 1 };
  const at = (drawing: Drawing, x: number, y: number) => hitTest([drawing], x, y, environment).at(-1)?.on;
  expect([at(shape({ line }), 50, 25), at(shape({ line }), 50, 1), at(shape({ fill: red }), 50, 25)]).toEqual([undefined, 'line', 'fill']);
  expect(at(shape({ text: richText('a') }), 50, 25)).toBe('text');
  expect([at(shape({ text: richText('') }), 50, 25), at(shape({ text: richText(''), textBox: true }), 50, 25)]).toEqual([undefined, 'text']);
  expect(at(shape({ geometry: { preset: 'ellipse' }, fill: red }), 2, 2)).toBeUndefined();
  expect(at(shape({ fill: red }, { rotation: 90 }), 50, 70)).toBe('fill');
  expect(at(shape({ fill: red }, { rotation: 90 }), 5, 25)).toBeUndefined();
});

test('when one child of a group changes, the others are not painted again, unless they share a fill or have moved', () => {
  const children = ['1', '2', '3'].map((id, i) => shape({ id, fill: red }, { x: 10 * i, y: 0, width: 10, height: 10 })), [first, , last] = children;
  const group: Group = { type: 'group', id: '9', frame: { x: 5, y: 5, width: 30, height: 10 }, inner: { x: 0, y: 0, width: 30, height: 10 }, children };
  const scenes = (one: Group): readonly Item[] => (paintDrawing(one, environment)[0] as GroupItem).items, before = scenes(group);
  const after = scenes({ ...group, children: [first!, shape({ id: '2', fill: red }), last!] });
  expect(after.map((item) => before.includes(item))).toEqual([true, false, true]);
  expect(scenes({ ...group, frame: { ...group.frame!, x: 6 } }).some((item) => before.includes(item))).toBe(false);
  expect(scenes({ ...group, fill: red }).some((item) => before.includes(item))).toBe(false);
});

test('what is on top is found first, with the groups it is in', () => {
  const inner = shape({ id: '3', fill: red }), group: Group = { type: 'group', id: '2', frame: { x: 0, y: 0, width: 50, height: 25 }, inner: { x: 0, y: 0, width: 100, height: 50 }, children: [inner] };
  expect(hitTest([shape({ fill: red }), group], 10, 10, environment).map(({ drawing }) => drawing.id)).toEqual(['2', '3']);
  expect(hitTest([shape({ fill: red }), group], 60, 10, environment).map(({ drawing }) => drawing.id)).toEqual(['1']);
});

test('handles turn with the shape', () => {
  const { resize, rotate, adjust } = selectionHandles(shape({ geometry: { preset: 'roundRect' } }), { x: 0, y: 0, width: 100, height: 50, rotation: 90 }, environment);
  expect(resize[0]!.at.map(Math.round)).toEqual([75, -25]);
  expect(rotate.map(Math.round)).toEqual([95, 25]);
  expect(adjust).toHaveLength(1);
});

test('text that is cut off begins at the top, and vertical text at its side', () => {
  const text = richText('a\nb\nc\nd\ne\nf\ng'), insets = { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 }, box = { width: 30, height: 30 };
  const at = (body: TextBody): unknown => {
    const items = paint(shape({ text, body: { ...insets, anchor: 'center', ...body } }, box)), clip = items.flatMap((item) => (item.type === 'group' && item.clip ? [pathBounds(item.clip)] : [])).at(0);
    return { first: textLayout(shape({ text, body: { ...insets, anchor: 'center', ...body } }, box), environment)!.block.parts[0]!.y, width: clip?.width, height: clip?.height };
  };
  expect(at({})).toMatchObject({ first: -27, width: undefined });
  expect(at({ verticalOverflow: 'clip' })).toMatchObject({ first: 0, height: 30 });
  expect(at({ verticalOverflow: 'clip', direction: 'rotated90' })).toMatchObject({ width: 30 });
  const lines = (verticalOverflow: 'clip' | 'overflow') => textLayout(shape({ text, body: { ...insets, verticalOverflow } }, box), environment)!.block.parts.flatMap((part) => part.lines);
  expect([lines('overflow').length, lines('clip').every(({ height }, i) => (i + 1) * height <= 30)]).toEqual([7, true]);
});

test('a text with a camera of its own turns about its middle', () => { // measured in PowerPoint's picture of tdf128213
  const body: TextBody = { wrap: false, scene3d: '<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="0" rev="5400000"/></a:camera></a:scene3d>' };
  const [outer] = paint(shape({ text: richText('abcd'), body }, { x: 0, y: 0, width: 50, height: 80 })).filter((item): item is GroupItem => item.type === 'group' && item.transform !== undefined);
  const inner = outer!.items[0] as GroupItem;
  // 20 wide and 12 high from 7.2, 3.6: its beginning is now below the middle
  expect(transformPoint(multiply(outer!.transform!, inner.transform!), 0, 6).map((value) => Math.round(value * 10) / 10)).toEqual([17.2, 19.6]);
});

test('insets wider than the shape leave the place midway between them', () => {
  const { matrix } = textLayout(shape({ text: richText('a'), body: { insetLeft: 0, insetRight: 120, insetTop: 3 } }, { x: 0, y: 0, width: 100, height: 50 }), environment)!;
  expect(matrix.slice(4)).toEqual([-10, 3]);
});

test('a bullet is as large as the letters after it, also those with a size of their own', () => { // prs-novelty.otp in Khmer
  const props = { bullet: { type: 'character', text: '-', size: { relative: 0.75 } } } as const;
  const sizeBefore = (text: string): number => shapeParagraphs(richText([paragraph([run(text, { size: 24, sizeComplex: 32 })], props)]), { styles: [] }, environment)[0]!.paragraph.label!.style.size;
  expect(['a', '\u1796'].map(sizeBefore)).toEqual([18, 24]);
});

test('quotation marks go along with the Hebrew between them', () => {
  const words = (language: string): string[] => {
    const text = richText([paragraph([run('"\u05d0\u05d1 \u05d2"', { language })])]), line = textLayout(shape({ text }), environment)!.block.parts[0]!.layout.lines[0]!;
    return [...line.fragments].sort((a, b) => a.x - b.x).map(({ text }) => text ?? '');
  };
  expect(words('en-US')[0]).toBe('"');
  expect(words('he-IL').join('').startsWith('"')).toBe(true); // all in one, which begins at the right
  expect(words('he-IL')).toHaveLength(1);
});

test('a text in a shape without width stands about its place in one line', () => {
  const { block, matrix } = textLayout(shape({ text: richText('ab cd') }, { x: 0, y: 0, width: 0, height: 50 }), environment)!;
  expect(block.parts).toHaveLength(1);
  const [{ lines }] = [block.parts[0]!.layout], left = matrix[4] + block.parts[0]!.x + lines[0]!.x;
  expect(left).toBeCloseTo(-lines[0]!.width / 2);
});

test('the shape that stands in for an unknown object is painted in the object\'s place', () => {
  const instead = shape({ fill: red, frame: { x: 500, y: 0, width: 1, height: 1 } });
  const [item] = paintDrawing({ type: 'object', id: '1', frame: { x: 10, y: 20, width: 30, height: 40 }, extra: '', instead }, environment);
  expect(flat([item!]).find(({ type }) => type === 'path')).toBeDefined();
  expect(flat([item!]).some((inner) => inner.type === 'group' && inner.transform?.[4] === 10 && inner.transform[5] === 20)).toBe(true);
});

test('text that is flat is not turned with its shape', () => {
  const scene3d = '<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="3600000" rev="0"/></a:camera></a:scene3d>';
  const turned = (body: TextBody): boolean => paint(shape({ fill: red, text: richText('a'), body, scene3d }))
    .some((item) => item.type === 'group' && Math.abs(item.transform?.[0] ?? 1) < 0.9 && flat(item.items).some(({ type }) => type === 'text'));
  expect([turned({}), turned({ flat: true })]).toEqual([true, false]);
});

test('the picture of ink reaches beyond its frame, uncut', () => {
  const items = paint({ type: 'ink', id: '1', frame: { x: 0, y: 0, width: 100, height: 10 }, data: 'a', image: { type: 'image', media: 'b', stretch: { left: -0.25, top: -1, right: -0.25, bottom: -1 } } });
  expect(items.find((item) => item.type === 'image')).toMatchObject({ bounds: { x: -25, y: -10, width: 150, height: 30 } });
  expect(items.some((item) => item.type === 'group' && item.clip)).toBe(false);
});

test('an overlay covers the fill in the form of the shape', () => {
  const group = paint(shape({ fill: red, effects: { overlay: { fill: { type: 'solid', color: { rgb: '00FF00' } }, blend: 'multiply' } } }))
    .find((item): item is GroupItem => item.type === 'group' && item.items.some((inner) => inner.type === 'group' && inner.blend));
  const [first, over] = group!.items as [PathItem, GroupItem];
  expect([colorOf(first), over.blend, colorOf(over.items[0] as PathItem)]).toEqual([[255, 0, 0, 1], 'multiply', [0, 255, 0, 1]]);
  expect((over.items[0] as PathItem).path).toEqual(first.path);
});

test('links are underlined, whatever their text and its styles say', () => {
  const underline = (own?: 'none' | 'double') => shapeParagraphs(richText([paragraph([run('x', { ...(own && { underline: own }), link: { url: 'https://example.com' } })])]), { styles: [] }, environment)[0]!.paragraph.inlines[0]!;
  expect([underline(), underline('none'), underline('double')].map((inline) => 'style' in inline && inline.style.underline)).toEqual([{ style: 'single' }, { style: 'single' }, { style: 'double' }]);
});

test('text whose link does nothing looks like any other', () => {
  const [inline] = shapeParagraphs(richText([paragraph([run('x', { color: { rgb: '00FF00' }, link: { action: 'ppaction://noaction' } })])]), { styles: [] }, environment)[0]!.paragraph.inlines;
  expect(inline).toMatchObject({ style: { fill: solid([0, 255, 0, 1]) } });
  expect(inline).not.toHaveProperty('style.underline');
});

test('links have their own color, or that of the text', () => {
  const link = (color?: 'text') => shapeParagraphs(richText([paragraph([run('x', { color: { rgb: 'FF0000' }, link: { url: 'https://example.com', ...(color && { color }) } })])]), { styles: [] }, environment)[0]!.paragraph.inlines[0]!;
  expect([link(), link('text')].map((inline) => 'style' in inline && inline.style.fill)).toEqual([solid(resolveColor({ theme: 'hlink' }, environment.colors)), solid([255, 0, 0, 1])]);
});

test("letters that the theme names no font for have that of their language's script", () => { // the title of tdf98603.pptx
  const body = { latin: 'Aptos', eastAsian: '', complex: '', scripts: { Hebr: 'Arial', Jpan: 'Yu Gothic', Hant: 'PMingLiU' } };
  const font = (language?: string) => {
    const [first] = shapeParagraphs(richText([paragraph([run('x', { ...(language && { language }) })])]), { styles: [] }, { ...environment, theme: { ...OFFICE_THEME, minor: body } })[0]!.paragraph.inlines;
    return first && 'style' in first && first.style.font;
  };
  expect(['he-IL', 'ja-JP', 'zh-TW', 'en-US', undefined].map(font)).toEqual([
    { latin: 'Aptos', complex: 'Arial' }, { latin: 'Aptos', eastAsian: 'Yu Gothic' }, { latin: 'Aptos', eastAsian: 'PMingLiU' }, { latin: 'Aptos' }, { latin: 'Aptos' },
  ]);
});

test('what has a size below nothing has none', () => {
  const effects = { reflection: { blur: 1, distance: 1, direction: 90, startOpacity: 1, startAt: 0, endOpacity: 0, endAt: 1, fadeDirection: 90, scaleY: -1, rotateWithShape: false } } as const;
  const items = paint(shape({ frame: { x: 1, y: 2, width: -10, height: 5 }, link: { url: 'https://example.com' }, fill: red, effects }));
  expect(JSON.stringify(items)).not.toContain('null'); // NaN and Infinity
});

test('levels and numbers that cannot be do no harm', () => {
  const label = (level: number, start: number, scheme = 'alphaLcPeriod') =>
    shapeParagraphs(richText([paragraph([run('x')], { level, bullet: { type: 'number', scheme, start } })]), { styles: [] }, environment)[0]!.paragraph.label;
  expect(label(-3, 27)).toMatchObject({ text: 'aa.' });
  expect(label(1e9, -5)).toMatchObject({ text: 'a.' });
  expect(label(0, 1e15)).toEqual(label(0, 32_767));
});

test('a picture for a bullet keeps its shape', () => {
  const [first] = shapeParagraphs(richText([paragraph([run('x')], { bullet: { type: 'picture', picture: 'a' } })]), { styles: [asListStyle({ size: 10 })] }, { ...environment, images: () => ({ width: 5, height: 20 }) });
  expect(first!.paragraph.label).toMatchObject({ width: 1.75, height: 7 }); // PowerPoint 2021
});

test('a bullet stands where the first line or the others begin, whatever is further out, and its text as far in as they differ', () => { // PowerPoint 2021
  const at = (indentStart: number, indentFirst: number) => {
    const [first] = shapeParagraphs(richText([paragraph([run('x')], { indentStart, indentFirst, bullet: { type: 'character', text: '•' } })]), { styles: [] }, environment);
    const { fragments } = layoutParagraph(first!.paragraph, { fonts: environment.fonts, width: 200 }).lines[0]!;
    return ['•', 'x'].map((text) => fragments.find((fragment) => fragment.text === text)!.x);
  };
  expect([at(36, -18), at(0, 36), at(36, 18), at(18, -36)]).toEqual([[18, 36], [0, 36], [36, 54], [0, 36]]);
});

test('numbers are in the font of their text where that of the bullet has pictures for digits', () => {
  const font = (type: 'number' | 'character', name: string) => {
    const [first] = shapeParagraphs(richText([paragraph([run('x', { font: { latin: 'Georgia' } })], { bullet: { type, font: name, text: 'l' } })]), { styles: [] }, environment);
    return first!.paragraph.label && 'style' in first!.paragraph.label ? first!.paragraph.label.style.font?.latin : undefined;
  };
  expect([font('number', 'Wingdings'), font('number', 'Arial'), font('character', 'Wingdings')]).toEqual(['Georgia', 'Arial', 'Wingdings']);
});

test('of a bullet the first character shows', () => { // Office writes '••' for one into the drawings of diagrams
  const [first] = shapeParagraphs(richText([paragraph([run('x')], { bullet: { type: 'character', text: '••' } })]), { styles: [] }, environment);
  expect(first!.paragraph.label).toMatchObject({ text: '•' });
});

test('the text of a diagram counts its angle from that of its shape', () => {
  const at = (rotation: number, textFrame: Frame): number[] => {
    const { matrix } = textLayout({ ...shape({ text: richText('a'), textFrame }), frame: { x: 10, y: -10, width: 20, height: 40, rotation } }, environment)!;
    return [matrix[0], matrix[1]].map((value) => Math.round(value) + 0); // and no -0
  };
  const box = { x: 0, y: 0, width: 40, height: 20 };
  expect(at(270, { ...box, rotation: 90 })).toEqual([1, 0]);
  expect(at(90, box)).toEqual([1, 0]);                       // lies across its shape, and says nothing
  expect(at(90, { ...box, width: 15 })).toEqual([0, 1]);
});

test('letters are not drawn where text is only hidden', () => {
  expect(paint({ ...shape({ text: richText('a') }), hidden: true })).toEqual([]);
  expect(paint(shape({ text: richText('a') })).filter((item): item is TextItem => item.type === 'text')).toHaveLength(1);
});

test('a camera turns and slants a flat shape, counterclockwise and with its text', () => {
  const box = { x: 0, y: 0, width: 20, height: 20 };
  const at = (camera: string, x: number, y: number): number[] =>
    viewOf(depthOf(`<a:scene3d><a:camera ${camera}</a:camera></a:scene3d>`)!, box).at(x, y, 0).map((value) => Math.round(value * 100) / 100);
  expect(at('prst="orthographicFront"><a:rot lat="0" lon="0" rev="5400000"/>', 20, 10)).toEqual([10, 0]);
  expect(at('prst="isometricRightUp">', 20, 10)).toEqual([17.07, 5.92]); // up to the right, as in PowerPoint's own picture of it
  expect(at('prst="isometricTopUp">', 20, 10)).toEqual([17.07, 5.92]);
  expect(at('prst="isometricTopUp">', 10, 0)).toEqual([2.93, 5.92]);
  expect(at('prst="perspectiveLeft">', 20, 10)).toEqual([19.69, 10]);
  expect(at('prst="obliqueTopLeft">', 20, 10)).toEqual([20, 10]);
});

test('a pattern does not turn with its shape', () => {
  const fill = { type: 'pattern', preset: 'narVert', foreground: { rgb: 'FF0000' }, background: { rgb: 'FFFFFF' } } as const;
  const [item] = paths(paint(shape({ fill }, { rotation: 90 })));
  const matrix = item!.fill?.type === 'pattern' ? item!.fill.transform! : IDENTITY;
  expect(matrix.slice(0, 4).map(Math.round)).toEqual([0, -1, 1, 0].map((value) => value + 0));
});

test('patterns begin at the corner of the slide, wherever their shapes are', () => { // all 54 in PowerPoint's picture of a slide, to the pixel
  const fill = { type: 'pattern', preset: 'narVert', foreground: { rgb: 'FF0000' }, background: { rgb: 'FFFFFF' } } as const;
  const [item] = paths(paint(shape({ fill }, { x: 20, y: 7 })));
  expect(item!.fill).toMatchObject({ width: 6, transform: [1, 0, 0, 1, -2, -1] });
});

test('the corners of arrows and stars are never rounded, those of other shapes are', () => {
  const join = (preset: string, own?: 'round' | 'bevel') => paths(paint(shape({ geometry: { preset }, line: { fill: red, width: 6, ...(own && { join: own }) } })))[0]!.stroke!.join;
  expect([join('rightArrow'), join('star5', 'round'), join('star5', 'bevel'), join('leftArrow'), join('rect')]).toEqual(['miter', 'miter', 'bevel', 'round', 'round']);
});

test('the gradient of a line goes from the outer edge of the line to the other', () => { // measured with lines 1 to 24 points wide
  const fill: Fill = { type: 'gradient', angle: 0, stops: [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FFFFFF' } }] };
  expect(paths(paint(shape({ line: { fill, width: 10 } })))[0]!.stroke!.paint).toMatchObject({ from: [-5, 25], to: [105, 25] });
});

test('the projections of old shadows stay upright, as measured on 80 × 40 pt rectangles in PowerPoint', () => {
  const box = { x: 60, y: 48, width: 80, height: 40 };
  for (let preset = 1; preset <= 20; preset++) {
    const effects = { outerShadow: { preset, color: { rgb: '783215' }, blur: 0, distance: 12, direction: 0 } };
    expect(outerEffects(effects, box, environment, true)).toEqual([]);
    const layers = outerEffects(effects, box, environment, false), shadow = layers.at(-1)!;
    expect(layers.length).toBe([13, 17, 18].includes(preset) ? 2 : 1);
    if (shadow.type !== 'shadow') throw new Error('expected a shadow');
    const at = (x: number, y: number) => {
      const [u, v] = transformPoint(shadow.transform ?? IDENTITY, x + box.x, y + box.y);
      return [u + shadow.dx - box.x, v + shadow.dy - box.y];
    };
    const left = [3, 7, 11, 15].includes(preset), right = [4, 8, 12, 16].includes(preset);
    const x = left ? -22.64 : right ? 46.64 : preset === 10 ? -8 : 12;
    const y = [3, 4, 11, 12, 19].includes(preset) ? 20 : [7, 8, 15, 16].includes(preset) ? 60 : preset === 20 ? 80 : preset === 10 ? -10 : 0;
    expect(at(0, 0), `shadow ${preset}`).toEqual([expect.closeTo(x, 2), y]);
    expect(at(80, 40)).toEqual(preset === 9 ? [72, 30] : [92, 40]);
  }
});

test('a lighter second shadow follows or opposes the first and shares its opacity', () => {
  const color = { rgb: 'FDAB34', changes: [['alpha', 0.6]] } as const;
  for (const preset of [13, 17, 18]) {
    const effects = { outerShadow: { preset, color, blur: 0, distance: 12, direction: 90 } };
    const group = paint(shape({ fill: red, effects }, { rotation: 90, flipH: true })).find((item) => item.type === 'group' && item.effects?.length);
    expect(group).toMatchObject({ effects: [
      { type: 'shadow', dx: expect.closeTo(0), dy: preset === 13 ? 24 : -12, color: [255, 255, 154, 0.6] },
      { type: 'shadow', dx: expect.closeTo(0), dy: 12, color: [253, 171, 52, 0.6] },
    ] });
  }
});

test('the fills and borders of a table throw one shadow, its texts none', () => {
  const effects = { outerShadow: { color: { rgb: 'FF0000' }, blur: 0, distance: 10, direction: 0 } } as const;
  const shadowed = paint(table({ effects, style: DEFAULT_TABLE_STYLE })).filter((item) => item.type === 'group' && item.effects?.length);
  expect(shadowed).toMatchObject([{ effects: [{ type: 'shadow', dx: 10, color: [255, 0, 0, 1] }] }]);
  expect(flat(shadowed).map(({ type }) => type)).not.toContain('text');
});

test('a translucent body with beveled edges is shaded as an opaque one', () => {
  const effects = { innerShadow: { color: { rgb: '000000' }, blur: 5, distance: 4, direction: 225 } } as const, fill = { type: 'solid', color: { rgb: 'FF0000', changes: [['alpha', 0.4]] } } as const;
  const items = paint(shape({ fill, effects, scene3d: '<a:sp3d xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:bevelT w="25400"/></a:sp3d>' }));
  const [body] = items.flatMap((item) => (item.type === 'group' ? item.items : [])).flatMap((item) => (item.type === 'group' ? item.items : []));
  expect(body).toMatchObject({ opacity: 0.4, effects: [{ type: 'innerShadow', dx: expect.closeTo(2.83, 2), dy: expect.closeTo(2.83, 2), blur: expect.closeTo(3.33, 2) }] });
  expect(paths(body?.type === 'group' ? body.items : []).every(({ fill }) => fill?.type !== 'solid' || fill.color[3] === 1)).toBe(true);
});

test('the shadow inside a shape is on its fill, and not on its line unless that is all there is', () => { // the boxes of the theme "Foundry"
  const effects = { innerShadow: { color: { rgb: '000000' }, blur: 9, distance: 0, direction: 0 } } as const, line = { fill: red, width: 1 };
  const shadowed = (look: Partial<Shape>): Item[] => paint(shape({ effects, line, ...look })).flatMap((item) => (item.type === 'group' && item.effects?.length ? item.items : []));
  const isLine = (item: Item): boolean => item.type === 'path' && item.stroke !== undefined;
  expect(paths(paint(shape({ effects, line, fill: red }))).map(isLine)).toEqual([false, true]);
  expect(shadowed({ fill: red }).map(isLine)).toEqual([false]);
  expect(shadowed({ fill: { type: 'none' } }).map(isLine)).toEqual([true]);
});

test('beveled edges are not soft', () => {
  const kinds = (scene3d?: string): string[] =>
    paint(shape({ fill: red, effects: { softEdge: { radius: 5 } }, ...(scene3d && { scene3d }) })).flatMap((item) => (item.type === 'group' ? item.effects ?? [] : [])).map(({ type }) => type);
  expect(kinds()).toEqual(['softEdge']);
  expect(kinds('<a:sp3d xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:bevelT w="25400"/></a:sp3d>')).toEqual([]);
});

// ---- equations in text ----

describe('equations in the text of a shape', () => {
  const equation = (letters: string, display = true) => embedded({ type: 'math', omml: `<m:oMath><m:r><m:t>${letters}</m:t></m:r></m:oMath>`, display } as never);
  const own: DrawingEnvironment = { ...environment, equations: setEquations,
    paragraphs: (text, { defaults, box, width }) => shapeParagraphs(text, { styles: [asListStyle({ size: 10 }), asListStyle(defaults)], box, ...(width !== undefined && { width }) }, own) };
  const body = { insetLeft: 10, insetRight: 10, insetTop: 0, insetBottom: 0 };
  const lay = (content: ReturnType<typeof run>[], props: object = {}, fit?: object) => textLayout(shape({ text: richText([paragraph(content)]), body: { ...body, ...props }, ...fit }), own)!;
  const objects = ({ block }: ReturnType<typeof lay>) => block.parts.flatMap(({ layout }) => layout.lines.flatMap(({ fragments }) => fragments.filter(({ kind }) => kind === 'object')));

  test('one alone is as wide as the text may be, one among words is not', () => {
    expect(objects(lay([equation('a')])).map(({ width }) => width)).toEqual([80]);
    expect(objects(lay([run('b '), equation('a')])).map(({ width }) => width)).toEqual([5]);
  });
  test('in columns it has the width of one', () => {
    expect(objects(lay([equation('a')], { columns: 2, columnGap: 10 })).map(({ width }) => width)).toEqual([35]);
  });
  test('without a width for the lines it takes its own', () => {
    expect(objects(lay([equation('a')], { wrap: false })).map(({ width }) => Math.round(width))).toEqual([5]);
  });
  test('without what sets it, its letters are there', () => {
    const [text] = paint(shape({ text: richText([paragraph([equation('a+b')])]) })).filter((item) => item.type === 'text');
    expect(text).toMatchObject({ text: 'a+b' });
  });
});

test('those who have it read to them hear paragraphs, titles, rows and cells, and not what is on every slide', () => {
  const heard = (drawing: Drawing): unknown[] => paint(drawing).flatMap((item) => (item.type === 'group' && item.tag ? [Object.entries(item.tag).flatMap(([key, value]) => (key === 'id' ? [] : [value])).join(' ')] : []));
  const text = { blocks: [paragraph('one'), paragraph('two')] };
  expect(heard(shape({ text }))).toEqual(['P', 'P']);
  expect(heard(shape({ text: richText('Title'), placeholder: { type: 'centeredTitle' } }))).toEqual(['H1']);
  expect(heard(shape({ text: richText('7'), placeholder: { type: 'slideNumber' } }))).toEqual(['Artifact', 'P']);
  expect(heard(table({ parts: { firstRow: true, firstColumn: true } }, [['a', 'b'], ['c', 'd']])))
    .toEqual(['Table', 'TR', 'TH', 'P', 'TH', 'P', 'TR', 'TH Row', 'P', 'TD', 'P']);
  const group = (children: Drawing[]): Drawing => ({ type: 'group', id: '9', frame: { x: 0, y: 0, width: 100, height: 100 }, inner: { x: 0, y: 0, width: 100, height: 100 }, description: 'A house', children });
  const box = shape({ fill: { type: 'solid', color: { rgb: 'FF0000' } } });
  expect(heard(group([box, box]))).toEqual(['Figure A house']);
  expect(heard(group([shape({ text }), box]))).toEqual(['P', 'P']);
});

test('the line around a picture is outside of it, that of a shape on its edge', () => { // PowerPoint's thumbnail of 115982.pptx shows nothing of one that is 18 points wide
  const look = { frame: { x: 0, y: 0, width: 60, height: 40 }, line: { width: 10, fill: { type: 'solid', color: { rgb: '000000' } } } } as const;
  const all = (items: Scene): Item[] => items.flatMap((item) => (item.type === 'group' ? all(item.items) : item));
  const lineOf = (drawing: Drawing) => paths(all(paintDrawing(drawing, environment))).filter(({ stroke }) => stroke).map(({ path }) => pathBounds(path));
  expect(lineOf({ type: 'picture', id: '1', image: { type: 'image', media: 'a' }, ...look })).toEqual([{ x: -5, y: -5, width: 70, height: 50 }]);
  expect(lineOf({ type: 'shape', id: '1', ...look })).toEqual([{ x: 0, y: 0, width: 60, height: 40 }]);
});
