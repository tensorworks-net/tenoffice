import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { encodePng } from '../../core/image/png.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { copyShapes, pasteShapes, selectShapes } from '../edit/index.ts';
import { read, write } from '../files.ts';
import { paintPage } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { drawingOf, PLACED, shapeOf } from '../testing.ts';

const environment = { fonts: fixedFonts() };
const images = (scene: Scene): string[] => scene.flatMap((item) => item.type === 'group' ? images(item.items) : item.type === 'image' ? [item.image] : []);
const seen = (drawing: VisioDocument) => images(paintPage(drawing, drawing.pages[0]!, environment));
const png = (red: number) => ({ type: 'image/png', data: encodePng({ width: 1, height: 1, data: Uint8Array.of(red, 0, 0, 255) }) });
const primary = 'diagram.wdp', fallback = 'photo.png', picture = png(255);
const original = { type: 'image/vnd.ms-photo', data: Uint8Array.of(73, 73, 188, 1), relationships: [{ id: 'rId1', type: 'image', target: fallback }] };
const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image: { media: primary } })], {
  media: { [primary]: original, [fallback]: picture, unrelated: png(50) },
});

test('Visio shows the fallback picture while preserving both package parts', async () => {
  const doc = await read(await write(drawing));
  expect(seen(doc)).toEqual([fallback]);
  expect(doc.pages[0]!.shapes[0]!.image?.media).toBe(primary);
  expect(entryOf(doc.media, primary)?.data).toEqual(original.data);
  expect(entryOf(doc.media, fallback)?.data).toEqual(picture.data);
  const legacy = await read(await write(doc, 'vdx'));
  expect(entryOf(legacy.media, seen(legacy)[0]!)?.data).toEqual(picture.data);
  // Changing only the image can change what is painted. A supported format wins over its fallback.
  const supported = { ...doc, media: { ...doc.media, [primary]: { ...original, ...png(80) } } };
  expect(seen(supported)).toEqual([primary]);
});

test('only internal image relationships to supported formats can supply a fallback', () => {
  for (const more of [{ external: true }, { anchor: true }, { type: 'hyperlink' }, { target: 'missing' }, { target: primary }] as const) {
    const medium = { ...original, relationships: [{ ...original.relationships[0]!, ...more }] };
    expect(seen({ ...drawing, media: { ...drawing.media, [primary]: medium } })).toEqual([primary]);
  }
});

test('a copy brings the related picture and remaps it when its name is already taken', async () => {
  const clip = copyShapes(drawing, selectShapes(['pages', 0, 'shapes', 0]))!;
  expect(Object.keys(clip.media).sort()).toEqual([primary, fallback]);
  const target = drawingOf([], { media: { [fallback]: png(0) } });
  const paste = (to: VisioDocument) => applyAll(to, pasteShapes(to, ['pages', 0], clip).ops);
  const pasted = paste(target), twice = paste(pasted);
  expect(Object.keys(twice.media)).toHaveLength(3);
  for (const doc of [twice, await read(await write(twice))]) {
    const [first, second] = seen(doc);
    expect(first).toBe(second);
    expect(first).not.toBe(fallback);
    expect(entryOf(doc.media, first!)?.data).toEqual(picture.data);
    const file = entryOf(doc.media, doc.pages[0]!.shapes[0]!.image!.media!)!;
    expect(file.relationships?.[0]?.target).toBe(first);
  }
});
