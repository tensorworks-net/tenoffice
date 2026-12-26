// Pictures in their frames. What is cut off a picture is given as shares of it, so cutting changes the frame and the
// shares together, and the picture stays where it is.
import { entryOf } from '../../entries.ts';
import type { Drawing, Frame, ImageChange, ImageFill, Insets, Picture } from '../model.ts';
import type { Media } from '../../document/document.ts';
import type { Edit, Path } from '../../document/op.ts';
import type { Rect } from '../../paint/scene.ts';
import type { Patch } from '../../text/delta.ts';
import { HANDLES, resizeFrame, settle, type Handle, type ResizeOptions } from './arrange.ts';
import { Draft } from './draft.ts';
import { lookingIn } from './look.ts';
import { addMedia, sizeOf } from './media.ts';
import { placedIn, selectedIn, setFrame, type DrawingOptions, type DrawingSelection } from './places.ts';
import { around, middle, turn, type Point } from './transform.ts';

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const NONE: Insets = { left: 0, top: 0, right: 0, bottom: 0 };
const share = (value: number): number => Math.round(value * 100_000) / 100_000 || 0; // as files count them

// The model has no crop where nothing is cut off.
const tidyCrop = (crop: Insets): Insets | undefined => {
  const rounded = Object.fromEntries(SIDES.map((side) => [side, share(crop[side])])) as unknown as Insets;
  return SIDES.some((side) => rounded[side]) ? rounded : undefined;
};

const pictures = (document: unknown, selection: DrawingSelection, options: DrawingOptions, lock?: string) =>
  placedIn(document, selection, options, lock).filter((placed): placed is typeof placed & { readonly drawing: Picture } => placed.drawing.type === 'picture');

// The picture as it is in a part of its box. Where the part is larger, there is room around the picture.
export function cropToPart(image: ImageFill, { width, height }: Pick<Rect, 'width' | 'height'>, part: Rect): ImageFill {
  const { left, top, right, bottom } = image.crop ?? NONE, wide = width / (1 - left - right || 1) || 1, high = height / (1 - top - bottom || 1) || 1, { crop: _, ...rest } = image;
  const crop = tidyCrop({
    left: left + part.x / wide, top: top + part.y / high, right: right + (width - part.x - part.width) / wide, bottom: bottom + (height - part.y - part.height) / high,
  });
  return crop ? { ...rest, crop } : rest;
}

// Drags a side or corner of the frame while the picture stays where it is. Beyond its edge there is room around it.
export function crop<D>(document: D, selection: DrawingSelection, handle: Handle, by: Point, options: DrawingOptions & ResizeOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of pictures(document, selection, options, 'crop')) {
    const next = resizeFrame(frame, handle, by, options);
    if (next.width < 1 || next.height < 1 || next.flipH !== Boolean(frame.flipH) || next.flipV !== Boolean(frame.flipV)) continue;
    const [x, y] = HANDLES[handle], old = drawing.image.crop ?? NONE;
    // How far each side has moved outwards, as shares of the whole picture. In a mirrored frame the picture's left is at the right.
    const wide = frame.width / (1 - old.left - old.right || 1), high = frame.height / (1 - old.top - old.bottom || 1);
    const part = (side: -1 | 1, axis: -1 | 0 | 1): number => (options.centered || !axis ? 0.5 : axis === side ? 1 : 0);
    const dx = (next.width - frame.width) / wide, dy = (next.height - frame.height) / high;
    const before = { x: part(-1, x) * dx, y: part(-1, y) * dy }, after = { x: part(1, x) * dx, y: part(1, y) * dy };
    draft.set([...path, 'image', 'crop'], tidyCrop({
      left: old.left - (frame.flipH ? after.x : before.x), right: old.right - (frame.flipH ? before.x : after.x),
      top: old.top - (frame.flipV ? after.y : before.y), bottom: old.bottom - (frame.flipV ? before.y : after.y),
    }));
    setFrame(draft, path, next);
  }
  return settled(draft, selection, options);
}

// Moves the picture behind its frame, which stays where it is.
export function panPicture<D>(document: D, selection: DrawingSelection, by: Point, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of pictures(document, selection, options, 'crop')) {
    const [dx, dy] = turn(by, -(frame.rotation ?? 0)), { left, top, right, bottom } = drawing.image.crop ?? NONE;
    const x = ((frame.flipH ? -dx : dx) * (1 - left - right)) / (frame.width || 1), y = ((frame.flipV ? -dy : dy) * (1 - top - bottom)) / (frame.height || 1);
    draft.set([...path, 'image', 'crop'], tidyCrop({ left: left - x, top: top - y, right: right + x, bottom: bottom + y }));
  }
  return { ops: draft.ops, selection };
}

// Cuts what is visible now to these proportions, about its middle.
export function cropToAspect<D>(document: D, selection: DrawingSelection, aspect: number, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of pictures(document, selection, options, 'crop')) {
    const width = Math.min(frame.width, frame.height * aspect), height = Math.min(frame.height, frame.width / aspect), old = drawing.image.crop ?? NONE;
    const cutX = ((1 - old.left - old.right) * (1 - width / frame.width)) / 2 || 0, cutY = ((1 - old.top - old.bottom) * (1 - height / frame.height)) / 2 || 0;
    draft.set([...path, 'image', 'crop'], tidyCrop({ left: old.left + cutX, right: old.right + cutX, top: old.top + cutY, bottom: old.bottom + cutY }));
    setFrame(draft, path, { ...frame, ...around(middle(frame), width, height) });
  }
  return settled(draft, selection, options);
}

// What has to be cut off a picture, or left free around it, for it to fill a frame, or to be in it as a whole, undistorted.
export function cropToFit(picture: { readonly width: number; readonly height: number }, frame: { readonly width: number; readonly height: number }, how: 'fill' | 'fit'): Insets | undefined {
  if (!picture.width || !picture.height || !frame.width || !frame.height) return undefined;
  const scale = Math[how === 'fill' ? 'max' : 'min'](frame.width / picture.width, frame.height / picture.height);
  const x = (1 - frame.width / (picture.width * scale)) / 2, y = (1 - frame.height / (picture.height * scale)) / 2;
  return tidyCrop({ left: x, right: x, top: y, bottom: y });
}

// Makes a picture fill its frame, or fit into it, without changing the frame.
export function fitPicture<D>(document: D, selection: DrawingSelection, how: 'fill' | 'fit', options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of pictures(document, selection, options, 'crop')) {
    const size = sizeOf(mediaOf(document, drawing.image));
    if (size) draft.set([...path, 'image', 'crop'], cropToFit(size, frame, how));
  }
  return { ops: draft.ops, selection };
}

const mediaOf = (document: unknown, { media }: ImageFill): Media | undefined =>
  (media === undefined ? undefined : entryOf((document as { readonly media?: Readonly<Record<string, Media>> }).media, media));

// Another picture in the place of this one: as large as fits where the old one was, with its effects, link and name.
export function replacePicture<D>(document: D, selection: DrawingSelection, media: Media, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document), placed = pictures(document, selection, options);
  if (!placed.length) return { ops: [], selection };
  const id = addMedia(draft, media), size = sizeOf(media);
  for (const { path, drawing, frame } of placed) {
    draft.patch([...path, 'image'], { media: id, url: undefined, svg: undefined, crop: undefined, layer: undefined, extra: undefined });
    if (drawing.description) draft.set([...path, 'description'], undefined); // it was about the other picture
    if (!size) continue;
    const scale = Math.min(frame.width / size.width, frame.height / size.height);
    setFrame(draft, path, { ...frame, ...around(middle(frame), size.width * scale, size.height * scale) });
  }
  return settled(draft, selection, options);
}

// Opacity, grayscale, brightness and the like: anything of the image but which it is.
export function setPicture<D>(document: D, selection: DrawingSelection, change: Patch<Pick<ImageFill, 'opacity' | 'changes' | 'crop'>>): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of selectedIn(document, selection)) {
    if (drawing.type === 'picture') for (const [key, value] of Object.entries(change)) draft.set([...path, 'image', key], value ?? undefined);
  }
  return { ops: draft.ops, selection };
}

// The picture in other colors, or in its own if there are no changes: one of RECOLORS in the gallery. A color that is transparent stays so.
export const recolorPicture = <D>(document: D, selection: DrawingSelection, changes: readonly ImageChange[]): Edit<DrawingSelection> =>
  changeColors(document, selection, (before) => [...before.filter(({ type }) => type === 'recolor'), ...changes]);

// One color of the picture, and nothing that is nearly like it, becomes transparent; or none any more. `colorAt` in effects.ts finds the color.
export const setTransparentColor = <D>(document: D, selection: DrawingSelection, rgb: string | undefined): Edit<DrawingSelection> =>
  changeColors(document, selection, (before) => [
    ...(rgb ? [{ type: 'recolor', from: { rgb }, to: { rgb, changes: [['alpha', 0]] } } as const] : []), ...before.filter(({ type }) => type !== 'recolor'),
  ]);

function changeColors<D>(document: D, selection: DrawingSelection, change: (before: readonly ImageChange[]) => readonly ImageChange[]): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing } of lookingIn(selectedIn(document, selection))) {
    if (drawing.type !== 'picture') continue;
    const changes = change(drawing.image.changes ?? []);
    draft.set([...path, 'image', 'changes'], changes.length ? changes : undefined);
  }
  return { ops: draft.ops, selection };
}

// As it was inserted: without changes to its looks and, if wanted, whole and in its own size. What Office or effects.ts computed into it
// stays; `resetPictures` there takes that back as well.
export function resetPicture<D>(document: D, selection: DrawingSelection, options: DrawingOptions & { readonly size?: boolean } = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of pictures(document, selection, options)) {
    draft.patch([...path, 'image'], { opacity: undefined, changes: undefined, ...(options.size && { crop: undefined, stretch: undefined }) });
    draft.patch(path, { line: undefined, effects: undefined, fill: undefined, scene3d: undefined, style: undefined });
    const size = options.size ? sizeOf(mediaOf(document, drawing.image)) : undefined;
    if (size) setFrame(draft, path, { ...frame, ...around(middle(frame), size.width, size.height) });
  }
  return settled(draft, selection, options);
}

function settled(draft: Draft<unknown>, selection: DrawingSelection, options: DrawingOptions): Edit<DrawingSelection> {
  const changed: Path[] = selectedIn(draft.document, selection).map(({ path }) => path);
  if (draft.ops.length) settle(draft, changed, options);
  return { ops: draft.ops, selection };
}

// The whole picture, also what is cut off, where it lies on the page: what is drawn faintly while cropping.
export function wholePicture(drawing: Drawing, frame: Frame): Frame | undefined {
  if (drawing.type !== 'picture') return undefined;
  const { left, top, right, bottom } = drawing.image.crop ?? NONE;
  const width = frame.width / (1 - left - right || 1), height = frame.height / (1 - top - bottom || 1);
  const [dx, dy] = turn([((right - left) / 2) * width * (frame.flipH ? -1 : 1), ((bottom - top) / 2) * height * (frame.flipV ? -1 : 1)], frame.rotation ?? 0);
  const [x, y] = middle(frame);
  return { ...frame, ...around([x + dx, y + dy], width, height) };
}
