import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { IDENTITY, multiply, transformPoint, type Item, type Scene } from '../../core/paint/scene.ts';
import { toSvg } from '../../core/paint/svg.ts';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import type { Master, VisioDocument } from '../model.ts';
import { drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { paintPage } from './paint.ts';

const environment = { fonts: fixedFonts() };
const painted = (drawing: VisioDocument): Scene => paintPage(drawing, drawing.pages[0]!, environment);
const all = (scene: Scene): Item[] => scene.flatMap((item) => item.type === 'group' ? [item, ...all(item.items)] : [item]);
const box = rowsOf(['RelMoveTo', { X: 0, Y: 0 }], ['RelLineTo', { X: 1, Y: 0 }], ['RelLineTo', { X: 1, Y: 1 }], ['RelLineTo', { X: 0, Y: 1 }], ['RelLineTo', { X: 0, Y: 0 }]);
const small = { ...PLACED, Width: 0.5, Height: 0.5, PinX: 0.25, PinY: 0.25, LocPinX: 0.25, LocPinY: 0.25, FillPattern: 1, FillForegnd: 0, LinePattern: 0 };
const stamp = shapeOf('1', small, { sections: { Geometry1: box } });
const guid = '{4C1610B4-0006-0000-8E40-00608CF305B2}';
const master = (flags: number, more?: Partial<Master>): Master => ({
  ...newPage('8', 'Locale'), universalName: 'Hatch', uniqueId: guid, attributes: { PatternFlags: String(flags) }, shapes: [stamp], ...more,
});
const owner = (id: string, formula = 'USE("Hatch")', color = 2) => shapeOf(id, {
  ...PLACED, FillPattern: [254, formula], FillBkgnd: color, FillBkgndTrans: 0.25, FillForegnd: 1, LinePattern: 0,
}, { sections: { Geometry1: box } });
const fills = (scene: Scene) => all(scene).flatMap((item) => item.type === 'path' ? item.fill ?? [] : []);

describe('a fill from the drawing’s stencil', () => {
  test('a defined fill takes priority over an enabled gradient even after VDX conversion', async () => {
    const one = owner('1'), drawing = drawingOf([{ ...one, cells: { ...one.cells, FillGradientEnabled: { value: 1 } } }], { masters: [master(4)] });
    for (const doc of [drawing, await read(await write(drawing)), await read(await write(drawing, 'vdx'))]) {
      const [pattern] = fills(painted(doc));
      expect(pattern?.type === 'pattern' && fills(pattern.tile)).toEqual([{ type: 'solid', color: [255, 0, 0, 0.75] }]);
    }
  });

  test('the tile starts at the lower left and takes its black ink from the shape', () => {
    const drawing = drawingOf([owner('1'), owner('2', 'GUARD(THEMEGUARD(USE("hatch")))'), owner('3', 'USE("Locale")', 4)], { masters: [master(4)] });
    const scene = painted(drawing), tiles = fills(scene).filter((fill) => fill.type === 'pattern');
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toMatchObject({ width: 36, height: 36, transform: [1, 0, 0, 1, 0, 72] });
    expect(tiles[1]!.tile).toBe(tiles[0]!.tile);
    expect(fills(tiles[0]!.tile)).toEqual([{ type: 'solid', color: [255, 0, 0, 0.75] }]);
    expect(fills(tiles[2]!.tile)).toEqual([{ type: 'solid', color: [0, 0, 255, 0.75] }]);
    expect(all(tiles[0]!.tile).some((item) => item.source)).toBe(false);
    expect(toSvg({ width: 300, height: 400, scene })).toContain('<pattern');
  });

  test('a style supplies the formula without a saved value, and scaling follows the page', () => {
    const { cells: { FillPattern: _, ...cells }, ...shape } = owner('4'), blank = drawingOf([]);
    const drawing = drawingOf([{ ...shape, cells, fillStyle: '14' }], {
      masters: [master(0x4004)], styles: [...blank.styles, { id: '14', name: 'Print', cells: { FillPattern: { formula: 'USE("Hatch")' } }, sections: {} }],
    });
    const page = drawing.pages[0]!, smallPage = { ...page, sheet: { ...page.sheet, cells: { ...page.sheet.cells, DrawingScale: { value: 2 } } } };
    expect(viewIn(drawing, '4', true).number('FillPattern')).toBe(254);
    expect(fills(painted({ ...drawing, pages: [smallPage] }))).toMatchObject([{ type: 'pattern', transform: [0.5, 0, 0, 0.5, 0, 36] }]);
  });

  test.each(['vsdx', 'vdx'] as const)('the drawing still uses the master on reopening %s', async (format) => {
    const drawing = drawingOf([owner('1')], { masters: [master(4)] });
    const reopened = await read(await write(drawing, format));
    expect(fills(painted(reopened))).toMatchObject([{ type: 'pattern', width: 36, height: 36 }]);
  });

  test.each([[4100, [1, 0, 0, 1, 54, 18]], [8196, [4, 0, 0, 2, 0, 0]]] as const)('a single copy is clipped to the outline for flags %i', (flags, transform) => {
    const hole = rowsOf(['RelMoveTo', { X: 0.25, Y: 0.25 }], ['RelLineTo', { X: 0.75, Y: 0.25 }], ['RelLineTo', { X: 0.5, Y: 0.75 }], ['RelLineTo', { X: 0.25, Y: 0.25 }]);
    const withHole = { ...owner('1', 'USE("' + guid + '")'), sections: { Geometry1: box, Geometry2: hole } };
    const scene = painted(drawingOf([withHole], { masters: [master(flags)] })), clip = all(scene).find((item) => item.type === 'group' && item.clip);
    expect(clip).toMatchObject({ clipRule: 'evenodd', items: [{ transform }] });
    expect(clip?.type === 'group' && clip.clip?.filter(([kind]) => kind === 'Z')).toHaveLength(2);
  });

  test('centering aligns the two pins and preserves the two pattern colors', () => {
    const tile = shapeOf('3', { ...small, FillForegnd: 1, LocPinX: 0.125, LocPinY: 0 }, { sections: { Geometry1: box } });
    const first = owner('1'), colored = { ...first, cells: { ...first.cells, LocPinX: { value: 0.5 }, LocPinY: { value: 1 }, FillForegnd: { value: 3 } } };
    const scene = painted(drawingOf([colored], { masters: [master(4100, { shapes: [tile] })] }));
    const clip = all(scene).find((item) => item.type === 'group' && item.clip);
    expect(clip).toMatchObject({ items: [{ transform: [1, 0, 0, 1, 27, -36] }] });
    expect(fills(scene)).toEqual([{ type: 'solid', color: [0, 255, 0, 1] }]);
  });

  test('a missing, mismatched or empty pattern falls back to the ordinary fill, and a recursive pattern stops', () => {
    for (const masters of [[], [master(1)], [master(4, { shapes: [] })], [master(4, { shapes: [shapeOf('1', { ...small, Width: 0 }, { sections: { Geometry1: box } })] })]]) {
      expect(fills(painted(drawingOf([owner('1')], { masters })))).toEqual([{ type: 'solid', color: [255, 255, 255, 1] }]);
    }
    const [fill] = fills(painted(drawingOf([owner('1')], { masters: [master(4, { shapes: [owner('2')] })] })));
    expect(fill?.type === 'pattern' && fills(fill.tile)).toEqual([{ type: 'solid', color: [255, 255, 255, 1] }]);
  });
});

const straight = rowsOf(['RelMoveTo', { X: 0, Y: 0.5 }], ['RelLineTo', { X: 1, Y: 0.5 }]);
const stroke = { ...PLACED, FillPattern: 0, LinePattern: 1, LineWeight: 0.125, LineColor: 4 };
const use = [254, 'USE("Hatch")'] as const;
const pointed = shapeOf('1', { ...small, LocPinX: 0.5 }, { sections: { Geometry1: box } });
function contentsOf(scene: Scene): Scene {
  const [shape] = scene;
  if (shape?.type !== 'group') throw new Error('Expected a shape');
  return shape.items;
}

describe('line ends from a master', () => {
  test('tips face out, the pin sits on the endpoint and the line stops at the back of each end', () => {
    const line = shapeOf('2', { ...stroke, BeginArrow: use, EndArrow: use, EndArrowSize: 6 }, { sections: { Geometry1: straight } });
    const [body, begin, end] = contentsOf(painted(drawingOf([line], { masters: [master(2, { shapes: [pointed] })] })));
    expect(body).toMatchObject({ path: [['M', 9, 36], ['L', expect.closeTo(110.7), 36]] });
    expect(begin?.type === 'group' && begin.transform).toEqual([expect.closeTo(-0.25), expect.closeTo(0), expect.closeTo(0), -0.25, 9, 40.5]);
    expect(end?.type === 'group' && end.transform).toEqual([expect.closeTo(0.925), expect.closeTo(0), expect.closeTo(0), expect.closeTo(0.925), expect.closeTo(110.7), expect.closeTo(19.35)]);
    expect(fills([begin!, end!])).toEqual(Array(2).fill({ type: 'solid', color: [0, 0, 255, 1] }));
  });

  test('an upright end cancels a rotated and flipped line, and a scaled end ignores the width and size', () => {
    const line = shapeOf('2', { ...stroke, Angle: 0.6, FlipX: 1, BeginArrow: 4, EndArrow: use, EndArrowSize: 0 }, { sections: { Geometry1: straight } });
    const scene = painted(drawingOf([line], { masters: [master(0x502)] })), [body, first, last] = contentsOf(scene);
    expect(body).toMatchObject({ path: [['M', expect.closeTo(23.04), 36], ['L', 144, 36]] });
    expect(first).toMatchObject({ type: 'path', fill: { type: 'solid' } });
    if (scene[0]?.type !== 'group' || last?.type !== 'group') throw new Error('Expected end and owner');
    const matrix = multiply(scene[0].transform!, last.transform!);
    expect(matrix.slice(0, 4)).toEqual([expect.closeTo(1), expect.closeTo(0), expect.closeTo(0), expect.closeTo(1)]);
    const [x, y] = transformPoint(scene[0].transform!, 144, 36);
    expect(transformPoint(matrix, 18, 18)).toEqual([expect.closeTo(x), expect.closeTo(y)]);
  });

  test('a closed outline has no line ends', () => {
    const line = shapeOf('2', { ...stroke, BeginArrow: use, EndArrow: use }, { sections: { Geometry1: box } });
    expect(contentsOf(painted(drawingOf([line], { masters: [master(2)] })))).toMatchObject([{ type: 'path' }]);
  });
});

describe('a master along a line', () => {
  const elbow = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 0 }], ['LineTo', { X: 1, Y: 1 }]);
  const line = (flags: number, way = straight, weight = stroke.LineWeight) => drawingOf([
    shapeOf('2', { ...stroke, LinePattern: use, LineWeight: weight }, { sections: { Geometry1: way } }),
  ], { masters: [master(flags)] });
  function copies(drawing: VisioDocument): Scene {
    const item = contentsOf(painted(drawing)).at(-1);
    if (item?.type !== 'group') throw new Error('Expected repeated artwork');
    return item.items;
  }

  test('line weight sets the number of copies unless the pattern uses drawing scale', () => {
    const normal = copies(line(1));
    expect(normal).toHaveLength(16);
    expect(normal[0]).toMatchObject({ transform: [0.25, 0, expect.closeTo(0), 0.25, 0, 31.5] });
    expect(normal[15]).toMatchObject({ transform: [0.25, 0, expect.closeTo(0), 0.25, 135, 31.5] });
    expect(fills([normal[0]!])).toEqual([{ type: 'solid', color: [0, 0, 255, 1] }]);
    expect(copies(line(1, straight, 0.25))).toHaveLength(8);
    expect(copies(line(65))).toHaveLength(4);
    expect(copies(line(65, straight, 0.25))).toHaveLength(4);
  });

  test('straight tiles turn at the elbow, and beads also keep the stroke', () => {
    const rigid = copies(line(17, elbow)), first = rigid[0], last = rigid.at(-1);
    expect(rigid).toHaveLength(16);
    expect(first?.type === 'group' && last?.type === 'group' && first.items === last.items).toBe(true);
    expect(last).toMatchObject({ transform: [expect.closeTo(0), -0.25, 0.25, expect.closeTo(0), 67.5, 9] });
    expect(contentsOf(painted(line(49, elbow)))).toMatchObject([{ type: 'path', stroke: { width: 9 } }, { type: 'group' }]);
  });

  test('a stretched pattern bends even when no point of the artwork lies on the corner', () => {
    const tiles = copies(line(33, elbow));
    expect(tiles).toHaveLength(1);
    let matrix = IDENTITY, ink = tiles[0]!;
    while (ink.type === 'group') {
      if (ink.transform) matrix = multiply(matrix, ink.transform);
      ink = ink.items[0]!;
    }
    if (ink.type !== 'path') throw new Error('Expected a bent path');
    const points = ink.path.flatMap((part) => part[0] === 'Z' ? [] : [transformPoint(matrix, part[1], part[2])]);
    expect(points).toEqual([[0, 76.5], [76.5, 76.5], [76.5, 0], [67.5, 0], [67.5, 67.5], [0, 67.5], [0, 76.5]]);
  });

  test('both the body and tips survive saving, each with its own master', async () => {
    const body = shapeOf('2', { ...stroke, LinePattern: use, BeginArrow: [254, 'USE("Tip")'], EndArrow: 4 }, { sections: { Geometry1: elbow } });
    const drawing = drawingOf([body], { masters: [master(33), master(2, { id: '9', name: 'Tip', universalName: 'Tip', uniqueId: '{51B36C42-0000-0000-8E40-00608CF305B2}' })] });
    for (const format of ['vsdx', 'vdx'] as const) {
      const scene = painted(await read(await write(drawing, format)));
      expect(contentsOf(scene)).toMatchObject([{ type: 'group', items: [{ type: 'group' }] }, { type: 'group' }, { type: 'path' }]);
      expect(toSvg({ width: 300, height: 400, scene })).not.toMatch(/NaN|Infinity/);
    }
  });

  test('a repeat distance too small to draw leaves a single stroke', () => {
    expect(contentsOf(painted(line(1, straight, 1e-12)))).toMatchObject([{ type: 'path', stroke: { width: expect.any(Number) } }]);
  });
});
