// What a shape says in the words of Excalidraw. It is asked twice: of the shape as it is now, and of the one that its element was
// read as. What differs is what somebody has changed, and all else stays as the element had it.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { flatten, outlineBounds } from '../../core/drawing/geometry/path.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import { wayOf } from '../edit/bends.ts';
import { frameOf, isLine, pointOnPage } from '../edit/frames.ts';
import { holdOf } from '../edit/glue.ts';
import { placeOf } from '../formula/parse.ts';
import { penOf, roughnessOf } from '../layout/board.ts';
import { headOf } from '../layout/heads.ts';
import type { VisioField } from '../model.ts';
import { colorAt } from '../resolve/colors.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { fieldText, type PageSize } from '../resolve/pages.ts';
import { isContainer } from '../resolve/relations.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { resolvedText, textBody } from '../resolve/text.ts';
import { toPage } from '../resolve/transform.ts';
import { ADAPTIVE, PROPORTIONAL, type Kind, type Spot } from './elements.ts';
import { fontId } from './fonts.ts';

export { look as lookIn };
export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };
export type Props = Readonly<Record<string, Json>>;
export interface Place { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly angle: number } // its top left as it stands before it is turned about its middle
// `middle`, `width` and `height` are of the block that it stands in.
export interface SaidText { readonly text: string; readonly props: Props; readonly middle: Spot; readonly width: number; readonly height: number; readonly grows: boolean }
export interface Said {
  readonly kind: Kind;
  readonly place: Place;
  readonly spots?: readonly Spot[];        // of a line, on the page, as they are before they are turned
  readonly curved?: boolean;
  readonly props: Props;
  readonly label?: SaidText;               // of a text element: what it says
  readonly aside?: SaidText;               // a text that does not stand in it
  readonly lost?: string;                  // what of its look there is no word for
}

const UNIT = 0.75;                         // points
const near = (value: number, places = 1e4): number => Math.round(value * places) / places || 0;
export const inUnits = ([x, y]: readonly [number, number]): Spot => [x / UNIT, y / UNIT];

// ---- the look ----

const DASHED = new Set([2, 9, 16, 23]), DOTTED = new Set([3, 10, 17]), CROSSED = new Set([3, 4, 23, 24]), ZIGZAG = 22, SHADED = 25;

interface Ink { readonly rgb: string; readonly alpha: number }
const inkOf = (color: Color | undefined): Ink => { const [red, green, blue, alpha] = resolveColor(color ?? { rgb: '000000' }); return { rgb: `#${toHex([red, green, blue, 1]).toLowerCase()}`, alpha }; };
// How much of a thing one sees is one number there, and what of it is still more transparent says so in its color.
const colorText = ({ rgb, alpha }: Ink, whole: number): string => { const own = whole > 0 ? Math.min(1, alpha / whole) : 1; return own > 0.997 ? rgb : rgb + Math.round(own * 255).toString(16).padStart(2, '0'); };

function look(view: SheetView, kind: Kind): { readonly props: Props; readonly lost?: string } {
  const line = view.number('LinePattern', 1), fill = view.number('FillPattern'), isShaded = view.is('FillGradientEnabled') || fill >= SHADED, lined = line ? inkOf(colorAt(view, 'LineColor', 'LineColorTrans')) : undefined, filled = fill ? inkOf(isShaded ? shade(view) : colorAt(view, 'FillForegnd', 'FillForegndTrans')) : undefined;
  const whole = Math.max(lined?.alpha ?? 0, filled?.alpha ?? 0), seen = (ink: Ink | undefined): Ink | undefined => (ink && (ink.alpha > 0.001 || whole < 0.001) ? ink : undefined), stroke = seen(lined), ground = seen(filled), seed = view.number('SketchSeed'), width = view.number('LineWeight') * 96;
  const opacity = kind === 'image' ? 1 - view.number('Transparency') : stroke || ground ? whole : undefined; // of what cannot be seen it says nothing
  const lost = isShaded ? 'a shading from one color to another' : line && !DASHED.has(line) && !DOTTED.has(line) && line !== 1 ? 'how a line is dashed' : view.is('ShdwPattern') || view.is('GlowSize') ? 'shadows and the like' : undefined;
  return {
    props: {
      strokeColor: stroke ? colorText(stroke, whole) : 'transparent', backgroundColor: ground ? colorText(ground, whole) : 'transparent',
      ...(ground && { fillStyle: isShaded || fill === 1 ? 'solid' : fill === ZIGZAG ? 'zigzag' : CROSSED.has(fill) ? 'cross-hatch' : 'hachure' }),
      strokeWidth: near(width) || (stroke ? 1 : 0), ...(stroke && { strokeStyle: line === 1 ? 'solid' : DOTTED.has(line) ? 'dotted' : 'dashed' }), roughness: near(roughnessOf(view)), ...(opacity !== undefined && { opacity: near(opacity * 100, 100) }), ...(seed && { seed }),
    }, ...(lost !== undefined && { lost }),
  };
}

// One color for a shading: half way between its first and its last.
function shade(view: SheetView): Color {
  const stops = view.is('FillGradientEnabled') ? view.rows('FillGradient').map((row) => colorAt(view, placeOf('GradientStopColor', 'FillGradient', row), placeOf('GradientStopColorTrans', 'FillGradient', row))) : [];
  const [a, b] = [stops[0] ?? colorAt(view, 'FillForegnd', 'FillForegndTrans'), stops.at(-1) ?? colorAt(view, 'FillBkgnd', 'FillBkgndTrans')].map((color) => resolveColor(color ?? { rgb: 'FFFFFF' })) as [ReturnType<typeof resolveColor>, ReturnType<typeof resolveColor>];
  const alpha = (a[3] + b[3]) / 2;
  return { rgb: toHex([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, 1]), ...(alpha < 1 && { changes: [['alpha', alpha]] }) };
}

const CORNER = 32;
function roundness(view: SheetView, kind: Kind, isCurved: boolean): Json {
  if (kind === 'line' || kind === 'arrow' || kind === 'pen') return isCurved ? { type: PROPORTIONAL } : null;
  const value = view.number('Rounding') * 96;
  if (!(value > 0)) return null;
  if (kind !== 'box' && kind !== 'web' && kind !== 'image') return { type: PROPORTIONAL };
  return /Width|Height/i.test(view.find(placeOf('Rounding'))?.formula ?? '') ? { type: PROPORTIONAL } : { type: ADAPTIVE, ...(Math.abs(value - CORNER) > 0.01 && { value: near(value) }) };
}

function linkOf(view: SheetView): string | null {
  const [row] = view.rows('Hyperlink');
  if (row === undefined) return null;
  return view.string(placeOf('Address', 'Hyperlink', row)) || (view.string(placeOf('SubAddress', 'Hyperlink', row)) && `#${view.string(placeOf('SubAddress', 'Hyperlink', row))}`) || null;
}
export const commonOf = (view: SheetView): Props => ({ link: linkOf(view), locked: view.is('LockMoveX') && view.is('LockMoveY') });

// ---- texts ----

const ALIGNS: Readonly<Record<string, string>> = { center: 'center', distribute: 'center', end: 'right', right: 'right' }, ANCHORS: Readonly<Record<string, string>> = { top: 'top', bottom: 'bottom' };

export const lettersIn = (view: SheetView, text: RichText): string => plainText(text, (embed) => (embed.type === 'field' ? fieldText(view, embed as VisioField) : '')).replace(/[\v\f\r]/g, '\n').replace(/\t/g, '    ');
const hasLetters = (view: SheetView): boolean => view.text !== undefined && !view.is('HideText') && lettersIn(view, view.text) !== '';

export function textOf(view: SheetView, page: PageSize): { readonly said: SaidText; readonly isMixed: boolean } | undefined {
  const own = view.text;
  if (!own || !hasLetters(view)) return undefined;
  const paragraphs = resolvedText(view, own).blocks.filter(isParagraph), looks = paragraphs.flatMap(({ content }) => content.map(({ props }) => props)), first = paragraphs.find(({ content }) => content.length), props = first?.content[0]?.props ?? {}, size = props.size ?? 12, color = inkOf(props.color), spacing = first?.props.lineSpacing;
  const line = !spacing ? 1.2 : 'multiple' in spacing ? spacing.multiple * 1.2 : ('exactly' in spacing ? spacing.exactly : spacing.atLeast) / size, anchor = textBody(view).anchor ?? 'center', wide = view.number('TxtWidth', view.number('Width')), high = view.number('TxtHeight', view.number('Height'));
  const x = view.number('TxtPinX', view.number('Width') / 2) + wide / 2 - view.number('TxtLocPinX', wide / 2), y = view.number('TxtPinY', view.number('Height') / 2) + high / 2 - view.number('TxtLocPinY', high / 2);
  return {
    said: {
      text: lettersIn(view, own), width: wide * page.scale / UNIT, height: high * page.scale / UNIT, middle: inUnits(pointOnPage(toPage(view, { x, y }), page)), grows: /^\s*TEXTWIDTH\(/i.test(view.find(placeOf('Width'))?.formula ?? ''),
      props: { fontSize: near(size / UNIT), fontFamily: fontId(props.font?.latin ?? ''), textAlign: entryOf(ALIGNS, String(first?.props.align)) ?? 'left', verticalAlign: entryOf(ANCHORS, anchor) ?? 'middle', lineHeight: near(line), strokeColor: color.alpha > 0 ? color.rgb : 'transparent', opacity: near(color.alpha * 100, 100) },
    },
    isMixed: looks.some((one) => one.bold || one.italic || one.underline || one.strike || one.size !== props.size || one.font?.latin !== props.font?.latin || inkOf(one.color).rgb !== color.rgb),
  };
}

// ---- what it is ----

const isAt = (points: readonly Spot[], wanted: readonly Spot[]): boolean => points.length === wanted.length && wanted.every(([u, v]) => points.some(([x, y]) => Math.abs(x - u) < 1e-3 && Math.abs(y - v) < 1e-3));
const CORNERS: readonly Spot[] = [[0, 0], [1, 0], [1, 1], [0, 1]], POINTS: readonly Spot[] = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];

const THIN = 1e-3;                         // points: such a shape is a line to look at

// Which of the plain outlines it has, as large as the shape is.
function plainOutline(view: SheetView): 'box' | 'ellipse' | 'diamond' | 'none' | undefined {
  const outlines = outlinesOf(view, 72, true), [first] = outlines, width = view.number('Width') * 72, height = view.number('Height') * 72;
  if (!first) return 'none';
  if (outlines.length > 1) return undefined;
  if (!(width > THIN) || !(height > THIN)) return view.rows('Geometry1').length === 1 ? 'ellipse' : isFlat(view) ? 'box' : undefined;
  const lines = flatten(first.path, Math.min(0.05, width / 500, height / 500)), [line] = lines;
  if (lines.length !== 1 || !line?.closed) return undefined;
  const points = line.points.map(([x, y]): Spot => [x / width, y / height]);
  if (isAt(points, CORNERS)) return 'box';
  if (isAt(points, POINTS)) return 'diamond';
  const box = outlineBounds(first.path);
  return points.length > 8 && Math.abs(box.width - width) < 0.01 * width && Math.abs(box.height - height) < 0.01 * height && points.every(([x, y]) => Math.abs(Math.hypot(x * 2 - 1, y * 2 - 1) - 1) < 0.02) ? 'ellipse' : undefined;
}
// One without any height, which was a rectangle.
const isFlat = (view: SheetView): boolean => { const rows = view.rows('Geometry1'); return rows.length === 5 && rows.every((row) => /^Rel(?:Move|Line)To$/.test(view.rowType('Geometry1', row) ?? '')); };

const CORNERED = new Set([2, 16]), NEVER = 2;
const isCorner = (spots: readonly Spot[]): boolean => spots.every(([x, y], i) => i === 0 || Math.abs(x - spots[i - 1]![0]) < 0.01 || Math.abs(y - spots[i - 1]![1]) < 0.01);

export function kindOfShape(view: SheetView, was?: Kind): Kind | undefined {
  if (view.type === 'guide') return undefined;
  if (view.image?.media !== undefined) return 'image';
  if (isLine(view)) {
    if (!wayOf(view)) return undefined;
    const isPlain = !view.is('BeginArrow') && !view.is('EndArrow') && !(hasLetters(view)), isFree = !holdOf(view, 'Begin') && !holdOf(view, 'End') && view.number('ObjType') !== 2;
    return isPlain && (was === 'line' || isFree) ? 'line' : 'arrow';
  }
  if (isContainer(view)) return 'frame';
  if (penOf(view) && wayOf(view)) return 'pen';
  if (was === 'line' && wayOf(view) && isStraight(view)) return 'line';
  const outline = plainOutline(view), isBare = outline === 'none' || (!view.number('LinePattern', 1) && !view.is('FillPattern'));
  if (was === 'web' || was === 'image') return outline === 'box' ? was : undefined;
  if (was !== undefined && was === outline) return was;
  if (isBare && hasLetters(view)) return 'text';
  if (was === 'text' && isBare) return 'text';
  if (outline && outline !== 'none') return outline;
  return outline === undefined && view.sections().filter((name) => /^Geometry\d+$/.test(name)).length === 1 && wayOf(view) && isStraight(view) ? 'line' : undefined;
}
// Whether its pieces are straight, or curves such as a line there has.
const isStraight = (view: SheetView): boolean => view.rows('Geometry1').every((row) => /^(?:Rel)?(?:MoveTo|LineTo|CubBezTo)$|^PolylineTo$/.test(view.rowType('Geometry1', row) ?? 'LineTo'));

// ---- all of it ----

const placeOfFrame = (view: SheetView, page: PageSize) => {
  const { x, y, width, height, rotation = 0, flipH = false, flipV = false } = frameOf(view, page);
  return { place: { x: x / UNIT, y: y / UNIT, width: width / UNIT, height: height / UNIT, angle: rotation * Math.PI / 180 }, flipH, flipV };
};

export function saidOf(view: SheetView, page: PageSize, kind: Kind): Said {
  const { place, flipH, flipV } = placeOfFrame(view, page), text = textOf(view, page), own = commonOf(view);
  if (kind === 'frame') return { kind, place, props: { ...own, name: text?.said.text || null } };
  if (kind === 'text') return { kind, place, props: own, ...(text && { label: text.said }), ...(text?.isMixed && { lost: 'letters that look different from others in the same text' }) };
  const { props, lost = text?.isMixed ? 'letters that look different from others in the same text' : undefined } = look(view, kind), more = lost !== undefined && { lost };
  if (kind === 'line' || kind === 'arrow' || kind === 'pen') {
    const { points, curved } = wayOf(view)!, isAny = isLine(view), width = view.number('Width'), height = view.number('Height');
    const spots = isAny ? points.map((point) => inUnits(pointOnPage(toPage(view, point), page))) : points.map(({ x, y }): Spot => [place.x + (width ? (flipH ? width - x : x) / width : 0) * place.width, place.y + (height ? (flipV ? y : height - y) / height : 0) * place.height]);
    const isElbow = kind === 'arrow' && !curved && !CORNERED.has(view.number('ShapeRouteStyle')) && view.number('ConFixedCode') !== NEVER && view.number('ObjType') === 2 && isCorner(spots), pen = kind === 'pen' ? penOf(view) : undefined;
    return {
      kind, place: isAny ? { x: spots[0]![0], y: spots[0]![1], width: 0, height: 0, angle: 0 } : place, spots, curved,
      props: {
        ...own, ...props, ...(kind !== 'pen' && { roundness: roundness(view, kind, curved), startArrowhead: headOf(view.number('BeginArrow')) ?? null, endArrowhead: headOf(view.number('EndArrow')) ?? null }), ...(kind === 'arrow' && { elbowed: isElbow }),
        ...(pen && { simulatePressure: !pen.pressures && !pen.even, pressures: pen.pressures?.map((one) => near(one, 1000)) ?? [], ...(pen.even && { strokeOptions: { variability: 'constant', streamline: 0.5 } }) }),
      },
      ...(text && (kind === 'arrow' ? { label: text.said } : { aside: text.said })), ...more,
    };
  }
  if (kind === 'image') return { kind, place, props: { ...own, opacity: props['opacity']!, roundness: roundness(view, kind, false), scale: [flipH ? -1 : 1, flipV ? -1 : 1], ...cropOf(view) }, ...(text && { aside: text.said }), ...more };
  return { kind, place, props: { ...own, ...props, roundness: roundness(view, kind, false) }, ...(kind !== 'web' && text && (isIn(text.said, place) ? { label: text.said } : { aside: text.said })), ...more };
}

// Whether the middle of a text is in the shape that it is of.
function isIn({ middle: [x, y] }: SaidText, { x: left, y: top, width, height, angle }: Place): boolean {
  const dx = x - left - width / 2, dy = y - top - height / 2, cos = Math.cos(angle), sin = Math.sin(angle);
  return Math.abs(dx * cos + dy * sin) <= width / 2 + 1 && Math.abs(dy * cos - dx * sin) <= height / 2 + 1;
}

// Which part of a picture one sees, by parts of it from its top left.
function cropOf(view: SheetView): Props {
  const width = view.number('Width'), height = view.number('Height'), wide = view.number('ImgWidth', width), high = view.number('ImgHeight', height), x = view.number('ImgOffsetX'), y = view.number('ImgOffsetY');
  if (!(wide > 0) || !(high > 0)) return { shown: null };
  const shown = [-x / wide, (high + y - height) / high, width / wide, height / high].map((value) => near(value, 1e6));
  return { shown: Math.abs(shown[0]!) < 1e-5 && Math.abs(shown[1]!) < 1e-5 && Math.abs(shown[2]! - 1) < 1e-5 && Math.abs(shown[3]! - 1) < 1e-5 ? null : shown };
}
