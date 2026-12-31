import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { sceneBounds } from '../../core/paint/bounds.ts';
import type { Item, Scene } from '../../core/paint/scene.ts';
import { richText } from '../../core/text/text.ts';
import { applyLook, clearLook, copyLook, selectShapes } from '../edit/index.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { environmentFor } from './environment.ts';
import { projectionOf, spaceFor } from './depth.ts';
import { hitTest, layoutAt, loadPainters, needsPainters, paintPage, sizeOf } from './index.ts';

const page = ['pages', 0], rect = [...page, 'shapes', 0];
const sections = { Geometry1: rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }],
  ['LineTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]) };
const base = { ...PLACED, LinePattern: 0, FillForegnd: '#3060af' };
const box = (cells: Record<string, number | string>, label?: string) => shapeOf('1', { ...base, ...cells }, { sections, ...(label && { text: richText(label) }) });
const environment = async (doc: VisioDocument) => ({ fonts: fixedFonts(), ...await loadPainters(doc) });
const paths = (items: Scene): Item[] => items.flatMap((item) => item.type === 'group' ? paths(item.items) : [item]);

test('the extra painter follows 3D cells in a style, a shape or its master, including after an edit', async () => {
  const plain = drawingOf([box({ RotationType: 0, BevelTopType: 0 })]), painters = await loadPainters(plain);
  expect(painters.space).toBeUndefined();
  const turned = box({ RotationType: 1, RotationXAngle: Math.PI / 3 });
  const withStyle = drawingOf([box({})], { styles: plain.styles.map((s) => s.id === '3' ? { ...s, cells: { ...s.cells, RotationType: { value: 1 }, RotationYAngle: { value: 1 } } } : s) });
  const withMaster = drawingOf([], { masters: [{ id: '11', name: 'Cube', shapes: [turned], sheet: plain.pages[0]!.sheet }] });
  for (const doc of [drawingOf([turned]), withStyle, withMaster]) {
    expect(needsPainters(doc, painters)).toBe(true);
    expect(needsPainters(doc, await loadPainters(doc))).toBe(false);
  }
  expect(sceneBounds(paintPage(withStyle, withStyle.pages[0]!, await environment(withStyle))).height).toBeCloseTo(72 * Math.cos(1));
});

test('parallel projections turn about the shape centre, with the projected outline selectable after a VSDX save', async () => {
  for (const [name, angle, width, height] of [['RotationXAngle', Math.PI / 3, 72, 72], ['RotationYAngle', Math.PI / 3, 144, 36], ['RotationZAngle', Math.PI / 2, 72, 144]] as const) {
    const source = drawingOf([box({ RotationType: 1, [name]: angle })]);
    for (const doc of [source, await read(await write(source))]) {
      const env = await environment(doc), bounds = sceneBounds(paintPage(doc, doc.pages[0]!, env));
      expect(bounds).toMatchObject({ x: expect.closeTo(144 - width / 2), y: expect.closeTo(468 - height / 2), width: expect.closeTo(width), height: expect.closeTo(height) });
      expect(hitTest(doc, page, 144, 468, env)?.part).toBe('inside');
      expect(hitTest(doc, page, 144 + width / 2 + 5, 468, env)).toBeUndefined();
      expect(hitTest(doc, page, 144, 468 + height / 2 + 5, env)).toBeUndefined();
    }
  }
});

test('a perspective camera makes the nearer edge taller and can locate the same point again', async () => {
  const doc = drawingOf([box({ RotationType: 2, RotationXAngle: Math.PI / 4, Perspective: Math.PI / 3, DistanceFromGround: 0.25 })]);
  const env = await environment(doc), size = sizeOf(doc, doc.pages[0]!), projection = projectionOf(viewIn(doc, '1'), size, environmentFor(doc, env))!;
  const height = (x: number) => projection.at(x, 72)[1] - projection.at(x, 0)[1];
  expect(height(144)).toBeGreaterThan(height(0));
  const point = projection.at(100, 45);
  expect(projection.from(...point)).toEqual([expect.closeTo(100), expect.closeTo(45)]);
  expect(hitTest(doc, page, ...point, env)?.part).toBe('inside');
  expect(paths(paintPage(doc, doc.pages[0]!, env)).length).toBeGreaterThan(0);
});

test('a group projects its members even when its own outline is hidden', async () => {
  const child = shapeOf('2', { ...base, PinX: 1, PinY: 0.5 }, { sections });
  const group = shapeOf('1', { ...PLACED, DisplayMode: 0, RotationType: 1, RotationZAngle: Math.PI / 2 }, { type: 'group', shapes: [child] });
  const doc = drawingOf([group]), env = await environment(doc);
  expect(sceneBounds(paintPage(doc, doc.pages[0]!, env))).toMatchObject({ width: expect.closeTo(72), height: expect.closeTo(144) });
  expect(hitTest(doc, page, 144, 410, env)?.shape).toBe('2');
  expect(hitTest(doc, page, 200, 468, env)).toBeUndefined();
});

test('KeepTextFlat excludes the label from projection and its caret transform', async () => {
  for (const flat of [0, 1]) {
    const doc = drawingOf([box({ RotationType: 1, RotationZAngle: Math.PI / 2, KeepTextFlat: flat }, 'A label')]);
    const env = await environment(doc), layout = layoutAt(doc, rect, env)!;
    expect(layout.matrix[0]).toBeCloseTo(flat);
    expect(layout.matrix[1]).toBeCloseTo(flat - 1);
    expect(hitTest(doc, page, 144, 468, env)?.part).toBe('text');
    expect(paths(paintPage(doc, doc.pages[0]!, env)).some((item) => item.type === 'text')).toBe(true);
  }
});

const solid = { BevelTopType: 5, BevelTopHeight: 0.05, BevelTopWidth: 0.08, BevelBottomType: 6, BevelDepthSize: 0.5, BevelDepthColor: '#ee3300', BevelLightingType: 3, BevelMaterialType: 1 };
test('oblique bodies have shaded edges and selectable sides in all four directions', async () => {
  for (const RotationType of [3, 4, 5, 6]) {
    const doc = drawingOf([box({ ...solid, RotationType })]);
    const env = await environment(doc), scene = paintPage(doc, doc.pages[0]!, env), bounds = sceneBounds(scene);
    expect(bounds.width).toBeGreaterThan(150);
    expect(bounds.height).toBeGreaterThan(78);
    expect(paths(scene).filter((item) => item.type === 'path' && item.fill?.type === 'linear').length).toBeGreaterThan(3);
    expect(hitTest(doc, page, RotationType % 2 ? 68 : 220, 468, env)?.part).toBe('inside');
    expect(hitTest(doc, page, 144, RotationType < 5 ? 428 : 508, env)?.part).toBe('inside');
  }
});

test('the back bevel faces the viewer after a half turn, copies with the look and is reported on legacy export', async () => {
  const doc = drawingOf([box({ ...solid, RotationType: 1, RotationXAngle: Math.PI }), shapeOf('2', base, { sections })]);
  const picked = selectShapes([...page, 'shapes', 1]);
  const styled = applyAll(doc, applyLook(doc, picked, copyLook(viewIn(doc, '1'))).ops);
  const camera = (drawing: VisioDocument) => environment(drawing).then((env) => spaceFor(viewIn(drawing, '2'), sizeOf(drawing, drawing.pages[0]!), environmentFor(drawing, env)));
  expect((await camera(styled))?.bevel?.preset).toBe('softRound');
  expect((await camera(await read(await write(styled))))?.depth.extrusion).toBeCloseTo(36);
  const cleared = applyAll(styled, clearLook(styled, picked).ops);
  expect(await camera(cleared)).toBeUndefined();
  const warnings: string[] = [];
  await write(styled, 'vdx', { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/bevels.*3-D rotations/);
});
