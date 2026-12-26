// Drawing with looks: what a part of a chart says of itself, over what is automatic.
import type { Fill, ShapeLook } from '../../drawing/model.ts';
import { outerEffects } from '../../drawing/paint/effects.ts';
import { fillItem, fillPaint } from '../../drawing/paint/fill.ts';
import { lineStroke } from '../../drawing/paint/line.ts';
import { resolveLook, type ResolvedLook } from '../../drawing/paint/look.ts';
import { lineItems } from '../../drawing/paint/outline.ts';
import type { CharacterProps } from '../../text/properties.ts';
import type { GroupItem, Item, PathData, PathItem, Rect } from '../../paint/scene.ts';
import type { Chart } from '../model.ts';
import type { Automatic } from './automatic.ts';
import type { ChartElement } from './elements.ts';
import type { Environment } from './environment.ts';
import type { Rules } from './rules.ts';
import { sameText } from './texts.ts';

// What the parts of a chart share while it is being painted.
export interface Kit {
  readonly chart: Chart;
  readonly environment: Environment;
  readonly auto: Automatic;
  readonly rules: Rules;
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
  const { found, plain } = resolved(look, kit), items: Item[] = [];
  if (plain) {
    const { fill: paint, stroke } = plain, painted = fill && paint;
    return painted || stroke ? [{ type: 'path', path, ...(painted && { fill: painted }), ...(stroke && { stroke }), ...(source && { source }) }] : [];
  }
  const filled = fill && found.fill && fillItem(path, found.fill.value, box, found.fill.environment);
  if (filled) items.push(filled);
  if (found.line) items.push(...lineItems([path], found.line.value, found.line.environment, box));
  const effects = found.effects && outerEffects(found.effects.value, box, found.effects.environment);
  return effects?.length ? [together(items, source, { effects })] : tagged(items, source);
}

// Thousands of points may share a look, and what is made of it.
export function ofLook<T>(make: (look: ShapeLook) => T): (look: ShapeLook) => T {
  const made = new WeakMap<ShapeLook, { readonly value: T }>();
  return (look) => {
    let known = made.get(look);
    if (!known) made.set(look, known = { value: make(look) });
    return known.value;
  };
}

interface Known {
  readonly found: ResolvedLook;
  readonly plain?: Pick<PathItem, 'fill' | 'stroke'>; // where all of it is one color and one stroke, whatever the box: most points are
}
const known = new WeakMap<Kit, (look: ShapeLook) => Known>();

function resolved(look: ShapeLook, kit: Kit): Known {
  let resolve = known.get(kit);
  if (!resolve) known.set(kit, resolve = ofLook((one) => { const found = resolveLook(one, kit.environment), plain = plainly(found); return { found, ...(plain && { plain }) }; }));
  return resolve(look);
}

const NOWHERE: Rect = { x: 0, y: 0, width: 1, height: 1 };

function plainly({ fill, line, effects }: ResolvedLook): Known['plain'] {
  const isPlain = (one: Fill | undefined): boolean => !one || one.type === 'solid' || one.type === 'none';
  const { fill: ink, head, tail, compound, align } = line?.value ?? {};
  if (effects || !isPlain(fill?.value) || !isPlain(ink) || [head, tail].some((end) => end && end.type !== 'none') || (compound && compound !== 'single') || align === 'inside') return undefined;
  const paint = fill && fillPaint(fill.value, NOWHERE, fill.environment), stroke = line && lineStroke(line.value, line.environment);
  return { ...(paint && { fill: paint }), ...(stroke && { stroke }) };
}

// Says what items were drawn for.
export function tagged(items: readonly Item[], source: ChartElement | undefined): Item[] {
  if (!source || !items.length) return [...items];
  return items.length === 1 ? [sameText({ ...items[0]!, source }, items[0]!)] : [together(items, source)];
}

export const together = (items: readonly Item[], source?: ChartElement, more: Partial<GroupItem> = {}): Item => ({ type: 'group', items, ...(source && { source }), ...more });

export const clipped = (items: readonly Item[], { x, y, width, height }: Rect): Item[] =>
  (items.length ? [{ type: 'group', items, clip: [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']] }] : []);

export const segment = (x1: number, y1: number, x2: number, y2: number): PathData => [['M', x1, y1], ['L', x2, y2]];
