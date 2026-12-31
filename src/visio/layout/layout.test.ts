import { describe, expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { pathBounds } from '../../core/paint/bounds.ts';
import type { Item, Scene } from '../../core/paint/scene.ts';
import { embedded, paragraph, richText, run } from '../../core/text/text.ts';
import { createDrawing } from '../create.ts';
import { addLayer, selectShapes, setLayer, setLook, setShapeLayers, setTextLook } from '../edit/index.ts';
import { read, write } from '../files.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument, VisioField } from '../model.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { caretAt, hitTest, measuring, offsetAt, paintPage, pages, sizeOf } from './index.ts';
import { dashOf, lineWithEnds } from './lines.ts';

const environment = { fonts: fixedFonts() }, P = ['pages', 0];
const all = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...all(item.items)] : [item]));
const itemsOf = (drawing: VisioDocument, index = 0): Item[] => all(paintPage(drawing, drawing.pages[index]!, environment));
const said = (drawing: VisioDocument, index = 0): string => itemsOf(drawing, index).flatMap((item) => (item.type === 'text' ? [item.text] : [])).join('|');
const BOX = { x: 100, y: 50, width: 100, height: 40 };

describe('painting', () => {
  test('a large closed POLYLINE can be filled and rounded without spreading its points as arguments', () => {
    const curve = 'POLYLINE(1,1,' + '1,0,1,1,0,1,2,1,'.repeat(31) + '1,0,1,1,0,1)';
    const row = ['PolylineTo', { X: 1, Y: 0.5, A: curve }] as const, count = 1024;
    const sections = { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ...Array.from({ length: count }, () => row), ['LineTo', { X: 0, Y: 0 }]) };
    for (const Rounding of [0, 0.05]) {
      const drawing = drawingOf([shapeOf('1', { ...PLACED, Rounding }, { sections })]);
      const [inside, outside] = itemsOf(drawing).filter((item) => item.type === 'path');
      const path = inside!.path;
      expect(path.filter(([op]) => op === 'L').length).toBe(count * 128 + 1);
      const arcs = path.filter(([op]) => op === 'C').length;
      if (Rounding) expect(arcs).toBeGreaterThan(count * 64);
      else expect(arcs).toBe(0);
      expect(path.length).toBe(count * 128 + 3 + arcs);
      expect(inside?.path.at(-1)).toEqual(['Z']);
      expect(inside?.path).toBe(outside?.path);
    }
  });

  test('the fill connects the parts of one section across pen lifts, even after closed loops', () => {
    const line = [['MoveTo', { X: 0, Y: 1 }], ['LineTo', { X: 2, Y: 1 }]] as const;
    const triangle = (x: number) => [['MoveTo', { X: x, Y: 0 }], ['LineTo', { X: x + 0.25, Y: 1 }], ['LineTo', { X: x + 0.5, Y: 0 }], ['LineTo', { X: x, Y: 0 }]] as const;
    const sections = { Geometry1: rowsOf(...line, ...triangle(0), ...line, ...triangle(1), ...line), Geometry2: rowsOf(...line, ...triangle(1.5)) };
    const [fill, ...lines] = itemsOf(drawingOf([shapeOf('1', PLACED, { sections })])).filter((item) => item.type === 'path');
    expect(fill?.path.map(([kind]) => kind).join('')).toEqual('M' + 'L'.repeat(13) + 'ZMLLLLLZ');
    expect(lines.map((item) => item.path.length)).toEqual([16, 7]);
  });

  test('two rails enclose a selectable face with a hole but have no strokes between them', async () => {
    const bottom = [['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }]] as const;
    const top = [['MoveTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 1 }]] as const;
    const hole = rowsOf(['MoveTo', { X: 0.5, Y: 0.25 }], ['LineTo', { X: 1.5, Y: 0.25 }], ['LineTo', { X: 1.5, Y: 0.75 }], ['LineTo', { X: 0.5, Y: 0.75 }]);
    const rail = rowsOf(...bottom, ...top, ['MoveTo', { X: 1, Y: 1 }]);
    const drawing = drawingOf([shapeOf('1', PLACED, { sections: { Geometry1: rail, Geometry2: hole } })]);
    for (const doc of [drawing, await read(await write(drawing)), await read(await write(drawing, 'vdx'))]) {
      const [fill, rails] = itemsOf(doc).filter((item) => item.type === 'path');
      expect(fill?.path.map(([kind]) => kind).join('')).toBe('MLLLZMLLLZ');
      expect(rails?.path.map(([kind]) => kind).join('')).toBe('MLMLM');
      const y = sizeOf(doc, doc.pages[0]!).height - 144;
      expect(hitTest(doc, P, 73, y, environment)?.part).toBe('inside');
      expect(hitTest(doc, P, 144, y, environment)).toBeUndefined();
      expect(hitTest(doc, P, 144, y + 36, environment)?.part).toBe('outline');
    }
    const split = drawingOf([shapeOf('1', PLACED, { sections: { Geometry1: rowsOf(...bottom), Geometry2: rowsOf(...top) } })]);
    expect(itemsOf(split).some((item) => item.type === 'path' && item.fill)).toBe(false);
  });

  test('an ellipse starts a new fill, then connects from its start to the part that follows', () => {
    const loop = ['Ellipse', { X: 1, Y: 0.5, A: 1.5, B: 0.5, C: 1, D: 1 }] as const;
    const section = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 2, Y: 1 }], loop,
      ['MoveTo', { X: 0, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]);
    const [fill, line] = itemsOf(drawingOf([shapeOf('1', PLACED, { sections: { Geometry1: section } })])).filter((item) => item.type === 'path');
    expect(fill?.path.map(([kind]) => kind).join('')).toMatch(/^MLLZMC+L{2,3}Z$/);
    expect(fill?.path.slice(-3)).toEqual([['L', 0, 0], ['L', 0, 72], ['Z']]);
    expect(line?.path.map(([kind]) => kind).join('')).toMatch(/^MLLMC+ZML$/);
  });

  test('a shape stands where it was put, with its fill, its line and its text', () => {
    const drawing = createDrawing({ pages: [{ width: 400, height: 300, shapes: [{ ...BOX, text: 'Pump', look: { fill: { type: 'solid', color: { rgb: '336699' } }, line: { width: 3 } } }] }] }), [page] = [...pages(drawing, environment)];
    expect([page!.width, page!.height]).toEqual([400, 300]);
    const paths = itemsOf(drawing).filter((item) => item.type === 'path');
    expect(paths.map((path) => path.fill ?? path.stroke)).toMatchObject([{ type: 'solid', color: [51, 102, 153, 1] }, {}]);
    expect(paths[1]!.stroke!.width).toBeCloseTo(3);
    expect(said(drawing)).toBe('Pump');
  });

  test('a page has its scale, and one that lies behind is seen on it', () => {
    const made = createDrawing({ pages: [{ shapes: [{ ...BOX, text: 'front' }] }, { shapes: [{ ...BOX, text: 'behind' }] }] }), [front, back] = made.pages;
    const drawing: VisioDocument = { ...made, pages: [{ ...front!, behind: back!.id, sheet: { ...front!.sheet, cells: { ...front!.sheet.cells, DrawingScale: { value: 10, unit: 'IN' }, PageWidth: { value: 110 }, PageHeight: { value: 85 } } } }, { ...back!, background: true }] };
    expect(sizeOf(drawing, drawing.pages[0]!)).toMatchObject({ width: 792, height: 612, scale: 7.2 });
    expect(said(drawing).replaceAll('|', '')).toBe('behindfront');
    expect([...pages(drawing, environment)]).toHaveLength(1);
  });

  test('fields about pages say what is so now, others what they were saved with', () => {
    const field = (row: string) => ({ text: '2 in.', field: row, type: 'field' as const }), shape = shapeOf('1', PLACED, {
      sections: { Field: { rows: { 0: { cells: { ...cellsOf({ Value: [0, 'PAGENAME()'], Format: 'esc(0)' }) } }, 1: { cells: cellsOf({ Value: [2, 'Width'], Format: '0.0 u' }) } } } },
      text: { blocks: [{ type: 'paragraph', props: {}, content: [{ embed: field('0'), props: {} }, { text: ' is ', props: {} }, { embed: field('1'), props: {} }] }] } as unknown as ReturnType<typeof richText>,
    });
    expect(said(drawingOf([shape])).replaceAll('|', '')).toBe('Page-1 is 2 in.');
  });

  test('layers that are off are not seen', () => {
    let drawing = createDrawing({ pages: [{ shapes: [{ ...BOX, text: 'a' }, { ...BOX, text: 'b' }] }] });
    const { ops, id } = addLayer(drawing, undefined, P, { name: 'Pipes' });
    drawing = applyAll(drawing, ops);
    drawing = applyAll(drawing, setShapeLayers(drawing, selectShapes(['pages', 0, 'shapes', 1]), [id]).ops);
    expect(said(drawing)).toBe('a|b');
    expect(said(applyAll(drawing, setLayer(drawing, undefined, P, id, { visible: false }).ops))).toBe('a');
    expect([...pages(applyAll(drawing, setLayer(drawing, undefined, P, id, { print: false }).ops), environment)].map(({ scene }) => all(scene).filter(({ type }) => type === 'text').length)).toEqual([1]);
  });

  test('what has not changed is not painted again', () => {
    const drawing = createDrawing({ pages: [{ shapes: [{ ...BOX, text: 'a' }, { ...BOX, x: 300, text: 'b' }] }] }), before = paintPage(drawing, drawing.pages[0]!, environment);
    const after = applyAll(drawing, setLook(drawing, selectShapes(['pages', 0, 'shapes', 0]), { rounding: 5 }).ops), scene = paintPage(after, after.pages[0]!, environment);
    expect(paintPage(drawing, drawing.pages[0]!, environment)[0]).toBe(before[0]);
    expect([scene[0] === before[0], scene[1] === before[1]]).toEqual([false, true]);
  });
});

describe('lines', () => {
  test('dashes are as long as the line is wide', () => {
    expect(dashOf(1, 1, 'butt')).toBeUndefined();
    const thin = dashOf(2, 1, 'butt')!, thick = dashOf(2, 3, 'butt')!;
    expect(thick).toEqual(thin.map((long) => long * 3));
  });

  test('an arrow stands at the end, and the line stops within it', () => {
    const items = lineWithEnds([['M', 0, 0], ['L', 100, 0]], { width: 2, paint: { type: 'solid', color: [0, 0, 0, 1] } } as never, { begin: 0, beginSize: 2, end: 4, endSize: 2 });
    expect(items.length).toBe(2);
    expect(lineWithEnds([['M', 0, 0], ['L', 100, 0]], { width: 2, paint: { type: 'solid', color: [0, 0, 0, 1] } } as never, { begin: 0, beginSize: 2, end: 0, endSize: 2 })).toHaveLength(1);
  });
});

describe('what is where', () => {
  const drawing = createDrawing({ pages: [{ width: 400, height: 300, shapes: [{ ...BOX, text: 'Pump' }, { ...BOX, x: 250, look: { fill: { type: 'none' } } }] }] });

  test('shapes, their lines and their texts', () => {
    expect(hitTest(drawing, P, 105, 55, environment)).toMatchObject({ path: ['pages', 0, 'shapes', 0], part: 'inside' });
    expect(hitTest(drawing, P, 100, 70, environment)).toMatchObject({ part: 'outline' });
    expect(hitTest(drawing, P, 150, 70, environment)).toMatchObject({ part: 'text' });
    expect(hitTest(drawing, P, 10, 10, environment)).toBeUndefined();
    expect(hitTest(drawing, P, 300, 70, environment)).toBeUndefined();   // nothing is painted inside
    expect(hitTest(drawing, P, 251, 70, environment)).toMatchObject({ path: ['pages', 0, 'shapes', 1], part: 'outline' });
  });

  test('a caret goes to a place and is found there', () => {
    const path = ['pages', 0, 'shapes', 0, 'text'], caret = caretAt(drawing, { path, offset: 2 }, environment)!;
    expect(caret.from[0]).toBe(caret.to[0]);
    expect(offsetAt(drawing, path, caret.from[0], (caret.from[1] + caret.to[1]) / 2, environment)?.offset).toBe(2);
  });
});

test('a label whose width only a formula says stands about its middle, as when that has been worked out', () => {
  const line = shapeOf('1', { ...PLACED, Width: 4, TxtPinX: 1, TxtPinY: 0, TxtLocPinX: [0.2, 'TxtWidth*0.5'], TxtLocPinY: 0.1, TxtHeight: 0.2, LeftMargin: 0, RightMargin: 0 }, { text: richText('Line') });
  const middles = (scene: Scene, from = 0): number[] => scene.flatMap((item) => (item.type === 'group' ? middles(item.items, from + (item.transform?.[4] ?? 0)) : item.type === 'text' ? [from + item.x + item.width / 2] : []));
  const middle = (width: object): number => { const drawing = drawingOf([{ ...line, cells: { ...line.cells, TxtWidth: { ...width, formula: 'TEXTWIDTH(TheText)' } } }]); return middles(paintPage(drawing, drawing.pages[0]!, environment))[0]!; };
  expect(middle({})).toBeCloseTo(middle({ value: 0.4 }), 3);
});

test('texts are measured with their margins, in one line or in a block', () => {
  const measure = measuring(environment), view = viewIn(drawingOf([shapeOf('1', PLACED, { text: richText('some words to measure'), sections: { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }]) } })]), '1'), wide = measure(view), narrow = measure(view, 0.8);
  expect(wide.width).toBeGreaterThan(narrow.width);
  expect(narrow.width).toBeLessThanOrEqual(0.8 + 1e-6);
  expect(narrow.height).toBeGreaterThan(wide.height * 1.5);
  expect(measure(view)).toBe(wide);
});

test('the standard script scale applies to both letters and the final mark when measuring', () => {
  for (const script of ['sub', 'super'] as const) {
    const props = { font: { latin: 'Calibri' }, size: 30, script };
    const text = richText([paragraph([run('Hxg', props)], {}, props)]);
    const shape = shapeOf('1', { ...PLACED, LeftMargin: 0, RightMargin: 0 }, { text });
    const view = viewIn(drawingOf([shape]), '1');
    expect(measuring(environment)(view).width * 72).toBeCloseTo(4 * 20.01 / 2 + 0.0036, 4);
  }
});

test('overlines can be added and cleared without disturbing double rules or marking the final blanks', async () => {
  const drawing = drawingOf([shapeOf('1', { ...PLACED, VerticalAlign: 0, LeftMargin: 0, TopMargin: 0 }, { text: richText('Hxg  ') })]);
  const selection = selectShapes(['pages', 0, 'shapes', 0]);
  const styled = applyAll(drawing, setTextLook(drawing, selection, { character: {
    font: { latin: 'Calibri' }, size: 30, overline: true, underline: 'double', strike: 'double',
  } }).ops);
  const rules = (doc: VisioDocument) => itemsOf(doc).flatMap((item) => item.type === 'path' && item.fill ? [pathBounds(item.path)] : [])
    .sort((a, b) => a.y - b.y);
  for (const file of [styled, await read(await write(styled)), await read(await write(styled, 'vdx'))]) {
    const lines = rules(file);
    expect(lines).toHaveLength(5);
    for (const [i, top] of [-0.58, 17.54, 21.46, 28.44, 32.36].entries()) {
      expect(lines[i]!.y).toBeCloseTo(top, 1);
      expect(lines[i]!.height).toBeCloseTo(i < 3 ? 1.96 : 0.98, 1);
      expect(lines[i]!.width).toBeCloseTo(45);
    }
    const cleared = applyAll(file, setTextLook(file, selection, { character: { overline: false } }).ops);
    expect(rules(cleared)).toEqual(lines.slice(1));
  }
});

test('measuring uses the paragraph mark and line advances before alignment, along the writing direction', () => {
  const measure = measuring(environment);
  const size = (txt: string, align: number, direction = 0) => measure(viewIn(drawingOf([shapeOf('1', {
    TextDirection: direction, LeftMargin: 0, RightMargin: 0, TopMargin: 0, BottomMargin: 0,
  }, { text: richText(txt), sections: { Paragraph: { rows: { 0: { cells: cellsOf({ HorzAlign: align }) } } } } })]), '1'));
  expect(size('שלום', 4).width * 72).toBeCloseTo(30.0036, 4);
  expect(size('aשלום', 4).width * 72).toBeCloseTo(36.0036, 4);
  expect(size('abשלום', 4).width * 72).toBeCloseTo(3750.0036, 4);
  expect(size('hello world', 3).width * 72).toBeCloseTo(72.0036, 4);
  expect(size('hello world\vagain', 3).width * 72).toBeCloseTo(3750.0036, 4);
  expect(size('a', 4).width * 72).toBeCloseTo(12.0036, 4);
  expect(size('', 1).width).toBe(0);
  expect(size('abc\nx', 2).width * 72).toBeCloseTo(24.0036, 4);
  const vertical = size('abc\nx', 0, 1);
  expect(vertical.width * 72).toBeCloseTo(24.0036, 4);
  expect(vertical.height * 72).toBeCloseTo(28.8036, 4);
});

test('repeated size requests share a result within one drawing, including fields, but page edits change it', () => {
  const field: VisioField = { type: 'field', text: 'old', field: '0' };
  const shape = shapeOf('1', { ...PLACED, LeftMargin: 0, RightMargin: 0 }, {
    text: richText([paragraph([embedded(field)])]),
    sections: { Field: { rows: { 0: { cells: cellsOf({ Value: ['old', 'PAGENAME()'], Format: '@' }) } } } },
  });
  const drawing = drawingOf([shape]), page = drawing.pages[0]!;
  const measure = measuring(environment), view = pageSheets(drawing, page, measure).get('1')!;
  const size = measure(view);
  expect(size.width * 72).toBeCloseTo(42.0036, 4);
  expect(measuring(environment)(view)).toBe(size);
  expect(measure(view, 0.25).height).toBeGreaterThan(size.height);
  const renamed = { ...page, name: 'Q' };
  expect(measure(pageSheets({ ...drawing, pages: [renamed] }, renamed, measure).get('1')!).width * 72).toBeCloseTo(12.0036, 4);
});

test('a formula measuring its own field can use the saved value without caching that provisional width', () => {
  const field: VisioField = { type: 'field', text: 'old', field: '0' };
  const drawing = drawingOf([shapeOf('1', { ...PLACED, LeftMargin: 0, RightMargin: 0 }, {
    text: richText([paragraph([embedded(field)])]),
    sections: { Field: { rows: { 0: { cells: cellsOf({ Value: ['old', 'IF(TEXTWIDTH(TheText)>0,"resolved","empty")'], Format: '@' }) } } } },
  })]);
  const measure = measuring(environment), view = pageSheets(drawing, drawing.pages[0]!, measure).get('1')!;
  expect(view.string(placeOf('Value', 'Field', '0'))).toBe('resolved');
  expect(measure(view).width * 72).toBeCloseTo(54.0036, 4);
});

test('alternating widths rewrap a label without borrowing the lines or fonts of a neighbouring label', () => {
  const first = shapeOf('1', { ...PLACED, LeftMargin: 0, RightMargin: 0, TopMargin: 0, BottomMargin: 0 }, {
    text: richText('one two three'),
  });
  const second = shapeOf('2', PLACED, { text: richText([paragraph([run('long', { size: 28 })])]) });
  const drawing = drawingOf([first, second]), measure = measuring(environment);
  const a = viewIn(drawing, '1'), b = viewIn(drawing, '2');
  expect(measure(a).width * 72).toBeCloseTo(84.0036, 4);
  expect(measure(a, 30 / 72).height * 72).toBeCloseTo(43.2036, 4);
  expect(measure(b).height * 72).toBeGreaterThan(33);
  expect(measure(a, 54 / 72).height * 72).toBeCloseTo(28.8036, 4);
  expect(measure(a, 96 / 72).height * 72).toBeCloseTo(14.4036, 4);
});

test('character width scales the ink and paragraph mark while letter spacing and line height stay fixed', () => {
  const scaled = (FontScale: number) => {
    const drawing = drawingOf([shapeOf('1', PLACED, {
      text: richText('abcd'), sections: { Character: { rows: { 0: { cells: cellsOf({ FontScale, Size: 12 / 72, Letterspace: 1 / 72 }) } } } },
    })]);
    const item = itemsOf(drawing).find((one) => one.type === 'text' && one.text === 'abcd');
    if (item?.type !== 'text') throw new Error('Label missing');
    const { width, height } = measuring(environment)(viewIn(drawing, '1'));
    return { scale: item.scale, visible: !!item.fill, advance: item.width, width: width * 72, height: height * 72 };
  };
  expect(scaled(0.5)).toMatchObject({ scale: 0.5, visible: true, advance: 16 });
  expect(scaled(0.5).width).toBeCloseTo(28.0036, 4);
  expect(scaled(2).advance).toBe(52);
  expect(scaled(2).height).toBe(scaled(0.5).height);
  expect(scaled(0)).toMatchObject({ visible: false, advance: 4, scale: undefined });
  expect(scaled(-1)).toEqual(scaled(1));
  expect(scaled(7)).toEqual(scaled(1));
});

test('line spacing includes the full last line and paragraph mark, with the baseline three quarters down', () => {
  const drawing = drawingOf([shapeOf('1', { ...PLACED, TopMargin: 0, BottomMargin: 0, VerticalAlign: 0 }, {
    text: richText([paragraph([run('small', { size: 12 })], {}, { size: 30 }), paragraph('next', { lineSpacing: { exactly: 20 } })]),
  })]);
  const measured = measuring(environment)(viewIn(drawing, '1'));
  expect(measured.height * 72).toBeCloseTo(56.0036, 4);
  expect(itemsOf(drawing).flatMap((item) => item.type === 'text' ? [item.y] : [])).toEqual([27, 51]);
});

test('mixed fonts contribute their ascent and descent separately to a row, and only their largest size to a column', () => {
  const text = richText([paragraph([run('A', { size: 20, font: { latin: 'Verdana' } })], {}, { size: 20, font: { latin: 'Calibri' } })]);
  const height = (TextDirection: number) => measuring(environment)(viewIn(drawingOf([shapeOf('1', { ...PLACED, TextDirection }, { text })]), '1')).height * 72;
  expect(height(0)).toBeCloseTo(32.9, 2);
  expect(height(1)).toBeCloseTo(32.0036, 4);
});

test('vertical measurements include the unturned margins, scaled ideographs and a trailing space', () => {
  const label = shapeOf('1', { ...PLACED, TextDirection: 1, LeftMargin: 9 / 72, RightMargin: 18 / 72, TopMargin: 27 / 72, BottomMargin: 36 / 72 }, {
    text: richText('日本 '), sections: { Character: { rows: { 0: { cells: cellsOf({ Font: 'MS Gothic', Size: 18 / 72, FontScale: 0.5 }) } } } },
  });
  const size = measuring(environment)(viewIn(drawingOf([label]), '1'));
  expect(size.width * 72).toBeCloseTo(54.0036, 4);
  expect(size.height * 72).toBeCloseTo(84.6036, 4);
});

test('a vertical column can end just before a comma, and its squares follow the font advance', () => {
  const size = (label: string, Font: string, width?: number) => {
    const shape = shapeOf('1', { ...PLACED, TextDirection: 1, LeftMargin: 0, RightMargin: 0, TopMargin: 0, BottomMargin: 0 }, {
      text: richText(label), sections: { Character: { rows: { 0: { cells: cellsOf({ Font, Size: 18 / 72 }) } } } },
    });
    return measuring(environment)(viewIn(drawingOf([shape]), '1'), width);
  };
  expect(size('日本、語', 'MS Gothic', 36 / 72).height * 72).toBeCloseTo(43.2036, 4);
  expect(size('一二三 四五六七八九', 'MS Gothic', 90 / 72).height * 72).toBeCloseTo(64.8036, 4);
  // Six squares and four half-width signs fit two columns in fixedFonts.
  expect(size('○★■①→…§×±Ⅳ', 'MS Gothic', 1).height * 72).toBeCloseTo(43.2036, 4);
  expect(size('한국', 'Malgun Gothic').width * 72).toBeCloseTo(47.2536, 4); // 2 × 19.125 and a space
  expect(size('★①', 'MS Gothic').width * 72).toBeCloseTo(45.0036, 4);
});

test('Hebrew words follow paragraph order, with spaces and parentheses in the Latin runs', () => {
  const words = (Flags: number) => {
    const drawing = drawingOf([shapeOf('1', { ...PLACED, Width: 6 }, {
      text: richText('a (שלום עולם) b'), sections: { Paragraph: { rows: { 0: { cells: cellsOf({ Flags }) } } } },
    })]);
    return itemsOf(drawing).flatMap((one) => one.type === 'text' ? [one.text] : []).join('');
  };
  expect(words(0)).toBe('a (שלום עולם) b');
  expect(words(1)).toBe(') bעולם שלוםa (');
});

test('distribution leaves a Hebrew run whole and expands only the gaps after the last tab', () => {
  const drawing = drawingOf([shapeOf('1', { ...PLACED, Width: 3, LeftMargin: 0, RightMargin: 0, DefaultTabStop: 0.5 }, {
    text: richText('ab\tשלוםcd'), sections: { Paragraph: { rows: { 0: { cells: cellsOf({ HorzAlign: 4 }) } } } },
  })]);
  const text = itemsOf(drawing).flatMap((one) => one.type === 'text' ? [[one.text, one.x, one.width, one.spacing ?? 0]] : []);
  expect(text).toEqual([['ab', 0, 12, 0], [' ', 12, 24, 0], ['שלום', 36, 24, 0], ['c', 60, 150, 144], ['d', 210, 6, 0]]);
});
