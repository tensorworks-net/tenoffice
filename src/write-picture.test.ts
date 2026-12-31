import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { applyAll } from './core/document/op.ts';
import { fixedFonts } from './core/fonts/fixed-fonts.ts';
import type { Shape } from './core/drawing/model.ts';
import { decodePng } from './core/image/png.ts';
import { type AnyDocument, picture } from './index.ts';
import { createPresentation } from './slides/index.ts';
import { createWorkbook } from './sheets/index.ts';
import { addLayer, selectShapes, setShapeLayers } from './visio/edit/index.ts';
import { createDrawing } from './visio/index.ts';
import { createDocument } from './word/index.ts';
import type { WritePictureOptions } from './write-picture.ts';

const options = { fonts: fixedFonts(), density: 72, createCanvas: (width: number, height: number) => createCanvas(width, height) as unknown as OffscreenCanvas } as const;
const sizeOf = async (document: AnyDocument, more: Partial<WritePictureOptions> = {}) => { const { width, height, data } = decodePng(await picture(document, { ...options, ...more })); return { width, height, corner: data[3] }; };
const box: Shape = { type: 'shape', id: 'box', frame: { x: 50, y: 40, width: 100, height: 30 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } };

test('a page of any document, by its number', async () => {
  expect(await sizeOf(createDocument('Hello'))).toEqual({ width: 612, height: 792, corner: 255 });
  expect(await sizeOf(createWorkbook({ sheets: [{ name: 'One', rows: [['Hello']] }] }), { paper: false })).toMatchObject({ corner: 0 });
  expect(await sizeOf(createPresentation({ slides: [{ title: 'One' }, { title: 'Two' }] }), { page: 2, width: 96 })).toMatchObject({ width: 96, height: 54 });
  await expect(picture(createDocument('Hello'), { ...options, page: 2 })).rejects.toThrow('no pages 2');
});

test('some of the shapes on a slide, on nothing', async () => {
  const deck = createPresentation({ slides: [{ title: 'One' }, { title: 'Two' }] }), document = { ...deck, slides: deck.slides.map((slide, i) => (i ? { ...slide, shapes: [...slide.shapes, box] } : slide)) };
  expect(await sizeOf(document, { drawings: ['box'] })).toEqual({ width: 100, height: 30, corner: 255 });
  await expect(picture(document, { ...options, drawings: ['box'], on: 0 })).rejects.toThrow('nothing to see');
  expect(new TextDecoder().decode(await picture(document, { ...options, drawings: ['box'], type: 'svg' }))).toMatch(/^<svg [^>]*width="100pt" height="30pt"/);
});

test('Visio SVG follows visible layers, bitmap output also requires a printable layer', async () => {
  const first = createDrawing({ pages: [{ width: 160, height: 80, shapes: [{ x: 50, y: 40, width: 100, height: 30, outline: 'rect', look: { fill: box.fill! } }] }] });
  const P = ['pages', 0], selected = selectShapes([...P, 'shapes', 0]), drawings = [first.pages[0]!.shapes[0]!.id];
  const visible = applyAll(first, addLayer(first, undefined, P, { name: 'Screen', print: false }).ops);
  const both = applyAll(visible, addLayer(visible, undefined, P, { name: 'Paper', visible: false }).ops);
  const draw = (...ids: string[]) => applyAll(both, setShapeLayers(both, selected, ids).ops);
  const screen = draw('0'), paper = draw('1'), mixed = draw('0', '1');
  const svg = async (doc: typeof first) => new TextDecoder().decode(await picture(doc, { ...options, type: 'svg' }));
  expect(await svg(screen)).toMatch(/#ff0000/i);
  expect(await svg(paper)).not.toMatch(/#ff0000/i);
  const pixel = async (doc: typeof first) => {
    const { data, width } = decodePng(await picture(doc, options)), at = (50 * width + 90) * 4;
    return Array.from(data.slice(at, at + 3));
  };
  expect(await pixel(screen)).toEqual([255, 255, 255]);
  expect(await pixel(paper)).toEqual([255, 255, 255]);
  expect(await pixel(mixed)).toEqual([255, 0, 0]);
  await expect(picture(screen, { ...options, drawings })).rejects.toThrow('nothing to see');
  await expect(picture(screen, { ...options, drawings, type: 'svg' })).resolves.toBeInstanceOf(Uint8Array);
});
