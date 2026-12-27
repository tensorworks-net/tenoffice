// WordArt. How text follows a line was measured in the thumbnails that PowerPoint saves in its files.
import { expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import type { FontFace, Fonts } from '../../fonts/fonts.ts';
import { pathBounds, transformRect, union, NOWHERE } from '../../paint/bounds.ts';
import { transformPoint, type Item, type Rect, type Scene } from '../../paint/scene.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import { paragraph, richText, run } from '../../text/text.ts';
import type { Point } from '../geometry/path.ts';
import { loadPresets } from '../geometry/presets.ts';
import type { Shape, TextBody } from '../model.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import { letterOutlines, paintDrawing } from './drawing.ts';
import { paintingWith } from './load.ts';
import { painters } from './testing.ts';
import type { DrawingEnvironment } from './environment.ts';
import { asListStyle, shapeParagraphs } from './paragraphs.ts';

// Every letter is a square, half as wide as the text is high, that stands on the baseline.
const face = { measures: { unitsPerEm: 1000, capHeight: 500 }, outline: (glyph: number) => (glyph === 0 ? [] : [['M', 0, 0], ['L', 500, 0], ['L', 500, 500], ['L', 0, 500], ['Z']]) } as unknown as FontFace;
const fonts: Fonts = { ...fixedFonts(), shape: (text) => [{ face, glyphs: [...text].map((letter, i) => ({ glyph: letter === ' ' ? 0 : 1, advance: 500, x: 0, y: 0, cluster: i, code: letter.codePointAt(0)! })) }] as never };
const environment: DrawingEnvironment = {
  ...paintingWith(painters, {}),
  fonts, theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors }, presets: await loadPresets(),
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle({ size: 10 }), asListStyle(defaults)], box }, environment),
};

const NONE: TextBody = { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 };
function wordArt(lines: readonly string[], body: TextBody, { props = {}, align, insets = NONE, own = environment, rotation }: { rotation?: number; props?: CharacterProps; align?: ParagraphProps['align']; insets?: TextBody; own?: DrawingEnvironment } = {}): Item[] {
  const shape: Shape = {
    type: 'shape', id: '1', frame: { x: 0, y: 0, width: 200, height: 100, ...(rotation && { rotation }) }, text: richText(lines.map((line) => paragraph([run(line, props)], { ...(align && { align }) }))),
    body: { ...insets, ...body },
  };
  const flat = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...flat(item.items)] : [item]));
  return flat(paintDrawing(shape, own));
}
const boxes = (items: readonly Item[]): Rect[] => items.flatMap((item) => (item.type === 'path' ? [pathBounds(item.path)] : []));
const middle = ({ x, y, width, height }: Rect): number[] => [x + width / 2, y + height / 2].map((value) => Math.round(value) + 0);

test('text between two lines fills the form', () => {
  const box = boxes(wordArt(['ab', 'cd'], { warp: { preset: 'textPlain' } })).reduce(union, NOWHERE);
  expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 0, 200, 100]);
});

test('it fills all of its shape, whatever the file says of the room around text', () => { // as PowerPoint 2021 does with every form
  const widthOf = (insets: TextBody): number => Math.round(boxes(wordArt(['ab'], { warp: { preset: 'textPlain' } }, { insets })).reduce(union, NOWHERE).width);
  expect([widthOf({}), widthOf({ insetLeft: 30, insetRight: 30 })]).toEqual([200, 200]);
});

test('a bent text is seen through its own camera too', () => {
  const scene3d = '<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="3600000" rev="0"/></a:camera></a:scene3d>';
  const turned = wordArt(['ab'], { warp: { preset: 'textPlain' }, scene3d }).flatMap((item) => (item.type === 'group' && item.transform ? [item.transform] : []));
  expect(turned.map((matrix) => matrix.map((value) => Math.round(value * 10) / 10 + 0))).toEqual([[0.5, 0, 0, 1, 50, 0], [1, 0, 0, 1, 0, 0]]); // from 60 degrees aside
});

test('of two lines with a form each, the shorter stays shorter', () => { // as PowerPoint draws "Happy Birthday" in tdf139618
  const lines = boxes(wordArt(['ab', 'abcd'], { warp: { preset: 'textDeflateInflate' } }, { align: 'center' }));
  expect(lines.map(({ x, width }) => [Math.round(x), Math.round(width)])).toEqual([[49, 101], [0, 200]]);
});

test('an old text that is not trimmed keeps the room above and below its letters', () => { // Word's watermark in 0093-docx.docx
  const box = boxes(wordArt(['ab'], { warp: { preset: 'textPlain' }, fromWordArt: true, fullLines: true })).reduce(union, NOWHERE);
  expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([0, 26, 200, 50]); // the size of the font fills the form, and the baseline is 0.24 of it above the bottom
});

test('an untrimmed Word watermark in capitals takes the height of the requested face, even with substitute outlines', () => {
  // Word 2021 draws DRAFT at 103.8 pt in a 145 pt Arial watermark. Liberation Sans alone gives only 99.8 (tdf91687).
  const own = { ...environment, wordFonts: { media: {} }, fonts: { ...fonts, knows: () => true } };
  const box = (text: string, fromWordArt = true, fullLines = true, inWord = true) =>
    boxes(wordArt([text], { warp: { preset: 'textPlain' }, fromWordArt, fullLines }, { own: inWord ? own : environment })).reduce(union, NOWHERE);
  const { x, y, width, height } = box('AB');
  expect([x, y, width, height].map(Math.round)).toEqual([0, 6, 200, 70]);
  expect(box('Ab').height).toBeCloseTo(50);
  expect(box('AB', false).height).toBeCloseTo(50);
  expect(box('AB', true, false).height).toBeCloseTo(100);
  expect(box('AB', true, true, false).height).toBeCloseTo(50);
});

test('a watermark across the page is in the middle of its box, by what is seen of it', () => { // Word with DRAFT at 315 degrees, which is what it makes itself
  const middleAt = (rotation: number): number[] => {
    const items = wordArt(['ab'], { warp: { preset: 'textPlain' }, fromWordArt: true, fullLines: true }, { rotation }), box = boxes(items).reduce(union, NOWHERE);
    const matrices = items.flatMap((item) => (item.type === 'group' && item.transform ? [item.transform] : [])).reverse();
    return matrices.reduce<Point>((at, matrix) => transformPoint(matrix, ...at), [box.x + box.width / 2, box.y + box.height / 2]).map((value) => Math.round(value * 10) / 10);
  };
  expect([0, 45, 315].map(middleAt)).toEqual([[100, 51], [100, 50.7], [100.7, 50]]);
});

test('of an old text with a form for every line, each line has its room', () => { // tdf153258: Word trims only what has one form
  const [first] = boxes(wordArt(['ab', 'ab'], { warp: { preset: 'textDeflateInflate' }, fromWordArt: true }));
  const [filled] = boxes(wordArt(['ab', 'ab'], { warp: { preset: 'textDeflateInflate' } }));
  expect(first!.height).toBeLessThan(filled!.height * 0.6);
});

test('spaces before a text push it aside', () => { // 002438.ppt
  const { x, width } = boxes(wordArt(['  ab'], { warp: { preset: 'textPlain' }, wrap: false }))[0]!;
  expect([x, x + width].map(Math.round)).toEqual([100, 200]);
});

test('the line goes 0.78 of a size below the top of the text, above an arch and below it', () => { // PowerPoint 2021, ten fonts
  const [above, below] = ['textArchUp', 'textArchDown'].map((preset) => boxes(wordArt(['a'], { warp: { preset } }, { align: 'center' }))[0]!);
  expect(above!.y + above!.height).toBeCloseTo((0.96 - 0.78) * 10, 0); // the baseline is 0.96 below the top, and the line at the shape's edge
  expect(below!.y + below!.height).toBeCloseTo(100 + (0.96 - 0.78) * 10, 0);
});

test('text along a line starts where its paragraph is aligned to', () => {
  const at = (align: ParagraphProps['align']): number[] => middle(boxes(wordArt(['a'], { warp: { preset: 'textArchUp' } }, { align }))[0]!);
  expect([at('left'), at('center'), at('right')]).toEqual([[0, 47], [100, -1], [200, 47]]);
});

test('an angle on an ellipse is its parameter, not what one sees', () => {
  const [x, y] = middle(boxes(wordArt(['a'], { warp: { preset: 'textArchUp', adjust: { adj: 225 * 60_000 } } }, { align: 'left' }))[0]!);
  expect(Math.abs(x! - 29)).toBeLessThan(4);
  expect(Math.abs(y! - 13)).toBeLessThan(4);
});

test('lines lie outside of each other, the last on the circle, and below an arch the first', () => {
  const [first, last] = boxes(wordArt(['a', 'b'], { warp: { preset: 'textArchUp' } }, { align: 'center' })).map(middle);
  expect([first![1]! - last![1]!, last![1]]).toEqual([-12, -1]);
  const [above, below] = boxes(wordArt(['a', 'b'], { warp: { preset: 'textArchDown' } }, { align: 'center' })).map(middle);
  expect([above![1], below![1]! - above![1]!]).toEqual([99, 12]);
});

test('too long a text is made smaller, and that of old WordArt fills its line', () => {
  const width = (text: string, body: TextBody): number => boxes(wordArt([text], body)).reduce(union, NOWHERE).width;
  const warp = { preset: 'textArchUp' };
  expect(width('x'.repeat(100), { warp })).toBeLessThan(215);
  expect(width('xxxx', { warp })).toBeLessThan(25);
  expect(width('xxxx', { warp, fromWordArt: true })).toBeGreaterThan(195);
});

test('the shadow of bent text is that of its letters where they are', () => {
  const outerShadow = { color: { rgb: '000000' }, blur: 2, distance: 5, direction: 0, scaleY: 0.5, align: 'b' } as const;
  const shadow = wordArt(['ab'], { warp: { preset: 'textPlain' } }, { props: { effects: { outerShadow } } }).flatMap((item) => (item.type === 'group' ? item.effects ?? [] : []));
  expect(shadow).toMatchObject([{ type: 'shadow', dx: 5, transform: [1, 0, 0, 0.5, 0, 50] }]);
});

test('a gradient goes over all of a bent text, and begins anew with each line of others', () => {
  const fill = { type: 'gradient', angle: 90, stops: [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { rgb: '0000FF' } }] } as const;
  const ranges = (body: TextBody): number[][] => wordArt(['a', 'b'], body, { props: { fill } }).flatMap((item) =>
    ((item.type === 'path' || item.type === 'text') && item.fill?.type === 'linear' ? [[item.fill.from[1], item.fill.to[1]].map((value) => Math.round(value) + 0)] : []));
  expect(ranges({ warp: { preset: 'textPlain' } })).toEqual([[0, 100], [0, 100]]);
  expect(ranges({})).toEqual([[0, 12], [12, 24]]);
});

// ---- fonts that have no outlines to give ----

const bare: DrawingEnvironment = { ...environment, fonts: { ...fixedFonts(), ink: (_, { size }) => ({ above: size / 2, below: 0 }) } }; // the same squares
const groups = (items: readonly Item[]) => items.flatMap((item) => (item.type === 'group' && item.items[0]?.type === 'text' && item.transform ? [{ ...item, text: item.items[0] }] : []));
const cornersOf = (items: readonly Item[]): number[] => {
  const all = groups(items).map(({ transform, text }) => transformRect(transform!, { x: text.x, y: text.y - text.font.size / 2, width: text.width, height: text.font.size / 2 })).reduce(union, NOWHERE);
  return [all.x, all.y, all.x + all.width, all.y + all.height].map(Math.round);
};

test('letters without an outline are stretched into the form, one by one', () => {
  const items = wordArt(['ab c'], { warp: { preset: 'textPlain' } }, { own: bare });
  expect(groups(items).map(({ text }) => text.text)).toEqual(['a', 'b', 'c']);
  expect([cornersOf(items), items.some(({ type }) => type === 'path')]).toEqual([[0, 0, 200, 100], false]);
});

test('they walk along a line where their outlines would', () => {
  for (const preset of ['textArchUp', 'textArchDown', 'textCircle']) {
    const outlines = boxes(wordArt(['abc'], { warp: { preset } }, { align: 'center' })).map(middle), letters = groups(wordArt(['abc'], { warp: { preset } }, { align: 'center', own: bare }));
    const own = letters.map(({ transform, text }) => transformPoint(transform!, text.x + text.width / 2, text.y - text.font.size / 4)), ends = [own[0]!, own.at(-1)!];
    expect([preset, letters.length >= 3]).toEqual([preset, true]);
    const [x, y] = [0, 1].map((k) => (ends[0]![k]! + ends[1]![k]!) / 2);
    expect(Math.hypot(x! - outlines[0]![0]!, y! - outlines[0]![1]!)).toBeLessThan(3);
  }
});

test('a letter that is bent much is put together of pieces, and its line stays as wide as it was', () => {
  const outline = { width: 2, fill: { type: 'solid', color: { rgb: 'FF0000' } } } as const;
  const [first, ...others] = groups(wordArt(['a'], { warp: { preset: 'textInflate' } }, { own: bare, props: { outline } }));
  expect([others.length > 2, others.every(({ clip }) => clip !== undefined)]).toEqual([true, true]);
  const [a, b, c, d] = first!.transform!;
  expect(first!.text.stroke!.width * Math.sqrt(a * d - b * c)).toBeGreaterThan(1.2);
  expect(first!.text.stroke!.width * Math.sqrt(a * d - b * c)).toBeLessThan(2.6);
});

test('the outlines of bent letters are bent, and where the shape is', () => {
  const frame = { x: 300, y: 50, width: 200, height: 100 }, shape: Shape = { type: 'shape', id: '1', frame, text: richText([paragraph([run('ab')])]), body: { ...NONE, warp: { preset: 'textPlain' } } };
  const { x, y, width, height } = letterOutlines(shape, frame, environment).map(pathBounds).reduce(union, NOWHERE);
  expect([x, y, width, height].map(Math.round)).toEqual([300, 50, 200, 100]);
});
