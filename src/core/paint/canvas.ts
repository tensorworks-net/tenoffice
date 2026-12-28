// Draws scenes on a canvas: in a page, in a worker, or in Node with a package that has one. The context's transform
// says where the scene goes and how large, so `context.scale(zoom * devicePixelRatio, …)` comes first. Nothing outside
// the canvas is drawn, so a caller that scrolls can paint the whole page each time. What takes long to draw (shadows,
// blurs, tiles, drawings, large pictures) is remembered with the object of the scene that it shows, so painting a scene
// again of which only a part is new is quick.
import { contentBounds, effectsBounds, effectSource, intersection, intersects, isNowhere, itemBounds, transformRect, union } from './bounds.ts';
import { type Blend, type Effect, type GroupItem, type ImageItem, invertMatrix, type Item, type PathItem, type Rect, rectPath, type Scene } from './scene.ts';
import { blendsInside, fadesAsOne } from './fading.ts';
import { crisp } from './canvas/crisp.ts';
import { drawCut } from './canvas/cut.ts';
import { applyEffects } from './canvas/effects.ts';
import { filteredImage } from './canvas/filters.ts';
import { drawLasting, newPainting } from './canvas/lasting.ts';
import { beginFrame, composite, createLayer, drawApart, layerOf, makeRoomFor } from './canvas/layer.ts';
import { type Context, inParts, matrixOf, type Painter, type PaintOptions, placed, prepareForTexts, scaleOf, strokeWith, trace } from './canvas/painter.ts';
import { cutThemselves, drawSprite, isOnePicture } from './canvas/sprites.ts';
import { paintAfter, type Shown } from './canvas/still.ts';
import { fillWith, styleOf, withMask } from './canvas/style.ts';
import { drawText } from './canvas/text.ts';

export type { Context, PaintOptions } from './canvas/painter.ts';
export type { Shown } from './canvas/still.ts';

export function paintScene(context: Context, scene: Scene, options: PaintOptions = {}): void {
  paint(painterOf(context, options), scene);
}

// The same for one picture after another on the same canvas: what this gave the last time makes it quick when little has changed.
export const paintNext = (context: Context, scene: Scene, before: Shown | undefined, options: PaintOptions = {}): Shown => paintAfter(painterOf(context, options), scene, before, paint);

// Only the shadows, glows and reflections of a group, for a backend that can draw the group itself but not those.
export function paintBehind(context: Context, group: GroupItem, options: PaintOptions = {}): void {
  drawGroup(painterOf(context, options), group, true);
}

function painterOf(context: Context, options: PaintOptions): Painter {
  const { width, height } = context.canvas;
  if (options.moving) {
    makeRoomFor(context.canvas);
    beginFrame(context.canvas);
  }
  prepareForTexts(context);
  const visible = transformRect(invertMatrix(matrixOf(context)), { x: 0, y: 0, width, height });
  return {
    ...options,
    context,
    visible: options.visible ? intersection(options.visible, visible) : visible,
    createCanvas: options.createCanvas ?? ((width, height) => new OffscreenCanvas(width, height)),
    base: matrixOf(context),
    page: context.canvas,
    lasting: newPainting(context),
  };
}

// `inside` draws what is in the groups of it, if they are drawn directly.
export function paint(painter: Painter, scene: Scene, inside?: Contents): void {
  for (const item of scene) if (intersects(itemBounds(item), painter.visible)) paintItem(painter, item, inside);
}
type Contents = (painter: Painter, items: Scene) => void;

function paintItem(painter: Painter, item: Item, inside?: Contents): void {
  switch (item.type) {
    case 'text': return drawText(painter, item);
    case 'path': return drawPath(painter, item);
    case 'image': return drawImage(painter, item);
    case 'group': return drawGroup(painter, item, false, inside);
  }
}

// ---- paths ----

const LARGE = 1 << 16;                     // pixels: to work out so many takes longer than to keep them
const isLarge = ({ context }: Painter, { width, height }: Rect): boolean => width * height * scaleOf(matrixOf(context)) ** 2 >= LARGE;

function drawPath(painter: Painter, item: PathItem): void {
  const area = itemBounds(item);
  if (!item.fill || item.fill.type === 'solid' || !isLarge(painter, area)) return drawPathItself(painter, item);
  const layer = layerOf(painter, { of: item, shown: [item], area }, (inner) => drawPathItself(inner, item));
  if (layer) composite(painter.context, layer);
}

function drawPathItself(painter: Painter, item: PathItem): void {
  const { context } = painter;
  const { path, fill, stroke, rule, pen } = painter.crisp ? crisp(item, matrixOf(context)) : { ...item, pen: undefined };
  const parts = stroke?.paint.type === 'solid' && stroke.paint.color[3] === 1 && context.globalAlpha === 1 ? [...inParts(path)] : [path];
  if (fill || parts.length === 1) trace(context, path, parts.length === 1 && stroke !== undefined);
  if (fill) fillWith(painter, fill, rule, path);
  if (!stroke) return;
  const style = styleOf(painter, stroke.paint);
  if (style) {
    context.strokeStyle = style;
    for (const part of parts) {
      if (parts.length > 1) trace(context, part, true);
      strokeWith(context, stroke, pen);
    }
  } else {
    withMask(painter, item, 'stroke', ({ context }) => {
      trace(context, path, true);
      strokeWith(context, stroke, pen);
    });
  }
}

// ---- pictures ----

const WHOLE: Rect = { x: 0, y: 0, width: 1, height: 1 };

function drawImage(painter: Painter, item: ImageItem): void {
  const { context } = painter, { bounds, crop = WHOLE, opacity = 1, filters = [] } = item, image = painter.images?.get(item.image);
  const visible = intersection(crop, WHOLE);
  if (!image || ![image, bounds, visible].every(({ width, height }) => width > 0 && height > 0)) return;
  const source = image.scene && !filters.length ? undefined : filteredImage(painter, image, item, scaleOf(matrixOf(context)));

  // From here on in the picture's own units, of which `area` is shown.
  const across = bounds.width / crop.width / image.width, down = bounds.height / crop.height / image.height;
  const area: Rect = { x: visible.x * image.width, y: visible.y * image.height, width: visible.width * image.width, height: visible.height * image.height };
  context.save();
  context.globalAlpha *= opacity;
  const inside = placed(painter, [across, 0, 0, down, bounds.x - crop.x * image.width * across, bounds.y - crop.y * image.height * down]);
  const draw = (painter: Painter): void => {
    const { context } = painter;
    if (!source) return drawItems(painter, { type: 'group', clip: rectPath(area), items: image.scene ?? [] });
    const { width, height } = source;
    context.imageSmoothingEnabled = item.smooth !== false;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, visible.x * width, visible.y * height, visible.width * width, visible.height * height, area.x, area.y, area.width, area.height);
  };
  if (source && (image.isFilm || !isLarge(inside, area))) draw(inside);
  else {
    const layer = layerOf(inside, { of: source ?? image, as: item.smooth === false ? 'pixels' : '', shown: image.scene ?? [], area }, draw);
    if (layer) composite(context, layer);
  }
  context.restore();
}

// ---- groups ----

function drawGroup(painter: Painter, group: GroupItem, onlyBehind = false, contents?: Contents): void {
  const { context } = painter;
  if (drawSprite(painter, group, (inner) => drawGroup(inner, group))) return;
  const { items, transform, opacity = 1, effects = [], blend } = group;
  if (opacity <= 0) return;
  context.save();
  if (painter.isUncut) {
    trace(context, rectPath(painter.visible));
    context.clip();
    painter = { ...painter, isUncut: false };
  }
  const inside = transform ? placed(painter, transform) : painter;
  if (drawLasting(inside, group, (inner) => drawItems(inner, group))) return context.restore();
  const isApart = (blend && !isOnePicture(painter, items)) || blendsInside(items) || (opacity < 1 && !fadesAsOne(items) && !isOnePicture(painter, items));
  if (isApart && !effects.length && painter.moving && !painter.isKept) {
    context.globalAlpha *= opacity;
    if (blend) context.globalCompositeOperation = operationOf(blend);
    drawApart(inside, contentBounds(group), (inner) => { drawItems(inner, group); });
  } else if (effects.length || isApart) {
    const layer = layerOf(inside, { of: group, as: onlyBehind ? 'behind' : '', shown: items, area: effectsBounds(group), isCostly: effects.length > 0 }, (inner) => {
      if (effects.length) drawWithEffects(inner, group, effects, onlyBehind);
      else drawItems(inner, group);
    });
    context.globalAlpha *= opacity;
    if (blend) context.globalCompositeOperation = operationOf(blend);
    if (layer) composite(context, layer);
  } else {
    context.globalAlpha *= opacity;
    if (blend) context.globalCompositeOperation = operationOf(blend);
    drawItems(inside, group, contents);
  }
  context.restore();
}

const operationOf = (blend: Blend): GlobalCompositeOperation => (blend === 'add' ? 'lighter' : blend);

function drawItems(painter: Painter, group: GroupItem, contents: Contents = paint): void {
  const { visible } = painter, { items, clip, clipRule } = group;
  if (!clip) return contents(painter, items);
  const area = contentBounds(group), isUncut = cutThemselves(painter, items, clip, area);
  if (isUncut) return contents({ ...painter, visible: intersection(visible, area), isUncut }, items);
  drawCut({ ...painter, visible: intersection(visible, area), isUncut }, clip, clipRule, intersection(visible, area), (inner) => { contents(inner, items); });
}

function drawWithEffects(painter: Painter, group: GroupItem, effects: readonly Effect[], onlyBehind: boolean): void {
  const { context, visible } = painter, content = contentBounds(group);
  // What is out of sight may still cast its shadow, or blur, into view.
  const seen = intersection(content, effects.reduce((all, effect) => union(all, effectSource(effect, visible)), visible));
  const layer = isNowhere(seen) ? undefined : createLayer(painter, seen, 1);
  if (!layer) return;
  drawItems({ ...painter, context: layer.context, visible: seen }, group);
  const finished = applyEffects(painter, layer, content, effects);
  if (!onlyBehind) composite(context, finished);
}
