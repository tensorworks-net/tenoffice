// What shapes, pages and characters are filled with: draw:fill and its company among the graphic properties (§20.115),
// and the gradients, hatches and pictures that they name (§16.40) ↔ `Fill`.
import { parseRgb, toHex, type Color, type Rgba } from '../color.ts';
import type { Fill, GradientFill, ImageFill, Insets } from '../drawing/model.ts';
import { entryOf, setEntries } from '../entries.ts';
import { naturalSize, sniff } from '../image/sniff.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import type { OdfInput } from './context.ts';
import type { OdfOutput } from './output.ts';
import { patternIn, patternOf, writePattern } from './patterns.ts';
import { angle, color, complexColor, defined, length, number, opacityOf, percent, round, toLength, toPercent, withOpacity, writeComplexColor, type Attributes } from './values.ts';

type Out = Record<string, string | undefined>;
type Stops = GradientFill['stops'];

// The colors of shapes in LibreOffice where the file does not say them. It always does so itself: the files are older ones.
export function usualColors({ styles, file }: Pick<OdfInput, 'styles' | 'file'>): { readonly fill: Color; readonly line: Color } {
  if (!styles.default('graphic')) return { fill: { rgb: '729FCF' }, line: { rgb: '3465A4' } };
  return /^(Apache_)?OpenOffice\/4/.test(file.generator) ? { fill: { rgb: 'CFE7F5' }, line: { rgb: '808080' } } : { fill: { rgb: '99CCFF' }, line: { rgb: '000000' } };
}

export interface Size { readonly width: number; readonly height: number }

// `usual` is what a shape has whose styles say nothing: solid. `size` is that of what is filled: where a picture goes that
// does not fill it depends on it.
export function readFill(attributes: Attributes, element: XmlElement | undefined, input: OdfInput, usual?: 'solid', size?: Size): Fill | undefined {
  const type = attributes['draw:fill'] ?? usual, opacity = percent(attributes['draw:opacity']);
  if (attributes['loext:fill-use-slide-background'] === 'true') return undefined;
  const fade = input.styles.named('draw:opacity', attributes['draw:opacity-name'] || undefined);
  const plain = (): Color => complexColor(element, 'loext:fill-complex-color') ?? color(attributes['draw:fill-color']) ?? usualColors(input).fill;
  if (type === 'none') return { type: 'none' };
  if (type === 'solid') {
    if (!fade) return { type: 'solid', color: withOpacity(plain(), opacity) };
    return shaped(fade, readOpacityStops(fade).map(({ at, opacity: share }) => ({ at, color: withOpacity(plain(), share) })));
  }
  if (type === 'gradient') {
    const gradient = input.styles.named('draw:gradient', attributes['draw:fill-gradient-name']);
    if (!gradient) return { type: 'solid', color: withOpacity(plain(), opacity) };
    const stops = readStops(gradient);
    if (!fade) return shaped(gradient, stops.map((stop) => ({ ...stop, color: withOpacity(stop.color, opacity) })));
    return faded(shaped(gradient, stops), shaped(fade, readOpacityStops(fade).map((stop) => ({ at: stop.at, color: withOpacity({ rgb: '000000' }, stop.opacity) }))));
  }
  if (type === 'hatch') {
    const hatch = input.styles.named('draw:hatch', attributes['draw:fill-hatch-name']);
    const behind = attributes['draw:fill-hatch-solid'] === 'true' ? withOpacity(plain(), opacity) : { rgb: 'FFFFFF', changes: [['alpha', 0]] } as const;
    return { type: 'pattern', preset: patternOf(hatch?.attributes ?? {}), foreground: withOpacity(color(hatch?.attributes['draw:color']) ?? { rgb: '000000' }, opacity), background: behind };
  }
  const image = type === 'bitmap' ? input.styles.named('draw:fill-image', attributes['draw:fill-image-name']) : undefined;
  if (image) return readBitmap(image, attributes, opacity, input, size);
  return undefined;
}

// What is behind a page or a header: a fill as shapes have it or, in files of older programs, a color and a picture.
export function readGround({ attributes, children }: Pick<XmlElement, 'attributes' | 'children'>, input: OdfInput, size?: Size): Fill | undefined {
  const element = { name: '', attributes, children };
  if (attributes['draw:fill'] !== undefined) return some(readFill(attributes, element, input, undefined, size));
  const image = child(element, GROUND_IMAGE), [down = '', across = ''] = (image?.attributes['style:position'] ?? '').split(' '), side = [down, across].filter((word) => word && word !== 'center').join('-');
  const picture = image && readBitmap(image, { 'style:repeat': image.attributes['style:repeat'] ?? 'repeat', 'draw:fill-image-ref-point': side || (down ? 'center' : 'top-left') }, percent(image.attributes['draw:opacity']), input, size);
  if (picture) return picture;
  const plain = color(attributes['fo:background-color']);
  return plain && !('auto' in plain) ? { type: 'solid', color: plain } : undefined;
}
const GROUND_IMAGE = 'style:background-image', some = (fill: Fill | undefined): Fill | undefined => (fill?.type === 'none' ? undefined : fill);

// Older programs get what they know of it.
export function writeGround(fill: Fill | undefined, out: Out, output: OdfOutput, children: XmlElement[], size?: Size): void {
  if (fill?.type === 'solid') out['fo:background-color'] = `#${output.rgb(fill.color).toLowerCase()}`;
  if (fill && fill.type !== 'none' && !(fill.type === 'solid' && 'rgb' in fill.color && !fill.color.changes)) writeFill(fill, out, output, children, size);
  const link = fill?.type === 'image' ? output.media.link(fill.media, fill.url) : undefined;
  if (link) children.unshift(xml(GROUND_IMAGE, { ...link.attributes, 'style:repeat': out['style:repeat'] }, link.children));
}
// All that these two look after
export const isGround = (name: string): boolean => /^draw:|^fo:background-color$|^style:(background-image|repeat)$|^loext:fill-/.test(name);

// ---- gradients ----

const intensity = (base: Color, share: number | undefined): Color => {
  if (share === undefined || share >= 1) return base;
  const [r, g, b] = 'rgb' in base ? parseRgb(base.rgb) : [0, 0, 0];
  return { rgb: toHex([r * share, g * share, b * share, 1]) };
};

function readStops(gradient: XmlElement): Stops {
  const { attributes } = gradient;
  const own = [...elements(gradient, 'loext:gradient-stop')].flatMap((stop) => {
    const at = number(stop.attributes['svg:offset']), found = complexColor(stop, 'loext:color-complex-color') ?? color(stop.attributes['loext:color-value']);
    return at === undefined || !found ? [] : [{ at, color: found }];
  });
  if (own.length > 1) return own;
  return [
    { at: 0, color: intensity(color(attributes['draw:start-color']) ?? { rgb: '000000' }, percent(attributes['draw:start-intensity'])) },
    { at: 1, color: intensity(color(attributes['draw:end-color']) ?? { rgb: 'FFFFFF' }, percent(attributes['draw:end-intensity'])) },
  ];
}

interface OpacityStop { readonly at: number; readonly opacity: number }
function readOpacityStops(fade: XmlElement): readonly OpacityStop[] {
  const own = [...elements(fade, 'loext:opacity-stop')].flatMap(({ attributes }) => {
    const at = number(attributes['svg:offset']), opacity = number(attributes['svg:stop-opacity']);
    return at === undefined || opacity === undefined ? [] : [{ at, opacity }];
  });
  return own.length > 1 ? own : [{ at: 0, opacity: percent(fade.attributes['draw:start']) ?? 1 }, { at: 1, opacity: percent(fade.attributes['draw:end']) ?? 1 }];
}

// The colors of one gradient with the opacity of another. Where the two go different ways, that of the colors holds.
function faded(fill: GradientFill, fade: GradientFill): GradientFill {
  const isTurned = !fill.path && !fade.path && Math.cos((((fill.angle ?? 0) - (fade.angle ?? 0)) * Math.PI) / 180) < -0.7;
  const clear = isTurned ? fade.stops.toReversed().map((stop) => ({ ...stop, at: round(1 - stop.at, 4) })) : fade.stops, opacity = (at: number): number => mixed(clear, at, (a, b, share) => opacityOf(a) + (opacityOf(b) - opacityOf(a)) * share);
  // Where the opacity changes otherwise than in a line, it needs stops of its own.
  const colors = Map.groupBy(fill.stops, ({ at }) => at), fades = Map.groupBy(clear, ({ at }) => at);
  for (const at of fades.keys()) {
    if (colors.has(at)) continue;
    if (fades.size === clear.length) {
      const next = fill.stops.findIndex((stop) => stop.at >= at), [from, to] = [fill.stops[next - 1], fill.stops[next]];
      if (from && to && Math.abs(opacity(from.at) + ((at - from.at) / (to.at - from.at)) * (opacity(to.at) - opacity(from.at)) - opacity(at)) <= 0.01) continue;
    }
    colors.set(at, [{ at, color: mixed(fill.stops, at, mixColors) }]);
  }
  // Two stops at the same offset give the values on either side of a sharp edge.
  // Pair them in order, repeating the other component if only one of them changes.
  const stops = [...colors].sort(([a], [b]) => a - b).flatMap(([at, group]) => {
    const alpha = fades.get(at);
    return Array.from({ length: Math.max(group.length, alpha?.length ?? 0) }, (_, i) => {
      const color = (group[i] ?? group.at(-1)!).color, value = alpha ? opacityOf((alpha[i] ?? alpha.at(-1)!).color) : opacity(at);
      return { at, color: withOpacity(color, round(value, 4)) };
    });
  });
  return { ...fill, stops };
}
const plainRgb = (color: Color): Rgba => parseRgb('rgb' in color ? color.rgb : '808080');
function mixed<T>(stops: Stops, at: number, mix: (from: Color, to: Color, share: number) => T): T {
  const next = stops.findIndex((stop) => stop.at >= at), to = stops[next] ?? stops.at(-1)!, from = stops[next - 1] ?? to;
  return mix(from.color, to.color, to.at > from.at ? (at - from.at) / (to.at - from.at) : 1);
}
const mixColors = (from: Color, to: Color, share: number): Color => {
  if (share >= 1 || JSON.stringify(from) === JSON.stringify(to)) return to;
  const [a, b] = [plainRgb(from), plainRgb(to)], part = (i: 0 | 1 | 2): number => a[i] + (b[i] - a[i]) * share;
  return { rgb: toHex([part(0), part(1), part(2), 1]) };
};

// The stops laid out as the style of the gradient says: from its start to its end, or from the middle out.
function shaped({ attributes }: XmlElement, given: Stops): GradientFill {
  const style = attributes['draw:style'], border = percent(attributes['draw:border']) ?? 0;
  const at = (value: number): number => round(value, 4), turn = (90 + (angle(attributes['draw:angle'], true) ?? 0)) % 360;
  if (style === 'axial') {
    const half = given.toReversed().map((stop) => ({ ...stop, at: at(((1 - stop.at) * (1 - border) + border) / 2) }));
    return { type: 'gradient', stops: [...half, ...half.toReversed().filter((stop) => stop.at < 0.5).map((stop) => ({ ...stop, at: at(1 - stop.at) }))], angle: turn, rotateWithShape: false };
  }
  if (style === 'linear' || style === undefined) {
    return { type: 'gradient', stops: given.map((stop) => ({ ...stop, at: at(border + stop.at * (1 - border)) })), angle: turn, rotateWithShape: false };
  }
  const x = percent(attributes['draw:cx']) ?? 0.5, y = percent(attributes['draw:cy']) ?? 0.5;
  return {
    type: 'gradient', stops: given.toReversed().map((stop) => ({ ...stop, at: at((1 - stop.at) * (1 - border)) })),
    path: style === 'radial' || style === 'ellipsoid' ? 'circle' : 'rect', focus: { left: x, top: y, right: at(1 - x), bottom: at(1 - y) }, rotateWithShape: false,
  };
}

const isMirrored = (stops: Stops): boolean => stops.length > 2 && stops.length % 2 === 1 && stops.every((stop, i) => {
  const other = stops[stops.length - 1 - i]!;
  return Math.abs(stop.at + other.at - 1) < 1e-3 && JSON.stringify(stop.color) === JSON.stringify(other.color);
});

// PowerPoint takes the number for tenths of a degree, whatever stands behind it. Ten times as many grads as degrees are nine turns
// of the angle, which for all multiples of 45 degrees is the angle itself: these are right for everybody.
const writeAngle = (degrees: number): string => (degrees % 45 ? `${round(degrees, 3)}deg` : `${degrees * 10}grad`);

function writeGradient(fill: GradientFill, out: Out, output: OdfOutput): void {
  const sorted = fill.stops.length ? fill.stops.toSorted((a, b) => a.at - b.at) : [{ at: 0, color: { rgb: 'FFFFFF' } }];
  const axial = !fill.path && isMirrored(sorted), half = axial ? sorted.slice(0, (sorted.length + 1) / 2) : sorted;
  // From the start color to the end color, as draw:gradient counts
  const scale = axial ? 2 : 1, ordered = fill.path || axial ? half.map((stop) => ({ ...stop, at: 1 - stop.at * scale })).toReversed() : half;
  const { left = 0.5, top = 0.5, right = 1 - left, bottom = 1 - top } = fill.focus ?? {}, cx = left + (1 - left - right) / 2, cy = top + (1 - top - bottom) / 2;
  const style = fill.path === 'circle' ? 'radial' : fill.path ? 'rectangular' : axial ? 'axial' : 'linear';
  const common = {
    'draw:style': style, ...(fill.path && { 'draw:cx': toPercent(cx), 'draw:cy': toPercent(cy) }),
    'draw:angle': fill.path ? undefined : writeAngle((450 - (fill.angle ?? 0)) % 360), 'draw:border': '0%',
  };
  const first = ordered[0]!, last = ordered.at(-1)!, simple = ordered.length < 3 && first.at === 0 && (ordered.length === 1 || last.at === 1);
  const hex = (value: Color): string => `#${output.rgb(value).toLowerCase()}`;
  out['draw:fill'] = 'gradient';
  out['draw:fill-gradient-name'] = output.define('Gradient', (name, shown) => xml('draw:gradient', {
    'draw:name': name, 'draw:display-name': shown, ...common,
    'draw:start-color': hex(first.color), 'draw:end-color': hex(last.color), 'draw:start-intensity': '100%', 'draw:end-intensity': '100%',
  }, !simple && whole(ordered).map((stop) => xml('loext:gradient-stop', { 'svg:offset': round(stop.at, 4), 'loext:color-type': 'rgb', 'loext:color-value': hex(stop.color) }))));
  const alphas = ordered.map(({ color }) => opacityOf(color));
  if (alphas.every((alpha) => alpha === alphas[0])) {
    if (alphas[0]! < 1) out['draw:opacity'] = toPercent(alphas[0]!);
    return;
  }
  out['draw:opacity-name'] = output.define('Transparency', (name, shown) => xml('draw:opacity', {
    'draw:name': name, 'draw:display-name': shown, ...common, 'draw:start': toPercent(alphas[0]!), 'draw:end': toPercent(alphas.at(-1)!),
  }, !simple && whole(ordered).map((stop) => xml('loext:opacity-stop', { 'svg:offset': round(stop.at, 4), 'svg:stop-opacity': round(opacityOf(stop.color), 4) }))));
}
// Stops from one end to the other.
const whole = (stops: Stops): Stops => [
  ...(stops[0]!.at > 0 ? [{ ...stops[0]!, at: 0 }] : []), ...stops, ...(stops.at(-1)!.at < 1 ? [{ ...stops.at(-1)!, at: 1 }] : []),
];

// ---- pictures ----

type Align = 'tl' | 't' | 'tr' | 'l' | 'ctr' | 'r' | 'bl' | 'b' | 'br';
const ALIGN: Readonly<Record<string, Align>> = { 'top-left': 'tl', top: 't', 'top-right': 'tr', left: 'l', center: 'ctr', right: 'r', 'bottom-left': 'bl', bottom: 'b', 'bottom-right': 'br' };
// How much of the room that is left is before it
const SHARES: Readonly<Record<Align, { readonly x: number; readonly y: number }>> = {
  tl: { x: 0, y: 0 }, t: { x: 0.5, y: 0 }, tr: { x: 1, y: 0 }, l: { x: 0, y: 0.5 }, ctr: { x: 0.5, y: 0.5 }, r: { x: 1, y: 0.5 }, bl: { x: 0, y: 1 }, b: { x: 0.5, y: 1 }, br: { x: 1, y: 1 },
};

function readBitmap(image: XmlElement, attributes: Attributes, opacity: number | undefined, input: OdfInput, size: Size | undefined): Fill | undefined {
  const data = attributes['style:repeat'] !== 'stretch' ? input.media.data(input.file, image.attributes['xlink:href'], image) : undefined, pattern = data && patternIn(data);
  if (pattern) return { ...pattern, foreground: withOpacity(pattern.foreground, opacity), background: withOpacity(pattern.background, opacity) };
  const media = input.media.add(input.file, image.attributes['xlink:href'], image);
  if (!media) return undefined;
  const more = { ...(opacity !== undefined && opacity < 1 && { opacity }) };
  if (attributes['style:repeat'] === 'stretch') return { type: 'image', media, ...more };
  // An own size of 0 is the picture's.
  const natural = pictureSize(entryOf(input.media.media, media)!.data);
  const scale = (name: 'width' | 'height'): number | undefined => {
    const said = attributes[`draw:fill-image-${name}`], room = percent(said); // of that which is filled
    const wanted = room !== undefined ? room * (size?.[name] ?? 0) : length(said) ?? length(image.attributes[`svg:${name}`]);
    const share = wanted && natural?.[name] ? wanted / natural[name] : 1;
    return Math.abs(share - 1) < 5e-4 ? undefined : share;
  };
  const align = entryOf(ALIGN, attributes['draw:fill-image-ref-point'] ?? 'center') ?? 'ctr', scaleX = scale('width'), scaleY = scale('height');
  const shown = natural && { width: natural.width * (scaleX ?? 1), height: natural.height * (scaleY ?? 1) }, once = attributes['style:repeat'] === 'no-repeat';
  // How far the picture goes beyond its place, by its own size
  const offset = (axis: 'x' | 'y'): number => (once ? 0 : (percent(attributes[`draw:fill-image-ref-point-${axis}`]) ?? 0) % 1);
  if (shown && size?.width && size.height) {
    const { x: across, y: down } = SHARES[align], [left, right] = edges(size.width, shown.width, across, offset('x')), [top, bottom] = edges(size.height, shown.height, down, offset('y'));
    if (once) return { type: 'image', media, stretch: { left, top, right, bottom }, ...more };
    // A tile that is all there is to see: a picture cut to size, see `placeOf`.
    if ([left, top, right, bottom].every((edge) => edge < 1e-4)) {
      const cut = (edge: number, of: 'width' | 'height'): number => round(Math.max(0, -edge) * size[of] / shown[of], 5);
      return { type: 'image', media, crop: { left: cut(left, 'width'), top: cut(top, 'height'), right: cut(right, 'width'), bottom: cut(bottom, 'height') }, ...more };
    }
  }
  const moved = (axis: 'x' | 'y', of: 'width' | 'height'): number | undefined => (shown && round(offset(axis) * shown[of], 3)) || undefined;
  const tile = defined<NonNullable<ImageFill['tile']>>({ x: moved('x', 'width'), y: moved('y', 'height'), align, scaleX: scaleX && round(scaleX, 3), scaleY: scaleY && round(scaleY, 3) });
  return { type: 'image', media, tile, ...more };
}

// Where a picture of this length begins and ends in what it is in, as the parts of that which it leaves free: less than
// nothing where it goes beyond. Tiles that begin in it are taken for the one before.
function edges(room: number, length: number, align: number, offset: number): readonly [start: number, end: number] {
  let start = (room - length) * align + offset * length;
  if (offset > 0 && start > 0) start -= length;
  return [round(start / room, 5), round((room - start - length) / room, 5)];
}

export function pictureSize(data: Uint8Array): Size | undefined {
  const info = sniff(data);
  return info?.width && info.height ? naturalSize(info) : undefined;
}

function writeBitmap(fill: ImageFill, out: Out, output: OdfOutput, size: Size | undefined): boolean {
  const { media, url, tile, crop, stretch, opacity } = fill, link = output.media.link(media, url), medium = output.media.get(media);
  if (!link) return false;
  out['draw:fill'] = 'bitmap';
  out['draw:fill-image-name'] = output.define('Bitmap', (name, shown) => xml('draw:fill-image', { 'draw:name': name, 'draw:display-name': shown, ...link.attributes }, link.children));
  out['style:repeat'] = tile ? 'repeat' : 'stretch';
  if (tile) {
    out['draw:fill-image-ref-point'] = Object.keys(ALIGN).find((key) => entryOf(ALIGN, key) === (tile.align ?? 'tl'));
    const natural = medium && pictureSize(medium.data);
    if (natural) {
      const width = natural.width * (tile.scaleX ?? 1), height = natural.height * (tile.scaleY ?? 1);
      out['draw:fill-image-width'] = toLength(width);
      out['draw:fill-image-height'] = toLength(height);
      if (tile.x && width) out['draw:fill-image-ref-point-x'] = toPercent((tile.x / width) % 1);
      if (tile.y && height) out['draw:fill-image-ref-point-y'] = toPercent((tile.y / height) % 1);
    }
  } else if ((crop || stretch) && size?.width && size.height) setEntries(out, placeOf(crop, stretch, size));
  if (opacity !== undefined && opacity < 1) out['draw:opacity'] = toPercent(opacity);
  return true;
}

// A picture of which only a part is seen, or that is smaller than its shape. For the first OpenDocument has only tiles: one
// as large as the whole picture, moved so far that nothing is seen of the next. A smaller one can only be at a side or in
// the middle.
function placeOf(crop: Insets = NO_INSETS, stretch: Insets = NO_INSETS, { width, height }: Size): Out | undefined {
  const along = (room: number, before: number, after: number, cutBefore: number, cutAfter: number): { readonly start: number; readonly length: number; readonly free: number } => {
    const length = room * Math.max(1e-4, 1 - before - after) / Math.max(1e-4, 1 - cutBefore - cutAfter), start = room * before - cutBefore * length;
    return { start, length, free: room - start - length };
  };
  const x = along(width, stretch.left, stretch.right, crop.left, crop.right), y = along(height, stretch.top, stretch.bottom, crop.top, crop.bottom), ends = [x.start, x.free, y.start, y.free];
  if (ends.every((end) => Math.abs(end) < 0.05)) return undefined;
  const size = { 'draw:fill-image-width': toLength(x.length), 'draw:fill-image-height': toLength(y.length) };
  if (ends.every((end) => end < 0.05)) {
    return { 'style:repeat': 'repeat', ...size, 'draw:fill-image-ref-point': 'top-left', 'draw:fill-image-ref-point-x': toPercent(x.start / x.length), 'draw:fill-image-ref-point-y': toPercent(y.start / y.length) };
  }
  const nearest = ({ start, free }: typeof x): number => (Math.abs(start) < Math.abs(start - free) / 2 ? 0 : Math.abs(free) < Math.abs(start - free) / 2 ? 1 : 0.5), [across, down] = [nearest(x), nearest(y)];
  return { 'style:repeat': 'no-repeat', ...size, 'draw:fill-image-ref-point': Object.entries(ALIGN).find(([, align]) => SHARES[align].x === across && SHARES[align].y === down)?.[0] };
}
const NO_INSETS: Insets = { left: 0, top: 0, right: 0, bottom: 0 };

// ---- writing ----

export function writeFill(fill: Fill | undefined, out: Out, output: OdfOutput, children: XmlElement[], size?: Size): void {
  if (!fill || fill.type === 'group') return;
  if (fill.type === 'solid') {
    out['draw:fill'] = 'solid';
    out['draw:fill-color'] = `#${output.rgb(fill.color).toLowerCase()}`;
    const alpha = opacityOf(fill.color), themed = writeComplexColor(fill.color, 'loext:fill-complex-color', output.colors.map);
    if (alpha < 1) out['draw:opacity'] = toPercent(alpha);
    if (themed) children.push(themed);
  } else if (fill.type === 'gradient') writeGradient(fill, out, output);
  else if (fill.type === 'pattern') writePattern(fill, out, output);
  else if (fill.type === 'none' || !writeBitmap(fill, out, output, size)) out['draw:fill'] = 'none';
}
