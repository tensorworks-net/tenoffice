// Effects on groups, and changes to the colors of pictures, as SVG filters.
import type { Rgba } from '../../color.ts';
import { effectBounds, effectSource, GLOW, inflate, SOFT_EDGE, transformRect, union } from '../bounds.ts';
import { LUMA, luminance } from '../filters.ts';
import { type Effect, type GradientPaint, IDENTITY, type ImageFilter, type Matrix, multiply, type Rect, translation } from '../scene.ts';
import { area, type Attributes, color, element, type Element, numbers } from './element.ts';

const filter = (region: Rect | undefined, children: readonly Element[]): Element =>
  element('filter', { ...region && { filterUnits: 'userSpaceOnUse', ...area(region) }, 'color-interpolation-filters': 'sRGB' }, children);

// ---- pictures ----

export function pictureFilter(filters: readonly ImageFilter[]): Element | undefined {
  const elements = filters.flatMap(pictureElements);
  return elements.length ? filter(undefined, elements) : undefined;
}

const TO_GRAY = `${LUMA.join(' ')} 0 0`;
const GRAY = element('feColorMatrix', { values: `${TO_GRAY} ${TO_GRAY} ${TO_GRAY} 0 0 0 1 0` });
const channels = (attributes: (channel: number) => Attributes): Element =>
  element('feComponentTransfer', {}, ['feFuncR', 'feFuncG', 'feFuncB'].map((name, channel) => element(name, attributes(channel))));

function pictureElements(change: ImageFilter): Element[] {
  switch (change.type) {
    case 'grayscale': return [GRAY];
    case 'threshold': return [GRAY, channels(() => ({ type: 'linear', slope: 255, intercept: 0.5 - 255 * change.at }))];
    case 'duotone': return [GRAY, channels((i) => ({ type: 'table', tableValues: numbers(change.dark[i]! / 255, change.light[i]! / 255) }))];
    case 'luminance': {
      const { slope, offset } = luminance(change.brightness, change.contrast);
      const { gamma = 1 } = change, steps = [channels(() => ({ type: 'linear', slope, intercept: offset }))];
      if (gamma > 0 && gamma !== 1) steps.push(channels(() => ({ type: 'gamma', amplitude: 1, exponent: 1 / gamma, offset: 0 })));
      return steps;
    }
    case 'convolve': {
      // When a canvas is available the picture is filtered at its stored
      // resolution first. Standalone SVG can only work at display resolution.
      const { kernel } = change, n = kernel.length;
      if (n < 2) return [];
      const divisor = kernel.reduce((a, b) => a + b, 0) || 1;
      return [
        element('feConvolveMatrix', { divisor, order: numbers(n, 1), kernelMatrix: [...kernel].reverse().join(' ') }),
        element('feConvolveMatrix', { divisor, order: numbers(1, n), kernelMatrix: kernel.join(' '), targetY: n - 1 - Math.floor(n / 2) }),
      ];
    }
    case 'median': case 'recolor': return []; // these need pixels
  }
}

// ---- effects ----

export interface EffectFilters {
  readonly filter?: Element;               // for the group itself
  readonly copies: readonly Copy[];        // more drawings of the group, behind it: what goes through a filter is pixels when it is printed
}
interface Copy {
  readonly transform?: Matrix;
  readonly look?: Element;                 // the filter on the copy itself
  readonly fade?: { readonly bounds: Rect; readonly paint: Exclude<GradientPaint, { type: 'box' }> }; // what of it can be seen
  readonly blur?: Element;                 // the filter on it once it is in place
}

const INSIDE: readonly Effect['type'][] = ['innerShadow', 'softEdge']; // these come in from around the group

// `content` is what the group covers.
export function effectFilters(effects: readonly Effect[], content: Rect): EffectFilters {
  const copies = effects.flatMap((effect) => copyFor(effect, content));
  const inner: Element[] = [];
  let result = 'SourceGraphic';            // what the effects so far have made of the group
  const next = (...elements: Element[]) => {
    result = `content${inner.length + 1}`;
    const last = elements.pop()!;
    inner.push(...elements, element(last.name, { ...last.attributes, result }, last.children));
  };
  for (const effect of effects) {
    if (effect.type === 'innerShadow') {
      next(...silhouette(inverted(result), effect.color, effect, effect.blur / 2), element('feComposite', { operator: 'atop', in2: result }));
    } else if (effect.type === 'softEdge') {
      const by = effect.spread ?? effect.radius * SOFT_EDGE.by;
      const outside = effect.threshold === undefined ? [...inverted(result, 8), ...spread(undefined, by)] : expanded(result, by, effect.threshold, true);
      next(...blurred(outside, (effect.radius * SOFT_EDGE.blur) / 2),
        element('feComposite', { operator: 'out', in: result, in2: 'mask' }));
    }
  }
  for (const effect of effects) if (effect.type === 'blur') next(element('feGaussianBlur', { in: result, stdDeviation: effect.radius / 2 }));
  const region = effects.reduce((all, effect) => union(all, INSIDE.includes(effect.type) ? effectSource(effect, content) : effectBounds(effect, content)), content);
  return { copies, filter: inner.length ? filter(region, inner) : undefined };
}

// Grows a shape on all sides alike, for which feMorphology would grow it into a square: a blur has faded to 0.159 one
// standard deviation away from an edge, and there the new edge is drawn.
const spread = (name: string | undefined, by: number): Element[] => [
  element('feGaussianBlur', { in: name, stdDeviation: by }),
  element('feComponentTransfer', {}, [element('feFuncA', { type: 'linear', slope: 10, intercept: 0.5 - 10 * 0.159 })]),
];

// Binary silhouettes can include fine strokes and isolated dots. These
// disappear if blurred before growing, so expand the mask directly.
function expanded(name: string, by: number, threshold: number, invert = false): Element[] {
  const slope = invert ? -255 : 255;
  return [
    element('feComponentTransfer', { in: name }, [element('feFuncA', { type: 'linear', slope, intercept: (invert ? 1 : 0) - slope * threshold })]),
    element('feMorphology', { operator: 'dilate', radius: by }),
  ];
}

// Each ends in what the next element takes up. A half transparent place is half outside, and a shadow lies over it as much
// (as in PowerPoint); with `times` 8 it counts as inside.
const inverted = (name: string, times = 1): Element[] => [element('feComponentTransfer', { in: name }, [element('feFuncA', { type: 'linear', slope: -times, intercept: 1 })])];
const blurred = (shape: readonly Element[], deviation: number): Element[] => [...shape, element('feGaussianBlur', { stdDeviation: deviation, result: 'mask' })];
const silhouette = (shape: readonly Element[], tint: Rgba, offset: { dx: number; dy: number } | undefined, deviation: number): Element[] => [
  ...blurred(offset ? [...shape, element('feOffset', { dx: offset.dx, dy: offset.dy })] : shape, deviation),
  element('feFlood', color('flood-color', tint, 'flood-opacity')),
  element('feComposite', { operator: 'in', in2: 'mask' }),
];

function copyFor(effect: Effect, content: Rect): Copy[] {
  const region = union(content, effectBounds(effect, content)); // beyond it a filter does not see anything either
  if (effect.type === 'glow') {
    const by = effect.spread ?? effect.radius * GLOW.by;
    const mask = effect.threshold === undefined ? spread(undefined, by) : expanded('SourceAlpha', by, effect.threshold);
    return [{ look: filter(region, silhouette(mask, effect.color, undefined, (effect.radius * GLOW.blur) / 2)) }];
  }
  if (effect.type === 'shadow' && !effect.transform) {
    return [{ look: filter(region, silhouette([element('feOffset', { dx: effect.dx, dy: effect.dy })], effect.color, undefined, effect.blur / 2)) }];
  }
  if (effect.type === 'shadow' && effect.transform) {
    const transform = multiply(translation(effect.dx, effect.dy), effect.transform);
    const look = filter(inflate(content, 1), [element('feFlood', color('flood-color', effect.color, 'flood-opacity')), element('feComposite', { operator: 'in', in2: 'SourceAlpha' })]);
    return [{ transform, look, blur: blurIn(effectBounds(effect, content), effect.blur) }];
  }
  if (effect.type === 'reflection') {
    const { transform, from, to, startOpacity, endOpacity } = effect;
    // The mask is on the copy in its place, so it is turned over with it.
    const height = (y: number): readonly [number, number] => [transform[2] * y + transform[4], transform[3] * y + transform[5]];
    const white = (alpha: number): Rgba => [255, 255, 255, alpha];
    const paint = { type: 'linear', from: height(from), to: height(to), stops: [{ at: 0, color: white(startOpacity) }, { at: 1, color: white(endOpacity) }] } as const;
    return [{ transform, fade: { bounds: transformRect(transform, content), paint }, blur: blurIn(effectBounds(effect, content), effect.blur) }];
  }
  return [];
}

const blurIn = (region: Rect, radius: number): Element | undefined => (radius > 0 ? filter(region, [element('feGaussianBlur', { stdDeviation: radius / 2 })]) : undefined);
