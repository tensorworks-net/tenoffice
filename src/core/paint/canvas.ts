// Draws scenes on a canvas: in a page, in a worker, or in Node with a package that has one. The context's transform
// says where the scene goes and how large, so `context.scale(zoom * devicePixelRatio, …)` comes first. Nothing outside
// the canvas is drawn, so a caller that scrolls can paint the whole page each time.
import { contentBounds, effectSource, intersection, intersects, isNowhere, itemBounds, transformRect, union } from './bounds.ts';
import { type GroupItem, type ImageItem, invertMatrix, type Item, type PathItem, type Rect, type Scene } from './scene.ts';
import { applyEffects } from './canvas/effects.ts';
import { filteredImage } from './canvas/filters.ts';
import { composite, createLayer } from './canvas/layer.ts';
import { type Context, matrixOf, type Painter, type PaintOptions, scaleOf, setStroke, trace } from './canvas/painter.ts';
import { fillWith, styleOf, withMask } from './canvas/style.ts';
import { drawText } from './canvas/text.ts';

export type { Context, PaintOptions } from './canvas/painter.ts';

export function paintScene(context: Context, scene: Scene, options: PaintOptions = {}): void {
  const { width, height } = context.canvas;
  const visible = transformRect(invertMatrix(matrixOf(context)), { x: 0, y: 0, width, height });
  paint({
    ...options,
    context,
    visible: options.visible ? intersection(options.visible, visible) : visible,
    createCanvas: options.createCanvas ?? ((width, height) => new OffscreenCanvas(width, height)),
  }, scene);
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
  const { path, fill, stroke, rule } = item;
  trace(context, path);
  if (fill) fillWith(painter, fill, rule);
  if (!stroke) return;
  setStroke(context, stroke);
  const style = styleOf(painter, stroke.paint);
  if (style) {
    context.strokeStyle = style;
    context.stroke();
  } else {
    withMask(painter, itemBounds(item), stroke.paint, ({ context }) => {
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
    drawGroup(painter, { type: 'group', items: image.scene, transform: [width / image.width, 0, 0, height / image.height, x, y] });
  }
  context.restore();
}

// ---- groups ----

function drawGroup(painter: Painter, group: GroupItem): void {
  const { context } = painter;
  const { items, transform, clip, clipRule, opacity = 1, effects = [] } = group;
  if (opacity <= 0) return;
  context.save();
  let { visible } = painter;
  if (transform) {
    context.transform(...transform);
    visible = transformRect(invertMatrix(transform), visible);
  }
  if (effects.length || (opacity < 1 && !fadesAsOne(items))) {
    const content = contentBounds(group);
    // What is out of sight may still cast its shadow, or blur, into view.
    const seen = intersection(content, effects.reduce((all, effect) => union(all, effectSource(effect, visible)), visible));
    const layer = isNowhere(seen) ? undefined : createLayer(painter, seen, effects.length ? 1 : 0);
    if (layer) {
      if (clip) { trace(layer.context, clip); layer.context.clip(clipRule); }
      paint({ ...painter, context: layer.context, visible: seen }, items);
      context.globalAlpha *= opacity;
      if (effects.length) applyEffects(painter, layer, content, effects);
      else composite(context, layer);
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

// Whether making each item transparent looks the same as doing so to all of them together: if there is but one.
function fadesAsOne(items: Scene): boolean {
  const [item] = items;
  if (items.length !== 1 || !item) return items.length === 0;
  if (item.type === 'group') return !item.effects?.length && fadesAsOne(item.items);
  return item.type === 'image' || !item.stroke || !item.fill;
}
