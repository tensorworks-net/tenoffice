// What shapes, pages and characters are filled with: draw:fill and its company among the graphic properties (§20.115),
// and the gradients, hatches and pictures that they name (§16.40) ↔ `Fill`.
import { parseRgb, resolveColor, toHex, type Color, type Rgba } from '../color.ts';
import type { Fill, GradientFill, ImageFill } from '../drawing/model.ts';
import { entryOf } from '../entries.ts';
import { naturalSize, sniff } from '../image/sniff.ts';
import { child, elements, textContent, xml, type XmlElement } from '../package/xml.ts';
import type { OdfInput } from './context.ts';
import type { OdfOutput } from './output.ts';
import { angle, color, complexColor, defined, integer, length, number, opacityOf, percent, round, toLength, toPercent, withOpacity, writeComplexColor, type Attributes } from './values.ts';

type Out = Record<string, string | undefined>;
type Stops = GradientFill['stops'];

// The colors of shapes in LibreOffice where the file does not say them. It always does so itself: the files are older ones.
export function usualColors({ styles, file }: Pick<OdfInput, 'styles' | 'file'>): { readonly fill: Color; readonly line: Color } {
  if (!styles.default('graphic')) return { fill: { rgb: '729FCF' }, line: { rgb: '3465A4' } };
  const generator = textContent(child(file.section('meta.xml', 'office:meta'), 'meta:generator'));
  return /^(Apache_)?OpenOffice\/4/.test(generator) ? { fill: { rgb: 'CFE7F5' }, line: { rgb: '808080' } } : { fill: { rgb: '99CCFF' }, line: { rgb: '000000' } };
}

// `usual` is what a shape has whose styles say nothing: solid.
export function readFill(attributes: Attributes, element: XmlElement | undefined, input: OdfInput, usual?: 'solid'): Fill | undefined {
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
  if (type === 'bitmap') return readBitmap(attributes, opacity, input);
  return undefined;
}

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
  const { stops } = fill, more = clear.filter(({ at }) => {
    const next = stops.findIndex((stop) => stop.at >= at), [from, to] = [stops[next - 1], stops[next]];
    if (to?.at === at) return false;
    return !from || !to || Math.abs(opacity(from.at) + ((at - from.at) / (to.at - from.at)) * (opacity(to.at) - opacity(from.at)) - opacity(at)) > 0.01;
  }).map(({ at }) => ({ at, color: mixed(stops, at, mixColors) }));
  return { ...fill, stops: [...stops, ...more].toSorted((a, b) => a.at - b.at).map((stop) => ({ ...stop, color: withOpacity(stop.color, round(opacity(stop.at), 4)) })) };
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

function writeGradient(fill: GradientFill, out: Out, output: OdfOutput): void {
  const sorted = fill.stops.length ? fill.stops.toSorted((a, b) => a.at - b.at) : [{ at: 0, color: { rgb: 'FFFFFF' } }];
  const axial = !fill.path && isMirrored(sorted), half = axial ? sorted.slice(0, (sorted.length + 1) / 2) : sorted;
  // From the start color to the end color, as draw:gradient counts
  const scale = axial ? 2 : 1, ordered = fill.path || axial ? half.map((stop) => ({ ...stop, at: 1 - stop.at * scale })).toReversed() : half;
  const { left = 0.5, top = 0.5, right = 1 - left, bottom = 1 - top } = fill.focus ?? {}, cx = left + (1 - left - right) / 2, cy = top + (1 - top - bottom) / 2;
  const style = fill.path === 'circle' ? 'radial' : fill.path ? 'rectangular' : axial ? 'axial' : 'linear';
  const common = {
    'draw:style': style, ...(fill.path && { 'draw:cx': toPercent(cx), 'draw:cy': toPercent(cy) }),
    'draw:angle': fill.path ? undefined : `${round((450 - (fill.angle ?? 0)) % 360, 3)}deg`, 'draw:border': '0%',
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

// ---- hatches ----

// DrawingML's patterns that are lines, by direction (degrees counterclockwise from horizontal), and whether they cross.
const HATCHES: readonly (readonly [preset: string, style: 'single' | 'double', rotation: number, distance: number])[] = [
  ['ltHorz', 'single', 0, 3], ['ltVert', 'single', 90, 3], ['ltUpDiag', 'single', 45, 3], ['ltDnDiag', 'single', 135, 3], ['smGrid', 'double', 0, 3], ['openDmnd', 'double', 45, 5],
  ['horz', 'single', 0, 6], ['vert', 'single', 90, 6], ['wdUpDiag', 'single', 45, 6], ['wdDnDiag', 'single', 135, 6], ['lgGrid', 'double', 0, 6], ['diagCross', 'double', 45, 6],
  ['narHorz', 'single', 0, 1.5], ['narVert', 'single', 90, 1.5], ['dkHorz', 'single', 0, 2], ['dkVert', 'single', 90, 2], ['dkUpDiag', 'single', 45, 2], ['dkDnDiag', 'single', 135, 2],
  ['upDiag', 'single', 45, 6], ['dnDiag', 'single', 135, 6], ['cross', 'double', 0, 6],
];

function patternOf(attributes: Attributes): string {
  const text = attributes['draw:rotation'], rotation = (360 - (angle(text, true) ?? 0)) % 180;
  const style = attributes['draw:style'] === 'single' ? 'single' : 'double', distance = length(attributes['draw:distance']) ?? 3;
  const turned = style === 'double' ? rotation % 90 : rotation, turn = style === 'double' ? 90 : 180;
  let best = HATCHES[0]!, least = Infinity;
  for (const hatch of HATCHES) {
    if (hatch[1] !== style) continue;
    const apart = Math.abs(hatch[2] - turned), off = Math.min(apart, turn - apart) * 10 + Math.abs(hatch[3] - Math.min(distance, 6));
    if (off < least) [best, least] = [hatch, off];
  }
  return best[0];
}

const share = (preset: string): number => (/^pct(\d+)$/.test(preset) ? Number(preset.slice(3)) / 100 : 0.4);

function writePattern({ preset, foreground, background }: Extract<Fill, { type: 'pattern' }>, out: Out, output: OdfOutput): void {
  const hatch = HATCHES.find(([name]) => name === preset), clear = opacityOf(background) < 0.05;
  if (!hatch) { // dots and bricks: the mix of the two colors
    const front = resolveColor(foreground, output.colors), back = resolveColor(background, output.colors), part = share(preset);
    const mix = (i: 0 | 1 | 2): number => (clear ? front[i] : front[i] * part + back[i] * (1 - part));
    out['draw:fill'] = 'solid';
    out['draw:fill-color'] = `#${toHex([mix(0), mix(1), mix(2), 1]).toLowerCase()}`;
    if (clear) out['draw:opacity'] = toPercent(part);
    return;
  }
  const [, style, rotation, distance] = hatch;
  out['draw:fill'] = 'hatch';
  out['draw:fill-hatch-name'] = output.define('Hatch', (name, shown) => xml('draw:hatch', {
    'draw:name': name, 'draw:display-name': shown, 'draw:style': style, 'draw:color': `#${output.rgb(foreground).toLowerCase()}`, 'draw:distance': toLength(distance), 'draw:rotation': rotation * 10,
  }));
  out['draw:fill-hatch-solid'] = clear ? 'false' : 'true';
  if (!clear) out['draw:fill-color'] = `#${output.rgb(background).toLowerCase()}`;
}

// ---- pictures ----

const ALIGN: Readonly<Record<string, string>> = { 'top-left': 'tl', top: 't', 'top-right': 'tr', left: 'l', center: 'ctr', right: 'r', 'bottom-left': 'bl', bottom: 'b', 'bottom-right': 'br' };

function readBitmap(attributes: Attributes, opacity: number | undefined, input: OdfInput): Fill | undefined {
  const image = input.styles.named('draw:fill-image', attributes['draw:fill-image-name']);
  const media = image && input.media.add(input.file, image.attributes['xlink:href'], image);
  if (!media) return undefined;
  const more = { ...(opacity !== undefined && opacity < 1 && { opacity }) };
  if (attributes['style:repeat'] === 'stretch') return { type: 'image', media, ...more };
  // An own size of 0 is the picture's.
  const natural = pictureSize(entryOf(input.media.media, media)!.data);
  const scale = (name: 'width' | 'height'): number | undefined => {
    const wanted = length(attributes[`draw:fill-image-${name}`]) ?? length(image.attributes[`svg:${name}`]);
    const share = wanted && natural?.[name] ? round(wanted / natural[name], 3) : 1;
    return share === 1 ? undefined : share;
  };
  const tile = defined<NonNullable<ImageFill['tile']>>({
    align: entryOf(ALIGN, attributes['draw:fill-image-ref-point'] ?? 'center') ?? 'ctr', scaleX: scale('width'), scaleY: scale('height'),
  });
  return { type: 'image', media, tile, ...more };
}

export function pictureSize(data: Uint8Array): { readonly width: number; readonly height: number } | undefined {
  const info = sniff(data);
  return info?.width && info.height ? naturalSize(info) : undefined;
}

function writeBitmap(fill: ImageFill, out: Out, output: OdfOutput): boolean {
  const { media, url, tile, opacity } = fill, link = output.media.link(media, url), medium = output.media.get(media);
  if (!link) return false;
  out['draw:fill'] = 'bitmap';
  out['draw:fill-image-name'] = output.define('Bitmap', (name, shown) => xml('draw:fill-image', { 'draw:name': name, 'draw:display-name': shown, ...link.attributes }, link.children));
  out['style:repeat'] = tile ? 'repeat' : 'stretch';
  if (tile) {
    out['draw:fill-image-ref-point'] = Object.keys(ALIGN).find((key) => entryOf(ALIGN, key) === (tile.align ?? 'tl'));
    const natural = medium && pictureSize(medium.data);
    if (natural) {
      out['draw:fill-image-width'] = toLength(natural.width * (tile.scaleX ?? 1));
      out['draw:fill-image-height'] = toLength(natural.height * (tile.scaleY ?? 1));
    }
  }
  if (opacity !== undefined && opacity < 1) out['draw:opacity'] = toPercent(opacity);
  return true;
}

// ---- writing ----

export function writeFill(fill: Fill | undefined, out: Out, output: OdfOutput, children: XmlElement[]): void {
  if (!fill || fill.type === 'group') return;
  if (fill.type === 'solid') {
    out['draw:fill'] = 'solid';
    out['draw:fill-color'] = `#${output.rgb(fill.color).toLowerCase()}`;
    const alpha = opacityOf(fill.color), themed = writeComplexColor(fill.color, 'loext:fill-complex-color', output.colors.map);
    if (alpha < 1) out['draw:opacity'] = toPercent(alpha);
    if (themed) children.push(themed);
  } else if (fill.type === 'gradient') writeGradient(fill, out, output);
  else if (fill.type === 'pattern') writePattern(fill, out, output);
  else if (fill.type === 'none' || !writeBitmap(fill, out, output)) out['draw:fill'] = 'none';
}
