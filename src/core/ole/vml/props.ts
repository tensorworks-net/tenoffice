// The attributes and elements of a VML shape as properties of the binary drawings (../art), of which VML is the XML form:
// what fills, lines, shadows and WordArt are in our model is worked out there for both.
import type { Frame } from '../../drawing/model.ts';
import { entryOf } from '../../entries.ts';
import { type XmlElement, attribute, child } from '../../package/xml.ts';
import { fromEmu } from '../../units.ts';
import { EMBOSS } from '../art/line.ts';
import type { ArtArray, ArtProps } from '../art/properties.ts';
import { degrees, fraction, length, list, number, pair, readColor, readStyle, truth, type Style } from './values.ts';

// A shape and its shapetype, which says what the shape does not.
export interface Source {
  readonly element: XmlElement;
  readonly type?: XmlElement;
}
type Attributes = (name: string) => string | undefined;

export const attributesOf = ({ element, type }: Source): Attributes => (name) => attribute(element, name) ?? attribute(type, name);
export const partOf = ({ element, type }: Source, ...path: readonly string[]): Attributes => {
  const own = child(element, ...path), usual = child(type, ...path);
  return (name) => attribute(own, name) ?? attribute(usual, name);
};

// Numbers stand for pictures in the properties, from 1.
export type PictureNumber = (attributes: Attributes) => number | undefined;

export const propsOf = (source: Source, style: Style, picture: PictureNumber, frame: Frame): ArtProps => compact({
  ...fillProps(source, picture), ...lineProps(source, picture), ...shadowProps(source, frame), ...depthProps(source), ...imageProps(source, picture), ...textProps(source, style), ...wordArtProps(source),
});

type Loose = { readonly [Name in keyof ArtProps]?: ArtProps[Name] | undefined };
const compact = (props: Loose): ArtProps => Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as ArtProps;

// Words that stand for the numbers 0, 1, 2…
const oneOf = (names: string) => {
  const numbers = new Map(names.split(' ').map((name, i) => [name, i]));
  return (text: string | undefined): number | undefined => numbers.get(text?.trim().toLowerCase() ?? '');
};
const whole = (points: number | undefined): number | undefined => (points === undefined ? undefined : fromEmu(points));

function numbers(size: number, values: readonly number[]): ArtArray {
  const data = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, i) => data.setUint32(i * 4, value >>> 0, true));
  return { size, count: (values.length * 4) / size, data: new Uint8Array(data.buffer) };
}

// ---- fills ----

const FILL_TYPE: Readonly<Record<string, number>> = { solid: 0, pattern: 1, tile: 2, frame: 3, gradientradial: 6, gradient: 7, background: 9, gradientunscaled: 4, gradientcenter: 5 };

function fillProps(source: Source, picture: PictureNumber): Loose {
  const shape = attributesOf(source), fill = partOf(source, 'v:fill'), newer = partOf(source, 'v:fill', 'o:fill');
  const [x, y] = pair(fill('focusposition'), fraction), [width, height] = pair(fill('focussize'), fraction), focus = fraction(fill('focus')), blip = picture(fill);
  return {
    fFilled: blip === undefined && isNone(fill('color') ?? shape('fillcolor')) ? false : truth(fill('on')) ?? truth(shape('filled')),
    fillType: entryOf(FILL_TYPE, (newer('type') ?? fill('type'))?.toLowerCase() ?? ''),
    fillColor: readColor(fill('color')) ?? readColor(shape('fillcolor')),
    fillOpacity: fraction(fill('opacity')) ?? fraction(shape('opacity')),
    fillBackColor: readColor(fill('color2')),
    fillBackOpacity: fraction(fill('o:opacity2')), // absent: opaque, whatever the first is
    fillAngle: degrees(fill('angle')),
    fillFocus: focus && Math.round(focus * 100),
    fillToLeft: x, fillToTop: y, fillToRight: x === undefined && width === undefined ? undefined : (x ?? 0) + (width ?? 0),
    fillToBottom: y === undefined && height === undefined ? undefined : (y ?? 0) + (height ?? 0),
    fUseShapeAnchor: truth(fill('rotate')),
    fillShadeColors: shades(fill('colors')),
    fillBlip: blip,
  };
}

// '0 #fff;.5 red;1 blue'
function shades(text: string | undefined): ArtArray | undefined {
  const stops = (text ?? '').split(';').flatMap((stop) => {
    const [at, ...color] = stop.trim().split(/\s+/), place = fraction(at), value = readColor(color.join(' '));
    return place === undefined || value === undefined ? [] : [value, Math.round(place * 65_536)];
  });
  return stops.length ? numbers(8, stops) : undefined;
}

// Some shapes are transparent in this way only.
const isNone = (color: string | undefined): boolean => color?.trim().toLowerCase() === 'none';

// ---- lines ----

const DASH = oneOf('solid shortdash shortdot shortdashdot shortdashdotdot dot dash longdash dashdot longdashdot longdashdotdot');
// What Word writes for the presets that begin with 'short'
const SHORT = new Map([['3 1', 1], ['1 1', 2], ['3 1 1 1', 3], ['3 1 1 1 1 1', 4]]);
const COMPOUND = oneOf('single thinthin thickthin thinthick thickbetweenthin');
const CAP = oneOf('round square flat'), JOIN = oneOf('bevel miter round');
const END = oneOf('none block classic diamond oval open'), END_WIDTH = oneOf('narrow medium wide'), END_LENGTH = oneOf('short medium long');

function lineProps(source: Source, picture: PictureNumber): Loose {
  const shape = attributesOf(source), stroke = partOf(source, 'v:stroke'), dashes = stroke('dashstyle')?.match(/[a-z]+|\d+/gi) ?? [], dash = dashes.join(' '), preset = SHORT.get(dash) ?? DASH(dash);
  return {
    fLine: isNone(stroke('color') ?? shape('strokecolor')) ? false : truth(stroke('on')) ?? truth(shape('stroked')),
    lineColor: readColor(stroke('color')) ?? readColor(shape('strokecolor')),
    lineWidth: whole(length(stroke('weight')) ?? length(shape('strokeweight'))),
    lineOpacity: fraction(stroke('opacity')),
    lineBackColor: readColor(stroke('color2')),
    lineType: stroke('filltype')?.toLowerCase() === 'pattern' ? 1 : undefined,
    lineFillBlip: picture(stroke),
    lineStyle: COMPOUND(stroke('linestyle')),
    lineDashing: preset, lineDashStyle: preset === undefined && dashes.length ? numbers(4, dashes.map(Number)) : undefined,
    lineJoinStyle: JOIN(stroke('joinstyle')), lineMiterLimit: fraction(stroke('miterlimit')), lineEndCapStyle: CAP(stroke('endcap')),
    lineStartArrowhead: END(stroke('startarrow')), lineStartArrowWidth: END_WIDTH(stroke('startarrowwidth')), lineStartArrowLength: END_LENGTH(stroke('startarrowlength')),
    lineEndArrowhead: END(stroke('endarrow')), lineEndArrowWidth: END_WIDTH(stroke('endarrowwidth')), lineEndArrowLength: END_LENGTH(stroke('endarrowlength')),
    fInsetPen: truth(shape('insetpen')),
  };
}

const SHADOW = oneOf('single double perspective shaperelative drawingrelative emboss');

// Word writes the last two entries of the projection in 1/EMU. OfficeArt uses a 16.16 value in units 256 times as large.
const perspective = (n: number | undefined): number | undefined => n === undefined ? undefined : Math.round(n * 16777216) / 65536;

function shadowOffset(text: string | undefined, side: number): number | undefined {
  const ratio = text && /[%f]$/i.test(text) ? fraction(text) : undefined;
  return whole(ratio === undefined ? length(text) : ratio * side);
}

function shadowProps(source: Source, frame: Frame): Loose {
  const shadow = partOf(source, 'v:shadow');
  if (!truth(shadow('on'))) return {}; // absent is off in Office, blank is on (MS-OI29500 2.1.1807)
  const [x, y] = pair(shadow('offset'), (value) => value), [originX, originY] = pair(shadow('origin'), fraction);
  const [xx, yx, xy, yy, px, py] = list(shadow('matrix')).map(fraction), type = SHADOW(shadow('type'));
  return {
    fShadow: true, shadowType: type, shadowColor: readColor(shadow('color')), shadowOpacity: fraction(shadow('opacity')),
    shadowHighlight: readColor(shadow('color2')), ...(type === 5 && { pictureDblCrMod: EMBOSS }),
    shadowOffsetX: shadowOffset(x, frame.width), shadowOffsetY: shadowOffset(y, frame.height), shadowOriginX: originX, shadowOriginY: originY,
    shadowScaleXToX: xx, shadowScaleYToX: yx, shadowScaleXToY: xy, shadowScaleYToY: yy,
    shadowPerspectiveX: perspective(px), shadowPerspectiveY: perspective(py),
  };
}

const RENDER = oneOf('solid wireframe boundingcube');

function depthProps(source: Source): Loose {
  const depth = partOf(source, 'o:extrusion'), type = depth('type')?.toLowerCase(), skew = fraction(depth('skewamt'));
  const [viewX, viewY] = pair(depth('viewpoint'), length), [originX, originY] = pair(depth('viewpointorigin'), fraction), [turnX, turnY] = pair(depth('rotationangle'), degrees), [keyX, keyY] = list(depth('lightposition')), [fillX, fillY] = list(depth('lightposition2'));
  return {
    f3D: truth(depth('on')), fc3DParallel: type === undefined ? undefined : type !== 'perspective', c3DRenderMode: RENDER(depth('render')),
    c3DExtrudeForward: whole(length(depth('foredepth'))), c3DExtrudeBackward: whole(length(depth('backdepth'))), c3DExtrusionColor: readColor(depth('color')),
    c3DXViewpoint: whole(viewX), c3DYViewpoint: whole(viewY), c3DOriginX: originX, c3DOriginY: originY, c3DXRotationAngle: turnX, c3DYRotationAngle: turnY,
    c3DSkewAngle: degrees(depth('skewangle')), c3DSkewAmount: skew && Math.round(skew * 100),
    fc3DMetallic: truth(depth('metal')), c3DSpecularAmt: fraction(depth('specularity')),
    c3DAmbientIntensity: fraction(depth('brightness')), c3DKeyIntensity: fraction(depth('lightlevel')), c3DFillIntensity: fraction(depth('lightlevel2')),
    c3DKeyX: number(keyX), c3DKeyY: number(keyY), c3DFillX: number(fillX), c3DFillY: number(fillY),
  };
}

// ---- pictures ----

function imageProps(source: Source, picture: PictureNumber): Loose {
  const image = partOf(source, 'v:imagedata');
  return {
    pib: picture(image),
    cropFromLeft: fraction(image('cropleft')), cropFromTop: fraction(image('croptop')), cropFromRight: fraction(image('cropright')), cropFromBottom: fraction(image('cropbottom')),
    pictureContrast: fraction(image('gain')), pictureBrightness: fraction(image('blacklevel')),
    pictureTransparent: readColor(image('chromakey')), pictureRecolor: readColor(image('recolortarget')),
    fPictureGray: truth(image('grayscale')), fPictureBiLevel: truth(image('bilevel')),
  };
}

// ---- text ----

const ANCHOR = oneOf('top middle bottom top-center middle-center bottom-center top-baseline bottom-baseline top-center-baseline bottom-center-baseline');

function textProps(source: Source, style: Style): Loose {
  const box = partOf(source, 'v:textbox'), own = readStyle(box('style')), [left, top, right, bottom] = list(box('inset')).map((value) => whole(length(value)));
  const wrap = style.get('mso-wrap-style');
  return {
    dxTextLeft: left, dyTextTop: top, dxTextRight: right, dyTextBottom: bottom,
    anchorText: ANCHOR(style.get('v-text-anchor')),
    WrapText: wrap === undefined ? undefined : wrap === 'none' ? 2 : 0,
    txflTextFlow: flowOf(own),
    fFitShapeToText: truth(own.get('mso-fit-shape-to-text')),
  };
}

// The numbers of MSOTXFL
function flowOf(style: Style): number | undefined {
  const flow = style.get('layout-flow'), other = style.get('mso-layout-flow-alt');
  if (other === 'bottom-to-top') return 2;
  return flow === 'vertical-ideographic' ? 1 : flow === 'horizontal-ideographic' ? 4 : flow?.startsWith('vertical') ? 3 : flow === undefined ? undefined : 0;
}

const TEXT_ALIGN = oneOf('stretch-justify center left right letter-justify justify');

function wordArtProps(source: Source): Loose {
  const path = partOf(source, 'v:textpath'), text = attribute(child(source.element, 'v:textpath'), 'string');
  if (text === undefined) return {};
  const style = readStyle(path('style')), decoration = style.get('text-decoration') ?? '', yes = (name: string): boolean | undefined => truth(style.get(name));
  return {
    fGtext: truth(path('on')), gtextFShrinkFit: truth(path('trim')), gtextUNICODE: text,
    gtextFont: style.get('font-family')?.replace(/^["']|["']$/g, ''), gtextSize: length(style.get('font-size')),
    gtextAlign: TEXT_ALIGN(style.get('v-text-align')), gtextSpacing: fraction(style.get('v-text-spacing')),
    gtextFBold: style.has('font-weight') ? /bold|[6-9]00/.test(style.get('font-weight')!) : undefined,
    gtextFItalic: style.has('font-style') ? /italic|oblique/.test(style.get('font-style')!) : undefined,
    gtextFUnderline: /underline/.test(decoration) || undefined, gtextFStrikethrough: /line-through/.test(decoration) || undefined,
    gtextFSmallcaps: style.get('font-variant') === 'small-caps' || undefined, gtextFKern: yes('v-text-kern'), gtextFVertical: yes('v-rotate-letters'),
  };
}
