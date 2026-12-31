// Layer paint is local to a shape. A group's members and pictures keep
// their own appearances. Resolve palettes and layer formulas once per page.
import { resolveColor, type Rgba } from '../../core/color.ts';
import { solid, type Scene } from '../../core/paint/scene.ts';
import type { VisioDocument } from '../model.ts';
import { layerColor, layerTransparency } from '../resolve/layers.ts';
import { layersOf } from '../resolve/pages.ts';
import type { PageSheets, SheetView } from '../resolve/sheets.ts';

export interface LayerPaint { readonly key: string | number; readonly ink: Rgba; readonly paper: Rgba }
export type LayerPaints = ReadonlyMap<string, LayerPaint | null> | undefined;
const known = new WeakMap<object, { readonly colors: VisioDocument['colors']; readonly paints: LayerPaints }>();

export function layerPaints({ sheet, common: { drawing: { colors } } }: PageSheets): LayerPaints {
  if (!sheet.sheet.sections['Layer']) return undefined;
  const before = known.get(sheet.identity);
  if (before && before.colors === colors) return before.paints;
  const byId = new Map<string, LayerPaint | null>();
  let hasColor = false;
  for (const id of sheet.rows('Layer')) {
    const choice = layerColor(sheet, id);
    if (!choice) { byId.set(id, null); continue; }
    const [r, g, b] = resolveColor({ rgb: choice.color.slice(1) }), opacity = 1 - layerTransparency(sheet, id);
    const paper = r === 255 && g === 255 && b === 255 ? 0 : 255;
    byId.set(id, { key: choice.key, ink: [r, g, b, opacity], paper: [paper, paper, paper, opacity] });
    hasColor = true;
  }
  const paints = hasColor ? byId : undefined;
  known.set(sheet.identity, { colors, paints });
  return paints;
}

// Visio 16 uses the first layer's transparency when all existing layers
// agree on the color. A hidden layer counts and a missing layer does not.
export function layerPaint(view: SheetView, paints: LayerPaints): LayerPaint | undefined {
  if (!paints) return undefined;
  let first: LayerPaint | undefined;
  for (const id of layersOf(view)) {
    const next = paints.get(id);
    if (next === undefined) continue;
    if (!next || first && first.key !== next.key) return undefined;
    first ??= next;
  }
  return first;
}

// Recolor the laid-out text and its decorations without changing the
// character runs used by the editor and by the file writers.
export function layerText(scene: Scene, { ink }: LayerPaint): Scene {
  const paint = solid(ink);
  const draw = (items: Scene): Scene => items.map((item) => {
    if (item.type === 'group') return { ...item, items: draw(item.items) };
    if (item.type === 'image') return item;
    return { ...item, ...(item.fill && { fill: paint }), ...(item.stroke && { stroke: { ...item.stroke, paint } }) };
  });
  return draw(scene);
}
