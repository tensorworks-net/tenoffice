import { expect, test } from 'vitest';
import type { Frame, Insets, Picture } from '../model.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { encodePng } from '../../image/png.ts';
import type { Media } from '../../document/document.ts';
import { insertPicture } from './insert.ts';
import { sizeOf } from './media.ts';
import { crop, cropToAspect, cropToFit, fitPicture, replacePicture, resetPicture, wholePicture } from './picture.ts';

const png = (width: number, height: number): Media => ({ type: 'image/png', data: encodePng({ width, height, data: new Uint8Array(width * height * 4) }) });
const picture = (frame: Partial<Frame> = {}, cut?: Insets): Picture =>
  ({ type: 'picture', id: '1', frame: { x: 0, y: 0, width: 100, height: 50, ...frame }, image: { type: 'image', media: 'a', ...(cut && { crop: cut }) } });
const on = (shape: Picture) => ({ media: { a: png(200, 100) }, shapes: [shape] });
const first = { drawings: [{ path: ['shapes', 0] }] };
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const round = (frame: Frame) => Object.fromEntries(Object.entries(frame).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * 100) / 100 || 0 : value]));

test('cropping moves the side and leaves the picture where it is', () => {
  const document = on(picture()), cut = after(document, crop(document, first, 'e', [-25, 0])).shapes[0]!;
  expect(cut).toMatchObject({ frame: { x: 0, width: 75 }, image: { crop: { left: 0, top: 0, right: 0.25, bottom: 0 } } });
  expect(round(wholePicture(cut, cut.frame!)!)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
});

test('so too in a frame that is turned and mirrored, from every handle', () => {
  for (const frame of [{ rotation: 30 }, { flipH: true }, { flipV: true, rotation: 200 }]) {
    for (const handle of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const) {
      for (const centered of [false, true]) {
        const start = picture(frame, { left: 0.1, top: 0.2, right: 0.05, bottom: 0 }), document = on(start);
        const cut = after(document, crop(document, first, handle, [4, -3], { centered })).shapes[0]!;
        const [before, now] = [wholePicture(start, start.frame!)!, wholePicture(cut, cut.frame!)!];
        for (const key of ['x', 'y', 'width', 'height'] as const) expect(now[key], `${JSON.stringify(frame)} ${handle} ${key}`).toBeCloseTo(before[key], 1);
      }
    }
  }
});

test('dragged back out, nothing is cut off, and further there is room around it', () => {
  const document = on(picture({ width: 75 }, { left: 0, top: 0, right: 0.25, bottom: 0 }));
  expect(after(document, crop(document, first, 'e', [25, 0])).shapes[0]!.image).toEqual({ type: 'image', media: 'a' });
  expect(after(document, crop(document, first, 'e', [50, 0])).shapes[0]!.image.crop!.right).toBe(-0.25);
});

test('to proportions, about the middle', () => {
  const document = on(picture());
  expect(after(document, cropToAspect(document, first, 1)).shapes[0]).toMatchObject({ frame: { x: 25, y: 0, width: 50, height: 50 }, image: { crop: { left: 0.25, right: 0.25, top: 0, bottom: 0 } } });
});

test('a picture fills a frame or fits in it, undistorted', () => {
  expect(cropToFit({ width: 200, height: 100 }, { width: 50, height: 50 }, 'fill')).toEqual({ left: 0.25, right: 0.25, top: 0, bottom: 0 });
  expect(cropToFit({ width: 200, height: 100 }, { width: 50, height: 50 }, 'fit')).toEqual({ left: 0, right: 0, top: -0.5, bottom: -0.5 });
  const document = on(picture({ height: 100 }));
  expect(fitPicture(document, first, 'fill').ops).toEqual([{ path: ['shapes', 0, 'image', 'crop'], set: { left: 0.25, top: 0, right: 0.25, bottom: 0 } }]);
});

test('another picture keeps the place and look, and fits where the old one was', () => {
  const document = on({ ...picture({}, { left: 0.1, top: 0, right: 0, bottom: 0 }), description: 'A tree', line: { width: 2 } });
  const result = after(document, replacePicture(document, first, png(100, 100)));
  const [id] = Object.keys(result.media).filter((key) => key !== 'a');
  expect(result.shapes[0]).toEqual({ ...picture({ x: 25, width: 50 }), image: { type: 'image', media: id }, line: { width: 2 } });
});

test('the same file is only kept once', () => {
  const document = on(picture()), room = { x: 0, y: 0, width: 960, height: 540 };
  const { ops } = insertPicture(document, ['shapes'], png(200, 100), room);
  expect(ops).toHaveLength(1);
  expect(after(document, { ops, selection: undefined }).shapes[1]).toMatchObject({ image: { media: 'a' }, frame: { x: 405, y: 232.5, width: 150, height: 75 } });
  expect(sizeOf(png(200, 100))).toEqual({ width: 150, height: 75 });
});

test('a picture that is too large is made to fit', () => {
  const document = on(picture());
  expect(after(document, insertPicture(document, ['shapes'], png(400, 100), { x: 0, y: 0, width: 100, height: 100 })).shapes[1]!.frame).toEqual({ x: 0, y: 37.5, width: 100, height: 25 });
});

test('reset gives back the picture as it was inserted', () => {
  const document = on({ ...picture({ x: 10, width: 40 }, { left: 0.5, top: 0, right: 0, bottom: 0 }), effects: {}, image: { type: 'image', media: 'a', opacity: 0.5, crop: { left: 0.5, top: 0, right: 0, bottom: 0 } } });
  expect(after(document, resetPicture(document, first, { size: true })).shapes[0]).toEqual(picture({ x: -45, y: -12.5, width: 150, height: 75 }));
});
