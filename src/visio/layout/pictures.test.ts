import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { encodePng } from '../../core/image/png.ts';
import type { GroupItem, Scene } from '../../core/paint/scene.ts';
import { read, write } from '../files.ts';
import type { Section, VisioDocument } from '../model.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf } from '../testing.ts';
import { hitTest, paintPage, sizeOf } from './index.ts';

const environment = { fonts: fixedFonts() };
const ellipse = { ...rowsOf(['Ellipse', { X: 1, Y: 0.5, A: 2, B: 0.5, C: 1, D: 1 }]), cells: cellsOf({ NoFill: 1, NoShow: 1 }) };
const frame = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 2, Y: 0 }], ['LineTo', { X: 2, Y: 1 }], ['LineTo', { X: 0, Y: 1 }], ['LineTo', { X: 0, Y: 0 }]);
const png = { type: 'image/png', data: encodePng({ width: 1, height: 1, data: Uint8Array.of(200, 50, 40, 255) }) };
function picture(ClippingPath: string | readonly [number, string], section: Section = ellipse, more = {}): VisioDocument {
  return drawingOf([shapeOf('1', { ...PLACED, LinePattern: 0, FillPattern: 0, ClippingPath, ...more }, {
    type: 'picture', image: { media: 'photo.png' }, sections: { Geometry1: frame, Geometry2: section },
  })], { media: { 'photo.png': png } });
}

const clips = (scene: Scene): GroupItem[] => scene.flatMap((item) => item.type !== 'group' ? [] : item.clip ? [item] : clips(item.items));
const image = (drawing: VisioDocument) => clips(paintPage(drawing, drawing.pages[0]!, environment))[0];
const hit = (drawing: VisioDocument, x: number, y: number) => hitTest(drawing, ['pages', 0], x + 72, sizeOf(drawing, drawing.pages[0]!).height - 108 - y, environment)?.part;

test('a string chooses a clipping section even when hidden, with either spelling and through a VSDX save', async () => {
  const drawing = picture('geometry02.PATH');
  for (const doc of [drawing, await read(await write(drawing))]) {
    expect(image(doc)?.clipRule).toBe('evenodd');
    expect(image(doc)?.clip?.some(([kind]) => kind === 'C')).toBe(true);
    expect(hit(doc, 5, 5)).toBeUndefined();
    expect(hit(doc, 72, 36)).toBe('inside');
  }
  const warnings: string[] = [];
  const older = await read(await write(drawing, 'vdx', { onWarning: ({ message }) => { warnings.push(message); } }));
  expect(warnings.join(' ')).toContain('custom picture clips');
  expect(hit(older, 5, 5)).toBe('inside');
});

test('the ordinary frame is rectangular even with rounding, invalid text or a numeric path reference', () => {
  for (const name of [' Geometry2.Path ', 'Geometry0.Path', 'Geometry3.Path', 'Geometry2.Path;Geometry1.Path', [0, 'Geometry2.Path']] as const) {
    const drawing = picture(name, ellipse, { Rounding: 0.25 });
    expect(image(drawing)?.clip?.map(([kind]) => kind).join('')).toBe('MLLLZ');
    expect(hit(drawing, 1, 1)).toBe('inside');
  }
  expect(hit(picture('Geometry1.Path', ellipse, { Rounding: 0.25 }), 1, 1)).toBeUndefined();
});

test('a lone start uses the frame, a line hides the image and an open outline cuts a triangle', () => {
  const move = ['MoveTo', { X: 0, Y: 0 }] as const, line = ['LineTo', { X: 2, Y: 0 }] as const;
  expect(image(picture('Geometry2.Path', rowsOf(move)))).toBeDefined();
  const empty = picture('Geometry2.Path', rowsOf(move, line));
  expect(image(empty)).toBeUndefined();
  expect(hit(empty, 50, 20)).toBeUndefined();
  const open = picture('Geometry2.Path', rowsOf(move, line, ['LineTo', { X: 1, Y: 1 }]));
  expect(hit(open, 72, 30)).toBe('inside');
  expect(hit(open, 5, 30)).toBeUndefined();
});

test('a crop can reach beyond the frame but never beyond the stored image', () => {
  const wide = rowsOf(['MoveTo', { X: -0.5, Y: 0 }], ['LineTo', { X: 2.5, Y: 0 }], ['LineTo', { X: 2.5, Y: 1 }], ['LineTo', { X: -0.5, Y: 1 }]);
  const doc = picture('Geometry2.Path', wide, { ImgOffsetX: -0.25, ImgWidth: 3 });
  expect(image(doc)?.clip?.[0]).toEqual(['M', -36, 72]);
  expect(hit(doc, -10, 30)).toBe('inside');
  expect(hit(doc, -30, 30)).toBeUndefined();
  expect(hit(doc, 170, 30)).toBe('inside');
  expect(hit(doc, 190, 30)).toBeUndefined();
});
