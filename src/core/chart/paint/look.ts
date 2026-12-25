// Drawing with looks: what a part of a chart says of itself, over what is automatic.
import type { ShapeLook } from '../../drawing/model.ts';
import { outerEffects } from '../../drawing/paint/effects.ts';
import { fillItem } from '../../drawing/paint/fill.ts';
import { resolveLook, type ResolvedLook } from '../../drawing/paint/look.ts';
import { lineItems } from '../../drawing/paint/outline.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { GroupItem, Item, PathData, Rect } from '../../paint/scene.ts';
import type { Chart } from '../model.ts';
import type { Automatic } from './automatic.ts';
import type { ChartElement } from './elements.ts';
import type { Environment } from './environment.ts';

// What the parts of a chart share while it is being painted.
export interface Kit {
  readonly chart: Chart;
  readonly environment: Environment;
  readonly auto: Automatic;
  readonly font: CharacterProps;           // of all text in the chart that does not say otherwise
  readonly width: number;
  readonly height: number;
}

// A line that is given only a color keeps the automatic width, and the other way round.
export function combine(auto: ShapeLook, own: ShapeLook | undefined): ShapeLook {
  if (!own) return auto;
  const line = auto.line || own.line ? { ...auto.line, ...own.line } : undefined;
  const fill = own.fill ?? auto.fill, effects = own.effects ?? auto.effects, scene3d = own.scene3d ?? auto.scene3d;
  return { ...(auto.style && { style: auto.style }), ...(fill && { fill }), ...(line && { line }), ...(effects && { effects }), ...(scene3d && { scene3d }) };
}

export interface DrawOptions {
  readonly source?: ChartElement;
  readonly box?: Rect;                     // what gradients span; absent: all of the chart
  readonly fill?: boolean;                 // false: only the line
}

export function draw(kit: Kit, path: PathData, look: ShapeLook, { source, box = { x: 0, y: 0, width: kit.width, height: kit.height }, fill = true }: DrawOptions = {}): Item[] {
  if (!path.length) return [];
  const found = resolved(look, kit), items: Item[] = [];
  const filled = fill && found.fill && fillItem(path, found.fill.value, box, found.fill.environment);
  if (filled) items.push(filled);
  if (found.line) items.push(...lineItems([path], found.line.value, found.line.environment, box));
  const effects = found.effects && outerEffects(found.effects.value, box, found.effects.environment);
  return effects?.length ? [together(items, source, { effects })] : tagged(items, source);
}

const known = new WeakMap<Kit, WeakMap<ShapeLook, ResolvedLook>>(); // thousands of points may share a look

function resolved(look: ShapeLook, kit: Kit): ResolvedLook {
  let looks = known.get(kit);
  if (!looks) known.set(kit, looks = new WeakMap());
  let found = looks.get(look);
  if (!found) looks.set(look, found = resolveLook(look, kit.environment));
  return found;
}

// Says what items were drawn for.
export function tagged(items: readonly Item[], source: ChartElement | undefined): Item[] {
  if (!source || !items.length) return [...items];
  return items.length === 1 ? [{ ...items[0]!, source }] : [together(items, source)];
}

export const together = (items: readonly Item[], source?: ChartElement, more: Partial<GroupItem> = {}): Item => ({ type: 'group', items, ...(source && { source }), ...more });

export const clipped = (items: readonly Item[], { x, y, width, height }: Rect): Item[] =>
  (items.length ? [{ type: 'group', items, clip: [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']] }] : []);

export const segment = (x1: number, y1: number, x2: number, y2: number): PathData => [['M', x1, y1], ['L', x2, y2]];
