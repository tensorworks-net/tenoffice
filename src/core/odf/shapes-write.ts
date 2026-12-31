// `Drawing` → shapes, frames and groups (§10).
import { entryOf } from '../entries.ts';
import type { OdfOutput } from './output.ts';
import { withBackdrop, withRoom } from '../drawing/backdrop.ts';
import { subpaths } from '../drawing/geometry/path.ts';
import { frameInParent, frameMatrix, transformPath } from '../drawing/geometry/transform.ts';
import { resolveGeometry } from '../drawing/geometry/shape.ts';
import { pictureOfInk } from '../drawing/ink.ts';
import { drawnShapes } from '../drawing/diagram-shapes.ts';
import type { CustomGeometry, Drawing, Fill, Frame, Group, ImageFill, Line, ObjectFrame, Picture, Shape, TextBody } from '../drawing/model.ts';
import { withEditedCharts } from '../drawing/object-charts.ts';
import { DEFAULT_LINE_WIDTH } from '../drawing/geometry/reach.ts';
import { fontOf } from '../drawing/paint/look.ts';
import { intersects, pathBounds } from '../paint/bounds.ts';
import { transformPoint } from '../paint/scene.ts';
import { readZip } from '../package/zip.ts';
import { xml, type XmlElement } from '../package/xml.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../text/properties.ts';
import { isParagraph, type RichText } from '../text/text.ts';
import { formatBorder, fromLine } from './borders.ts';
import { writeChart } from './charts-write.ts';
import type { OdfTarget } from './context.ts';
import { shapePresets, writeEnhanced, writeWarp } from './enhanced.ts';
import { writeExtrusion } from './extrusion.ts';
import { pictureSize } from './fills.ts';
import { formulaOf, writeFormula } from './formulas.ts';
import { customFrame, unionOf, writeFrame } from './frames.ts';
import { KEPT_INSIDE, LISTENERS, parseKept, PDF, restoreElement } from './kept.ts';
import { tellLosses } from './losses.ts';
import { CORNER_ROOM, pastCorners, WASHED_OUT, writeGraphicStyle } from './look.ts';
import { MIME, OdfFile } from './package.ts';
import { writeParagraph } from './paragraph.ts';
import { formatPath } from './paths.ts';
import { plainLook, type PlainLook } from './resolve.ts';
import { renameTables, writeDrawingTable } from './tables.ts';
import { round, toLength, toPercent } from './values.ts';

type Attributes = Readonly<Record<string, string | undefined>>;

export interface Place {
  readonly attributes?: Attributes;        // of the element: its anchor, its layer
  readonly placeholder?: Attributes;       // what it is one for, which only frames can say
  readonly style?: Attributes;             // more graphic properties: how text runs around it
  readonly family?: 'graphic' | 'presentation';
  readonly parent?: string | undefined;    // the style it is based on
  readonly box?: Attributes;               // of the text box in a frame: the next one in its chain
  readonly inFlow?: boolean;               // text runs around it, or it stands in the line
}

// What frames in text are based on. LibreOffice takes those that name none for shapes that only look like frames.
const FRAME_STYLES: Readonly<Record<string, string>> = { shape: 'Frame', picture: 'Graphics', ink: 'Graphics' };
export const frameStyle = (wanted: string, out: OdfOutput): string => out.define(wanted, (name) => xml('style:style', { 'style:name': name, 'style:family': 'graphic' }));

const HUNDREDTHS = 2540 / 72; // of a millimeter, to the point
const EMPTY: Frame = { x: 0, y: 0, width: 0, height: 0 };

export function writeDrawing(given: Drawing, target: OdfTarget, place: Place = {}): XmlElement | undefined {
  tellLosses(given, target);
  const drawing = withEditedCharts(given), element = write(drawing, target, place), { link } = drawing;
  if (!element || !link || !(target.inText || target.inSheets)) return element;
  const href = link.url ?? (link.anchor === undefined ? undefined : `#${link.anchor}`);
  return href === undefined ? element : xml('draw:a', { 'xlink:href': href, 'xlink:type': 'simple', 'office:target-frame-name': link.target, 'office:name': link.tooltip }, element);
}

function write(drawing: Drawing, target: OdfTarget, place: Place): XmlElement | undefined {
  switch (drawing.type) {
    case 'shape': {
      const { fill, line } = plainLook(drawing, target.theme), formula = formulaOf({ ...drawing, ...(fill && { fill }), ...(line && { line }) }, target.textSize?.(drawing));
      return formula ? frameOf(drawing, target, place, BARE, [writeFormula(formula, target.out)], formula.frame) : writeShape(drawing, target, place);
    }
    case 'picture': return writePicture(drawing, target, place);
    case 'group': return writeGroup(drawing, target, place);
    case 'table': return frameOf(drawing, target, place, {}, [writeDrawingTable(drawing, target)]);
    case 'chart': {
      const { width, height } = drawing.frame ?? EMPTY;
      return frameOf(drawing, target, place, BARE, [target.out.object('chart', writeChart(drawing.chart, { width, height }, target))]);
    }
    case 'object': return writeObject(drawing, target, place);
    case 'ink': return drawing.image && frameOf(drawing, target, place, BARE, writeImages(drawing.image, target), pictureOfInk(drawing)?.frame);
    case 'diagram': {
      const shapes = drawnShapes(drawing) ?? target.diagram?.(drawing)?.shapes;
      if (!shapes?.length) return undefined;
      const { shapes: _, parts: __, background: ___, content: ____, drawn: _____, ...base } = drawing, frame = base.frame ?? unionOf(shapes.flatMap((shape) => shape.frame ?? []));
      const group: Group = { ...base, type: 'group', frame, inner: { ...EMPTY, width: frame.width, height: frame.height }, children: shapes };
      return writeGroup(target.inText ? withRoom({ ...group, children: shapes.map(withOwnFont) }) : group, target, place);
    }
  }
}

// The text of a diagram has the theme's font, also where the text of the document around it has another one.
function withOwnFont(drawing: Drawing): Drawing {
  if (drawing.type === 'group') return { ...drawing, children: drawing.children.map(withOwnFont) };
  if (drawing.type !== 'shape' || !drawing.text) return drawing;
  const font = fontOf(drawing.style?.font?.role ?? 'minor');
  const blocks = drawing.text.blocks.map((block) => (isParagraph(block) ? { ...block, mark: { ...font, ...block.mark }, content: block.content.map((inline) => ({ ...inline, props: { ...font, ...inline.props } })) } : block));
  return { ...drawing, text: { ...drawing.text, blocks } };
}

// ---- what all of them have ----

const EVENTS: Readonly<Record<string, string>> = { nextslide: 'next-page', previousslide: 'previous-page', firstslide: 'first-page', lastslide: 'last-page', endshow: 'stop', lastslideviewed: 'last-visited-page' };

// Of what was kept of a drawing from a file of this kind
const keptInside = ({ extra }: Drawing, isWanted: (name: string) => boolean): readonly XmlElement[] =>
  (extra && /^<(office:event-listeners|draw:(image-map|contour)|loext:(signatureline|qrcode))/.test(extra) ? parseKept(extra).filter(({ name }) => isWanted(name)) : []);

function eventsOf(drawing: Drawing, { inText, inSheets, anchorOf }: OdfTarget): XmlElement | undefined {
  const { link } = drawing;
  if (!link) return keptInside(drawing, (name) => name === LISTENERS)[0];
  if (inText || inSheets) return undefined;
  const { url, anchor, action } = link, known = action && entryOf(EVENTS, action), href = url ?? (anchor === undefined ? undefined : `#${anchorOf?.(anchor) ?? anchor}`);
  if (!known && href === undefined) return undefined;
  return xml('office:event-listeners', null, xml('presentation:event-listener', {
    'script:event-name': 'dom:click', 'presentation:action': known || 'show', ...(!known && { 'xlink:href': href, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onRequest' }),
  }));
}

const about = ({ title, description }: Drawing): (XmlElement | undefined)[] => [title ? xml('svg:title', null, title) : undefined, description ? xml('svg:desc', null, description) : undefined];
const PROTECTED: Readonly<Record<string, string>> = { move: 'position', resize: 'size', text: 'content' };

// Only frames may be so many percent of the page.
const sharesOf = (attributes: Attributes = {}): Attributes => Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name.replace(/^style:rel-/, 'loext:rel-'), value]));

function commonAttributes({ id, name, hidden }: Drawing, target: OdfTarget, place: Place, isFrame = false): Attributes {
  const own = target.idOf(id);
  return { ...(isFrame ? place.attributes : sharesOf(place.attributes)), 'draw:name': name, 'xml:id': own, 'draw:id': own, 'draw:display': hidden ? 'none' : undefined };
}

interface Styled { readonly look?: Omit<PlainLook, 'text'>; readonly body?: TextBody | undefined; readonly lineHeight?: ParagraphProps['lineHeight']; readonly more?: Attributes }

function styleOf(drawing: Drawing, target: OdfTarget, place: Place, { look = {}, body, lineHeight, more }: Styled): Attributes {
  const { out, book } = target, { family = 'graphic', parent } = place;
  const words = drawing.locks?.flatMap((lock) => entryOf(PROTECTED, lock) ?? []);
  const { graphic, paragraph } = writeGraphicStyle({ ...look, ...(body && { body }), ...(drawing.frame && { size: drawing.frame }) }, out, {
    ...more, ...place.style, 'style:protect': words?.length ? words.join(' ') : undefined, 'loext:decorative': drawing.decorative ? 'true' : undefined,
  });
  // All else that there is to say of its text its paragraphs say themselves: see textLayers.
  const lines = lineHeight && writeParagraph({ lineHeight }, { rgb: out.rgb.bind(out) }), both = lines ? { ...lines, attributes: { ...lines.attributes, ...paragraph?.attributes } } : paragraph;
  return { [family === 'presentation' ? 'presentation:style-name' : 'draw:style-name']: book.style(family, [graphic, both], { parent }) };
}

// A frame, whose descriptions come last.
function frameOf(drawing: Drawing, target: OdfTarget, place: Place, styled: Styled, content: readonly (XmlElement | undefined)[], frame = drawing.frame ?? EMPTY, omit: readonly string[] = []): XmlElement {
  const box = Object.fromEntries(Object.entries(writeFrame(frame)).filter(([name]) => !omit.includes(name)));
  const based = place.inFlow ? { ...place, parent: frameStyle(FRAME_STYLES[drawing.type] ?? 'OLE', target.out) } : place;
  // Of pictures it is seen, and of texts and tables only kept.
  const mirror = [frame.flipV && 'vertical', frame.flipH && 'horizontal'].filter(Boolean).join(' '), mirrored = mirror ? { ...styled, more: { ...styled.more, 'style:mirror': mirror } } : styled;
  return xml('draw:frame', { ...styleOf(drawing, target, based, mirrored), ...place.placeholder, ...commonAttributes(drawing, target, place, true), ...box }, content, eventsOf(drawing, target), keptInside(drawing, (kept) => kept === 'draw:image-map'), about(drawing), keptInside(drawing, (kept) => kept !== 'draw:image-map' && KEPT_INSIDE.has(kept)));
}

// ---- shapes ----

const TWIPS = 20; // in a point

const NOTHING = { type: 'none' } as const;
// Where nothing is said LibreOffice draws its blue line around a frame.
const BARE: Styled = { look: { fill: NOTHING, line: { fill: NOTHING } } };

export function writeShape(shape: Shape, target: OdfTarget, place: Place): XmlElement | undefined {
  const { geometry, text, connector, placeholder } = shape, frame = shape.frame ?? EMPTY, preset = geometry && 'preset' in geometry ? geometry.preset : undefined;
  const { text: defaults, ...theme } = plainLook(shape, target.theme);
  if (placeholder?.type === 'slideImage') return xml('draw:page-thumbnail', { ...styleOf(shape, target, place, { ...(theme.line && { look: { line: theme.line } }) }), ...place.placeholder, ...commonAttributes(shape, target, place), ...writeFrame(frame) }, about(shape));
  // What says nothing has nothing: but in OpenDocument it would have the default's, and lines be as thin as can be.
  const look = shape.placeholder && place.parent ? theme : { fill: NOTHING, ...theme, line: { fill: NOTHING, width: DEFAULT_LINE_WIDTH, ...theme.line } };
  const body = bodyOf(shape), depth = writeExtrusion(theme.scene3d, target.out.rgb.bind(target.out)), styled: Styled = {
    look, body, lineHeight: lineHeightOf(shape, target), more: { ...(shape.backgroundFill && { 'loext:fill-use-slide-background': 'true', 'draw:fill': 'none' }), ...depth?.graphic },
  };
  const paragraphs = (inFrame = false): readonly XmlElement[] => (text ? target.text(text, target, { drawing: shape, defaults, ...(inFrame && { inFrame }) }) : []);
  const chain = shape.textFlow && target.frameNames?.get(shape.textFlow);
  if (chain) return textBox({ ...shape, name: chain.name }, frame, styled, paragraphs(place.inFlow), target,
    { ...place, ...(chain.next && { box: { ...place.box, 'draw:chain-next-name': chain.next } }) });
  const around = (name: string, more: Attributes, last?: XmlElement, holds = false): XmlElement =>
    xml(name, { ...styleOf(shape, target, holds ? { ...place, parent: frameStyle('Frame', target.out) } : place, styled), ...commonAttributes(shape, target, place), ...more }, about(shape), eventsOf(shape, target),
      holds ? paragraphs(true).map((element) => renameTables(element, 'loext')) : paragraphs(), last);

  const isLine = /^(line|straightConnector1|(bent|curved)Connector\d)$/.test(preset ?? '');
  if (connector ? !text || text.blocks.every(isParagraph) : isLine && !shown(text)) {
    const line = lineOf(shape, frame, preset, target);
    if (line) return around(connector ? 'draw:connector' : 'draw:line', line);
  }
  if (body?.warp && text) {
    const warped = writeWarp(body.warp, frame);
    if (warped && [theme.fill, theme.line?.fill].some((fill) => fill && fill.type !== 'none')) target.out.warn('The fill and the outline of shapes with WordArt are left out');
    if (warped) return wordArt(shape, warped, target, place, defaults);
    if (shown(text) && body.warp.preset !== 'textNoShape') target.out.warn('WordArt in some forms is written as plain text');
  }
  const boxy = preset === undefined ? !geometry : preset === 'rect' || preset === 'roundRect';
  // An empty graphic placeholder carries its clip polygon on the frame. When it
  // holds a picture, the caption belongs inside draw:image after the image data.
  if (place.placeholder?.['presentation:class'] === 'graphic' && !depth) {
    const clip = pictureClip(geometry, frame), { fill } = look;
    if (clip && place.placeholder['presentation:placeholder'] === 'true' && !shown(text)) return frameOf(shape, target, place, styled, [clip]);
    if ((clip || boxy) && fill?.type === 'image' && !fill.tile && !fill.stretch && !text?.blocks.some((block) => !isParagraph(block))) {
      const [first, ...others] = writeImages(fill, target);
      if (first) {
        const image = xml(first.name, first.attributes, first.children, paragraphs());
        return frameOf(shape, target, place, { ...styled, look: { ...look, fill: NOTHING }, more: imageStyle(fill, target) }, [image, ...others, clip]);
      }
    }
  }
  // In text documents, a shape that is based on the style of frames has one for its text, in which styles hold and tables can be.
  // That one does not turn with the shape.
  const hasBlocks = Boolean(text?.blocks.some((block) => !isParagraph(block))), holds = Boolean(target.inText && shown(text) && (hasBlocks || (!frame.rotation && body?.fit?.type !== 'text' && target.holdsText?.(shape))));
  const isBox = !depth && (shape.textBox || placeholder || (target.inText && hasBlocks)), isSeen = look.fill?.type !== 'none' || (look.line?.fill?.type ?? 'none') !== 'none';
  // A text upside down can only be in a shape.
  if (isBox && (boxy || (placeholder && !isSeen)) && !(frame.flipV && !placeholder) && !(target.inText && (frame.rotation || preset === 'roundRect' || (holds && (target.boxesAreShapes || !place.inFlow))))) return textBox(shape, frame, styled, paragraphs(place.inFlow), target, place);
  if (place.placeholder) target.out.warn('Placeholders that are no rectangles are written as shapes');
  const outline = geometry && 'custom' in geometry ? plainPath(geometry.custom) : undefined;
  if (outline && !depth && !holds && !frame.flipH && !frame.flipV) return around('draw:path', { ...writeFrame(frame), ...outline });
  const { flipH, flipV } = frame, enhanced = writeEnhanced(geometry ?? { preset: 'rect' }, frame, { ...(flipH && { flipH }), ...(flipV && { flipV }) }, target.inText ? TWIPS : undefined);
  return around('draw:custom-shape', writeFrame(customFrame(frame, enhanced.attributes)), depth ? withAttributes(enhanced, depth.geometry) : enhanced, holds);
}

const lineHeightOf = (shape: Shape, { lineHeight, inText }: OdfTarget): ParagraphProps['lineHeight'] =>
  (lineHeight ? lineHeight(shape) : inText || !shown(shape.text) ? undefined : shape.listStyle?.base?.paragraph?.lineHeight ?? 'size');
const shown = (text: RichText | undefined): boolean => Boolean(text?.blocks.some((block) => !isParagraph(block) || block.content.length));

// Absent room inside is DrawingML's, not the application's.
const bodyOf = ({ body, text, placeholder }: Shape): TextBody | undefined => (body || text ? { ...(!placeholder && { insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6, anchor: 'top', wrap: true, fit: { type: 'none' } } as const), ...body } : undefined);

function textBox(shape: Shape, frame: Frame, around: Styled, paragraphs: readonly XmlElement[], target: OdfTarget, place: Place): XmlElement {
  const { geometry, body } = shape, grows = target.inText && body?.fit?.type === 'shape', adjust = geometry && 'preset' in geometry && geometry.preset === 'roundRect' ? geometry.adjust?.['adj'] ?? 16_667 : undefined;
  const radius = adjust === undefined ? undefined : (adjust / 100_000) * Math.min(frame.width, frame.height), styled = radius && around.body ? { ...around, body: pastCorners(around.body, radius * CORNER_ROOM) } : around;
  const box = xml('draw:text-box', { ...place.box, 'draw:corner-radius': radius === undefined ? undefined : toLength(radius), 'fo:min-height': grows ? toLength(frame.height) : undefined, 'fo:min-width': grows && body?.wrap === false ? toLength(frame.width) : undefined }, paragraphs);
  if (!target.inText) return frameOf(shape, target, place, body?.wrap === false ? { ...styled, more: { ...styled.more, 'draw:auto-grow-width': 'true' } } : styled, [box], frame);
  // In text documents, frames have borders.
  const border = styled.look?.line && fromLine(styled.look.line), { line: _, ...look } = styled.look ?? {};
  return frameOf(shape, target, place, { ...styled, look, more: { ...styled.more, 'fo:border': border && formatBorder(border, target.out.rgb.bind(target.out)) } }, [box], frame, grows ? ['svg:height', ...(body?.wrap === false ? ['svg:width'] : [])] : []);
}

// Letters in the form of a shape have the shape's look.
function wordArt(shape: Shape, geometry: XmlElement, target: OdfTarget, place: Place, defaults: CharacterProps): XmlElement {
  const first = shape.text!.blocks.filter(isParagraph).flatMap((block) => block.content).find((inline) => inline.text)?.props, frame = shape.frame ?? EMPTY;
  const fill: Fill = first?.fill ?? { type: 'solid', color: first?.color ?? { theme: 'tx1' } }, line: Line = typeof first?.outline === 'object' ? { width: DEFAULT_LINE_WIDTH, ...first.outline } : { fill: NOTHING };
  const { warp: _, scene3d, ...body } = shape.body ?? {}, { flipH, flipV } = frame, depth = writeExtrusion(scene3d, target.out.rgb.bind(target.out));
  const mirrored = withAttributes(geometry, { ...(flipH && { 'draw:mirror-horizontal': 'true' }), ...(flipV && { 'draw:mirror-vertical': 'true' }), ...depth?.geometry });
  return xml('draw:custom-shape', {
    ...styleOf(shape, target, place, { look: { fill, line, ...(shape.effects && { effects: shape.effects }) }, body, lineHeight: lineHeightOf(shape, target), ...(depth && { more: depth.graphic }) }), ...commonAttributes(shape, target, place), ...writeFrame(customFrame(frame, mirrored.attributes)),
  }, about(shape), eventsOf(shape, target), target.text(shape.text!, target, { drawing: shape, defaults }), mirrored);
}

const withAttributes = (element: XmlElement, more: XmlElement['attributes']): XmlElement => ({ ...element, attributes: { ...element.attributes, ...more } });

// An outline without formulas and arcs, as svg:d has it.
const LETTERS: Readonly<Record<string, string>> = { moveTo: 'M', lineTo: 'L', cubicTo: 'C', quadTo: 'Q', close: 'Z' };
function plainPath({ guides, adjust, textRect, sites, paths }: CustomGeometry): Attributes | undefined {
  const [path, ...others] = paths;
  if (!path?.width || !path.height || others.length || guides?.length || textRect || sites?.length || Object.keys(adjust ?? {}).length || path.stroke === false) return undefined;
  const closed = path.commands.some(([name]) => name === 'close');
  if ((path.fill ?? 'norm') !== (closed ? 'norm' : 'none') || path.commands.some(([name, ...at]) => !LETTERS[name] || at.some((of) => typeof of !== 'number'))) return undefined;
  return { 'svg:viewBox': `0 0 ${path.width} ${path.height}`, 'svg:d': path.commands.map(([name, ...at]) => LETTERS[name]! + at.join(' ')).join('') };
}

// ---- lines and connectors ----

const KINDS: readonly (readonly [RegExp, string])[] = [[/^bent/, 'standard'], [/^curved/, 'curve']];

function lineOf(shape: Shape, frame: Frame, preset: string | undefined, target: OdfTarget): Attributes | undefined {
  const { width, height } = frame, matrix = frameMatrix(frame);
  const ends = (x1: number, y1: number, x2: number, y2: number) => ({ 'svg:x1': toLength(x1), 'svg:y1': toLength(y1), 'svg:x2': toLength(x2), 'svg:y2': toLength(y2) });
  const corners = ends(...transformPoint(matrix, 0, 0), ...transformPoint(matrix, width, height));
  if (!shape.connector) return corners;
  const paths = resolveGeometry(shape.geometry, width, height, shapePresets).paths, path = transformPath(paths[0]?.path ?? [], matrix), box = pathBounds(path);
  const { start, end } = shape.connector;
  let type = KINDS.find(([pattern]) => preset && pattern.test(preset))?.[1] ?? 'line', points = corners;
  if (!preset) {
    // A routed connector can turn back on itself. Its ends need not be corners of its bounding box.
    const [route, more] = subpaths(path);
    if (paths.length !== 1 || !route || more || route.closed) return undefined;
    const { segments } = route;
    points = ends(...segments[0]![0]!, ...segments.at(-1)!.at(-1)!);
    const slants = segments.some(([a, b]) => a![0] !== b![0] && a![1] !== b![1]);
    type = segments.some((segment) => segment.length > 2) ? 'curve' : segments.length === 1 ? 'line' : slants ? 'lines' : 'standard';
  }
  const [left, top, wide, high] = [box.x, box.y, box.width, box.height].map((of) => (Number.isFinite(of) ? Math.round(of * HUNDREDTHS) : 0));
  const site = (of: number, to: string): string => {
    const other = target.drawing?.(to), own = !other || (other.type === 'shape' && !other.textBox && !other.placeholder);
    return String(own ? of + 4 : [0, 3, 2, 1][of] ?? 0);
  };
  const joined = (name: string, to: typeof start): Attributes => {
    const id = to && target.idOf(to.shape);
    return id ? { [`draw:${name}-shape`]: id, [`draw:${name}-glue-point`]: site(to.site, to.shape) } : {};
  };
  return {
    'draw:type': type, ...points, ...joined('start', start), ...joined('end', end),
    'svg:d': formatPath(path, HUNDREDTHS) || undefined, 'svg:viewBox': `${left} ${top} ${wide} ${high}`,
  };
}

// ---- groups ----

function writeGroup(group: Group, target: OdfTarget, place: Place): XmlElement {
  const filled = (drawing: Drawing): Drawing => {
    if (drawing.type === 'group' && drawing.fill?.type === 'group') return { ...drawing, ...(group.fill && { fill: group.fill }) };
    return drawing.type === 'shape' && drawing.fill?.type === 'group' ? { ...drawing, fill: group.fill ?? NOTHING } : drawing;
  };
  // Its parts are on the layer, and not the group.
  const { 'draw:layer': layer, ...attributes } = place.attributes ?? {}, inside: Place = { ...(place.parent && { parent: place.parent }), ...(layer && { attributes: { 'draw:layer': layer } }) };
  const children = withEffectsOf(group, withBackdrop(group)).map((child) => {
    const frame = child.frame && frameInParent(child.frame, group);
    return writeDrawing(filled(frame ? { ...child, frame: { ...frame, x: round(frame.x), y: round(frame.y), width: round(frame.width), height: round(frame.height), ...(frame.rotation && { rotation: round(frame.rotation, 3) }) } } : child), target, inside);
  });
  const style = Object.keys(place.style ?? {}).length || group.decorative || group.locks?.length ? styleOf(group, target, place, {}) : {};
  return xml('draw:g', { ...style, ...commonAttributes(group, target, { ...place, attributes }) }, about(group), eventsOf(group, target), children);
}

// Groups have no shadow or glow here. Their shapes can have it instead, but for those that lie on others: there it would be seen.
function withEffectsOf({ effects }: Group, children: readonly Drawing[]): readonly Drawing[] {
  if (!effects) return children;
  return children.map((child, i) => {
    const hasNone = (child.type === 'shape' || child.type === 'picture' || child.type === 'group') && !Object.keys(child.effects ?? {}).length;
    return hasNone && !children.slice(0, i).some((below) => child.frame && below.frame && intersects(child.frame, below.frame)) ? { ...child, effects } : child;
  });
}

// ---- pictures ----

function pictureClip(geometry: Shape['geometry'], { width, height }: Frame): XmlElement | undefined {
  if (!geometry || !('custom' in geometry) || geometry.custom.paths.length !== 1 || width <= 0 || height <= 0) return undefined;
  const path = resolveGeometry(geometry, width, height, shapePresets).paths[0]?.path;
  return path?.length ? xml('loext:graphic-clip-poly', { 'svg:d': formatPath(path, HUNDREDTHS) }) : undefined;
}

function writeImages({ media, svg, url, extra }: ImageFill, { out }: OdfTarget): XmlElement[] {
  const others = extra?.startsWith('<draw:image ') ? parseKept(extra).map(({ attributes }) => attributes['xlink:href'] ?? '') : [], isPdf = (id: string): boolean => out.media.get(id)?.type === PDF;
  return [...others.filter(isPdf), svg, media, ...others.filter((id) => !isPdf(id))].flatMap((id) => {
    const link = id === undefined ? undefined : out.media.link(id), type = out.media.get(id)?.type;
    return link ? [xml('draw:image', { ...link.attributes, 'draw:mime-type': type }, link.children)] : [];
  }).concat(!media && !svg && url ? [xml('draw:image', { 'xlink:href': url, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' })] : []);
}

function imageStyle({ crop, opacity, changes, media, svg }: ImageFill, { out }: OdfTarget): Attributes {
  const medium = out.media.get(media ?? svg), size = crop && medium ? pictureSize(medium.data) : undefined, style: Record<string, string | undefined> = {};
  if (crop && size) style['fo:clip'] = `rect(${[crop.top * size.height, crop.right * size.width, crop.bottom * size.height, crop.left * size.width].map(toLength).join(', ')})`;
  if (opacity !== undefined && opacity < 1) style['draw:image-opacity'] = toPercent(opacity);
  for (const change of changes ?? []) {
    if (change.type === 'grayscale') style['draw:color-mode'] = 'greyscale';
    else if (change.type === 'threshold') style['draw:color-mode'] = 'mono';
    else if (change.type === 'luminance') {
      const { brightness, contrast } = change.brightness === 0.7 && change.contrast === -0.7 ? WASHED_OUT : change;
      style['draw:luminance'] = toPercent(brightness);
      style['draw:contrast'] = toPercent(contrast);
    }
  }
  return style;
}

function writePicture(picture: Picture, target: OdfTarget, place: Place): XmlElement {
  const { image, media, geometry, id, name, frame = EMPTY } = picture, preset = geometry && 'preset' in geometry ? geometry.preset : undefined;
  // In another outline than a rectangle it is a shape filled with a picture.
  const clip = !media && place.placeholder?.['presentation:class'] === 'graphic' ? pictureClip(geometry, frame) : undefined;
  if (geometry && preset !== 'rect' && !media && !clip) {
    const { type: _, image: __, media: ___, ...rest } = picture;
    return writeShape({ ...rest, type: 'shape', id, ...(name && { name }), fill: image }, target, place)!;
  }
  const { text: _, ...look } = plainLook(picture, target.theme), content = writeImages(image, target);
  if (clip) content.push(clip);
  if (media) {
    const medium = media.media === undefined ? undefined : target.out.media.link(media.media, undefined, 'Media'), href = medium?.attributes['xlink:href'] ?? media.url;
    if (href) {
      const { loop = false, muted = false, volume = 1 } = target.playedAs?.(id) ?? {}, decibels = Math.round(20 * Math.log10(Math.min(1, Math.max(0.001, volume))));
      content.unshift(xml('draw:plugin', { 'xlink:href': href, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad', 'draw:mime-type': 'application/vnd.sun.star.media' },
        Object.entries({ Loop: String(loop), Mute: String(muted), VolumeDB: String(decibels), Zoom: 'fit' }).map(([param, value]) => xml('draw:param', { 'draw:name': param, 'draw:value': value }))));
    }
  }
  const border = target.inText && look.line ? fromLine(look.line) : undefined, { line, ...others } = look;
  const more = { ...imageStyle(image, target), ...(border && { 'fo:border': formatBorder(border, target.out.rgb.bind(target.out)) }) };
  return frameOf(picture, target, place, { look: { fill: NOTHING, ...others, ...(!target.inText && { line: line?.fill ? line : { fill: NOTHING } }) }, more }, content, frame);
}

// ---- other documents ----

function writeObject(object: ObjectFrame, target: OdfTarget, place: Place): XmlElement | undefined {
  const { data, url, image, look = {}, extra, frame = EMPTY } = object, { out } = target;
  const aspect = object.icon ? { 'draw:ole-draw-aspect': '4' } : {};
  if (extra && /^<(draw:(control|frame|object)|dr3d:scene)\b/.test(extra)) {
    const element = restoreElement(extra, target.book), { fill } = object.instead ?? {};
    if (fill?.type === 'image') out.media.link(fill.media); // the form names it
    if (element?.name === 'draw:object') return frameOf(object, target, place, { more: aspect }, [element, ...(image ? writeImages(image, target) : [])]);
    if (element) return { ...element, attributes: { ...element.attributes, ...strip(commonAttributes(object, target, place)), ...strip(writeFrame(frame)) } };
  }
  const medium = data === undefined ? undefined : out.media.get(data), pictures = image ? writeImages(image, target) : [];
  const inner = medium && (medium.type.startsWith(MIME) && !out.flat ? unpacked(medium.type, medium.data, target) : out.embed(data!));
  const linked = !inner && url ? xml('draw:object', { 'xlink:href': url, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' }) : undefined;
  if (!inner && !linked && !pictures.length) {
    // An animation or a connector still needs its target. A draw:object requires real
    // content or an href, and Impress discards a frame without a child when reopening.
    if (!object.instead && target.idOf(object.id)) {
      out.warn('A referenced object without data or a preview is written as an empty frame');
      return frameOf(object, target, place, BARE, [xml('draw:text-box')]);
    }
    out.warn('What is not known here, such as slicers, is left out of the drawings, or the shape that stands for it is written');
    return object.instead && writeShape({ ...object.instead, frame }, target, place);
  }
  const { text: _, ...plain } = plainLook(look, target.theme);
  return frameOf(object, target, place, { look: { ...BARE.look, ...plain }, more: { ...aspect, ...(image && imageStyle(image, target)) } }, [inner ?? linked, ...pictures]);
}
const strip = (attributes: Attributes): Record<string, string> => Object.fromEntries(Object.entries(attributes).filter((entry): entry is [string, string] => entry[1] !== undefined));

function unpacked(type: string, data: Uint8Array, { out }: OdfTarget): XmlElement | undefined {
  try {
    const files = new Map<string, Uint8Array>();
    for (const [name, entry] of readZip(data)) if (!name.endsWith('/') && name !== 'mimetype' && !name.startsWith('META-INF/')) files.set(name, entry.read());
    return out.objectOf(type, files, undefined, OdfFile.read(data).inner);
  } catch {
    return undefined;
  }
}
