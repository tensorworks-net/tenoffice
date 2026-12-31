// The graphic properties of a shape in all: fill, outline, effects, and how its text sits in it ↔ `ShapeLook` and `TextBody`.
import type { Effects, Fill, Line, Shadow, TextBody } from '../drawing/model.ts';
import { entryOf } from '../entries.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import { readShadow } from './borders.ts';
import { isHollow } from './codec.ts';
import type { OdfInput } from './context.ts';
import { readFill, writeFill, type Size } from './fills.ts';
import { readLine, writeLine } from './lines.ts';
import type { OdfOutput } from './output.ts';
import type { OdfStyle } from './styles.ts';
import { amount, color, defined, length, opacityOf, percent, round, toLength, toPercent, withOpacity, words, type Attributes, type Mutable } from './values.ts';

const GRAPHIC = 'style:graphic-properties';

// What the graphic properties of a style come to, with the elements in them that belong to the attributes that hold.
export interface Graphic {
  readonly attributes: Attributes;
  readonly themed: (attribute: string, element: string) => XmlElement | undefined; // where the theme color of an attribute is
  readonly image?: XmlElement;             // behind a frame, in files of older programs
}

export function graphicOf(style: OdfStyle | undefined, input: Pick<OdfInput, 'styles'>, family = style?.family ?? 'graphic'): Graphic {
  const { styles } = input;
  // The default style of shapes on slides is that of graphics.
  return graphic(family === 'presentation' ? { ...styles.attributes(undefined, GRAPHIC, 'graphic'), ...styles.attributes(style, GRAPHIC, family) } : styles.attributes(style, GRAPHIC, family), styles.properties(style, GRAPHIC, family));
}
// Of a frame in a text document
export const isTextFrame = ({ name }: XmlElement, { framesText, depth }: OdfInput): boolean => framesText === true && !depth && (name === 'draw:frame' || name === 'draw:text-box');
export const frameGraphicOf = (style: OdfStyle | undefined, { styles }: Pick<OdfInput, 'styles'>): Graphic =>
  graphic(styles.merged(style, GRAPHIC)?.attributes ?? {}, styles.chain(style).flatMap(({ element }) => child(element, GRAPHIC) ?? []));

function graphic(attributes: Attributes, layers: readonly XmlElement[]): Graphic {
  const image = layers.flatMap((layer) => child(layer, 'style:background-image') ?? []).at(-1);
  return {
    attributes, ...(image && !isHollow(image) && { image }),
    themed: (attribute, element) => {
      const layer = layers.findLast(({ attributes }) => entryOf(attributes, attribute) !== undefined);
      return child(layer, element) ? layer : undefined;
    },
  };
}

export const fillOf = ({ attributes, themed }: Graphic, input: OdfInput, usual?: 'solid', size?: Size): Fill | undefined => readFill(attributes, themed('draw:fill-color', 'loext:fill-complex-color'), input, usual, size);
export const lineOf = ({ attributes, themed }: Graphic, input: OdfInput, usual?: 'solid'): Line | undefined => readLine(attributes, themed('svg:stroke-color', 'loext:stroke-complex-color'), input, usual);

// ---- effects ----

const polar = (x: number, y: number): Pick<Shadow, 'distance' | 'direction'> => ({ distance: round(Math.hypot(x, y), 3), direction: round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, 2) });

export function readEffects({ attributes }: Graphic): Effects | undefined {
  const glow = length(attributes['loext:glow-radius']), soft = length(attributes['loext:softedge-radius']);
  let outerShadow: Shadow | undefined;
  if (attributes['draw:shadow'] === 'visible') {
    outerShadow = {
      color: withOpacity(color(attributes['draw:shadow-color']) ?? { rgb: '808080' }, percent(attributes['draw:shadow-opacity'])),
      blur: length(attributes['loext:shadow-blur']) ?? 0, ...polar(length(attributes['draw:shadow-offset-x']) ?? 8.5, length(attributes['draw:shadow-offset-y']) ?? 8.5),
    };
  } else {
    const cast = readShadow(attributes['style:shadow'] ?? 'none');
    if (cast) outerShadow = { color: cast.color, blur: 0, ...polar(cast.x, cast.y) };
  }
  const effects = defined<Effects>({
    outerShadow,
    glow: glow ? { radius: glow, color: withOpacity(color(attributes['loext:glow-color']) ?? { rgb: '000000' }, round(1 - (percent(attributes['loext:glow-transparency']) ?? 0), 4)) } : undefined,
    softEdge: soft ? { radius: soft } : undefined,
  });
  return Object.keys(effects).length ? effects : undefined;
}

export function writeEffects(effects: Effects | undefined, out: Record<string, string | undefined>, output: OdfOutput): void {
  if (!effects) return;
  const { outerShadow: shadow, glow, softEdge } = effects;
  if (shadow) {
    const angle = (shadow.direction * Math.PI) / 180, share = opacityOf(shadow.color);
    out['draw:shadow'] = 'visible';
    out['draw:shadow-offset-x'] = toLength(shadow.distance * Math.cos(angle));
    out['draw:shadow-offset-y'] = toLength(shadow.distance * Math.sin(angle));
    out['draw:shadow-color'] = `#${output.rgb(shadow.color).toLowerCase()}`;
    out['draw:shadow-opacity'] = toPercent(share);
    if (shadow.blur) out['loext:shadow-blur'] = toLength(shadow.blur);
  } else out['draw:shadow'] = 'hidden';
  if (glow) {
    out['loext:glow-radius'] = toLength(glow.radius);
    out['loext:glow-color'] = `#${output.rgb(glow.color).toLowerCase()}`;
    out['loext:glow-transparency'] = toPercent(1 - opacityOf(glow.color));
  }
  if (softEdge) out['loext:softedge-radius'] = toLength(softEdge.radius);
}

// ---- the text's place ----

const VERTICAL = words<NonNullable<TextBody['anchor']>>({ top: 'top', middle: 'center', bottom: 'bottom', justify: 'justify' });
const DIRECTIONS = words<NonNullable<TextBody['direction']>>({
  'lr-tb': 'horizontal', 'tb-rl90': 'rotated90', 'bt-lr': 'rotated270', 'tb-rl': 'eastAsian', 'tb-lr': 'mongolian', 'rl-tb': 'horizontal', lr: 'horizontal', rl: 'horizontal', tb: 'eastAsian', page: 'horizontal',
});
const SIDES = [['insetLeft', 'left'], ['insetTop', 'top'], ['insetRight', 'right'], ['insetBottom', 'bottom']] as const;
const MOST_COLUMNS = 45;

function columnGap(columns: XmlElement): number | undefined {
  const gap = length(columns.attributes['fo:column-gap']);
  if (gap !== undefined) return gap;
  // Writer can specify the space between columns solely by their adjacent margins.
  const [a, b] = elements(columns, 'style:column');
  return a && b ? (length(a.attributes['fo:end-indent']) ?? 0) + (length(b.attributes['fo:start-indent']) ?? 0) : undefined;
}

// `paragraph` are the paragraph properties of the same style, which have the direction of text on slides.
export function readBody({ attributes }: Graphic, paragraph: Attributes = {}, columns?: XmlElement): TextBody {
  const padding = (side: string): number | undefined => length(attributes[`fo:padding-${side}`] ?? attributes['fo:padding']);
  const grows = attributes['draw:auto-grow-height'], fits = attributes['draw:fit-to-size'], shrinks = fits === 'shrink-to-fit' || (attributes['style:shrink-to-fit'] === 'true' && fits !== 'true');
  const writing = paragraph['loext:writing-mode'] ?? attributes['loext:writing-mode'] ?? paragraph['style:writing-mode'] ?? attributes['style:writing-mode'], count = amount(columns?.attributes['fo:column-count'], MOST_COLUMNS);
  const scale = percent(attributes['draw:fit-to-size-font-scale'] ?? attributes['loext:fit-to-size-font-scale']), spacing = percent(attributes['draw:fit-to-size-spacing'] ?? attributes['loext:fit-to-size-spacing']);
  const direction = DIRECTIONS.read(writing), side = attributes['draw:textarea-horizontal-align'];
  return defined<TextBody>({
    ...Object.fromEntries(SIDES.map(([key, side]) => [key, padding(side)])),
    anchor: VERTICAL.read(attributes['draw:textarea-vertical-align']),
    anchorCenter: side === 'center' ? true : undefined, anchorSide: side === 'left' || side === 'right' ? side : undefined,
    verticalOverflow: attributes['style:overflow-behavior'] === 'clip' ? 'clip' : undefined,
    wrap: attributes['fo:wrap-option'] === 'no-wrap' ? false : attributes['fo:wrap-option'] === 'wrap' ? true : undefined,
    direction: direction === 'horizontal' ? undefined : direction,
    columns: count && count > 1 ? count : undefined,
    columnGap: count && count > 1 && columns ? columnGap(columns) : undefined,
    fit: shrinks ? { type: 'text', ...(scale === undefined && { isOpen: true }), ...(scale !== undefined && scale < 1 && { scale }), ...(spacing !== undefined && spacing < 1 && { spacing: round(1 - spacing, 4) }) }
      : grows === 'true' ? { type: 'shape' } : grows === 'false' ? { type: 'none' } : undefined,
  });
}

// The room inside that a text body has if it says nothing. In OpenDocument it is none, but for shapes that have no common style.
export const INSETS = { insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6 } as const satisfies TextBody;
const NO_INSETS = { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } as const satisfies TextBody;
export const withInsets = (body: TextBody): TextBody => ({ ...NO_INSETS, ...body });

// Round corners leave the text of a box where it is, but a rounded rectangle has its text further in, by `more`.
export const pastCorners = (body: TextBody, more: number): TextBody => ({ ...body, ...Object.fromEntries(Object.entries(INSETS).map(([side, usual]) => [side, round((body[side as keyof typeof INSETS] ?? usual) + more, 3)])) });
export const CORNER_ROOM = 1 - Math.SQRT1_2; // of the radius

export function withoutUsual({ anchor, wrap, fit, ...rest }: TextBody): TextBody {
  const own: Mutable<TextBody> = rest;
  for (const key of Object.keys(INSETS) as (keyof typeof INSETS)[]) if (own[key] !== undefined && Math.abs(own[key] - INSETS[key]) < 0.02) delete own[key];
  return { ...own, ...(anchor && anchor !== 'top' && { anchor }), ...(wrap === false && { wrap }), ...(fit && fit.type !== 'none' && { fit }) };
}

export function writeBody(body: TextBody | undefined, out: Record<string, string | undefined>, children: XmlElement[]): Record<string, string | undefined> {
  if (!body) return {};
  for (const [key, side] of SIDES) if (body[key] !== undefined) out[`fo:padding-${side}`] = toLength(Math.max(0, body[key]));
  if (body.anchor) out['draw:textarea-vertical-align'] = VERTICAL.write(body.anchor === 'distribute' ? 'justify' : body.anchor);
  if (body.anchorCenter || body.anchorSide) out['draw:textarea-horizontal-align'] = body.anchorSide ?? 'center';
  if (body.verticalOverflow === 'clip') out['style:overflow-behavior'] = 'clip';
  if (body.wrap !== undefined) out['fo:wrap-option'] = body.wrap ? 'wrap' : 'no-wrap';
  if (body.fit) {
    out['draw:auto-grow-height'] = body.fit.type === 'shape' ? 'true' : 'false';
    if (body.fit.type === 'shape' && body.wrap === false) out['draw:auto-grow-width'] = 'true';
    out['draw:fit-to-size'] = 'false';
    out['style:shrink-to-fit'] = body.fit.type === 'text' ? 'true' : 'false';
  }
  if (body.columns && body.columns > 1) {
    const count = Math.min(Math.floor(body.columns), MOST_COLUMNS), gap = Math.max(body.columnGap ?? 0, 0);
    children.push(xml('style:columns', { 'fo:column-count': count, 'fo:column-gap': toLength(gap) },
      Array.from({ length: count }, (_, i) => xml('style:column', { 'style:rel-width': '1*', 'fo:start-indent': toLength(i ? gap / 2 : 0), 'fo:end-indent': toLength(i < count - 1 ? gap / 2 : 0) }))));
  }
  // For the paragraph properties of the shape's style
  if (!body.direction || body.direction === 'horizontal') return {};
  const mode = DIRECTIONS.write(body.direction) ?? 'tb-rl', plain = mode === 'tb-rl' || mode === 'tb-lr';
  return plain ? { 'style:writing-mode': mode } : { 'style:writing-mode': mode === 'bt-lr' ? 'lr-tb' : 'tb-rl', 'loext:writing-mode': mode };
}

export interface LookOf { readonly fill?: Fill; readonly line?: Line; readonly effects?: Effects; readonly body?: TextBody; readonly size?: Size }

// The style of a shape with this look: its name.
export function writeGraphicStyle(look: LookOf, output: OdfOutput, more: Readonly<Record<string, string | undefined>> = {}): { readonly graphic: XmlElement | undefined; readonly paragraph: XmlElement | undefined } {
  const out: Record<string, string | undefined> = {}, children: XmlElement[] = [];
  writeLine(look.line, out, output, children);
  writeFill(look.fill, out, output, children, look.size);
  writeEffects(look.effects, out, output);
  const paragraph = writeBody(look.body, out, children);
  const graphic = xml(GRAPHIC, { ...out, ...more }, children);
  return {
    graphic: Object.keys(graphic.attributes).length || graphic.children.length ? graphic : undefined,
    paragraph: Object.keys(paragraph).length ? xml('style:paragraph-properties', paragraph) : undefined,
  };
}

// ---- pictures ----

// What 'watermark' does in LibreOffice, and the numbers of what looks the same in Office. PowerPoint does not know the word.
export const WASHED_OUT = { brightness: 0.5, contrast: -0.7 } as const;
