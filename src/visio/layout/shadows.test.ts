import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { multiply, rotation, transformPoint, type Effect, type Matrix, type Scene } from '../../core/paint/scene.ts';
import { richText } from '../../core/text/text.ts';
import { selectShapes, setLook } from '../edit/index.ts';
import { read, write } from '../files.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { paintPage } from './paint.ts';
import { shadowOf } from './shadows.ts';

const environment = { fonts: fixedFonts() };
const sections = { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 1 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 0, Y: 0 }]) };
const settings = { ...PLACED, ShdwPattern: 1, ShapeShdwType: 1, ShapeShdwOffsetX: 0.125, ShapeShdwOffsetY: -0.25, ShapeShdwBlur: 0 };
const member = (mode: number) => shapeOf('2', { ...settings, ShapeShdwShow: mode, ShapeShdwOffsetX: 0.25 }, { sections });
const group = (mode: number, child: VisioShape, outline = true) => shapeOf('1', { ...settings, ShapeShdwShow: mode, DisplayMode: 0 }, {
  type: 'group', shapes: [child], ...(outline && { sections }),
});
const effects = (scene: Scene): Effect[] => scene.flatMap((item) => item.type === 'group' ? [...(item.effects ?? []), ...effects(item.items)] : []);
const shadows = (doc: VisioDocument) => effects(paintPage(doc, doc.pages[0]!, environment)).filter((e) => e.type === 'shadow' || e.type === 'innerShadow');

test('outer shadows stop at twice the size, disappear at zero and convert blur to a scene radius', () => {
  const scaled = (scale: number) => drawingOf([shapeOf('1', { ...settings, ShapeShdwScaleFactor: scale, ShapeShdwBlur: 0.25 }, { sections })]);
  expect(shadows(scaled(0))).toEqual([]);
  expect(shadows(scaled(3))).toEqual(shadows(scaled(2)));
  expect(shadows(scaled(1))).toMatchObject([{ type: 'shadow', blur: 12 }]);
});

test('oblique shadows keep the foot of the painted line fixed and can project below it', async () => {
  const angle = 2 * Math.PI / 3;
  const before = drawingOf([shapeOf('1', { ...settings, ShapeShdwType: 2, ShapeShdwObliqueAngle: angle, ShapeShdwScaleFactor: 0.5 }, { sections })]);
  for (const doc of [before, await read(await write(before)), await read(await write(before, 'vdx'))]) {
    const view = viewIn(doc, '1'), page = sizeOf(doc, doc.pages[0]!);
    const line: Scene = [{ type: 'path', path: [['M', 0, 0], ['L', 0, 60]], stroke: { width: 4, paint: { type: 'solid', color: [0, 0, 0, 1] } } }];
    for (const turn of [rotation(0), rotation(90), rotation(-30)]) {
      const result = shadowOf(view, page, turn, line);
      if (result?.type !== 'shadow' || !result.transform) throw new Error('Expected an oblique projection');
      const project: Matrix = multiply(turn, result.transform);
      const base = Math.max(0, transformPoint(turn, 0, 60)[1]) + 2;
      const [x, y] = transformPoint(project, 0, 0);
      expect(x).toBeCloseTo(0.5 * Math.sin(angle) * base, 7);
      expect(y).toBeCloseTo(1.25 * base, 7);
    }
  }
});

test('a top-level group can cast its members together without geometry of its own', async () => {
  const child = member(1), drawing = drawingOf([group(1, child, false)]);
  for (const doc of [drawing, await read(await write(drawing)), await read(await write(drawing, 'vdx'))]) {
    expect(shadows(doc).map((effect) => effect.dx)).toEqual([9]);
  }
});

test('sharing one shadow, hiding a member shadow and showing both survive a save', async () => {
  const child = member(0);
  for (const [shape, expected] of [
    [group(0, child), [9]], [group(2, child), [9, 18]], [group(2, member(1)), [9]],
    [group(0, child, false), [18]], [group(2, child, false), [9, 18]],
  ] as const) {
    const drawing = drawingOf([shape]);
    for (const doc of [drawing, await read(await write(drawing)), await read(await write(drawing, 'vdx'))]) {
      expect(shadows(doc).map((effect) => effect.dx)).toEqual(expected);
    }
  }
});

test('changing only the group shadow invalidates the affected child painting', () => {
  const child = member(0), drawing = drawingOf([group(0, child)]), page = drawing.pages[0]!;
  expect(shadows(drawing)).toHaveLength(1);
  const separate = { ...drawing, pages: [{ ...page, shapes: [group(2, child)] }] };
  expect(shadows(separate)).toHaveLength(2);
  expect(shadows(drawing)).toHaveLength(1);
});

test('a label without an outline casts a shadow only in the unconditional mode', () => {
  const label = (mode: number) => shapeOf('1', { ...settings, ShapeShdwShow: mode }, { text: richText('Label') });
  expect([0, 1, 2].map((mode) => shadows(drawingOf([label(mode)])).length)).toEqual([0, 0, 1]);
  const drawing = drawingOf([label(0)]);
  const edit = setLook(drawing, selectShapes(['pages', 0, 'shapes', 0]), { shadow: { color: { rgb: '123456' }, dx: 3, dy: 5 } });
  expect(shadows(applyAll(drawing, edit.ops))).toMatchObject([{ type: 'shadow', dx: expect.closeTo(3), dy: expect.closeTo(5) }]);
});

test('VDX leaves out inner shadows and blurs and warns once, keeping the outer offset', async () => {
  const outer = shapeOf('1', { ...settings, ShapeShdwBlur: 0.125 }, { sections });
  const inner = shapeOf('2', { ...settings, ShapeShdwType: 3 }, { sections });
  const doc = drawingOf([outer, inner, { ...outer, id: '3' }]), warnings: string[] = [];
  expect(shadows(doc).map(({ type }) => type)).toEqual(['shadow', 'innerShadow', 'shadow']);
  const old = await read(await write(doc, 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('shadow blurs');
  expect(warnings[0]).toContain('inner shadows');
  expect(shadows(old)).toMatchObject(Array(2).fill({ type: 'shadow', dx: 9, dy: 18, blur: 0 }));
});

test('an inner shadow in a style cannot turn into a page shadow in VDX', async () => {
  const drawing = drawingOf([shapeOf('1', PLACED, { sections })]);
  const styles = drawing.styles.map((style) => style.id === '3' ? { ...style, cells: { ...style.cells, ShapeShdwType: { value: 3 }, ShdwPattern: { value: 1 } } } : style);
  const doc = { ...drawing, styles };
  expect(shadows(doc)).toMatchObject([{ type: 'innerShadow' }]);
  const old = await read(await write(doc, 'vdx'));
  expect(old.styles.find((s) => s.id === '3')!.cells).toMatchObject({ ShapeShdwType: { value: 0 }, ShdwPattern: { value: 0 } });
  expect(shadows(old)).toEqual([]);
});
