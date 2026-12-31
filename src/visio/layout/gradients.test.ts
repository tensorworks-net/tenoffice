import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { PathItem, Scene } from '../../core/paint/scene.ts';
import { read, write } from '../files.ts';
import type { Section, VisioDocument } from '../model.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { gradientOf } from './fills.ts';
import { hitTest } from './hit.ts';
import { paintPage } from './paint.ts';

const environment = { fonts: fixedFonts() };
const stop = (at: number, color: string) => ({ cells: cellsOf({ GradientStopPosition: at, GradientStopColor: color }) });
const red = stop(0, '#FF0000'), blue = stop(1, '#0000FF'), gradient = { rows: { 0: red, 1: blue } };
const box = rowsOf(['MoveTo', { X: 0.5, Y: 0 }], ['LineTo', { X: 1.5, Y: 0 }], ['LineTo', { X: 1.5, Y: 1 }], ['LineTo', { X: 0.5, Y: 1 }], ['LineTo', { X: 0.5, Y: 0 }]);
const line = { ...rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }]), cells: cellsOf({ NoFill: 1 }) };
function sample(cells: Record<string, number>, sections: Record<string, Section>): VisioDocument {
  return drawingOf([shapeOf('1', { ...PLACED, LineWeight: 0.25, LinePattern: 1, FillPattern: 0, RotateGradientWithShape: 1, ...cells }, { sections })]);
}
const paths = (scene: Scene): PathItem[] => scene.flatMap((item) => item.type === 'path' ? [item] : item.type === 'group' ? paths(item.items) : []);
const painted = (doc: VisioDocument) => paths(paintPage(doc, doc.pages[0]!, environment));

test('the fill spans only the filled geometry, even on an otherwise unfilled shape', async () => {
  const doc = sample({ FillGradientEnabled: 1, LinePattern: 0 }, { Geometry1: box, Geometry2: line, FillGradient: gradient });
  for (const drawing of [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))]) {
    const [item] = painted(drawing);
    const paint = item?.fill;
    if (paint?.type !== 'linear') throw new Error('Expected a gradient fill');
    const classic = !viewIn(drawing, '1').is('FillGradientEnabled');
    expect(paint.from[0]).toBeCloseTo(classic ? 0 : 36);
    expect(paint.to[0]).toBeCloseTo(classic ? 144 : 108);
    expect(hitTest(drawing, ['pages', 0], 144, 468, environment)?.part).toBe('inside');
  }
});

test('line gradients span the pen and the widest arrowhead, and turn clockwise in shape coordinates', () => {
  for (const [cap, out] of [[0, 9], [1, 18], [2, 18]] as const) {
    const doc = sample({ LineGradientEnabled: 1, LineGradientAngle: Math.PI / 2, LineCap: cap }, { Geometry1: line, LineGradient: gradient });
    const paint = painted(doc)[0]!.stroke!.paint;
    if (paint.type !== 'linear') throw new Error('Expected a gradient stroke');
    expect(paint.from[1]).toBeCloseTo(72 - out);
    expect(paint.to[1]).toBeCloseTo(72 + out);
  }
  const doc = sample({ LineGradientEnabled: 1, BeginArrow: 2, EndArrow: 4 }, { Geometry1: line, LineGradient: gradient });
  const [body, left, right] = painted(doc), paint = body!.stroke!.paint;
  if (paint.type !== 'linear') throw new Error('Expected a gradient stroke');
  expect(paint.from[0]).toBeCloseTo(-Math.sqrt(5) * (18 + 2.52));
  expect(paint.to[0]).toBeCloseTo(144 - paint.from[0]);
  expect(left?.fill).toBe(paint);
  expect(right?.fill).toBe(paint);
});

test('a fill gradient suppresses expansion of the line area, even on a straight line', () => {
  const doc = sample({ FillGradientEnabled: 1, LineGradientEnabled: 1, LineGradientAngle: Math.PI / 2 }, { Geometry1: line, FillGradient: gradient, LineGradient: gradient });
  expect(painted(doc)[0]?.stroke?.paint).toEqual({ type: 'solid', color: [255, 0, 0, 1] });
});

test('returning classic gradients mix the channels directly while one-way shadings mix light', () => {
  for (const FillPattern of [25, 26, 27, 28, 29, 30]) {
    const doc = sample({ FillPattern, FillForegnd: 2, FillBkgnd: 4 }, { Geometry1: box });
    const fill = painted(doc)[0]?.fill;
    if (fill?.type !== 'linear') throw new Error('Missing shading');
    if (FillPattern === 26 || FillPattern === 29) {
      expect(fill.stops.map((stop) => stop.at)).toEqual([0, 0.5, 1]);
      expect(fill.stops[0]!.color).toEqual(fill.stops[2]!.color);
    } else expect(fill.stops.length).toBeGreaterThan(3);
  }
});

test('a round gradient starts at its corner, an old radial fill stretches to both axes', () => {
  const modern = sample({ FillGradientEnabled: 1, FillGradientDir: 7 }, { Geometry1: box, FillGradient: gradient });
  expect(painted(modern)[0]?.fill).toMatchObject({ type: 'radial', center: [36, 0], radius: Math.hypot(72, 72) });
  const classic = sample({ FillPattern: 40 }, { Geometry1: box, Geometry2: line });
  expect(painted(classic)[0]?.fill).toMatchObject({ type: 'radial', radius: 1, transform: [72, 0, 0, 36, 72, 36] });
});

test('a stop can override one cell of a style without erasing its neighbors', async () => {
  const doc = sample({ FillGradientEnabled: 1 }, { Geometry1: box, FillGradient: { rows: { 0: { cells: cellsOf({ GradientStopColor: '#00FF00' }) } } } });
  const made = { ...doc, styles: doc.styles.map((style) => style.id === '3' ? { ...style, sections: { ...style.sections, FillGradient: gradient } } : style) };
  for (const drawing of [made, await read(await write(made))]) {
    const fill = gradientOf(viewIn(drawing, '1'), 'Fill');
    expect(fill?.stops).toEqual([{ at: 0, color: { rgb: '00FF00' } }, { at: 1, color: { rgb: '0000FF' } }]);
  }
  const crossed = sample({ FillGradientEnabled: 1 }, { Geometry1: box, FillGradient: { rows: { 0: blue, 1: red } } });
  expect(gradientOf(viewIn(crossed, '1'), 'Fill')).toBeUndefined();
});

test('missing stops use the style, deleted ones suppress paint through both file formats', async () => {
  const absent = sample({ LineGradientEnabled: 1, LineColorTrans: 1 }, { Geometry1: line });
  expect(painted(absent)[0]?.stroke?.paint).toEqual({ type: 'solid', color: [255, 255, 255, 1] });
  const gone = { cells: {}, deleted: true } as const;
  for (const empty of [false, true]) {
    const doc = sample({ FillPattern: 1, LineGradientEnabled: 1 }, { Geometry1: box, LineGradient: { rows: { 0: empty ? gone : red, 1: gone } } });
    for (const drawing of [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))]) {
      expect(painted(drawing)).toHaveLength(empty ? 0 : 1);
      expect(painted(drawing)[0]?.stroke).toBeUndefined();
    }
  }
});
