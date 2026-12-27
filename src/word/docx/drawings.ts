// Where a drawing stands in the text: wp:inline, as a letter does, or wp:anchor, at a place of its own with the text going
// around it (§20.4.2). What the drawing is comes from core/drawing/ooxml.
import { readGraphic, writeGraphic } from '../../core/drawing/ooxml/drawing.ts';
import { digestOf } from '../../core/drawing/diagram-shapes.ts';
import { requiredBy } from '../../core/drawing/ooxml/frame.ts';
import { bool, defined, fraction, length, toFraction, toLength } from '../../core/drawing/ooxml/values.ts';
import { reachingAround } from '../../core/drawing/ink.ts';
import type { Drawing, ImageFill } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { attribute, child, elements, isElement, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Anchor, AnchorPosition, InlineDrawing } from '../model.ts';
import { keepRaw, restoreRaw, type ReadContext, type WriteContext } from './context.ts';
import { digest, isUnchanged } from './unchanged.ts';

type Sides = { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };

// `beside`: how much there is at the left and at the right where nothing is said.
const readSides = ({ attributes }: XmlElement, top: string, right: string, bottom: string, left: string, { always = false, beside = 0 } = {}): Sides | undefined => {
  const side = (name: string, missing = 0): number => length(entryOf(attributes, name)) ?? missing;
  const sides = { top: side(top), right: side(right, beside), bottom: side(bottom), left: side(left, beside) };
  return always || Object.values(sides).some(Boolean) ? sides : undefined;
};

// ---- reading ----

export function readWordDrawing(element: XmlElement, context: ReadContext): InlineDrawing | undefined {
  const holder = [...elements(element)].findLast(({ name }) => name === 'wp:inline' || name === 'wp:anchor'); // Word goes by the last
  const graphic = child(holder, 'a:graphic');
  if (!holder || !graphic) return undefined;
  const extent = child(holder, 'wp:extent'), effects = child(holder, 'wp:effectExtent');
  const properties = child(holder, 'wp:docPr'), frameProperties = child(holder, 'wp:cNvGraphicFramePr');
  const drawing = readGraphic(graphic, context, {
    ...(properties && { properties }), ...(frameProperties && { frameProperties }),
    width: length(attribute(extent, 'cx')) ?? 0, height: length(attribute(extent, 'cy')) ?? 0,
  });
  return drawing && defined<InlineDrawing>({
    type: 'drawing',
    drawing,
    anchor: holder.name === 'wp:anchor' ? readAnchor(holder) : undefined,
    margin: readSides(holder, 'distT', 'distR', 'distB', 'distL', { beside: holder.name === 'wp:anchor' ? 9 : 0 }),
    overhang: effects && readSides(effects, 't', 'r', 'b', 'l', { always: Boolean(drawing.frame?.rotation) }), // of one that is turned none is an answer too
    canvas: child(graphic, 'a:graphicData', 'lc:lockedCanvas') && { xml: keepRaw(graphic, context), of: digest(onCanvas(drawing), true) },
  });
}

// What stands on it, wherever that is.
const onCanvas = (drawing: Drawing): InlineDrawing => ({ type: 'drawing', drawing });

// As long as it is kept, a locked canvas uses DrawingML paragraphs, even within a Word text box.
export const keepsCanvas = ({ drawing, canvas }: InlineDrawing): boolean => !!canvas && isUnchanged(onCanvas(drawing), canvas, true);

const WRAPS: Readonly<Record<string, Anchor['wrap']>> = {
  'wp:wrapNone': 'none', 'wp:wrapSquare': 'square', 'wp:wrapTight': 'tight', 'wp:wrapThrough': 'through', 'wp:wrapTopAndBottom': 'topAndBottom',
};
const SIDES: Readonly<Record<string, NonNullable<Anchor['wrapSide']>>> = { bothSides: 'both', left: 'left', right: 'right', largest: 'largest' };

function readAnchor(element: XmlElement): Anchor {
  // Positions in percent come with one in points for older versions.
  const placed = new Map<string, XmlElement>(), older = new Map<string, XmlElement>();
  for (const inner of elements(element)) {
    if (inner.name !== 'mc:AlternateContent') placed.set(inner.name, inner);
    else {
      const [choice, fallback] = [child(inner, 'mc:Choice'), child(inner, 'mc:Fallback')];
      for (const position of elements(choice ?? fallback)) placed.set(position.name, position);
      for (const position of elements(choice && fallback)) older.set(position.name, position);
    }
  }
  const wrap = Object.keys(WRAPS).find((name) => placed.has(name)), around = wrap === undefined ? undefined : placed.get(wrap);
  const simple = bool(attribute(element, 'simplePos')) ? placed.get('wp:simplePos') : undefined;
  const at = (name: string, axis: 'x' | 'y'): AnchorPosition => (simple
    ? { relativeTo: 'page', offset: length(attribute(simple, axis)) ?? 0 }
    : { ...(older.has(name) && { offset: readPosition(older.get(name), 'page').offset ?? 0 }), ...readPosition(placed.get(name), axis === 'x' ? 'column' : 'paragraph') });
  const relative = (name: string, percent: string): Anchor['width'] => {
    const size = placed.get(name), part = fraction(textContent(child(size, percent)).trim());
    return part ? { relativeTo: attribute(size, 'relativeFrom') ?? 'page', percent: part } : undefined;
  };
  return defined<Anchor>({
    x: at('wp:positionH', 'x'),
    y: at('wp:positionV', 'y'),
    wrap: wrap === undefined ? 'none' : entryOf(WRAPS, wrap)!,
    wrapSide: entryOf(SIDES, attribute(around, 'wrapText') ?? ''),
    wrapPolygon: readPolygon(child(around, 'wp:wrapPolygon')),
    behind: bool(attribute(element, 'behindDoc')) || undefined,
    z: Number(attribute(element, 'relativeHeight')) || 0,
    overlap: bool(attribute(element, 'allowOverlap')) === false ? false : undefined,
    locked: bool(attribute(element, 'locked')) || undefined,
    inCell: bool(attribute(element, 'layoutInCell')) === false ? false : undefined,
    width: relative('wp14:sizeRelH', 'wp14:pctWidth'),
    height: relative('wp14:sizeRelV', 'wp14:pctHeight'),
  });
}

function readPosition(element: XmlElement | undefined, otherwise: AnchorPosition['relativeTo']): AnchorPosition {
  const relativeTo = (attribute(element, 'relativeFrom') ?? otherwise) as AnchorPosition['relativeTo'];
  const both = child(element, 'mc:AlternateContent'), choice = child(both, 'mc:Choice'), fallback = child(both, 'mc:Fallback'); // some put it in here
  if (both) return { ...(choice && fallback && { offset: readPosition(fallback, relativeTo).offset ?? 0 }), ...readPosition(choice ?? fallback, relativeTo) };
  for (const inner of elements(element)) {
    const text = textContent(inner).trim();
    if (inner.name === 'wp:align') return { relativeTo, align: text as NonNullable<AnchorPosition['align']> };
    if (inner.name === 'wp:posOffset') return { relativeTo, offset: length(text) ?? 0 };
    if (inner.name.startsWith('wp14:pctPos')) return { relativeTo, percent: fraction(text) ?? 0 };
  }
  return { relativeTo, offset: 0 };
}

const POLYGON = 21600; // the box of the drawing, in the units of its polygon
function readPolygon(element: XmlElement | undefined): Anchor['wrapPolygon'] {
  const points = [...elements(element)].map(({ attributes }) => [Number(attributes['x']) / POLYGON || 0, Number(attributes['y']) / POLYGON || 0] as const);
  return points.length > 2 ? points : undefined;
}

// What is in mc:AlternateContent of a run, if it is a drawing. Ink and the newer charts have their picture in the fallback,
// and what comes from a program that is newer than this library is kept beside the picture that stands in for it.
export function readAlternative(chosen: XmlElement | undefined, fallback: XmlElement | undefined, unknown: XmlElement | undefined, context: ReadContext, read: (element: XmlElement) => InlineDrawing | undefined): InlineDrawing | undefined {
  const of = (choice: XmlElement | undefined): InlineDrawing | undefined => {
    const element = [...elements(choice)][0];
    return element && read(element);
  };
  const found = of(chosen);
  if (found) {
    const { drawing } = found;
    if (drawing.type !== 'ink' && drawing.type !== 'chart') return found;
    const instead = of(fallback)?.drawing;
    if (instead?.type !== 'picture') return found;
    const { image, frame } = instead;
    return { ...found, drawing: drawing.type === 'ink' ? { ...drawing, image: { ...image, ...reachingAround(frame, drawing.frame) } } : { ...drawing, standIn: { image, of: digestOf(drawing.chart) } } };
  }
  const instead = of(fallback);
  return instead && unknown ? { ...instead, alternative: { xml: keepRaw(unknown, context), of: digest(instead, true) } } : instead;
}

// ---- writing ----

export function writeWordDrawing(embed: InlineDrawing, context: WriteContext): XmlElement {
  const { drawing, anchor, margin, overhang, canvas } = embed, written = writeGraphic(drawing, context), { properties, frameProperties } = written;
  const graphic = (canvas && keepsCanvas(embed) && restoreRaw(canvas.xml, context).find(isElement)) || written.graphic;
  const { width = 0, height = 0 } = drawing.frame ?? {};
  // Unlike effectExtent, the four wrapping distances are unsigned EMUs.
  const distance = (points = 0) => Math.max(0, Math.min(0xffffffff, toLength(points) ?? 0));
  const distances = { distT: distance(margin?.top), distB: distance(margin?.bottom), distL: distance(margin?.left), distR: distance(margin?.right) };
  const extent = [
    xml('wp:extent', { cx: toLength(Math.max(0, width)), cy: toLength(Math.max(0, height)) }),
    overhang && xml('wp:effectExtent', { l: toLength(overhang.left), t: toLength(overhang.top), r: toLength(overhang.right), b: toLength(overhang.bottom) }),
  ];
  const holder = !anchor
    ? xml('wp:inline', distances, extent, properties, frameProperties, graphic)
    : xml('wp:anchor', {
      ...distances, simplePos: 0, relativeHeight: Math.max(0, Math.round(anchor.z ?? 0)), behindDoc: anchor.behind ? 1 : 0, locked: anchor.locked ? 1 : 0,
      layoutInCell: anchor.inCell === false ? 0 : 1, allowOverlap: anchor.overlap === false ? 0 : 1,
    },
      xml('wp:simplePos', { x: 0, y: 0 }),
      writePosition(anchor.x, 'wp:positionH', 'wp14:pctPosHOffset'), writePosition(anchor.y, 'wp:positionV', 'wp14:pctPosVOffset'),
      extent, writeWrap(anchor), properties, frameProperties, graphic,
      anchor.width && xml('wp14:sizeRelH', { relativeFrom: anchor.width.relativeTo }, xml('wp14:pctWidth', null, String(toFraction(anchor.width.percent)))),
      anchor.height && xml('wp14:sizeRelV', { relativeFrom: anchor.height.relativeTo }, xml('wp14:pctHeight', null, String(toFraction(anchor.height.percent)))));
  return withAlternatives(xml('w:drawing', null, holder), drawing, context);
}

// The picture of a drawing for the programs that do not know its kind, unless it is older than the drawing.
const pictureOf = (drawing: Drawing): ImageFill | undefined => (drawing.type === 'ink' || drawing.type === 'object' ? drawing.image
  : drawing.type === 'chart' && drawing.standIn?.of === digestOf(drawing.chart) ? drawing.standIn.image : undefined);

// Shapes and groups came with Word 2010, which reads them only as one of two versions.
function withAlternatives(written: XmlElement, drawing: Drawing, context: WriteContext): XmlElement {
  const content = child(written.children.find(isElement), 'a:graphic', 'a:graphicData')?.children.find(isElement);
  const prefix = content?.name.slice(0, content.name.indexOf(':'));
  const needs = content?.name === 'wpc:wpc' || prefix === 'wps' || prefix === 'wpg' ? prefix
    : prefix === 'w14' ? 'wpi' : requiredBy(xml('graphicFrame', null, child(written.children.find(isElement), 'a:graphic')), drawing);
  if (!needs) return written;
  const image = pictureOf(drawing);
  const instead = image && writeWordDrawing({ type: 'drawing', drawing: { type: 'picture', id: drawing.id, name: drawing.name ?? '', ...(drawing.frame && { frame: drawing.frame }), image } }, context);
  return xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: needs }, written), instead && xml('mc:Fallback', null, instead));
}

function writePosition({ relativeTo, align, offset, percent }: AnchorPosition, name: string, inPercent: string): XmlElement {
  const position = (content: XmlElement): XmlElement => xml(name, { relativeFrom: relativeTo }, content);
  if (percent !== undefined) {
    return xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'wp14' }, position(xml(inPercent, null, String(toFraction(percent))))),
      xml('mc:Fallback', null, position(xml('wp:posOffset', null, String(toLength(offset ?? 0))))));
  }
  return position(align ? xml('wp:align', null, align) : xml('wp:posOffset', null, String(toLength(offset ?? 0))));
}

const BOX = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]] as const;
function writeWrap({ wrap, wrapSide = 'both', wrapPolygon }: Anchor): XmlElement {
  const name = Object.keys(WRAPS).find((element) => entryOf(WRAPS, element) === wrap)!;
  const wrapText = Object.keys(SIDES).find((word) => entryOf(SIDES, word) === wrapSide);
  if (wrap === 'none' || wrap === 'topAndBottom') return xml(name);
  if (wrap === 'square') return xml(name, { wrapText });
  const points = (wrapPolygon ?? BOX).map(([x, y]) => ({ x: Math.round(x * POLYGON), y: Math.round(y * POLYGON) }));
  return xml(name, { wrapText }, xml('wp:wrapPolygon', { edited: 0 }, points.map((point, i) => xml(i ? 'wp:lineTo' : 'wp:start', point))));
}

