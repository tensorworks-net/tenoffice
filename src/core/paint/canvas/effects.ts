// Shadows, glows and the like, made from the layer a group was drawn on. What they have in common is a blurred
// silhouette in one color, and that is what canvas makes of any picture as its shadow, in every browser: the picture
// itself is drawn far out of sight, and its shadow is moved back.
import type { Rgba } from '../../color.ts';
import { effectBounds, effectSource, GLOW, intersection, SOFT_EDGE, transformRect, union } from '../bounds.ts';
import { type Effect, invertMatrix, type Matrix, multiply, type Rect } from '../scene.ts';
import { contextOf, type Layer, newLayer, scaled } from './layer.ts';
import { type Context, matrixOf, type Painter, scaleOf } from './painter.ts';
import { expandMask } from './silhouette.ts';
import { cssColor, styleOf } from './style.ts';

type EffectOf<T extends Effect['type']> = Extract<Effect, { type: T }>;

const AWAY = 1 << 14;
const BLACK: Rgba = [0, 0, 0, 1];

// Draws the effects that lie behind the group on the painter's canvas, and gives the layer as the others leave it, to
// go on top. `content` is what the group covers.
export function applyEffects(painter: Painter, layer: Layer, content: Rect, effects: readonly Effect[]): Layer {
  const { context, visible } = painter;
  const matrix = matrixOf(context);
  const scale = scaleOf(matrix);
  // Where an effect paints, as far as it is seen itself or `others` that are seen are made from it.
  const onto = (effect: Effect, ...others: readonly Effect[]): Rect => transformRect(matrix, intersection(
    effectBounds(effect, content), others.reduce((all, other) => union(all, effectSource(other, visible)), visible)));

  for (const effect of effects) {
    if (effect.type === 'innerShadow') addInnerShadow(painter, layer, effect, matrix);
    else if (effect.type === 'softEdge') softenEdge(painter, layer, effect, scale);
  }
  for (const effect of effects) {
    if (effect.type === 'blur') layer = blurred(painter, layer, effect.radius * scale, onto(effect, ...effects.filter((other) => other !== effect)));
  }
  for (const effect of effects) {
    if (effect.type === 'shadow') drawShadow(painter, layer, effect, matrix);
    else if (effect.type === 'reflection') drawReflection(painter, layer, content, effect, matrix);
    else if (effect.type === 'glow') drawGlow(painter, layer, effect, matrix, onto(effect, effect));
  }
  return layer;
}

// ---- the parts ----

// Where no graphics card does it, to blur a whole slide takes a third of a second. What becomes so soft looks the same if it is
// made small and drawn large: at which scale, for a layer to be blurred by so many of its target's pixels.
const SOFT = 8, LARGE = 1 << 17;           // pixels
function scaleFor({ canvas, scale }: Layer, blur: number): number {
  const less = SOFT / blur;
  return less <= 0.5 && canvas.width * canvas.height >= LARGE * scale ** 2 ? less : 1;
}

function smaller({ createCanvas }: Painter, layer: Layer, most: number): Layer {
  const { canvas, x, y, scale } = layer, width = canvas.width / scale, height = canvas.height / scale;
  const small = most < scale ? newLayer(createCanvas, { x, y, width, height }, undefined, most) : undefined;
  if (!small) return layer;
  small.context.imageSmoothingQuality = 'high';
  small.context.drawImage(canvas, x, y, width, height);
  return small;
}

// The layer as a matrix, in pixels of the target, makes it lie there.
function lying({ createCanvas }: Painter, { canvas, x, y, scale }: Layer, place: Matrix): Layer | undefined {
  const width = canvas.width / scale, height = canvas.height / scale, result = newLayer(createCanvas, transformRect(place, { x, y, width, height }));
  result?.context.transform(...place);
  result?.context.drawImage(canvas, x, y, width, height);
  return result;
}

// The layer's silhouette in a color, moved by so much. All measures are pixels of the target.
function drawSilhouette(painter: Painter, layer: Layer, color: Rgba, blur: number, dx = 0, dy = 0): void {
  const { context, createCanvas } = painter, { canvas, scale } = layer, most = scaleFor(layer, blur), margin = 2 * blur, x = layer.x - margin, y = layer.y - margin;
  const soft = most < 1 ? newLayer(createCanvas, { x, y, width: canvas.width / scale + 2 * margin, height: canvas.height / scale + 2 * margin }, undefined, most) : undefined;
  if (!soft) return castSilhouette(context, layer, color, blur, dx, dy);
  // In its own pixels: whether a transform moves shadows too, canvases do not agree on.
  const near = smaller(painter, layer, most), by = soft.scale;
  soft.context.setTransform(1, 0, 0, 1, 0, 0);
  castSilhouette(soft.context, { ...near, x: (near.x - soft.x) * by, y: (near.y - soft.y) * by, scale: near.scale / by }, color, blur * by);
  context.drawImage(soft.canvas, soft.x + dx, soft.y + dy, soft.canvas.width / soft.scale, soft.canvas.height / soft.scale);
}

function castSilhouette(context: Context, { canvas, x, y, scale }: Layer, color: Rgba, blur: number, dx = 0, dy = 0): void {
  // Shadows are placed and blurred in the canvas's own pixels, whatever the transform.
  const target = scaleOf(matrixOf(context)) || 1;
  context.save();
  context.translate(dx - AWAY, dy);
  context.shadowColor = cssColor(color);
  context.shadowBlur = blur * target;
  context.shadowOffsetX = AWAY * target;
  context.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  context.restore();
}

// The opposite of the layer: opaque where it is transparent. It reaches further out by `margin`. A half transparent place is
// half outside, and a shadow lies over it as much (as in PowerPoint); taken away 8 `times`, it counts as inside.
function complement({ createCanvas }: Painter, { canvas, x, y, scale }: Layer, margin: number, times = 1): Layer | undefined {
  const width = canvas.width / scale, height = canvas.height / scale;
  const result = newLayer(createCanvas, { x: x - margin, y: y - margin, width: width + 2 * margin, height: height + 2 * margin }, undefined, scale);
  if (!result) return undefined;
  const { context } = result;
  context.fillRect(x - margin - 1, y - margin - 1, width + 2 * margin + 2, height + 2 * margin + 2);
  context.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < times; i++) context.drawImage(canvas, x, y, width, height);
  return result;
}

// The layer drawn thicker by `by` pixels all around.
function drawSpread(context: Context, { canvas, x, y, scale }: Layer, by: number): void {
  const steps = by < 0.5 ? 1 : 16;
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    context.drawImage(canvas, x + Math.cos(angle) * by, y + Math.sin(angle) * by, canvas.width / scale, canvas.height / scale);
  }
}

// ---- behind the group ----

function drawShadow(painter: Painter, layer: Layer, { dx, dy, blur, color, transform }: EffectOf<'shadow'>, matrix: Matrix): void {
  // The transform and the offset are in the group's units; the layer is in pixels. The canvas that Node has loses a shadow that is
  // made narrower while it is cast from far away, if nothing else is drawn there, as for a PDF. So what casts it is made narrower before.
  const { context } = painter, [a, b, c, d] = matrix, caster = transform ? lying(painter, layer, multiply(multiply(matrix, transform), invertMatrix(matrix))) : layer;
  if (!caster) return;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  drawSilhouette(painter, caster, color, blur * scaleOf(matrix), a * dx + c * dy, b * dx + d * dy);
  context.restore();
}

function expanded(target: Layer, source: Layer, by: number, threshold: number, invert = false): boolean {
  const { canvas, x, y, scale } = source, { context } = target;
  context.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  let image: ImageData;
  try {
    image = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
  } catch (error) {
    // A browser can paint a cross-origin picture without letting us read it.
    if (!(error instanceof Error) || error.name !== 'SecurityError') throw error;
    context.clearRect(x, y, canvas.width / scale, canvas.height / scale);
    return false;
  }
  expandMask(image, by * target.scale, threshold * 255, invert);
  context.putImageData(image, 0, 0);
  return true;
}

function drawGlow(painter: Painter, layer: Layer, effect: EffectOf<'glow'>, matrix: Matrix, area: Rect): void {
  const { radius, color, threshold } = effect, scale = scaleOf(matrix);
  if (!(scale > 0 && color[3] > 0)) return;
  const { context, createCanvas } = painter, blur = radius * scale * GLOW.blur, most = scaleFor(layer, blur);
  const by = (effect.spread ?? radius * GLOW.by) * scale;
  // A circular spread and blur in the plane of a turned shape can be
  // very narrow on the page. Work at equal scale along the two axes.
  const [a, b, c, d] = matrix;
  const ratio = (a * a + b * b + c * c + d * d) / (scale * scale);
  if (threshold !== undefined && ratio > 2.001 && ratio < 100) {
    const place: Matrix = [a / scale, b / scale, c / scale, d / scale, 0, 0], back = invertMatrix(place);
    const bounds = transformRect(back, area), mask = newLayer(createCanvas, bounds, undefined, most);
    if (mask) {
      mask.context.transform(...back);
      if (expanded(mask, layer, by, threshold)) {
        const result = newLayer(createCanvas, bounds, undefined, most);
        if (!result) return;
        castSilhouette(result.context, mask, color, blur);
        context.save();
        context.setTransform(...place);
        context.drawImage(result.canvas, result.x, result.y, result.canvas.width / result.scale, result.canvas.height / result.scale);
        context.restore();
        return;
      }
    }
  }
  const spread = newLayer(createCanvas, area, undefined, most);
  if (!spread) return;
  if (threshold === undefined || !expanded(spread, layer, by, threshold)) drawSpread(spread.context, smaller(painter, layer, most), by);
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  drawSilhouette(painter, spread, color, blur);
  context.restore();
}

function drawReflection(painter: Painter, layer: Layer, content: Rect, effect: EffectOf<'reflection'>, matrix: Matrix): void {
  const { context, createCanvas } = painter;
  const { canvas, x, y, scale } = layer;
  const faded = newLayer(createCanvas, { x, y, width: canvas.width / scale, height: canvas.height / scale });
  if (!faded) return;
  faded.context.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  faded.context.globalCompositeOperation = 'destination-in';
  faded.context.transform(...matrix);
  const stops = [{ at: 0, color: [0, 0, 0, effect.startOpacity] }, { at: 1, color: [0, 0, 0, effect.endOpacity] }] as const;
  faded.context.fillStyle = styleOf({ ...painter, context: faded.context }, { type: 'linear', from: [0, effect.from], to: [0, effect.to], stops }) ?? 'transparent';
  faded.context.fillRect(content.x - 1, content.y - 1, content.width + 2, content.height + 2);

  context.save();
  context.setTransform(...multiply(multiply(matrix, effect.transform), invertMatrix(matrix)));
  drawBlurred(painter, context, faded, effect.blur * scaleOf(matrix));
  context.restore();
}

// ---- on the group itself ----

function addInnerShadow(painter: Painter, layer: Layer, { dx, dy, blur, color }: EffectOf<'innerShadow'>, matrix: Matrix): void {
  const [a, b, c, d] = matrix;
  const x = a * dx + c * dy, y = b * dx + d * dy, radius = blur * scaleOf(matrix);
  const outside = complement(painter, layer, Math.abs(x) + Math.abs(y) + 2 * radius);
  if (!outside) return;
  const { context } = layer;
  onLayer(layer, () => {
    context.globalCompositeOperation = 'source-atop';
    drawSilhouette({ ...painter, context }, outside, color, radius, x, y);
  });
}

function softenEdge(painter: Painter, layer: Layer, effect: EffectOf<'softEdge'>, zoom: number): void {
  const radius = effect.radius * zoom, by = (effect.spread ?? effect.radius * SOFT_EDGE.by) * zoom;
  const { canvas, context, x, y, scale } = layer;
  // Of what is no wider than its edges nothing is left.
  if (radius * scale >= Math.min(canvas.width, canvas.height)) return onLayer(layer, () => context.clearRect(x, y, canvas.width / scale, canvas.height / scale));
  const most = effect.threshold === undefined ? 1 : scaleFor(layer, radius * SOFT_EDGE.blur * 0.5);
  const spread = newLayer(painter.createCanvas, { x: x - radius, y: y - radius, width: canvas.width / scale + 2 * radius, height: canvas.height / scale + 2 * radius }, undefined, most);
  if (!spread) return;
  if (effect.threshold === undefined || !expanded(spread, layer, by, effect.threshold, true)) {
    const outside = complement(painter, layer, 2 * radius, 8);
    if (!outside) return;
    drawSpread(spread.context, outside, by);
  }
  onLayer(layer, () => {
    layer.context.globalCompositeOperation = 'destination-out';
    if (effect.threshold !== undefined && most < 1) drawSilhouette({ ...painter, context: layer.context }, spread, BLACK, radius * SOFT_EDGE.blur);
    else castSilhouette(layer.context, spread, BLACK, radius * SOFT_EDGE.blur); // exactly, or a trace of what goes is left
  });
}

// Draws on the layer in the pixels of the canvas that the layer is for.
function onLayer({ context, x, y, scale }: Layer, draw: () => void): void {
  context.save();
  context.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  draw();
  context.restore();
}

function blurred(painter: Painter, layer: Layer, radius: number, area: Rect): Layer {
  const result = newLayer(painter.createCanvas, area);
  if (!result) return layer;
  drawBlurred(painter, result.context, layer, radius);
  return result;
}

// Blurs in full color, which shadows cannot. Without filters (Safari) the picture is made small and large again.
function drawBlurred({ createCanvas }: Painter, context: Context, { canvas, x, y, scale }: Layer, radius: number): void {
  const width = canvas.width / scale, height = canvas.height / scale;
  let source = canvas;
  context.save();
  if (radius >= 1 && 'filter' in context) context.filter = `blur(${(radius / 2) * (scaleOf(matrixOf(context)) || 1)}px)`;
  else if (radius >= 1) {
    source = createCanvas(scaled(width, 1 / radius), scaled(height, 1 / radius));
    contextOf(source).drawImage(canvas, 0, 0, source.width, source.height);
    context.imageSmoothingQuality = 'high';
  }
  context.drawImage(source, x, y, width, height);
  context.restore();
}
