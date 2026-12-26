import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { fixedFonts } from './core/fonts/fixed-fonts.ts';
import type { Shape } from './core/drawing/model.ts';
import { decodePng } from './core/image/png.ts';
import { type AnyDocument, picture } from './index.ts';
import { createPresentation } from './slides/index.ts';
import { createWorkbook } from './sheets/index.ts';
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
