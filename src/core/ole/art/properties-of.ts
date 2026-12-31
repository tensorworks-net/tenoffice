// The properties that say what a drawing of our model looks like: the opposite of what read.ts makes of them.
import { resolveColor, type Color } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import type { PathData } from '../../paint/scene.ts';
import { PRESET_SHAPES } from '../../drawing/geometry/preset-shapes.ts';
import { parseDefinition } from '../../drawing/geometry/presets.ts';
import { resolveGeometry } from '../../drawing/geometry/shape.ts';
import { writeOldShape, writeOldWarp } from '../../drawing/geometry/old-shapes.ts';
import type { Drawing, Effects, Fill, Frame, Geometry, ImageFill, Line, LineEnd, Shape, TextBody } from '../../drawing/model.ts';
import { expandedShadow, presetOf, secondShadow } from '../../drawing/shadow.ts';
import { isParagraph } from '../../text/text.ts';
import { fromEmu } from '../../units.ts';
import { sniff } from '../../image/sniff.ts';
import { pathOf } from '../addresses.ts';
import { bytes, concat } from '../records.ts';
import { ADJUSTMENTS, artArray, type ArtProps } from './properties.ts';
import { DASHES as DASH_LENGTHS } from '../../drawing/paint/line.ts';
import { ALIGNS, CAPS, COMPOUNDS, DASHES, EMBOSS, END_SIZES, ENDS, HIGHLIGHT, JOINS, PATTERN_LINE, PERSPECTIVE, PROJECTION } from './line.ts';
import { writeDepth } from './depth.ts';
import { BACKGROUND, EMU, PATTERN, PICTURE as PICTURE_FILL, SHADE, SHADE_CENTER, SHADE_SCALE, SHADE_SHAPE, SOLID, TEXTURE } from './fill.ts';
import { patternBitmap } from './patterns.ts';
import type { ArtWriteHost } from './write.ts';

type Host = Pick<ArtWriteHost, 'pictures' | 'colors' | 'scheme' | 'metro' | 'turnsText'>;

export interface OldProperties {
  readonly type: number;
  readonly props: ArtProps;
  readonly upsideDown?: true;              // the old shape is the preset turned over
}

const RECTANGLE = 1, PICTURE = 75, TEXT_BOX = 202, FREEFORM = 0;
const BLACK_WHITE = ['clr', 'auto', 'gray', 'ltGray', 'invGray', 'grayWhite', 'blackGray', 'blackWhite', 'black', 'white', 'hidden'];

export function propertiesOf(drawing: Drawing, host: Host, groupFill?: Fill): OldProperties {
  const common: ArtProps = {
    ...(drawing.name && { wzName: drawing.name }), ...(drawing.description && { wzDescription: drawing.description }), ...(drawing.hidden && { fHidden: true }),
    ...locksOf(drawing.locks),
  };
  if (drawing.type === 'group') return { type: FREEFORM, props: common };
  if (drawing.type === 'picture') {
    const outline = drawing.geometry && outlineOf(drawing.geometry, drawing), isPlain = !outline || outline.type === RECTANGLE;
    if (host.metro && isFaint(drawing.image)) {
      const { type, props, upsideDown } = outline ?? { type: RECTANGLE, props: {} };
      return { type, ...(upsideDown && { upsideDown }), props: { ...common, ...props, ...lookOf({ ...drawing, fill: drawing.image }, host, undefined, { fill: false, line: false }) } };
    }
    return {
      type: isPlain ? PICTURE : outline.type, ...(outline?.upsideDown && { upsideDown: true }),
      props: { ...common, ...(isPlain ? {} : outline.props), ...imageOf(drawing.image, host), ...(isPlain && drawing.placeholder ? saidOf(drawing, host) : lookOf(drawing, host, undefined, { fill: false, line: false })) },
    };
  }
  if (drawing.type === 'object' || drawing.type === 'ink') {
    return { type: PICTURE, props: { ...common, ...(drawing.image && imageOf(drawing.image, host)), ...lookOf((drawing.type === 'object' && drawing.look) || {}, host, undefined, { fill: false, line: false }) } };
  }
  if (drawing.type !== 'shape') return { type: RECTANGLE, props: { ...common, fFilled: false, fLine: false } };
  const art = drawing.placeholder ? undefined : wordArtOf(drawing, host); // titles are looked for among the ordinary texts
  if (art) return { type: art.type, props: { ...common, ...art.props } };
  const outline = outlineOf(drawing.geometry, drawing);
  return {
    type: drawing.textBox && outline.type === RECTANGLE ? TEXT_BOX : outline.type, ...(outline.upsideDown && { upsideDown: true }),
    props: { ...common, ...outline.props, ...lookOf(drawing, host, groupFill, { fill: false, line: false }), ...bodyOf(drawing.body, host.turnsText) },
  };
}

// Old pictures are never transparent, but what shapes are filled with is: with DrawingML beside it that says what it is, such
// a picture is written as a shape. A fill has no crop: a small one is left out, for a picture that is a little squeezed is
// nearer to it than one that hides what is behind.
const MOST_CROP = 0.25;
const isFaint = ({ opacity: seen = 1, crop, media }: ImageFill): boolean =>
  seen < 1 && media !== undefined && (!crop || [crop.left, crop.top, crop.right, crop.bottom].every((part) => Math.abs(part) < MOST_CROP));

const LOCKS: Readonly<Record<string, keyof ArtProps>> = {
  group: 'fLockAgainstGrouping', aspect: 'fLockAspectRatio', move: 'fLockPosition', rotate: 'fLockRotation', select: 'fLockAgainstSelect', text: 'fLockText',
  points: 'fLockVertices', adjust: 'fLockAdjustHandles', shapeType: 'fLockShapeType', crop: 'fLockCropping', ungroup: 'fLockAgainstUngrouping',
};
export const isKnownLock = (lock: string): boolean => entryOf(LOCKS, lock) !== undefined;
const locksOf = (locks: readonly string[] = []): ArtProps => Object.fromEntries(locks.flatMap((lock) => (entryOf(LOCKS, lock) ? [[entryOf(LOCKS, lock), true]] : [])));

// ---- outlines ----

function outlineOf(geometry: Geometry | undefined, { frame }: Drawing): OldProperties {
  if (!geometry) return { type: RECTANGLE, props: {} };
  const size = frame && { width: frame.width, height: frame.height };
  if ('preset' in geometry) {
    const old = writeOldShape(geometry, size);
    if (old) {
      return { type: old.type, props: Object.fromEntries(old.adjust.map((value, i) => [ADJUSTMENTS[i]!, value])), ...(old.upsideDown && { upsideDown: true }) };
    }
  }
  return { type: FREEFORM, props: freeform(geometry, size?.width || 100, size?.height || 100) };
}

const MOVE = 0x4000, CLOSE = 0x6001, END = 0x8000, CURVE = 0x2000, NO_FILL = 0xaa00, NO_LINE = 0xab00, MOST = 0x1fff;

// Anything can be written as points, as it is at this size.
function freeform(geometry: Geometry, width: number, height: number): ArtProps {
  const own: Geometry = 'preset' in geometry && entryOf(PRESET_SHAPES, geometry.preset)
    ? { custom: { ...parseDefinition(entryOf(PRESET_SHAPES, geometry.preset)!), ...(geometry.adjust && { adjust: { ...parseDefinition(entryOf(PRESET_SHAPES, geometry.preset)!).adjust, ...geometry.adjust } }) } } : geometry;
  const { paths, textRect, sites } = resolveGeometry(own, width, height), points: Point[] = [], segments: number[] = [];
  const point = (x: number, y: number): void => { points.push([x, y]); };
  for (const { path, fill, stroke } of paths) {
    if (fill === 'none') segments.push(NO_FILL);
    if (!stroke) segments.push(NO_LINE);
    writePath(path, point, segments);
    segments.push(END);
  }
  const whole = textRect.x === 0 && textRect.y === 0 && textRect.width === width && textRect.height === height;
  const corners: Point[] = whole ? [] : [[textRect.x, textRect.y], [textRect.x + textRect.width, textRect.y + textRect.height]];
  const ends = sites.map(({ x, y }): Point => [x, y]), size: Point = [width, height], units = unitsOf(own, size, [...points, ...ends, ...corners]);
  const inUnits = (point: Point): Uint8Array => bytes('i4', ...point.map((value, i) => Math.round((value * units[i]!) / size[i]!)));
  return {
    geoRight: units[0], geoBottom: units[1], shapePath: 4,
    pVertices: artArray(8, points.map(inUnits)), pSegmentInfo: artArray(2, segments.map((segment) => bytes('u2', segment))),
    ...(sites.length && { cxk: 2, pConnectionSites: artArray(8, ends.map(inUnits)), pConnectionSitesDir: artArray(4, sites.map(({ angle }) => bytes('i4', angle * 65536))) }),
    ...(!whole && { pInscribe: artArray(16, [concat(corners.map(inUnits))]) }),
  };
}

type Point = readonly [x: number, y: number];
const WHOLE = 1e-3;

// How wide and high the outline is in the coordinates of its points: those that it was drawn in if all of its points are whole
// in them, for then it is read as the same one again, else EMU. Its guides, where connectors attach, may divide by another
// size than its paths, for these are larger where whole numbers would be too coarse.
function unitsOf(geometry: Geometry, [width, height]: Point, points: readonly Point[]): Point {
  const { paths = [], guides = [] } = 'custom' in geometry ? geometry.custom : {}, [first] = paths;
  if (first?.width && first.height && paths.every((path) => path.width === first.width && path.height === first.height)) {
    const [, side, divisor] = guides.map(([, formula]) => /^\*\/ \S+ ([wh]) (\d+)$/.exec(formula)).find((found) => found) ?? [];
    const zoom = divisor ? (side === 'w' ? first.width : first.height) / Number(divisor) : 1, own: Point = [first.width / zoom, first.height / zoom];
    const isWhole = (value: number): boolean => Math.abs(value - Math.round(value)) < WHOLE;
    if (own.every(Number.isInteger) && points.every(([x, y]) => isWhole((x * own[0]) / width) && isWhole((y * own[1]) / height))) return own;
  }
  return [fromEmu(width), fromEmu(height)];
}

function writePath(path: PathData, point: (x: number, y: number) => void, segments: number[]): void {
  let last = -1;
  const more = (kind: number): void => { // neighbors of a kind are counted together
    if (last === kind && (segments.at(-1)! & MOST) < MOST) segments[segments.length - 1]!++;
    else segments.push(kind | 1);
    last = kind;
  };
  let from: readonly [number, number] = [0, 0];
  for (const command of path) {
    switch (command[0]) {
      case 'M': segments.push(MOVE); last = -1; from = [command[1], command[2]]; point(...from); break;
      case 'L': more(0); from = [command[1], command[2]]; point(...from); break;
      case 'C': {
        more(CURVE);
        point(command[1], command[2]);
        point(command[3], command[4]);
        from = [command[5], command[6]];
        point(...from);
        break;
      }
      case 'Q': { // the same curve with two control points
        more(CURVE);
        const [, x1, y1, x, y] = command, [x0, y0] = from;
        point(x0 + ((x1 - x0) * 2) / 3, y0 + ((y1 - y0) * 2) / 3);
        point(x + ((x1 - x) * 2) / 3, y + ((y1 - y) * 2) / 3);
        from = [x, y];
        point(...from);
        break;
      }
      case 'Z': segments.push(CLOSE); last = -1; break;
    }
  }
}

// ---- looks ----

type Look = { readonly fill?: Fill; readonly line?: Line; readonly effects?: Effects; readonly scene3d?: string; readonly blackWhite?: string; readonly backgroundFill?: boolean; readonly frame?: Frame | undefined };

function lookOf({ fill, line, effects, scene3d, blackWhite, backgroundFill, frame }: Look, host: Host, groupFill: Fill | undefined, usual: { readonly fill: boolean; readonly line: boolean }): ArtProps {
  const mode = blackWhite === undefined ? -1 : BLACK_WHITE.indexOf(blackWhite), actual = fill?.type === 'group' ? groupFill : fill;
  return {
    ...(actual ? fillOf(actual, host, frame?.width) : { fFilled: usual.fill }), ...(backgroundFill && { fFilled: true, fillType: BACKGROUND }),
    ...(line ? lineOf(line, host) : { fLine: usual.line }),
    ...(effects?.outerShadow ? shadowOf(effects.outerShadow, host) : { fShadow: false }), ...writeDepth(scene3d, (color) => valueOf(color, host)), ...(mode >= 0 && { bWMode: mode }),
  };
}

// A picture in a placeholder takes from the layout what it says nothing of, and is bare if nobody does.
function saidOf(look: Look, host: Host): ArtProps {
  const { fFilled, fLine, fShadow, ...props } = lookOf(look, host, undefined, { fill: false, line: false });
  return { ...props, ...(look.fill && { fFilled }), ...(look.line && { fLine }), ...(look.effects && { fShadow }) };
}

type ColorName = 'fillColor' | 'fillBackColor' | 'lineColor' | 'lineBackColor' | 'shadowColor' | 'pictureTransparent' | 'pictureRecolor';

// A color, and the one of the scheme that it was made from if there is a word for the change.
function colorOf(name: ColorName, color: Color, host: Host): ArtProps {
  const value = valueOf(color, host);
  const { changes, ...base } = color, scheme = changes?.length ? host.scheme?.(base as Color) : undefined;
  const [first, change, last] = changes?.filter(([kind]) => kind !== 'alpha') ?? [];
  if (scheme === undefined || first?.[0] !== 'gamma' || last?.[0] !== 'invGamma' || (change?.[0] !== 'shade' && change?.[0] !== 'tint')) return { [name]: value };
  return { [name]: value, [`${name}Ext`]: 0x08000000 | scheme, [`${name}ExtMod`]: 0x100000f4 + (change[0] === 'shade' ? 0x100 : 0x200) + (Math.round(change[1] * 255) << 16) };
}

function valueOf(color: Color, host: Host): number {
  const visible = color.changes?.filter(([kind]) => kind !== 'alpha');
  const scheme = visible?.length ? undefined : host.scheme?.(color);
  if (scheme !== undefined) return 0x08000000 | scheme;
  const [red, green, blue] = resolveColor(color, host.colors);
  return red | (green << 8) | (blue << 16);
}

const opacityOf = (color: Color, host: Host): number => resolveColor(color, host.colors)[3];

// LibreOffice draws no fade around a point on what is wider than that, and none at all as a background. There it gets one
// around the shape, or for a point at the side one away from there. Office has the exact one in the DrawingML beside it.
const WIDEST_CENTER = 800, ASIDE = 0.25;
export const NO_CENTER = Infinity;

function aroundPoint(fill: Extract<Fill, { type: 'gradient' }>, width: number): ArtProps {
  const { left = 0.5, top = 0.5, right = 0.5, bottom = 0.5 } = fill.focus ?? {}, x = (right - left) / 2, y = (bottom - top) / 2; // from the point to the middle
  if (width > WIDEST_CENTER && Math.max(Math.abs(x), Math.abs(y)) > ASIDE) return { fillType: SHADE_SCALE, fillAngle: shadeAngle((Math.atan2(y, x) * 180) / Math.PI) };
  return { fillType: fill.path === 'shape' || width > WIDEST_CENTER ? SHADE_SHAPE : SHADE_CENTER, fillToLeft: left, fillToTop: top, fillToRight: 1 - right, fillToBottom: 1 - bottom };
}

const shadeAngle = (angle: number): number => (((90 - angle) % 360) + 360) % 360;

export function fillOf(fill: Fill, host: Host, width = 0): ArtProps {
  switch (fill.type) {
    case 'none':
    case 'group': return { fFilled: false }; // of a group without a fill, else `lookOf` has it
    case 'solid': return { fFilled: true, fillType: SOLID, ...colorOf('fillColor', fill.color, host), ...opacity('fillOpacity', fill.color, host) };
    case 'pattern': {
      const media = host.pictures.addMedium({ type: 'image/bmp', data: patternBitmap(fill.preset) });
      return {
        fFilled: true, fillType: PATTERN, ...(media && { fillBlip: media }), ...colorOf('fillColor', fill.foreground, host), ...colorOf('fillBackColor', fill.background, host),
        ...opacity('fillOpacity', fill.foreground, host), ...opacity('fillBackOpacity', fill.background, host),
      };
    }
    case 'image': {
      const media = host.pictures.add(fill.media);
      return media === undefined ? { fFilled: false } : {
        fFilled: true, fillType: fill.tile ? TEXTURE : PICTURE_FILL, fillBlip: media, ...(fill.opacity !== undefined && { fillOpacity: fill.opacity }),
        ...(fill.tile && tileSize(fill, entryOf(host.pictures.media, fill.media ?? '')?.data)), fUseShapeAnchor: fill.rotateWithShape ?? true,
      };
    }
    case 'gradient': {
      const { stops, focus } = folded([...fill.stops].sort((a, b) => a.at - b.at)), first = stops[0]?.color ?? { rgb: 'FFFFFF' }, last = stops.at(-1)?.color ?? first;
      const [from, to] = nearestPair(stops, host) ?? [first, last];
      return {
        fFilled: true, fillFocus: focus, ...colorOf('fillColor', from, host), ...colorOf('fillBackColor', to, host),
        ...opacity('fillOpacity', first, host), ...opacity('fillBackOpacity', last, host),
        ...((stops.length > 2 || stops[0]?.at !== 0 || stops.at(-1)?.at !== 1) && {
          fillShadeColors: artArray(8, stops.map(({ at, color }) => bytes('u4', valueOf(color, host), Math.round(at * 65536)))),
        }),
        ...(fill.path
          ? aroundPoint(fill, width)
          : { fillType: fill.scaled ? SHADE_SCALE : SHADE, fillAngle: shadeAngle(fill.angle ?? 0) }),
        fUseShapeAnchor: fill.rotateWithShape ?? true,
      };
    }
  }
}

// A texture that is not as large as its picture.
function tileSize({ tile: { scaleX = 1, scaleY = 1 } = {} }: ImageFill, data: Uint8Array | undefined): ArtProps {
  const info = scaleX === 1 && scaleY === 1 ? undefined : data && sniff(data);
  if (!info?.width || !info.height) return {};
  const [across, down] = info.dpi ?? [96, 96], size = (pixels: number, dpi: number, scale: number): number => Math.round((pixels / dpi) * 72 * scale * 12700);
  return { fillDztype: EMU, fillWidth: size(info.width, across, scaleX), fillHeight: size(info.height, down, scaleY) };
}

type Stop = Extract<Fill, { type: 'gradient' }>['stops'][number];

// Colors that come back the way they went are written as one half and where it ends, the "focus": programs that only know
// the first and the last color would see a single one.
function folded(stops: readonly Stop[]): { readonly stops: readonly Stop[]; readonly focus: number } {
  const middle = (stops.length - 1) / 2, focus = Math.round((stops[middle]?.at ?? 0) * 100), at = focus / 100;
  const isFolded = focus > 0 && focus < 100 && stops.slice(0, middle).every((stop, i) => {
    const other = stops[stops.length - 1 - i]!;
    return JSON.stringify(stop.color) === JSON.stringify(other.color) && Math.abs(stop.at / at - (1 - other.at) / (1 - at)) < 0.01;
  });
  return isFolded ? { stops: stops.slice(0, middle + 1).map((stop) => ({ ...stop, at: Math.min(1, stop.at / at) })), focus } : { stops, focus: 100 };
}

// Programs that do not know the list of colors, LibreOffice among them, fade from the first to the last. Where those in between
// are quite other ones, they get the two that come closest to the whole. Undefined if the ends do.
const APART = 40, SAMPLES = 32;            // of 255
function nearestPair(stops: readonly Stop[], host: Host): readonly [Color, Color] | undefined {
  if (stops.length < 3) return undefined;
  const colors = stops.map(({ color }) => resolveColor(color, host.colors)), first = colors[0]!, last = colors.at(-1)!;
  if (!stops.some(({ at }, i) => CHANNELS.some((channel) => Math.abs(colors[i]![channel] - first[channel] - (last[channel] - first[channel]) * at) > APART))) return undefined;
  const at = (x: number, channel: Channel): number => {
    const next = stops.findIndex((stop) => stop.at >= x), [a, b] = next < 0 ? [stops.length - 1, stops.length - 1] : [Math.max(0, next - 1), next], width = stops[b]!.at - stops[a]!.at;
    return colors[a]![channel] + (colors[b]![channel] - colors[a]![channel]) * (width > 0 ? (x - stops[a]!.at) / width : 1);
  };
  // The straight line with the least squares, for each of red, green and blue.
  const lines = CHANNELS.map((channel) => {
    let sum = 0, tilt = 0, spread = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const x = (i + 0.5) / SAMPLES, value = at(x, channel);
      [sum, tilt, spread] = [sum + value, tilt + value * (x - 0.5), spread + (x - 0.5) ** 2];
    }
    return { middle: sum / SAMPLES, half: tilt / spread / 2 };
  });
  const color = (side: -1 | 1): Color => ({ rgb: lines.map(({ middle, half }) => Math.round(Math.max(0, Math.min(255, middle + side * half))).toString(16).padStart(2, '0')).join('').toUpperCase() });
  return [color(-1), color(1)];
}
type Channel = 0 | 1 | 2;
const CHANNELS: readonly Channel[] = [0, 1, 2];

function opacity(name: 'fillOpacity' | 'fillBackOpacity' | 'lineOpacity' | 'shadowOpacity', color: Color, host: Host): ArtProps {
  const value = opacityOf(color, host);
  return value < 1 ? { [name]: value } : {};
}

const placeOf = (list: readonly string[], value: string | undefined, usual: number): number => {
  const index = value === undefined ? -1 : list.indexOf(value);
  return index < 0 ? usual : index;
};

export function lineOf(line: Line, host: Host): ArtProps {
  const { fill, width = 0.75, dash, cap, join, miterLimit, compound, align, head, tail } = line;
  if (fill?.type === 'none' || !fill) return { fLine: false };
  const color: Color = fill.type === 'solid' ? fill.color : fill.type === 'gradient' ? fill.stops[0]?.color ?? { rgb: '000000' } : fill.type === 'pattern' ? fill.foreground : { rgb: '000000' };
  const pattern = fill.type === 'pattern' ? host.pictures.addMedium({ type: 'image/bmp', data: patternBitmap(fill.preset) }) : undefined;
  return {
    fLine: true, ...colorOf('lineColor', color, host), ...opacity('lineOpacity', color, host), lineWidth: fromEmu(width),
    ...(fill.type === 'pattern' && pattern && { lineType: PATTERN_LINE, lineFillBlip: pattern, ...colorOf('lineBackColor', fill.background, host) }),
    ...(typeof dash === 'string' && dash !== 'solid' && { lineDashing: placeOf(DASHES, dash, 0) }),
    ...(Array.isArray(dash) && dash.length && { lineDashing: nearestDash(dash), lineDashStyle: artArray(4, dash.map((length) => bytes('u4', Math.max(1, Math.round(length))))) }),
    ...(cap && { lineEndCapStyle: placeOf(CAPS, cap, 2) }), ...(join && { lineJoinStyle: placeOf(JOINS, join, 2) }), ...(join === 'miter' && miterLimit !== undefined && { lineMiterLimit: miterLimit }),
    ...(compound && { lineStyle: placeOf(COMPOUNDS, compound, 0) }), ...(align === 'inside' && { fInsetPen: true }), ...endOf('Start', head), ...endOf('End', tail),
  };
}

// Dashes of one's own win over a preset where both are said, but LibreOffice knows only presets.
function nearestDash(dash: readonly number[]): number {
  const distances = DASHES.map((name) => {
    const lengths = entryOf(DASH_LENGTHS, name);
    if (lengths?.length !== dash.length) return Infinity;
    return lengths.reduce((sum, length, i) => sum + Math.abs(Math.log(length / Math.max(0.1, dash[i]!))), 0);
  });
  const least = Math.min(...distances);
  return least < Infinity ? distances.indexOf(least) : DASHES.indexOf('dash');
}

const endOf = (side: 'Start' | 'End', end: LineEnd | undefined): ArtProps => (!end || end.type === 'none' ? {} : {
  [`line${side}Arrowhead`]: placeOf(ENDS, end.type, 0), [`line${side}ArrowWidth`]: placeOf(END_SIZES, end.width, 1), [`line${side}ArrowLength`]: placeOf(END_SIZES, end.length, 1),
  fArrowheadsOK: true,
});

function shadowOf(shadow: NonNullable<Effects['outerShadow']>, host: Host): ArtProps {
  const { color, blur, distance, direction, scaleX = 1, scaleY = 1, skewX = 0, skewY = 0, align = 'b' } = expandedShadow(shadow), angle = (direction * Math.PI) / 180;
  const x = fromEmu(distance * Math.cos(angle)), y = fromEmu(distance * Math.sin(angle)), preset = presetOf(shadow);
  const base = {
    fShadow: true, ...colorOf('shadowColor', color, host), ...opacity('shadowOpacity', color, host),
    shadowOffsetX: x, shadowOffsetY: y, ...(blur && { shadowSoftness: fromEmu(blur) }),
  };
  const second = preset && secondShadow(shadow);
  if (second) return {
    ...base, ...(second === 2 ? { shadowType: 1 } : { shadowType: 5, pictureDblCrMod: EMBOSS }),
    shadowHighlight: HIGHLIGHT, shadowSecondOffsetX: x * second, shadowSecondOffsetY: y * second,
  };
  if (preset === 11 || preset === 12 || preset === 15 || preset === 16) {
    const sign = preset === 11 || preset === 15 ? 1 : -1;
    return {
      ...base, shadowType: 2, shadowScaleYToX: sign * PROJECTION, shadowScaleYToY: preset < 15 ? 1 : -1,
      shadowOriginX: sign * -0.5, shadowOriginY: 0.5, shadowPerspectiveY: PERSPECTIVE,
    };
  }
  const row = ALIGNS.findIndex((names) => (names as readonly string[]).includes(align)), column = (ALIGNS[row] as readonly string[] | undefined)?.indexOf(align) ?? 1;
  const formed = scaleX !== 1 || scaleY !== 1 || skewX !== 0 || skewY !== 0, slant = (degrees: number): number => Math.tan((degrees * Math.PI) / 180);
  return {
    ...base, shadowType: formed ? 2 : 0, shadowOriginX: (column - 1) / 2, shadowOriginY: ((row < 0 ? 2 : row) - 1) / 2,
    ...(formed && { shadowScaleXToX: scaleX, shadowScaleYToY: scaleY, shadowScaleYToX: slant(skewX) * Math.abs(scaleX), shadowScaleXToY: slant(skewY) * Math.abs(scaleY) }),
  };
}

export function imageOf(image: ImageFill, host: Host): ArtProps {
  const { crop, changes = [] } = image, media = host.pictures.add(image.media);
  const light = changes.find((change) => change.type === 'luminance'), duotone = changes.find((change) => change.type === 'duotone');
  const seeThrough = changes.find((change) => change.type === 'recolor' && change.to.changes?.some(([kind, value]) => kind === 'alpha' && value === 0));
  return {
    ...(seeThrough?.type === 'recolor' && colorOf('pictureTransparent', seeThrough.from, host)), ...(duotone?.type === 'duotone' && colorOf('pictureRecolor', duotone.colors[1], host)),
    ...(media !== undefined && { pib: media }), ...(image.url && { pibName: pathOf(image.url), pibFlags: 0x0a }),
    ...(crop && { cropFromLeft: crop.left, cropFromTop: crop.top, cropFromRight: crop.right, cropFromBottom: crop.bottom }),
    ...(changes.some(({ type }) => type === 'grayscale') && { fPictureGray: true }), ...(changes.some(({ type }) => type === 'threshold') && { fPictureBiLevel: true }),
    ...(light?.type === 'luminance' && {
      ...(light.brightness && { pictureBrightness: light.brightness / 2 }),
      ...(light.contrast && { pictureContrast: light.contrast > 0 ? Math.min(32767, 1 / (1 - Math.min(light.contrast, 0.9999))) : 1 + light.contrast }),
    }),
  };
}

// ---- text ----

const ANCHORS = ['top', 'center', 'bottom'], FLOWS: Readonly<Record<string, ArtProps>> = {
  horizontal: { txflTextFlow: 0 }, eastAsian: { txflTextFlow: 1 }, rotated270: { txflTextFlow: 2 }, rotated90: { txflTextFlow: 3 }, mongolian: { txflTextFlow: 1 }, stacked: { txflTextFlow: 5 }, stackedRtl: { txflTextFlow: 5 },
};

const TURNED: Readonly<Record<number, TextBody['direction']>> = { 90: 'rotated90', 270: 'rotated270' }; // text can only be turned with its lines

// PowerPoint turns the letters instead, knows of other flows only the one of East Asia, and shows text that has any other as if it had none.
const ON_SLIDES: typeof FLOWS = { ...FLOWS, rotated90: { cdirFont: 1 }, rotated270: { cdirFont: 3 }, stacked: { txflTextFlow: 1 }, stackedRtl: { txflTextFlow: 1 } };

export function bodyOf(body: TextBody = {}, onSlides = false): ArtProps {
  const { insetLeft, insetTop, insetRight, insetBottom, anchor, anchorCenter, wrap, rotation = 0, direction, fit } = body;
  const flow = direction === undefined || direction === 'horizontal' ? TURNED[rotation] ?? direction : direction;
  return {
    ...(insetLeft !== undefined && { dxTextLeft: fromEmu(insetLeft) }), ...(insetTop !== undefined && { dyTextTop: fromEmu(insetTop) }),
    ...(insetRight !== undefined && { dxTextRight: fromEmu(insetRight) }), ...(insetBottom !== undefined && { dyTextBottom: fromEmu(insetBottom) }),
    ...((anchor || anchorCenter) && { anchorText: placeOf(ANCHORS, anchor, 0) + (anchorCenter ? 3 : 0) }),
    ...(wrap !== undefined && { WrapText: wrap ? 0 : 2 }), ...(flow && (onSlides ? ON_SLIDES : FLOWS)[flow]), ...(fit && { fFitShapeToText: fit.type === 'shape' }),
  };
}

const TEXT_ALIGN: Readonly<Record<string, number>> = { justify: 0, center: 1, left: 2, start: 2, right: 3, end: 3, distribute: 4 };

function wordArtOf(shape: Shape, host: Host): { readonly type: number; readonly props: ArtProps } | undefined {
  const { warp, scene3d = shape.scene3d } = shape.body ?? {}, paragraphs = shape.text?.blocks.filter(isParagraph) ?? [];
  if (!warp || warp.preset === 'textNoShape' || !paragraphs.length) return undefined;
  const old = writeOldWarp(warp, shape.frame), first = paragraphs.flatMap(({ content }) => content).find(({ text }) => text)?.props ?? {};
  if (!old) return undefined;
  // Letters that say no color are black, unlike a shape that says none.
  const fill = first.fill ?? { type: 'solid' as const, color: first.color ?? { theme: 'tx1' as const } }, line = first.outline === true ? {} : first.outline;
  return {
    type: old.type,
    props: {
      ...Object.fromEntries(old.adjust.map((value, i) => [ADJUSTMENTS[i]!, value])),
      gtextUNICODE: paragraphs.map(({ content }) => content.map(({ text }) => text ?? '').join('')).join('\r\n'),
      gtextFont: first.font?.latin && !first.font.latin.startsWith('+') ? first.font.latin : 'Arial', gtextSize: first.size ?? 36, fGtext: true, gtextFShrinkFit: !shape.body?.fullLines,
      ...(first.bold && { gtextFBold: true }), ...(first.italic && { gtextFItalic: true }), ...(first.underline && first.underline !== 'none' && { gtextFUnderline: true }),
      gtextAlign: TEXT_ALIGN[paragraphs[0]!.props.align ?? 'center'] ?? 1, ...(shape.body?.direction === 'stacked' && { gtextFVertical: true }),
      ...lookOf({ fill, ...(line && { line }), ...((first.effects ?? shape.effects) && { effects: first.effects ?? shape.effects! }), ...(scene3d && { scene3d }) }, host, undefined, { fill: true, line: false }),
    },
  };
}
