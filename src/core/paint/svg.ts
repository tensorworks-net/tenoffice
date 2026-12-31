// Draws scenes as SVG: for thumbnails, printing, copying a shape out, and for tests, which is why the result is laid
// out to be read and is the same each time.
import { toBase64 } from '../base64.ts';
import { equal } from '../equal.ts';
import { cssFamilies, type FontNames } from '../fonts/css.ts';
import { safeLink, safeSource } from '../links.ts';
import { contentBounds } from './bounds.ts';
import { blendsInside } from './fading.ts';
import { simplified } from './gradient.ts';
import type { Images } from './images.ts';
import { type Effect, type GradientPaint, type GroupItem, IDENTITY, type ImageItem, type Item, lineOf, multiply, type Page, type Paint, type PathData, type Rect, rectPath, type Scene, type Stroke, type TextItem, translation } from './scene.ts';
import { area, type Attributes, color, type Element, element, lines, matrix, number, numbers } from './svg/element.ts';
import { effectFilters, pictureFilter } from './svg/filters.ts';

export interface SvgOptions {
  readonly images?: Images;
  readonly href?: (image: string) => string | undefined; // what to write for a picture. Default, and if it gives nothing: its data, if it is in `images`
  readonly fonts?: FontNames;
  readonly idPrefix?: string;                  // when several are put in one HTML page
  readonly style?: string;                     // CSS to go into it, such as the fonts it needs
  readonly size?: { readonly width: number; readonly height: number }; // in CSS pixels. Default: as large as the page
}

export function toSvg({ width, height, scene }: Page, options: SvgOptions = {}): string {
  const writer = new Writer(options), { style, size } = options, content = writer.scene(scene), defs = [...style ? [element('style', {}, style)] : [], ...Array.from(writer.defs.values(), ({ element }) => element)];
  return lines(element('svg', {
    xmlns: 'http://www.w3.org/2000/svg', width: size ? size.width : `${number(width)}pt`, height: size ? size.height : `${number(height)}pt`, viewBox: numbers(0, 0, width, height),
  }, [...defs.length ? [element('defs', {}, defs)] : [], ...content]));
}

const LETTERS = { M: 'M', L: 'L', C: 'C', Q: 'Q', Z: 'Z' } as const;
const pathText = (path: PathData): string => path.map(([letter, ...values]) => LETTERS[letter] + numbers(...values)).join('');

// Shapes that have an element of their own are easier to read as that.
function shape(path: PathData): Element {
  const [a, b, c, d, end] = path;
  if (path.length === 2 && a?.[0] === 'M' && b?.[0] === 'L') return element('line', { x1: a[1], y1: a[2], x2: b[1], y2: b[2] });
  if (path.length === 5 && a?.[0] === 'M' && b?.[0] === 'L' && c?.[0] === 'L' && d?.[0] === 'L' && end?.[0] === 'Z'
    && a[2] === b[2] && b[1] === c[1] && c[2] === d[2] && d[1] === a[1] && b[1] >= a[1] && c[2] >= b[2]) {
    return element('rect', { x: a[1], y: a[2], width: b[1] - a[1], height: c[2] - a[2] });
  }
  return element('path', { d: pathText(path) });
}

// Small capitals by their CSS name, for that way fonts without any get them made from the large ones.
function featureStyle(features: readonly string[]): string {
  const settings = features.filter((name) => name !== 'smcp').map((name) => (name.startsWith('-') ? `'${name.slice(1)}' 0` : `'${name}'`));
  return [...features.includes('smcp') ? ['font-variant-caps: small-caps'] : [], ...settings.length ? [`font-feature-settings: ${settings.join(', ')}`] : []].join('; ');
}

class Writer {
  // By their content, so that what is used twice is there once.
  readonly defs = new Map<string, { readonly id: string; readonly element: Element }>();
  private readonly counts = new Map<string, number>();
  private readonly gradients = new WeakMap<GradientPaint['stops'], Map<string, string>>();
  private readonly options: SvgOptions;

  constructor(options: SvgOptions) {
    this.options = options;
  }

  private id(kind: string): string {
    const count = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, count);
    return `${this.options.idPrefix ?? ''}${kind}${count}`;
  }

  // The reference to a definition, made if it is not there yet.
  private define(kind: string, { name, attributes, children }: Element): string {
    const key = JSON.stringify([name, attributes, children]);
    let known = this.defs.get(key);
    if (!known) {
      const id = this.id(kind);
      this.defs.set(key, known = { id, element: element(name, { id, ...attributes }, children) });
    }
    return `url(#${known.id})`;
  }

  scene(scene: Scene): Element[] {
    return scene.flatMap((item) => this.item(item));
  }

  private item(item: Item): Element[] {
    switch (item.type) {
      case 'text': return item.fill || item.stroke || item.text.trim() ? [this.text(item)] : []; // blanks tell only a PDF anything
      case 'image': return [this.image(item)];
      case 'group': return this.group(item);
      case 'path': {
        const { name, attributes } = shape(item.path);
        return [element(name, {
          ...attributes, ...item.fill ? this.paint('fill', item.fill) : { fill: 'none' }, 'fill-rule': item.rule === 'evenodd' ? 'evenodd' : undefined, ...this.stroke(item.stroke),
        })];
      }
    }
  }

  // ---- paint ----

  private paint(name: 'fill' | 'stroke', paint: Paint): Attributes {
    const simple = simplified(paint);
    switch (simple.type) {
      case 'solid': return color(name, simple.color);
      case 'pattern': return { [name]: this.define('pattern', element('pattern', {
        width: simple.width, height: simple.height, patternUnits: 'userSpaceOnUse', patternTransform: simple.transform && matrix(simple.transform),
      }, this.scene(simple.tile))) };
      case 'box': return { [name]: this.box(simple) };
      case 'linear':
      case 'radial': return { [name]: this.gradient(simple) };
    }
  }

  private gradient(paint: Exclude<GradientPaint, { type: 'box' }>): string {
    // A drawing often reuses one gradient on many copies of a symbol.
    // Reuse its definition before building and serializing every stop.
    let group = this.gradients.get(paint.stops);
    if (!group) this.gradients.set(paint.stops, group = new Map());
    const key = paint.type === 'linear' ? numbers(...paint.from, ...paint.to)
      : `radial ${numbers(...paint.center, paint.radius, ...paint.focus ?? [])} ${paint.transform ? matrix(paint.transform) : ''}`;
    const known = group.get(key);
    if (known) return known;
    const stops = paint.stops.map(({ at, color: value }) => element('stop', { offset: at, ...color('stop-color', value, 'stop-opacity') }));
    const units = { gradientUnits: 'userSpaceOnUse' };
    const ref = this.define('gradient', paint.type === 'linear'
      ? element('linearGradient', { ...units, x1: paint.from[0], y1: paint.from[1], x2: paint.to[0], y2: paint.to[1] }, stops)
      : element('radialGradient', { ...units, cx: paint.center[0], cy: paint.center[1], r: paint.radius, fx: paint.focus?.[0], fy: paint.focus?.[1], gradientTransform: paint.transform && matrix(paint.transform) }, stops));
    group.set(key, ref);
    return ref;
  }

  // The focus and the four sides around it, each a linear gradient. Within a pattern coordinates start at its corner.
  private box({ bounds: { x, y, width, height }, focus, stops }: GradientPaint & { type: 'box' }): string {
    const l = focus.x - x, t = focus.y - y, r = l + focus.width, b = t + focus.height;
    const side = (from: [number, number], to: [number, number], ...corners: [number, number][]): Element =>
      element('path', { d: `M${corners.map((corner) => numbers(...corner)).join('L')}Z`, fill: this.gradient({ type: 'linear', from, to, stops }) });
    return this.define('pattern', element('pattern', { width, height, patternUnits: 'userSpaceOnUse', patternTransform: matrix(translation(x, y)), 'shape-rendering': 'crispEdges' }, [
      ...r > l && b > t ? [element('rect', { x: l, y: t, width: r - l, height: b - t, ...color('fill', stops[0]!.color) })] : [],
      ...l > 0 ? [side([l, 0], [0, 0], [0, 0], [l, t], [l, b], [0, height])] : [],
      ...r < width ? [side([r, 0], [width, 0], [width, 0], [r, t], [r, b], [width, height])] : [],
      ...t > 0 ? [side([0, t], [0, 0], [0, 0], [l, t], [r, t], [width, 0])] : [],
      ...b < height ? [side([0, b], [0, height], [0, height], [l, b], [r, b], [width, height])] : [],
    ]));
  }

  private stroke(stroke: Stroke | undefined): Attributes {
    if (!stroke) return {};
    const { width, cap, join, miterLimit, dash, dashOffset } = lineOf(stroke);
    return {
      ...this.paint('stroke', stroke.paint),
      'stroke-width': width || 1,
      'vector-effect': width ? undefined : 'non-scaling-stroke',
      'stroke-linecap': cap === 'butt' ? undefined : cap,
      'stroke-linejoin': join === 'miter' ? undefined : join,
      'stroke-miterlimit': join === 'miter' ? miterLimit : undefined,
      'stroke-dasharray': dash.length ? numbers(...dash) : undefined,
      'stroke-dashoffset': dashOffset || undefined,
    };
  }

  // ---- text ----

  // `written` is not told of the features, for CSS can turn off ligatures without signs between the letters.
  private text({ x, y, text, font, fill, stroke, width, rtl, spacing, wordSpacing, scale = 1, features, language }: TextItem): Element {
    return element('text', {
      x, y,
      'xml:lang': language,
      'font-family': cssFamilies(text, font, this.options.fonts),
      'font-size': font.size,
      'font-weight': font.bold ? 'bold' : undefined,
      'font-style': font.italic ? 'italic' : undefined,
      style: features?.length ? featureStyle(features) : undefined,
      'letter-spacing': spacing ? spacing / scale : undefined,
      'word-spacing': wordSpacing ? wordSpacing / scale : undefined,
      direction: rtl ? 'rtl' : undefined,
      'text-anchor': rtl ? 'end' : undefined,            // which is the left, for text that starts at the right
      textLength: width > 0 ? width : undefined,
      lengthAdjust: width > 0 ? 'spacingAndGlyphs' : undefined,
      'xml:space': /^\s|\s\s|\s$/.test(text) ? 'preserve' : undefined,
      ...fill ? this.paint('fill', fill) : { fill: 'none' },
      ...this.stroke(stroke),
    }, this.options.fonts?.written?.(text, font) ?? text);
  }

  // ---- pictures ----

  private image({ image: id, bounds, crop, opacity, filters, smooth }: ImageItem): Element {
    const image = this.options.images?.get(id);
    const change = filters && pictureFilter(filters);
    const looks: Attributes = {
      opacity: opacity === 1 ? undefined : opacity,
      filter: change && this.define('filter', change),
      'image-rendering': smooth === false ? 'pixelated' : undefined,
    };
    // Where the whole picture is, so that the part to be seen is in the bounds.
    const whole: Rect = crop ? {
      x: bounds.x - (crop.x / crop.width) * bounds.width, y: bounds.y - (crop.y / crop.height) * bounds.height,
      width: bounds.width / crop.width, height: bounds.height / crop.height,
    } : bounds;
    const clip = (crop || image?.scene) && { 'clip-path': this.clip(rectPath(bounds)) };
    let content: Element;
    if (image?.scene) {
      const place = multiply(translation(whole.x, whole.y), [whole.width / image.width, 0, 0, whole.height / image.height, 0, 0]);
      content = element('g', { transform: matrix(place), ...looks }, this.scene(image.scene));
    } else {
      const href = this.href(id);          // an id is no address, and a browser would ask the server for it
      content = element('image', { ...area(whole), preserveAspectRatio: 'none', ...href === undefined ? { 'data-missing': id } : { href: safeSource(href) }, ...looks });
    }
    return clip ? element('g', clip, [content]) : content;
  }

  private href(id: string): string | undefined {
    const { href, images } = this.options, own = href?.(id);
    if (href && (own !== undefined || !images?.has(id))) return own;
    const media = images?.get(id)?.media;
    return media && `data:${media.type};base64,${toBase64(media.data)}`;
  }

  // ---- groups ----

  private clip(path: PathData, rule?: string): string {
    const { name, attributes } = shape(path);
    return this.define('clip', element('clipPath', {}, [element(name, { ...attributes, 'clip-rule': rule === 'evenodd' ? rule : undefined })]));
  }

  private group(group: GroupItem): Element[] {
    const { items, transform, clip, clipRule, opacity = 1, effects = [], blend, link, tag } = group;
    let content = this.scene(items);
    const own: Attributes = {
      transform: transform && !equal(transform, IDENTITY) ? matrix(transform) : undefined,
      opacity: opacity < 1 ? opacity : undefined,
      style: blend ? `mix-blend-mode:${blend === 'add' ? 'plus-lighter' : blend}` : blendsInside(items) ? 'isolation:isolate' : undefined,
      role: tag?.alt ? 'img' : undefined,
      'aria-label': tag?.alt,
    };
    // A clip comes before the effects, and within one element SVG has it the other way round.
    const cut = clip && { 'clip-path': this.clip(clip, clipRule) };
    if (effects.length) content = this.withEffects(cut ? [element('g', cut, content)] : content, contentBounds(group), effects);
    const target = link && safeLink(link.url ?? `#${link.anchor}`);
    if (link && target !== undefined) {
      content = [element('a', { href: target }, [element('rect', { ...area(link.bounds), fill: 'none', 'pointer-events': 'all' }), ...content])];
    }
    const attributes = { ...own, ...effects.length ? {} : cut };
    return Object.values(attributes).some((value) => value !== undefined) ? [element('g', attributes, content)] : content;
  }

  private withEffects(content: Element[], bounds: Rect, effects: readonly Effect[]): Element[] {
    const { filter, copies } = effectFilters(effects, bounds);
    if (filter) content = [element('g', { filter: this.define('filter', filter) }, content)];
    if (!copies.length) return content;
    // Shadows, glows and reflections are drawn from more uses of it.
    const id = this.id('group');
    return [...copies.map(({ transform, look, blur, fade }) => {
      let copy = element('use', { href: `#${id}`, transform: transform && matrix(transform), filter: look && this.define('filter', look) });
      if (fade) copy = element('g', { mask: this.define('mask', element('mask', { ...area(fade.bounds), maskUnits: 'userSpaceOnUse' }, [element('rect', { ...area(fade.bounds), fill: this.gradient(fade.paint) })])) }, [copy]);
      return blur ? element('g', { filter: this.define('filter', blur) }, [copy]) : copy;
    }), element('g', { id }, content)];
  }
}
