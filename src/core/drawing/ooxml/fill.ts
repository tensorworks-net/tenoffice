// Fills: a:solidFill, a:gradFill, a:blipFill and the others, one of which stands in whatever is filled.
import { entryOf } from '../../entries.ts';
import type { Fill, GradientFill, ImageChange, ImageFill, Insets } from '../model.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import { readColor, readColors, writeColor } from './color.ts';
import { readTarget, relateMedia, relateUrl, type ReadContext, type WriteContext } from './context.ts';
import { extension, leftover, withExtra } from './extra.ts';
import { readLayer, writeLayer } from './picture-layer.ts';
import { angle, bool, defined, fraction, length, localName, number, toAngle, toFraction, toLength, unlessEmpty } from './values.ts';

const READERS: Readonly<Record<string, (element: XmlElement, context: ReadContext) => Fill | undefined>> = {
  noFill: () => ({ type: 'none' }),
  solidFill: (element) => {
    const color = readColor(element);
    return color && { type: 'solid', color };
  },
  gradFill: readGradient,
  blipFill: readImageFill,
  pattFill: (element) => ({
    type: 'pattern',
    preset: attribute(element, 'prst') ?? 'pct5',
    foreground: readColor(child(element, 'a:fgClr')) ?? { preset: 'black' },
    background: readColor(child(element, 'a:bgClr')) ?? { preset: 'white' },
  }),
  grpFill: () => ({ type: 'group' }),
};

// The fill that is the parent's child, or undefined if it has none.
export function readFill(parent: XmlElement | undefined, context: ReadContext): Fill | undefined {
  for (const element of elements(parent)) {
    const read = entryOf(READERS, localName(element));
    if (read) return read(element, context);
  }
  return undefined;
}

export function writeFill(fill: Fill, context: WriteContext): XmlElement {
  switch (fill.type) {
    case 'none': return xml('a:noFill');
    case 'solid': return xml('a:solidFill', null, writeColor(fill.color));
    case 'gradient': return writeGradient(fill);
    case 'pattern': return xml('a:pattFill', { prst: fill.preset }, xml('a:fgClr', null, writeColor(fill.foreground)), xml('a:bgClr', null, writeColor(fill.background)));
    case 'image': return writeImageFill(fill, 'a:blipFill', context);
    case 'group': return xml('a:grpFill');
  }
}

// ---- insets ----

// Fractions off the sides.
function readSides(element: XmlElement | undefined): Insets | undefined {
  if (!element) return undefined;
  const [left, top, right, bottom] = ['l', 't', 'r', 'b'].map((side) => fraction(attribute(element, side)) ?? 0) as [number, number, number, number];
  return { left, top, right, bottom };
}

// The same, or undefined if there are none.
function readInsets(element: XmlElement | undefined): Insets | undefined {
  const insets = readSides(element);
  return insets && Object.values(insets).some(Boolean) ? insets : undefined;
}

const writeInsets = (name: string, insets: Insets | undefined): XmlElement => xml(name, insets && {
  l: toFraction(insets.left) || undefined, t: toFraction(insets.top) || undefined, r: toFraction(insets.right) || undefined, b: toFraction(insets.bottom) || undefined,
});

type Flip = NonNullable<GradientFill['flip']>;
const readFlip = (text: string | undefined): Flip | undefined => (text === 'x' || text === 'y' || text === 'xy' || text === 'none' ? text : undefined);

// ---- gradients ----

function readGradient(element: XmlElement): GradientFill {
  const linear = child(element, 'a:lin'), path = child(element, 'a:path');
  const kind = attribute(path, 'path');
  return defined<GradientFill>({
    type: 'gradient',
    stops: [...elements(child(element, 'a:gsLst'), 'a:gs')].flatMap((stop) => {
      const color = readColor(stop);
      return color ? [{ at: fraction(attribute(stop, 'pos')) ?? 0, color }] : [];
    }),
    angle: linear ? angle(attribute(linear, 'ang')) ?? 0 : path ? undefined : 90, // where nothing is said, it goes down
    scaled: bool(attribute(linear, 'scaled')),
    path: path && (kind === 'circle' || kind === 'rect' ? kind : 'shape'),
    focus: readSides(child(path, 'a:fillToRect')), // all of the shape is not the same as nothing said, which is its middle
    rotateWithShape: bool(attribute(element, 'rotWithShape')),
    tile: readInsets(child(element, 'a:tileRect')),
    flip: readFlip(attribute(element, 'flip')),
  });
}

function writeGradient(fill: GradientFill): XmlElement {
  return xml('a:gradFill', { flip: fill.flip, rotWithShape: fill.rotateWithShape },
    fill.stops.length > 0 && xml('a:gsLst', null, fill.stops.map(({ at, color }) => xml('a:gs', { pos: toFraction(at) }, writeColor(color)))),
    fill.path ? xml('a:path', { path: fill.path }, fill.focus && writeInsets('a:fillToRect', fill.focus))
      : fill.angle !== undefined && xml('a:lin', { ang: toAngle(((fill.angle % 360) + 360) % 360), scaled: fill.scaled }),
    fill.tile && writeInsets('a:tileRect', fill.tile));
}

// ---- pictures ----

const SVG = '{96DAC541-7B7A-43D3-8B79-37D633B846F1}';

const CHANGES: Readonly<Record<string, (element: XmlElement) => ImageChange | undefined>> = {
  grayscl: () => ({ type: 'grayscale' }),
  biLevel: (element) => ({ type: 'threshold', at: fraction(attribute(element, 'thresh')) ?? 0.5 }),
  lum: (element) => ({ type: 'luminance', brightness: fraction(attribute(element, 'bright')) ?? 0, contrast: fraction(attribute(element, 'contrast')) ?? 0 }),
  duotone: (element) => {
    const [dark, light] = readColors(element);
    return dark && light && { type: 'duotone', colors: [dark, light] };
  },
  clrChange: (element) => {
    const from = readColor(child(element, 'a:clrFrom')), to = readColor(child(element, 'a:clrTo'));
    return from && to && { type: 'recolor', from, to };
  },
};

// Any *:blipFill: a shape's, or a picture's.
export function readImageFill(element: XmlElement, context: ReadContext): ImageFill {
  const blip = child(element, 'a:blip'), tile = child(element, 'a:tile');
  const embedded = readTarget(attribute(blip, 'r:embed'), context), linked = readTarget(attribute(blip, 'r:link'), context);
  const changes = [...elements(blip)].flatMap((change) => entryOf(CHANGES, localName(change))?.(change) ?? []);
  return defined<ImageFill>({
    type: 'image',
    media: embedded.media ?? linked.media,
    url: linked.url ?? embedded.url,
    svg: readTarget(attribute(child(extension(blip, SVG), 'asvg:svgBlip'), 'r:embed'), context).media,
    crop: readInsets(child(element, 'a:srcRect')),
    stretch: readInsets(child(element, 'a:stretch', 'a:fillRect')),
    tile: tile && defined<NonNullable<ImageFill['tile']>>({
      x: length(attribute(tile, 'tx')),
      y: length(attribute(tile, 'ty')),
      scaleX: fraction(attribute(tile, 'sx')),
      scaleY: fraction(attribute(tile, 'sy')),
      align: attribute(tile, 'algn'),
      flip: readFlip(attribute(tile, 'flip')),
    }),
    rotateWithShape: bool(attribute(element, 'rotWithShape')),
    opacity: fraction(attribute(child(blip, 'a:alphaModFix'), 'amt')),
    changes: unlessEmpty(changes),
    layer: readLayer(blip, context),
    dpi: number(attribute(element, 'dpi')) || undefined,
    extra: leftover(blip, context),
  });
}

export function writeImageFill(fill: ImageFill, name: string, context: WriteContext): XmlElement {
  const embed = relateMedia(fill.media, context), layer = writeLayer(fill.layer, context), svg = relateMedia(fill.svg, context);
  const extensions = [...(layer ? [layer] : []), ...(svg ? [xml('a:ext', { uri: SVG }, xml('asvg:svgBlip', { 'r:embed': svg }))] : [])];
  const blip = xml('a:blip', { 'r:embed': embed, 'r:link': relateUrl(fill.url, context) },
    fill.opacity !== undefined && xml('a:alphaModFix', { amt: toFraction(fill.opacity) }),
    fill.changes?.map(writeChange),
    extensions.length > 0 && xml('a:extLst', null, extensions));
  const { tile } = fill;
  return xml(name, { dpi: fill.dpi, rotWithShape: fill.rotateWithShape },
    withExtra(blip, fill.extra, context),
    fill.crop && writeInsets('a:srcRect', fill.crop),
    tile ? xml('a:tile', { tx: toLength(tile.x), ty: toLength(tile.y), sx: toFraction(tile.scaleX), sy: toFraction(tile.scaleY), flip: tile.flip, algn: tile.align })
      : xml('a:stretch', null, writeInsets('a:fillRect', fill.stretch)));
}

function writeChange(change: ImageChange): XmlElement {
  switch (change.type) {
    case 'grayscale': return xml('a:grayscl');
    case 'threshold': return xml('a:biLevel', { thresh: toFraction(change.at) });
    case 'luminance': return xml('a:lum', { bright: toFraction(change.brightness) || undefined, contrast: toFraction(change.contrast) || undefined });
    case 'duotone': return xml('a:duotone', null, change.colors.map(writeColor));
    case 'recolor': return xml('a:clrChange', null, xml('a:clrFrom', null, writeColor(change.from)), xml('a:clrTo', null, writeColor(change.to)));
  }
}
