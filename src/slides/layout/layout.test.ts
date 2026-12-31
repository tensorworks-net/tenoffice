import { expect, test } from 'vitest';
import type { Drawing, Shape, TableFrame, TextField } from '../../core/drawing/model.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { provideAll } from '../../core/fonts/all-extras.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { officeFont } from '../../core/fonts/office-fonts.ts';
import type { GroupItem, Item, Scene } from '../../core/paint/scene.ts';
import { embedded, paragraph, richText, run } from '../../core/text/text.ts';
import { defaultNotesMaster } from '../blank.ts';
import { createPresentation } from '../create.ts';
import type { LineBreakRules, Presentation, Slide } from '../model.ts';
import { sheetAt, sheetOf, sheetOfNotes } from '../resolve/index.ts';
import { fieldText } from './fields.ts';
import {
  boundsOf, caretAt, fitShape, fitText, frameAt, hitTest, lineEdges, lineStarts, measureText, moveLine, offsetAt, pages, paintLayout, paintNotes, paintShapes, paintSlide, selectionRects, tableEdges, type DrawingSource,
  type PlacedPosition, type SlideEnvironment,
} from './index.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters, presets: await loadPresets() };
const blank = createPresentation();
const layoutNamed = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
const box = (id: string, others: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame: { x: 100, y: 100, width: 200, height: 100 }, geometry: { preset: 'rect' }, ...others });
const withShapes = (...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout: layoutNamed('Blank'), shapes }] });
const slideOf = (presentation: Presentation): Slide => presentation.slides[0]!;
const paint = (presentation: Presentation, index = 0) => paintSlide(presentation, presentation.slides[index]!, environment);

function* items(scene: Scene): Generator<Item> {
  for (const item of scene) {
    yield item;
    if (item.type === 'group') yield* items(item.items);
  }
}
const texts = (scene: Scene): string[] => [...items(scene)].flatMap((item) => (item.type === 'text' ? [item.text] : []));
const sources = (scene: Scene) => scene.map((item) => (typeof item.source === 'string' ? item.source : `${(item.source as DrawingSource).of} ${(item.source as DrawingSource).shape}`));

test('strict and custom line breaks follow the language of each run, as measured in PowerPoint', () => {
  const languages = ['ja-JP', 'zh-CN', 'zh-TW', 'ko-KR', 'en-US'], texts = ['日月火水ぁ木金', '日月火水林木金', '日月火山竹木金', '日月火水。木金'];
  const deck = withShapes(...languages.flatMap((language, row) => texts.map((value, col) => box(String(2 + row * 4 + col), {
    frame: { x: 0, y: 0, width: 103, height: 85 }, body: { insetTop: 0, insetBottom: 0, insetLeft: 0, insetRight: 0 },
    text: richText([paragraph([run(value, { language, size: 24 })], { eastAsianLineBreak: true, hangingPunctuation: false, wordWrap: true })]),
  }))));
  const starts = (lineBreakRules: LineBreakRules) => {
    const sheet = sheetOf({ ...deck, lineBreakRules }, slideOf(deck));
    return slideOf(deck).shapes.map((_, index) => lineStarts(sheet, ['slides', 0, 'shapes', index, 'text'], 0, 100, environment)[0]).join('');
  };
  const lists = { notAtStart: '林', notAtEnd: '山' };
  expect(starts({ strict: true })).toBe('34434443444344444444');
  expect(starts({ strict: false })).toBe('44434443444344444444');
  expect(starts({ strict: false, custom: { ...lists, language: 'ja-JP' } })).toBe('43344443444344444444');
  expect(starts({ strict: true, custom: { ...lists, language: 'zh-CN' } })).toBe('34434334444344444444');
  expect(starts({ strict: false, custom: { ...lists, language: 'zh-TW' } })).toBe('44434443433444444444');
  expect(starts({ strict: false, custom: { ...lists, language: 'ko-KR' } })).toBe('44434443444344444444');
});

test('PowerPoint rounds measured advances before fitting each line', () => {
  provideAll();
  const fonts: SlideEnvironment['fonts'] = {
    ...fixedFonts(),
    width: (text, font, options) => officeFont(font)!.width(text, options?.features, options?.advanceSteps)! * font.size,
  };
  const first = (family: string, value: string, width: number) => {
    const deck = withShapes(box('2', {
      frame: { x: 0, y: 0, width, height: 100 }, body: { insetTop: 0, insetBottom: 0, insetLeft: 0, insetRight: 0 },
      text: richText([paragraph([run(value, { font: { latin: family, eastAsian: family }, size: 18, language: 'ja-JP' })],
        { eastAsianLineBreak: true, hangingPunctuation: false, wordWrap: true })]),
    }));
    return lineStarts(sheetOf(deck, slideOf(deck)), ['slides', 0, 'shapes', 0, 'text'], 0, 100, { ...environment, fonts })[0];
  };
  expect(first('MS UI Gothic', '田中「ＴｅｎＯｆｆｉｃｅは？」と尋ねました。', 215)).toBe(17);
  expect(first('Meiryo', '1234567890.1234567890,987654321', 118)).toBe(11);

  // At 16 pt in Aptos Narrow italic, the text up to and including "widely" takes 179.02 pt.
  const words = (width: number, indentStart = 0, indentEnd = 0) => {
    const deck = withShapes(box('2', {
      frame: { x: 0, y: 0, width, height: 100 }, body: { insetTop: 0, insetBottom: 0, insetLeft: 0, insetRight: 0 },
      text: richText([paragraph([run('Maximum values vary widely across categories.',
        { font: { latin: 'Aptos Narrow' }, size: 16, italic: true, language: 'en-US' })], { indentStart, indentEnd })]),
    }));
    return lineStarts(sheetOf(deck, slideOf(deck)), ['slides', 0, 'shapes', 0, 'text'], 0, 100, { ...environment, fonts })[0];
  };
  expect(words(179.124)).toBe(20);
  expect(words(179.125)).toBe(27);
  expect(words(300, 120.974)).toBe(27);
  expect(words(300, 0, 120.976)).toBe(20);
  expect(words(300, 60.47, 60.47)).toBe(27);
});

test('PowerPoint prefers an East Asian alternate language and wraps Korean words and syllables separately', () => {
  const first = (text: string, language: string, languageEastAsian: string, wordWrap = true, eastAsianLineBreak = true) => {
    const p = withShapes(box('2', {
      frame: { x: 0, y: 0, width: 103, height: 85 }, body: { insetLeft: 0, insetRight: 0 },
      text: richText([paragraph([run(text, { language, languageEastAsian, size: 24 })], { eastAsianLineBreak, hangingPunctuation: false, wordWrap })]),
    }));
    return lineStarts(sheetOf(p, slideOf(p)), ['slides', 0, 'shapes', 0, 'text'], 0, 100, environment)[0];
  };
  expect(first('日月火水ぁ木金', 'en-US', 'ja-JP')).toBe(3);
  expect(first('日月火水ぁ木金', 'ja-JP', 'en-US')).toBe(3);
  expect(first('日月火水ぁ木金', 'ja-JP', 'zh-CN')).toBe(4);
  expect(first('日月火水々木金', 'en-US', 'zh-SG')).toBe(3);
  expect(first('日月火水々木金', 'en-US', 'zh-HK')).toBe(4);
  expect(first('가 나다라마바', 'en-US', 'ko-KR')).toBe(2);
  expect(first('가 나다라마바', 'en-US', 'ko-KR', false)).toBe(4);
  expect(first('가 나다라마바', 'ko-KR', 'en-US', true, false)).toBe(2);
  expect(first('가 나다라마바', 'en-US', 'ja-JP', true, false)).toBe(4);
  expect(first('ab abcdefg', 'en-US', 'ko-KR', false)).toBe(3);
  expect(first('ab abcde-fg', 'en-US', 'en-US', false)).toBe(8);
  expect(first('ab abcde!fg', 'en-US', 'ja-JP', false)).toBe(7);
});

test('a slide is its background, what it shows of master and layout, and its own shapes', () => {
  const master = blank.masterOrder[0]!, layout = layoutNamed('Blank');
  const presentation: Presentation = {
    ...withShapes(box('2', { fill: red })),
    masters: { [master]: { ...blank.masters[master]!, shapes: [...blank.masters[master]!.shapes, box('20', { fill: red })] } },
    layouts: { ...blank.layouts, [layout]: { ...blank.layouts[layout]!, shapes: [...blank.layouts[layout]!.shapes, box('30', { fill: red })] } },
  };
  const scene = paint(presentation);
  expect(sources(scene)).toEqual(['background', 'master 20', 'layout 30', 'slide 2']);
  expect(scene[0]).toMatchObject({ type: 'path', fill: { type: 'solid', color: [255, 255, 255, 1] } });
});

test('a background in the theme’s style takes the color it is given', () => {
  const slide: Slide = { ...slideOf(withShapes()), background: { style: { index: 1001, color: { theme: 'accent1' } } } };
  expect(paint({ ...blank, slides: [slide] })[0]).toMatchObject({ fill: { type: 'solid', color: [0x15, 0x60, 0x82, 1] } });
});

test('a background may be shaded from the title, wherever that stands', () => {
  const stops = [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: { rgb: '000000' } }], fill = { type: 'gradient', path: 'shape', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }, stops } as const;
  const focus = (followsTitle: boolean, ...shapes: Shape[]) => {
    const [item] = paint({ ...blank, slides: [{ id: '256', layout: layoutNamed('Blank'), shapes, background: { fill, followsTitle } }] });
    return item?.type === 'path' && item.fill?.type === 'box' ? item.fill.focus : undefined;
  };
  const title = box('2', { placeholder: { type: 'title' } }), middle = { x: 480, y: 270, width: 0, height: 0 }, close = ({ x, y, width, height }: typeof middle) => ({ x: expect.closeTo(x), y: expect.closeTo(y), width: expect.closeTo(width), height: expect.closeTo(height) });
  expect([focus(true, title), focus(false, title), focus(true, box('2'))]).toEqual([close(title.frame!), close(middle), close(middle)]);
  expect(focus(true, { ...title, frame: { x: 0, y: 0, width: 10, height: 10 } })).toEqual(close({ x: 0, y: 0, width: 10, height: 10 }));
  const printed = (frame: NonNullable<Shape['frame']>) => {
    const [slide] = pages({ ...blank, slides: [{ id: '256', layout: layoutNamed('Blank'), shapes: [{ ...title, frame }], background: { fill, followsTitle: true } }] }, environment);
    const item = slide!.scene[0];
    return item?.type === 'path' && item.fill?.type === 'box' ? item.fill.focus : undefined;
  };
  expect(printed({ x: 400, y: 200, width: 240, height: 90 })).toEqual(close({ x: 960 * 400 / 720, y: 240, width: 0, height: 0 }));
  expect(printed({ x: 0, y: 0, width: 960, height: 540 })).toEqual(close(middle));
});

test('only what changed is painted again', () => {
  const still = box('2', { fill: red }), before = withShapes(still, box('3', { fill: red }));
  const after = withShapes(still, box('3', { fill: red, frame: { x: 150, y: 100, width: 200, height: 100 } }));
  const [, first, second] = paint(before), [, same, moved] = paint({ ...after, themes: before.themes });
  expect(same).toBe(first);
  expect(moved).not.toBe(second);
  expect(paintShapes(before, slideOf(before), ['3'], environment)).toEqual([second]);
  expect(paintShapes(before, slideOf(before), [], environment)).toEqual([]);
  const selected = paintShapes(before, slideOf(before), ['3', 'missing', '2', '3'], environment);
  expect(selected).toHaveLength(2);
  expect(selected[0]).toBe(first);
  expect(selected[1]).toBe(second);
});

test('a shape that was only moved is what it was, moved, unless it shows what is behind it', () => {
  const shape = box('2', { fill: red, text: richText('Here') }), before = withShapes(shape), moved = (one: Shape): Shape => ({ ...one, frame: { ...one.frame!, x: 130, y: 90 } });
  const [was] = paint(before).slice(-1) as [GroupItem], [is] = paint(withShapes(moved(shape))).slice(-1) as [GroupItem];
  expect([is.items === was.items, is.transform]).toEqual([true, [1, 0, 0, 1, 30, -10]]);
  const [larger] = paint(withShapes({ ...shape, frame: { ...shape.frame!, width: 201 } })).slice(-1) as [GroupItem];
  expect([larger.items === was.items, larger.transform]).toEqual([false, undefined]);
  const window = box('3', { backgroundFill: true, geometry: { preset: 'ellipse' } });
  paint(withShapes(window));
  expect((paint(withShapes(moved(window))).at(-1) as GroupItem).transform).toBeUndefined();
});

test('and it is the same item as long as it stays there, whatever else is changed', () => {
  const [one, other] = [box('2', { fill: red, text: richText('Here') }), box('3', { fill: red })], moved = { ...one, frame: { ...one.frame!, x: one.frame!.x + 50 } };
  paint(withShapes(one, other));
  const [was] = paint(withShapes(moved, other)).slice(-2), [is, changed] = paint(withShapes(moved, { ...other, text: richText('A letter') })).slice(-2);
  expect(is).toBe(was);
  expect(changed).not.toBe(was);
});

test('the background stays the same item while shapes change', () => {
  const [before] = paint(withShapes(box('2', { fill: red }))), [after] = paint(withShapes(box('2')));
  expect(before!.source).toBe('background');
  expect(after).toBe(before);
});

test('empty placeholders are seen only by those who edit', () => {
  expect(texts(paint(blank))).toEqual([]);
  expect(texts(paintSlide(blank, slideOf(blank), { ...environment, prompts: true })).join(' ')).toBe('Click to add title Click to add subtitle');
  expect(texts(paintLayout(blank, layoutNamed('Title Only'), environment)).join(' ')).toContain('Click to edit Master title style');
});

test('fields show the number of their slide, and today where that is known', () => {
  const number = box('2', { text: richText([paragraph([embedded({ type: 'field', field: 'slidenum', text: '‹#›' } as never)])]) });
  const slides = ['256', '257'].map((id): Slide => ({ id, layout: layoutNamed('Blank'), shapes: [number] }));
  const presentation: Presentation = { ...blank, firstSlideNumber: 7, slides };
  expect([0, 1].map((index) => texts(paint(presentation, index)))).toEqual([['7'], ['8']]);

  const now = new Date(2027, 9, 12, 16, 28, 34), show = (field: string) => fieldText({ type: 'field', field, text: 'then' }, 1, now);
  expect(['datetime1', 'datetime2', 'datetime3', 'datetime5', 'datetime7', 'datetime8', 'datetime10', 'datetime13', 'other'].map(show)).toEqual(
    ['10/12/2027', 'Tuesday, October 12, 2027', '12 October 2027', '12-Oct-27', 'Oct-27', '10/12/2027 4:28 PM', '16:28', '4:28:34 PM', 'then']);
  expect(fieldText({ type: 'field', field: 'datetime1', text: 'then' }, 1, undefined)).toBe('then');
  // In the language of the text, if there is one
  const said = (language: string) => [1, 3, 4].map((kind) => fieldText({ type: 'field', field: `datetime${kind}`, text: '' }, 1, now, language));
  expect(['da-DK', 'de-DE', 'en-GB', 'x'].map(said)).toEqual([
    ['12.10.2027', '12. oktober 2027', '12. oktober 2027'], ['12.10.2027', '12. Oktober 2027', '12. Oktober 2027'], ['12/10/2027', '12 October 2027', '12 October 2027'], ['10/12/2027', '12 October 2027', 'October 12, 2027'],
  ]);
});

test('a drawing shared between slides reflects page name, order and slide count changes', () => {
  const field = (field: string) => embedded({ type: 'field', field, text: 'Old' } as TextField);
  const label = box('2', { text: richText([paragraph([field('slidename'), { text: '/', props: {} }, field('slidecount')])]) });
  const deck = withShapes(label), first = deck.slides[0]!;
  const changed = { ...deck, slides: [{ ...first, name: 'Here' }, { ...first, id: '257' }] };
  expect(texts(paint(deck)).join('')).toBe('Slide 1/1');
  expect(texts(paint(changed)).join('')).toBe('Here/2');
  expect(texts(paint(changed, 1)).join('')).toBe('Slide 2/2');
  expect(texts(paint({ ...changed, slides: [{ ...first, name: 'There' }, changed.slides[1]!] })).join('')).toBe('There/2');
});

test('pages are the slides that are not hidden', () => {
  const presentation = { ...blank, slides: [...blank.slides, { ...slideOf(blank), id: '257', hidden: true }, { ...slideOf(blank), id: '258' }] };
  expect([...pages(presentation, environment)].map(({ width, height, anchors }) => [width, height, Object.keys(anchors!)])).toEqual([[960, 540, ['256']], [960, 540, ['258']]]);
});

test('a notes page shows its slide in the frame for it', () => {
  const image: Shape = { type: 'shape', id: '2', placeholder: { type: 'slideImage' } }, body: Shape = { type: 'shape', id: '3', placeholder: { type: 'body', index: 1 }, text: richText('A note') };
  const presentation: Presentation = { ...blank, slides: [{ ...slideOf(withShapes(box('2', { fill: red }))), notes: { shapes: [image, body] } }] };
  const scene = paintNotes(presentation, slideOf(presentation), environment), picture = scene.find((item): item is GroupItem => item.type === 'group' && item.clip !== undefined)!;
  expect(picture.transform![0]).toBeCloseTo(432 / 960);
  expect(texts(scene).join('')).toContain('A note');
  expect(frameAt(sheetOfNotes(presentation, slideOf(presentation)), ['slides', 0, 'notes', 'shapes', 1])?.width).toBeCloseTo(432);
});

// ---- text ----

const text = (value: string, others: Partial<Shape> = {}): Shape => box('2', { text: richText(value), body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 }, ...others });
const sheetWith = (...shapes: Drawing[]) => { const presentation = withShapes(...shapes); return sheetOf(presentation, slideOf(presentation)); };

test('text is measured, shrunk to fit, or the shape grown', () => { // letters are half as wide as the font is large: 9 points
  const shape = text('abcde fghij klmno pqrst uvwxy'), sheet = sheetWith(shape), { width, height } = measureText(shape, sheet, environment);
  expect(width).toBe(17 * 9);
  expect(measureText(shape, sheet, environment, { scale: 0.5, spacing: 1 }).height).toBeCloseTo(height / 4);
  const small = { ...shape, frame: { x: 0, y: 0, width: 200, height: height * 0.8 } }, fit = fitText(small, sheetWith(small), environment);
  expect(fit.scale).toBeLessThan(1);
  expect(measureText(small, sheetWith(small), environment, fit).height).toBeLessThanOrEqual(height * 0.8 + 0.5);
  expect(fitShape(small, sheetWith(small), environment).height).toBeCloseTo(height, 0);
});

test('PowerPoint rounds shrunken fonts but keeps character, paragraph and line spacing in points', () => {
  const fitted = (scale: number, size = 32) => {
    const line = paragraph([{ text: 'abc', props: { size, spacing: 3.5 } }], { spaceBefore: 10, spaceAfter: 6, lineSpacing: { exactly: 42 } });
    const shape = box('2', { text: richText([line, line]), body: { fit: { type: 'text', scale, spacing: 0.8 } } });
    return [...items(paint(withShapes(shape)))].filter((item) => item.type === 'text');
  };
  const [first, second] = fitted(0.775);
  expect(first!.font.size).toBe(25);
  expect(first!.spacing).toBe(3.5);
  expect(second!.y - first!.y).toBeCloseTo(58);
  expect(fitted(0.25, 18)[0]!.font.size).toBe(5);
  expect(fitted(1, 22.5)[0]!.font.size).toBe(22.5);
});

test('older Impress anchors overflowing text at the top only when aligned to a side or centered', () => {
  const text = richText(['a', 'b', 'c'].map((line) => paragraph(line)));
  const positions = (body: Shape['body'], height = 30) => {
    const doc = withShapes(box('2', { text, body, frame: { x: 100, y: 100, width: 200, height } }));
    return [false, true].map((legacyTextOverflow) => {
      const sheet = sheetOf({ ...doc, legacyTextOverflow }, slideOf(doc));
      return caretAt(sheet, { path: [...FIRST, 'text'], offset: 0 }, environment)!.from[1];
    });
  };
  const [bottom, top] = positions({ anchor: 'bottom', anchorSide: 'left' });
  expect(top).toBeGreaterThan(bottom!);
  expect(positions({ anchor: 'top' })).toEqual([top, top]);
  expect(positions({ anchor: 'bottom' })).toEqual([bottom, bottom]);
  expect(positions({ anchor: 'center', anchorCenter: true })[1]).toBeCloseTo(top!);
  const [modern, legacy] = positions({ anchor: 'bottom', anchorSide: 'right' }, 300);
  expect(modern).toBeGreaterThan(top!);
  expect(legacy).toBe(modern);
});

test('offsets and places lead to each other, in turned shapes and in groups', () => {
  const plain = text('abc'), turned = text('abc', { frame: { x: 100, y: 100, width: 200, height: 100, rotation: 90 } });
  const path = [...FIRST, 'text'], caret = (shape: Shape, offset: number) => caretAt(sheetWith(shape), { path, offset }, environment)!;
  expect(caret(plain, 2).from).toEqual([118, 100]);
  expect(caret(turned, 0).from.map(Math.round)).toEqual([250, 50]);
  expect(caret(turned, 1).from.map(Math.round)).toEqual([250, 59]);
  for (const shape of [plain, turned]) {
    const { from, to } = caret(shape, 2);
    expect(offsetAt(sheetWith(shape), path, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, environment)).toMatchObject({ path, offset: 2 });
  }
  const group: Drawing = { type: 'group', id: '5', frame: { x: 0, y: 0, width: 400, height: 400 }, inner: { x: 0, y: 0, width: 200, height: 200 }, children: [plain] };
  expect(caretAt(sheetWith(group), { path: [...FIRST, 'children', 0, 'text'], offset: 0 }, environment)!.from).toEqual([200, 200]);
  expect(boundsOf(sheetWith(group), [...FIRST, 'children', 0])).toEqual({ x: 200, y: 200, width: 400, height: 200 });
  expect(selectionRects(sheetWith(plain), { path, from: 0, to: 2 }, environment)!.rects).toMatchObject([{ x: 0, width: 18 }]);
});

test('a sheet answers for its own shapes, whatever kind it is', () => {
  const presentation = withShapes(text('abc')), { path } = sheetOf(presentation, slideOf(presentation)), id = layoutNamed('Title Only');
  expect(path).toEqual(['slides', 0]);
  expect(caretAt(sheetOf(presentation, slideOf(presentation)), { path: ['slides', 1, 'shapes', 0, 'text'], offset: 0 }, environment)).toBeUndefined();
  const sheets = [['layouts', id], ['masters', blank.masterOrder[0]!], ['notesMaster']].map((at) => sheetAt({ ...blank, notesMaster: defaultNotesMaster(blank) }, at)!);
  expect(sheets.map((sheet) => sheet.path)).toEqual([['layouts', id], ['masters', blank.masterOrder[0]], ['notesMaster']]);
  for (const sheet of sheets) {
    const { x, y, width, height } = boundsOf(sheet, [...sheet.path, 'shapes', 0])!;
    expect(hitTest(sheet, x + width / 2, y + height / 2, { ...environment, prompts: true })?.path).toEqual([...sheet.path, 'shapes', 0]);
  }
  // A slide that is being changed is not yet in the presentation.
  expect(sheetOf(presentation, { ...slideOf(presentation), shapes: [] }).path).toEqual(['slides', 0]);
});

test('from line to line, and to the ends of one', () => { // 22 letters and a space to a line
  const sheet = sheetWith(text('a wide line that wraps here\ni\na third paragraph')), path = [...FIRST, 'text'], seen: number[] = [];
  let at: PlacedPosition & { readonly x?: number } | undefined = { path, offset: 10, side: 1 };
  expect(lineEdges(sheet, at, environment)).toEqual({ start: { path, offset: 0, side: 1 }, end: { path, offset: 23, side: -1 } });
  expect(lineStarts(sheet, path, 0, 100, environment)).toEqual([23, 28, 30]);
  for (; at; at = moveLine(sheet, at, 1, environment, at.x)) seen.push(at.offset);
  expect(seen).toEqual([10, 27, 29, 40]);
  expect(moveLine(sheet, { path, offset: 40, side: 1 }, -1, environment, 90)).toMatchObject({ offset: 29, x: 90 });
  expect(moveLine(sheet, { path, offset: 5 }, -1, environment)).toBeUndefined();
});

// ---- what is at a point ----

const hits = (x: number, y: number, ...shapes: Drawing[]) => hitTest(sheetWith(...shapes), x, y, environment);
const FIRST = ['slides', 0, 'shapes', 0];

test('a filled shape is hit inside its outline, an empty one on its line', () => {
  const round = box('2', { geometry: { preset: 'ellipse' }, fill: red }), hollow = box('3', { geometry: { preset: 'rect' } });
  expect(hits(200, 150, round)).toMatchObject({ part: 'inside', path: FIRST });
  expect(hits(105, 105, round)).toBeUndefined();
  expect(hits(200, 150, round, hollow)).toMatchObject({ drawing: { id: '2' } });
  expect(hits(200, 101, round, hollow)).toMatchObject({ drawing: { id: '3' }, part: 'outline', path: ['slides', 0, 'shapes', 1] });
  expect(hits(200, 150, { ...round, hidden: true })).toBeUndefined();
});

test('text is hit where its lines are', () => {
  expect(hits(110, 105, text('abc'))).toMatchObject({ part: 'text', path: FIRST, text: { path: [...FIRST, 'text'], offset: 1, side: 1 } });
  expect(hits(110, 180, text('abc'))).toBeUndefined();
  expect(hits(110, 180, text('abc', { fill: red }))).toMatchObject({ part: 'inside' });
});

test('shapes in groups are found with the groups around them', () => {
  const group: Drawing = { type: 'group', id: '5', frame: { x: 0, y: 0, width: 400, height: 400 }, inner: { x: 0, y: 0, width: 200, height: 200 }, children: [box('2', { fill: red, frame: { x: 0, y: 0, width: 10, height: 10 } })] };
  expect(hits(15, 15, group)).toMatchObject({ drawing: { id: '2' }, path: [...FIRST, 'children', 0], groups: [{ id: '5' }] });
  expect(hits(25, 15, group)).toBeUndefined();
});

test('cells of tables are found, and where the table’s lines are', () => {
  const cell = (value: string) => ({ text: richText(value) });
  const table: TableFrame = {
    type: 'table', id: '4', frame: { x: 10, y: 20, width: 200, height: 60 },
    table: { columns: [{ id: 'a', width: 50 }, { id: 'b', width: 150 }], rows: [{ id: 'r', height: 40, cells: [cell('ab'), cell('cd')] }, { id: 's', height: 40, cells: [cell('ef'), cell('gh')] }] },
  };
  const sheet = sheetWith(table), inCell = (row: number, column: number) => [...FIRST, 'table', 'rows', row, 'cells', column, 'text'];
  expect(hits(100, 70, table)).toMatchObject({ part: 'text', path: FIRST, cell: { row: 1, column: 1 }, text: { path: inCell(1, 1), offset: 2 } });
  expect(hits(100, 95, table)).toMatchObject({ part: 'text', cell: { row: 1, column: 1 } });
  expect(hits(60, 60, table)).toMatchObject({ cell: { row: 0, column: 0 } });
  expect(hits(100, 105, table)).toBeUndefined();
  const rtl = { ...table, table: { ...table.table, rtl: true } };
  expect(hits(200, 95, rtl)).toMatchObject({ cell: { row: 1, column: 0 } });
  expect(hits(100, 95, rtl)).toMatchObject({ cell: { row: 1, column: 1 } });
  expect(tableEdges(sheetWith(rtl), FIRST, environment)).toEqual({ columns: [210, 160, 10], rows: [20, 60, 100] });
  const taller = { ...table, table: { ...table.table, rows: [{ id: 'r', height: 40, cells: [cell('a\nb\nc\nd\ne'), cell('next')] }] } };
  const bottom = tableEdges(sheetWith(taller), FIRST, environment)!.rows.at(-1)!;
  expect(bottom).toBeGreaterThan(90);
  expect(hits(100, bottom - 1, taller)).toMatchObject({ cell: { row: 0, column: 1 } });
  expect(tableEdges(sheet, FIRST, environment)).toEqual({ columns: [10, 60, 210], rows: [20, 60, 100] });
  expect(caretAt(sheet, { path: inCell(1, 0), offset: 1 }, environment)!.from[0]).toBeCloseTo(10 + 7.2 + 9);
  expect(moveLine(sheet, { path: inCell(0, 1), offset: 1 }, 1, environment)).toMatchObject({ path: inCell(1, 1), offset: 1 });
  expect(moveLine(sheet, { path: inCell(0, 1), offset: 1 }, -1, environment)).toBeUndefined();
});

test('a table is laid out once, however many of its cells are asked for', () => { // a calendar of 49 cells took 10 ms for each step of the caret
  let measured = 0;
  const fonts = fixedFonts(), counting: SlideEnvironment = { ...environment, fonts: { ...fonts, width: (...asked) => { measured++; return fonts.width(...asked); } } };
  const numbers = [...Array(6).keys()], sheet = sheetWith({
    type: 'table', id: '4', frame: { x: 0, y: 0, width: 300, height: 120 },
    table: { columns: numbers.map((n) => ({ id: `c${n}`, width: 50 })), rows: numbers.map((n) => ({ id: `r${n}`, height: 20, cells: numbers.map((m) => ({ text: richText(`${n}${m}`) })) })) },
  });
  const all = (): void => { for (const row of numbers) for (const column of numbers) caretAt(sheet, { path: [...FIRST, 'table', 'rows', row, 'cells', column, 'text'], offset: 0 }, counting); };
  all();
  const first = measured;
  all();
  expect(first).toBeGreaterThan(0);
  expect(measured).toBeLessThan(first * 1.2);
});

test('a picture placeholder has holes where its contours overlap and where a path has no fill', () => {
  const path = { width: 200, height: 100, commands: [
    ['moveTo', 0, 0], ['lineTo', 100, 0], ['lineTo', 100, 100], ['lineTo', 0, 100], ['close'],
    ['moveTo', 50, 0], ['lineTo', 150, 0], ['lineTo', 150, 100], ['lineTo', 50, 100], ['close'],
  ] } as const;
  const bare = { width: 200, height: 100, fill: 'none', commands: [['moveTo', 160, 0], ['lineTo', 200, 0], ['lineTo', 200, 100], ['lineTo', 160, 100], ['close']] } as const;
  const holder = box('2', { placeholder: { type: 'picture', index: 13 }, fill: red, geometry: { custom: { paths: [path, bare] } } });
  const sheet = sheetWith(holder);
  for (const prompts of [false, true]) {
    const hit = (x: number) => hitTest(sheet, x, 150, environment, { prompts })?.part;
    expect([125, 175, 225, 275].map(hit)).toEqual(['inside', undefined, 'inside', undefined]);
  }
  expect([...items(paint(withShapes(holder)))].some((item) => item.type === 'path' && item.rule === 'evenodd')).toBe(true);
  const picture = { ...holder, type: 'picture', image: { type: 'image', media: 'Red' } } as const;
  const clip = [...items(paint(withShapes(picture)))].find((item) => item.type === 'group' && item.clipRule === 'evenodd');
  expect(clip?.type === 'group' && clip.clip).toHaveLength(path.commands.length);
});

test('a place for something is hit anywhere by those who see it', () => {
  const empty = box('2', { placeholder: { type: 'body', index: 1 } });
  expect(hits(200, 150, empty)).toBeUndefined();
  expect(hitTest(sheetWith(empty), 200, 150, { ...environment, prompts: true })).toMatchObject({ part: 'inside', path: FIRST });
  expect(hitTest(sheetWith({ ...empty, text: richText('') }), 200, 150, { ...environment, prompts: true })).toMatchObject({ text: { path: [...FIRST, 'text'], offset: 0 } });
});

test('an empty placeholder shows the fill that its layout gives it', () => {
  const id = layoutNamed('Title Only'), layout = blank.layouts[id]!, holder: Shape = { type: 'shape', id: '9', placeholder: { type: 'table', index: 10 } };
  const frame = { x: 10, y: 10, width: 100, height: 50 }, colored = (own: Partial<Shape>): Presentation => ({
    ...blank, layouts: { ...blank.layouts, [id]: { ...layout, shapes: [{ ...holder, frame, ...own }] } }, slides: [{ id: '256', layout: id, shapes: [holder] }],
  });
  expect(paint(colored({ fill: red }))).toHaveLength(2);
  expect(paint(colored({}))).toHaveLength(1);
});
