// Draws scenes on a canvas: in a page, in a worker, or in Node with a package that has one. The context's transform
// says where the scene goes and how large, so `context.scale(zoom * devicePixelRatio, …)` comes first. Nothing outside
// the canvas is drawn, so a caller that scrolls can paint the whole page each time.
import { contentBounds, effectsBounds, effectSource, intersection, intersects, isNowhere, itemBounds, pathBounds, transformRect } from './bounds.ts';
import { type GroupItem, type ImageItem, invertMatrix, type Item, type PathItem, type Rect, type Scene } from './scene.ts';
import { blendsInside, fadesAsOne } from './fading.ts';
import { crisp } from './canvas/crisp.ts';
import { applyEffects } from './canvas/effects.ts';
import { filteredImage } from './canvas/filters.ts';
import { composite, createLayer, layerOf } from './canvas/layer.ts';
import { type Context, matrixOf, type Painter, type PaintOptions, scaleOf, setStroke, trace } from './canvas/painter.ts';
import { fillWith, styleOf, withMask } from './canvas/style.ts';
import { drawText } from './canvas/text.ts';

export type { Context, PaintOptions } from './canvas/painter.ts';

export function paintScene(context: Context, scene: Scene, options: PaintOptions = {}): void {
  paint(painterOf(context, options), scene);
}

// Only the shadows, glows and reflections of a group, for a backend that can draw the group itself but not those.
export function paintBehind(context: Context, group: GroupItem, options: PaintOptions = {}): void {
  drawGroup(painterOf(context, options), group, true);
}

function painterOf(context: Context, options: PaintOptions): Painter {
  const { width, height } = context.canvas;
  const visible = transformRect(invertMatrix(matrixOf(context)), { x: 0, y: 0, width, height });
  return {
    ...options,
    context,
    visible: options.visible ? intersection(options.visible, visible) : visible,
    createCanvas: options.createCanvas ?? ((width, height) => new OffscreenCanvas(width, height)),
  };
}

export function paint(painter: Painter, scene: Scene): void {
  for (const item of scene) if (intersects(itemBounds(item), painter.visible)) paintItem(painter, item);
}

function paintItem(painter: Painter, item: Item): void {
  switch (item.type) {
    case 'text': return drawText(painter, item);
    case 'path': return drawPath(painter, item);
    case 'image': return drawImage(painter, item);
    case 'group': return drawGroup(painter, item);
  }
}

// ---- paths ----

function drawPath(painter: Painter, item: PathItem): void {
  const { context } = painter;
  const { path, fill, stroke, rule } = painter.crisp ? crisp(item, matrixOf(context)) : item;
  trace(context, path);
  if (fill) fillWith(painter, fill, pathBounds(path), rule);
  if (!stroke) return;
  setStroke(context, stroke);
  const style = styleOf(painter, stroke.paint);
  if (style) {
    context.strokeStyle = style;
    context.stroke();
  } else {
    withMask(painter, item, stroke.paint, ({ context }) => {
      trace(context, path);
      setStroke(context, stroke);
      context.stroke();
    });
  }
}

// ---- pictures ----

const WHOLE: Rect = { x: 0, y: 0, width: 1, height: 1 };

function drawImage(painter: Painter, item: ImageItem): void {
  const { context } = painter;
  const image = painter.images?.get(item.image);
  const { bounds, crop = WHOLE, opacity = 1 } = item;
  const shown = intersection(crop, WHOLE);
  if (!image || !(shown.width > 0 && shown.height > 0)) return;

  // Where the whole picture would be, and where the part of it that is shown is.
  const width = bounds.width / crop.width, height = bounds.height / crop.height;
  const x = bounds.x - crop.x * width, y = bounds.y - crop.y * height;
  const at: Rect = { x: x + shown.x * width, y: y + shown.y * height, width: shown.width * width, height: shown.height * height };

  context.save();
  context.globalAlpha *= opacity;
  context.imageSmoothingEnabled = item.smooth !== false;
  context.imageSmoothingQuality = 'high';
  const source = image.scene && !item.filters?.length ? undefined : filteredImage(painter, image, item, scaleOf(matrixOf(context)));
  if (source) {
    const { width, height } = source;
    context.drawImage(source, shown.x * width, shown.y * height, shown.width * width, shown.height * height, at.x, at.y, at.width, at.height);
  } else if (image.scene) {
    context.beginPath();
    context.rect(at.x, at.y, at.width, at.height);
    context.clip();
    const { globalAlpha } = context;       // which is for the drawing as a whole, not for each of its parts
    context.globalAlpha = 1;
    drawGroup(painter, { type: 'group', items: image.scene, transform: [width / image.width, 0, 0, height / image.height, x, y], opacity: globalAlpha });
  }
  context.restore();
}

// ---- groups ----

function drawGroup(painter: Painter, group: GroupItem, onlyBehind = false): void {
  const { context } = painter;
  const { items, transform, clip, clipRule, opacity = 1, effects = [], blend } = group;
  if (opacity <= 0) return;
  context.save();
  let { visible } = painter;
  if (transform) {
    context.transform(...transform);
    visible = transformRect(invertMatrix(transform), visible);
  }
  if (effects.length || blend || blendsInside(items) || (opacity < 1 && !fadesAsOne(items))) {
    const content = contentBounds(group);
    // What is out of sight may still cast its shadow, or blur, into view.
    const seen = intersection(content, effects.reduce((all, effect) => union(all, effectSource(effect, visible)), visible));
    const layer = isNowhere(seen) ? undefined : createLayer(painter, seen, effects.length ? 1 : 0);
    if (layer) {
      if (clip) { trace(layer.context, clip); layer.context.clip(clipRule); }
      paint({ ...painter, context: layer.context, visible: seen }, items);
      context.globalAlpha *= opacity;
      if (blend) context.globalCompositeOperation = blend;
      const finished = applyEffects(painter, layer, content, effects);
      if (!onlyBehind) composite(context, finished);
    }
  } else {
    if (clip) {
      trace(context, clip);
      context.clip(clipRule);
      visible = intersection(visible, contentBounds(group));
    }
    context.globalAlpha *= opacity;
    paint({ ...painter, visible }, items);
  }
  context.restore();
}
