// Shapes, pictures and what else is drawn (§10) → `Drawing`. Places are on the page; for text documents and sheets the
// reader there takes them into the anchor.
import { flatten } from '../drawing/geometry/path.ts';
import type { Connector, Drawing, Frame, Geometry, Group, ImageChange, ImageFill, MediaPlayback, ObjectFrame, Picture, Shape, TextBody, TextLevel } from '../drawing/model.ts';
import { entryOf, setEntry } from '../entries.ts';
import { isNowhere, pointBounds } from '../paint/bounds.ts';
import type { PathCommand, PathData } from '../paint/scene.ts';
import { child, elements, isElement, serialize, textContent, xml, type XmlElement } from '../package/xml.ts';
import type { Hyperlink } from '../text/properties.ts';
import { readBorders, readPadding, toLine } from './borders.ts';
import { readChart } from './charts.ts';
import type { OdfInput, PlayedAs, ShapeText } from './context.ts';
import { shownAs } from './controls.ts';
import { readEnhanced } from './enhanced.ts';
import { readExtrusion } from './extrusion.ts';
import { pictureSize, readGround } from './fills.ts';
import { customFrame, parseTransform, readFrame, transformed, unionOf } from './frames.ts';
import { readFormulaBox } from './formulas.ts';
import { CORNER_ROOM, fillOf, frameGraphicOf, type Graphic, graphicOf, isTextFrame, lineOf, pastCorners, readEffects, WASHED_OUT, withInsets, withoutUsual } from './look.ts';
import { writeZip } from '../package/zip.ts';
import { pack } from './output.ts';
import { MIME, type OdfFile } from './package.ts';
import { keepElement, KEPT_INSIDE, LISTENERS, PDF } from './kept.ts';
import { linkTo } from './links.ts';
import { readMeasure } from './measures.ts';
import { geometryOf, parsePath, parsePoints } from './paths.ts';
import type { OdfStyle, OdfStyles } from './styles.ts';
import { readDrawingTable } from './tables.ts';
import { hasText } from './text.ts';
import { angle, color, defined, integer, length, number, percent, round, withOpacity, type Attributes, type Mutable } from './values.ts';

export const DRAWINGS: ReadonlySet<string> = new Set([
  'draw:frame', 'draw:custom-shape', 'draw:rect', 'draw:ellipse', 'draw:circle', 'draw:line', 'draw:connector', 'draw:polyline', 'draw:polygon', 'draw:path', 'draw:regular-polygon', 'draw:g', 'draw:caption',
  'draw:measure', 'draw:control', 'dr3d:scene', 'draw:page-thumbnail', 'draw:a',
]);

export function readDrawing(element: XmlElement, input: OdfInput): Drawing | undefined {
  if (element.name === 'draw:a') {
    for (const inner of elements(element)) {
      const drawing = DRAWINGS.has(inner.name) ? readDrawing(inner, input) : undefined;
      const href = element.attributes['xlink:href'];
      if (drawing) return href ? { ...drawing, link: linkTo(href, input, element.attributes['office:name']) } : drawing;
    }
    return undefined;
  }
  if (element.name === 'draw:g') return readGroup(element, input);
  if (element.name === 'draw:frame') return readFrameContent(element, input);
  if (element.name === 'draw:control' || element.name === 'dr3d:scene') {
    const base = baseOf(element, input), frame = readFrame(element.attributes), control = input.controls?.(element.attributes['draw:control'] ?? '');
    return { type: 'object', ...base, frame, ...(control && { instead: { ...shownAs(control, element, input), id: base.id, frame } }), extra: keepDrawing(element, input) };
  }
  if (element.name === 'draw:page-thumbnail') {
    const line = lineOf(graphicOf(styleOf(element, input), input), input), isSeen = line && line.fill?.type !== 'none';
    return { type: 'shape', ...baseOf(element, input), frame: readFrame(element.attributes), geometry: { preset: 'rect' }, placeholder: { type: 'slideImage' }, ...(isSeen && { line }) };
  }
  const outline = entryOf(OUTLINES, element.name)?.(element, input);
  return outline && readShape(element, outline, input);
}

// Without what a drawing says by itself: its name, its place and its anchor.
const keepDrawing = (element: XmlElement, { styles }: OdfInput): string =>
  keepElement({ ...element, attributes: Object.fromEntries(Object.entries(element.attributes).filter(([name]) => !/^(svg:(x|y|width|height)|draw:(name|id|z-index|transform|display)|xml:id|text:anchor-.*)$/.test(name))) }, styles);

export function styleOf(element: XmlElement, { styles, usualStyle, framesText, depth }: Pick<OdfInput, 'styles' | 'usualStyle' | 'framesText' | 'depth'>): OdfStyle | undefined {
  const { attributes } = element;
  const own = styles.find('presentation', attributes['presentation:style-name']) ?? styles.find('graphic', attributes['draw:style-name'])
    ?? (framesText && !depth && element.name === 'draw:frame' && child(element, 'draw:text-box') ? styles.find('graphic', 'Frame') : undefined);
  if (!usualStyle || styles.chain(own).some(({ automatic }) => !automatic)) return own;
  const base = usualStyle(own?.family === 'presentation' ? attributes['presentation:class'] : undefined);
  return base ? styles.over(base, own) : own;
}

const ACTIONS: Readonly<Record<string, string>> = {
  'next-page': 'nextslide', 'previous-page': 'previousslide', 'first-page': 'firstslide', 'last-page': 'lastslide', stop: 'endshow', 'last-visited-page': 'lastslideviewed',
};

function baseOf(element: XmlElement, input: OdfInput): Pick<Shape, 'id' | 'name' | 'title' | 'description' | 'hidden' | 'decorative' | 'link' | 'locks' | 'extra'> {
  const { attributes } = element, style = styleOf(element, input), graphic = input.styles.attributes(style, 'style:graphic-properties');
  const about = (name: string): string | undefined => textContent(child(element, name)) || undefined;
  let link: Hyperlink | undefined;
  for (const { attributes: event } of elements(child(element, LISTENERS), 'presentation:event-listener')) {
    const action = event['presentation:action'] ?? '', href = event['xlink:href'];
    if (entryOf(ACTIONS, action)) link = { action: entryOf(ACTIONS, action) };
    else if (href && (action === 'show' || action === 'execute')) link = linkTo(href, input);
  }
  // Macros and sounds that a click starts are kept as they are.
  const kept = [...elements(element)].filter(({ name, children }) => KEPT_INSIDE.has(name) || (name === LISTENERS && !link && children.some(isElement)));
  const locks = (graphic['style:protect'] ?? '').split(/\s+/).flatMap((word) => (word === 'position' ? ['move'] : word === 'size' ? ['resize'] : word === 'content' ? ['text'] : []));
  return defined({
    id: input.id(element), name: attributes['draw:name'] || undefined, title: about('svg:title'), description: about('svg:desc'),
    hidden: attributes['draw:display'] === 'none' || input.hiddenLayers?.has(attributes['draw:layer'] ?? '') ? true : undefined, decorative: graphic['loext:decorative'] === 'true' ? true : undefined, link, locks: locks.length ? locks : undefined,
    extra: kept.length ? kept.map((one) => serialize(one)).join('') : undefined,
  });
}

// ---- outlines ----

interface Outline { readonly geometry: Geometry; readonly frame: Frame; readonly connector?: Connector; readonly body?: TextBody; readonly wordArt?: boolean; readonly depth?: Attributes; readonly isLine?: boolean }

const line = (attributes: Attributes): { readonly frame: Frame; readonly geometry: Geometry } => {
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((name) => length(attributes[`svg:${name}`]) ?? 0) as [number, number, number, number];
  const frame = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: round(Math.abs(x2 - x1)), height: round(Math.abs(y2 - y1)), ...(x2 < x1 && { flipH: true }), ...(y2 < y1 && { flipV: true }) };
  const { 'draw:transform': transform } = attributes;
  return { frame: transform ? transformed(frame, parseTransform(transform)) : frame, geometry: { preset: 'line' } };
};

// Counterclockwise there, clockwise here.
const turned = (text: string | undefined, otherwise: number): number => Math.round((angle(text) ?? otherwise) * 60_000) % 21_600_000;
const PARTS: Readonly<Record<string, string>> = { section: 'pie', cut: 'chord', arc: 'arc' };

function ellipse({ attributes }: XmlElement): Outline {
  const [rx, ry] = [length(attributes['svg:rx'] ?? attributes['svg:r']), length(attributes['svg:ry'] ?? attributes['svg:r'])];
  let frame = readFrame(attributes, { ...(rx && !attributes['svg:width'] && { width: rx * 2 }), ...(ry && !attributes['svg:height'] && { height: ry * 2 }) });
  if (attributes['svg:cx'] !== undefined && !attributes['draw:transform']) {
    frame = { ...frame, x: round((length(attributes['svg:cx']) ?? 0) - frame.width / 2), y: round((length(attributes['svg:cy']) ?? 0) - frame.height / 2) };
  }
  const part = entryOf(PARTS, attributes['draw:kind'] ?? '');
  if (!part) return { frame, geometry: { preset: 'ellipse' } };
  return { frame, geometry: { preset: part, adjust: { adj1: turned(attributes['draw:end-angle'], 0), adj2: turned(attributes['draw:start-angle'], 0) } } };
}

const HUNDREDTH = 72 / 2540; // of a millimeter, in points

// A connector's path has the places on the page, in hundredths of a millimeter.
function connector(element: XmlElement): Outline {
  const { attributes } = element, type = attributes['draw:type'] ?? 'standard';
  const ends = defined<Connector>({ start: glue(attributes, 'start'), end: glue(attributes, 'end') });
  const path = type === 'line' ? [] : parsePath(attributes['svg:d']), scaled = path.map(([letter, ...at]) => [letter, ...at.map((of) => of * HUNDREDTH)]) as unknown as PathData;
  const box = pointBounds(flatten(scaled).flatMap((part) => part.points)), { x, y, width, height } = box;
  if (isNowhere(box) || (path.length < 3 && path.every(([letter]) => letter !== 'C' && letter !== 'Q'))) return { ...line(attributes), geometry: { preset: 'straightConnector1' }, connector: ends, isLine: true };
  const frame = { x: round(x), y: round(y), width: round(width), height: round(height) };
  return { ...known(path, frame, type), connector: ends, isLine: true };
}

// Connectors with one or two bends are presets.
function known(path: PathData, frame: Frame, type: string): Pick<Outline, 'geometry' | 'frame'> {
  const at = path.map((command) => command.slice(-2) as unknown as readonly [number, number]), [first, last] = [at[0]!, at.at(-1)!];
  const flips = { ...(last[0] < first[0] && { flipH: true }), ...(last[1] < first[1] && { flipV: true }) }, across = last[0] - first[0];
  const straight = path.every(([letter], i) => letter === (i ? 'L' : 'M')), level = (i: number): boolean => Math.abs(at[i]![1] - at[i - 1]![1]) < 2, upright = (i: number): boolean => Math.abs(at[i]![0] - at[i - 1]![0]) < 2;
  if (type === 'standard' && straight && at.length === 4 && level(1) && upright(2) && level(3) && Math.abs(across) > 2) {
    const share = Math.round(((at[1]![0] - first[0]) / across) * 100_000);
    if (share >= 0 && share <= 100_000) return { frame: { ...frame, ...flips }, geometry: { preset: 'bentConnector3', adjust: { adj1: share } } };
  }
  if (type === 'standard' && straight && at.length === 3 && level(1) && upright(2)) return { frame: { ...frame, ...flips }, geometry: { preset: 'bentConnector2' } };
  const box = `${frame.x / HUNDREDTH} ${frame.y / HUNDREDTH} ${frame.width / HUNDREDTH || 1} ${frame.height / HUNDREDTH || 1}`;
  return { frame, geometry: { custom: geometryOf(path, box, true) } };
}

// Of the four places every shape has, ours count the other way around. Its own come after them.
const glue = (attributes: Attributes, end: 'start' | 'end'): Connector['start'] => {
  const shape = attributes[`draw:${end}-shape`], site = integer(attributes[`draw:${end}-glue-point`]) ?? 0;
  return shape ? { shape, site: site > 3 ? site - 4 : [0, 3, 2, 1][site]! } : undefined;
};

function polygon({ attributes }: XmlElement): Outline {
  const corners = Math.max(3, Math.min(integer(attributes['draw:corners']) ?? 3, 500)), concave = attributes['draw:concave'] === 'true', sharp = 1 - (percent(attributes['draw:sharpness']) ?? 0);
  const count = concave ? corners * 2 : corners;
  const path = Array.from({ length: count }, (_, i): PathData[number] => {
    const turn = (2 * Math.PI * i) / count - Math.PI / 2, radius = 10_000 * (concave && i % 2 ? sharp : 1);
    return [i ? 'L' : 'M', 10_000 + radius * Math.cos(turn), 10_000 + radius * Math.sin(turn)];
  });
  return { frame: readFrame(attributes), geometry: { custom: geometryOf([...path, ['Z']], '0 0 20000 20000') } };
}

const CORNER = 100_000;
const rounded = (attributes: Attributes, { width, height }: Frame): Geometry => {
  const radius = length(attributes['draw:corner-radius'] ?? attributes['svg:rx']) ?? 0, shorter = Math.min(width, height);
  return radius && shorter ? { preset: 'roundRect', adjust: { adj: Math.min(50_000, Math.round((radius / shorter) * CORNER)) } } : { preset: 'rect' };
};

const inCorners = (body: TextBody, geometry: Geometry | undefined, { width, height }: Frame): TextBody =>
  (geometry && 'preset' in geometry && geometry.preset === 'roundRect' ? pastCorners(body, ((geometry.adjust?.['adj'] ?? 0) / CORNER) * Math.min(width, height) * -CORNER_ROOM) : body);

const OUTLINES: Readonly<Record<string, (element: XmlElement, input: OdfInput) => Outline>> = {
  'draw:rect': ({ attributes }) => {
    const frame = readFrame(attributes);
    return { frame, geometry: rounded(attributes, frame) };
  },
  'draw:ellipse': ellipse,
  'draw:circle': ellipse,
  'draw:line': ({ attributes }) => ({ ...line(attributes), isLine: true }),
  'draw:measure': (element, input) => readMeasure(element.attributes, input.styles.attributes(styleOf(element, input), 'style:graphic-properties')),
  'draw:connector': connector,
  'draw:polyline': ({ attributes }) => ({ frame: readFrame(attributes), geometry: { custom: geometryOf(parsePoints(attributes['draw:points'], false), attributes['svg:viewBox']) }, isLine: true }),
  'draw:polygon': ({ attributes }) => ({ frame: readFrame(attributes), geometry: { custom: geometryOf(parsePoints(attributes['draw:points'], true), attributes['svg:viewBox']) } }),
  'draw:path': ({ attributes }) => {
    const path = parsePath(attributes['svg:d']);
    return { frame: readFrame(attributes), geometry: { custom: geometryOf(path, attributes['svg:viewBox']) }, isLine: !path.some(([letter]) => letter === 'Z') };
  },
  'draw:regular-polygon': polygon,
  'draw:caption': ({ attributes }) => {
    const frame = readFrame(attributes), [x, y] = [length(attributes['draw:caption-point-x']) ?? 0, length(attributes['draw:caption-point-y']) ?? 0];
    const share = (at: number, of: number): number => Math.round((at / (of || 1)) * CORNER);
    const left = x < frame.width / 2;
    return { frame, geometry: { preset: 'borderCallout1', adjust: { adj1: share(Math.max(0, Math.min(y, frame.height)), frame.height), adj2: left ? 0 : CORNER, adj3: share(y, frame.height), adj4: share(x, frame.width) } } };
  },
  'draw:custom-shape': (element) => {
    const frame = readFrame(element.attributes), enhanced = child(element, 'draw:enhanced-geometry');
    if (!enhanced) return { frame, geometry: { preset: 'rect' } };
    const { geometry, flipH, flipV, warp } = readEnhanced(enhanced, frame);
    return { geometry, frame: { ...customFrame(frame, enhanced.attributes), ...(flipH && { flipH }), ...(flipV && { flipV }) }, ...(warp && { body: { warp }, wordArt: true }), depth: enhanced.attributes };
  },
};

// ---- shapes ----

// Placeholders have what they do not say from their master, and so they say everything.
const bodyIn = ({ attributes }: XmlElement, body: TextBody, style: OdfStyle | undefined, input: OdfInput): TextBody =>
  (attributes['presentation:class'] !== undefined ? withInsets(body) : withoutUsual(!input.bareShapes && input.styles.chain(style).every(({ automatic }) => automatic) ? body : withInsets(body)));

// The one thing that draw:text-style-name says for the text of all shapes, even against their own style, is what the height
// of lines depends on.
function textOf(shape: XmlElement, element: XmlElement, style: OdfStyle | undefined, input: OdfInput, width?: number): ShapeText {
  const shown = input.text(element, style, input, width), named = shape.attributes['draw:text-style-name'];
  const said = named && input.styles.attributes(input.styles.find('paragraph', named), 'style:paragraph-properties')['style:font-independent-line-spacing'];
  if (!said) return shown;
  const { base, levels = [], ...rest } = shown.listStyle ?? {}, lineHeight = said === 'true' ? 'size' as const : 'fonts' as const;
  if (lineHeight === 'fonts' && ![base, ...levels].some((level) => level?.paragraph?.lineHeight === 'size')) return shown;
  const saying = (level: TextLevel | undefined): TextLevel => ({ ...level, paragraph: { ...level?.paragraph, lineHeight } });
  return { ...shown, listStyle: { ...rest, base: saying(base), levels: levels.map((level) => (level.paragraph?.lineHeight ? saying(level) : level)) } };
}

// Whether a shape of a text document has a text frame in it, in which styles hold.
export const holdsText = ({ name }: XmlElement, style: OdfStyle | undefined, styles: OdfStyles): boolean =>
  name === 'draw:custom-shape' && styles.chain(style).some((one) => !one.automatic && one.name === 'Frame');

// Whether text goes on in another line where the shape ends. It never does in the shapes of before 2005. OpenOffice 2, and 3
// at first, says the opposite, and those before 3.4 say nothing where it does not.
function wrapIn(element: XmlElement, said: boolean | undefined, generator: string): boolean | undefined {
  if (element.name !== 'draw:custom-shape') return false;
  const [, version, build] = /_project\/(\d\d\d)m\d+\$Build-(\d+)/.exec(generator)?.map(Number) ?? [];
  if (version === undefined || version >= 700 || (version >= 340 && version < 640)) return said;
  return version >= 640 || (version === 300 && build! < 9316) ? said === false : said === true;
}

function readShape(element: XmlElement, { geometry, frame, connector: ends, body: more, wordArt, depth, isLine }: Outline, input: OdfInput): Shape {
  const style = styleOf(element, input), graphic = graphicOf(style, input);
  const said = hasText(element) || more ? textOf(element, element, style, input, frame.width) : undefined;
  const wrap = said && wrapIn(element, said.body?.wrap, input.file.generator), { wrap: _, ...body } = said?.body ?? {}, shown = said && { ...said, body: { ...body, ...(wrap !== undefined && { wrap }) } };
  const look = defined<Pick<Shape, 'fill' | 'line' | 'effects'>>({
    fill: isLine ? undefined : fillOf(graphic, input, 'solid', frame), line: lineOf(graphic, input, 'solid'), effects: readEffects(graphic),
  }), scene3d = depth && readExtrusion(depth, graphic.attributes, look.fill);
  const shape: Mutable<Shape> = {
    type: 'shape', ...baseOf(element, input), ...(shown && holdsText(element, style, input.styles) && { textBox: true }), frame, geometry, ...look, ...(ends && { connector: ends }), ...(graphic.attributes['loext:fill-use-slide-background'] === 'true' && { backgroundFill: true }),
    ...(shown && { text: shown.text, body: element.name === 'draw:rect' ? inCorners(bodyIn(element, { ...shown.body, ...more }, style, input), geometry, frame) : bodyIn(element, { ...shown.body, ...more }, style, input), ...(shown.listStyle && { listStyle: shown.listStyle }) }),
  };
  if (!wordArt) return scene3d ? { ...shape, scene3d } : shape;
  // The letters of WordArt have the look of the shape.
  const { fill, line: outline, ...rest } = shape;
  const letters = { ...(fill && { fill }), ...(outline && outline.fill?.type !== 'none' && { outline }) };
  return { ...rest, ...(scene3d && { body: { ...rest.body, scene3d } }), fill: { type: 'none' }, line: { fill: { type: 'none' } }, ...(rest.text && { text: { blocks: rest.text.blocks.map((block) => ('content' in block ? { ...block, content: block.content.map((inline) => ({ ...inline, props: { ...inline.props, ...letters } })) } : block)) } }) };
}

const DEEPEST = 100;                       // groups in groups

function readGroup(element: XmlElement, input: OdfInput): Group {
  const { depth = 0, warn } = input, within = { ...input, depth: depth + 1 };
  if (depth === DEEPEST) warn({ message: `Groups are nested more than ${DEEPEST} deep; what is further in was left out` });
  const children = [...elements(element)].filter(({ name }) => depth < DEEPEST && DRAWINGS.has(name)).map((inner) => readDrawing(inner, within)).filter((inner) => inner !== undefined);
  const inner = unionOf(children.flatMap(({ frame }) => (frame ? [frame] : [])));
  return { type: 'group', ...baseOf(element, input), frame: inner, inner, children };
}

// ---- frames ----

const NONE = { type: 'none' } as const;

// Impress gives each contour in hundredths of a millimeter from the frame's top left.
// Even an empty picture placeholder has an outline, and the closing edges can be implicit.
function graphicClip(element: XmlElement, frame: Frame): Geometry | undefined {
  const data = child(element, 'loext:graphic-clip-poly')?.attributes['svg:d'];
  if (!data) return undefined;
  const path: PathCommand[] = [];
  const close = (): void => {
    if (path.length && path.at(-1)![0] !== 'Z') path.push(['Z']);
  };
  for (const command of parsePath(data)) {
    if (command.some((value) => typeof value === 'number' && !Number.isFinite(value))) return undefined;
    if (command[0] === 'M') close();
    path.push(command);
  }
  if (path[0]?.[0] !== 'M' || !path.some(([letter]) => letter !== 'M' && letter !== 'Z')) return undefined;
  close();
  const units = (points: number): number => Math.round(points / HUNDREDTH);
  return { custom: geometryOf(path, `0 0 ${units(frame.width)} ${units(frame.height)}`) };
}

function readFrameContent(element: XmlElement, input: OdfInput): Drawing | undefined {
  const { attributes } = element, style = styleOf(element, input), inText = isTextFrame(element, input), graphic = inText ? frameGraphicOf(style, input) : graphicOf(style, input);
  const contents = [...elements(element)], box = contents.find(({ name }) => name === 'draw:text-box');
  const minimum = { ...(!attributes['svg:height'] && { height: length(box?.attributes['fo:min-height'] ?? graphic.attributes['fo:min-height']) ?? 0 }), ...(!attributes['svg:width'] && { width: length(box?.attributes['fo:min-width'] ?? attributes['fo:min-width'] ?? graphic.attributes['fo:min-width']) ?? 0 }) };
  const mirror = graphic.attributes['style:mirror'] ?? '', flips = { ...(mirror.includes('horizontal') && { flipH: true }), ...(mirror.includes('vertical') && { flipV: true }) };
  const frame = { ...readFrame(attributes, minimum), ...flips }, base = { ...baseOf(element, input), frame }, look = frameLook(graphic, input, inText, frame);
  const table = contents.find(({ name }) => name === 'table:table');
  if (table) return { type: 'table', ...base, table: readDrawingTable(table, frame, input) };
  if (box) {
    const shown = textOf(element, box, style, input, frame.width), grows = !attributes['svg:height'] || box.attributes['fo:min-height'] !== undefined;
    // Its lines go on past its width only if that follows them: what fo:wrap-option says is for shapes.
    const { wrap: _, ...said } = shown.body ?? {}, isWide = graphic.attributes['draw:auto-grow-width'] === 'true' || (!attributes['svg:width'] && (box.attributes['fo:min-width'] ?? attributes['fo:min-width']) !== undefined);
    const geometry = rounded(box.attributes, frame), textFlow = input.frameFlows?.get(element);
    return {
      type: 'shape', ...base, textBox: true, geometry, ...look, ...(!textFlow?.part && { text: shown.text }), ...(textFlow && { textFlow }),
      body: inCorners(bodyIn(element, { ...(grows && { fit: { type: 'shape' } as const }), ...said, ...(isWide && { wrap: false }) }, style, input), geometry, frame), ...(shown.listStyle && { listStyle: shown.listStyle }),
    };
  }
  const images = contents.filter(({ name }) => name === 'draw:image'), object = contents.find(({ name }) => name === 'draw:object' || name === 'draw:object-ole'), plugin = contents.find(({ name }) => name === 'draw:plugin');
  // The fill and the outline of shapes are not painted for objects, only the borders of frames in text.
  if (object) {
    const drawing = readObject(object, base, Object.keys(readBorders(graphic.attributes)).length ? look : NO_LOOK, () => readImage(images, frame, graphic, input), input);
    return drawing?.type === 'object' && integer(graphic.attributes['draw:ole-draw-aspect']) === 4 ? { ...drawing, icon: true } : drawing;
  }
  const image = readImage(images, frame, graphic, input);
  if (plugin) {
    const playback = readPlayback(plugin, input);
    if (playback) {
      input.plays?.(base.id, readPlayedAs(plugin));
      return { type: 'picture', ...base, image: image ?? { type: 'image' }, media: playback };
    }
  }
  // The usual fill and line of shapes are not for a picture that is not there.
  const bare = Object.keys(graphicOf(styleOf(element, { styles: input.styles }), input).attributes).length ? look : NO_LOOK;
  const clip = graphicClip(element, frame);
  if (!images.length) return contents.some(({ name }) => /^draw:(applet|floating-frame|plugin)$/.test(name)) ? { type: 'object', ...base, extra: keepDrawing(element, input) } : { type: 'shape', ...base, textBox: true, geometry: clip ?? { preset: 'rect' }, ...bare };
  const written = images.find((inner) => hasText(inner));
  const picture: Picture = { type: 'picture', ...base, image: image ?? { type: 'image' }, ...(clip && { geometry: clip }), ...(image?.media ? look : bare) };
  if (!written) return picture;
  // A picture with text on it: LibreOffice's shape filled with one.
  const shown = textOf(element, written, style, input);
  return { type: 'shape', ...base, geometry: clip ?? { preset: 'rect' }, fill: picture.image, ...(look.line && { line: look.line }), text: shown.text, body: bodyIn(element, shown.body, style, input), ...(shown.listStyle && { listStyle: shown.listStyle }) };
}

// Frames in text have borders, padding and a background where shapes have an outline and a fill.
function frameLook(graphic: Graphic, input: OdfInput, inText: boolean, frame: Frame): Pick<Shape, 'fill' | 'line' | 'effects'> {
  const { attributes } = graphic, sides = Object.values(readBorders(attributes)), border = sides.find(({ style }) => style !== 'none');
  const drawn = lineOf(graphic, input) ?? NONE_LINE, background = attributes['fo:background-color'], behind = color(background), { image } = graphic;
  const line = inText || (sides.length && (attributes['draw:stroke'] === undefined || border))
    ? border ? toLine(border) : NONE_LINE
    : drawn;
  const clear = percent(attributes['style:background-transparency']) ?? 0;
  const fill = attributes['draw:fill'] !== undefined ? fillOf(graphic, input, undefined, frame) : image ? readGround({ attributes, children: [image] }, input, frame) ?? NONE : behind && clear < 1 ? { type: 'solid', color: withOpacity(behind, round(1 - clear, 4)) } as const : NONE;
  return defined<Pick<Shape, 'fill' | 'line' | 'effects'>>({ fill, line, effects: readEffects(graphic) });
}
const NONE_LINE = { fill: NONE } as const, NO_LOOK = { fill: NONE, line: NONE_LINE } as const;

export const framePadding = ({ attributes }: Graphic): number | undefined => readPadding(attributes, 'left');

// A frame may have one picture in several forms, the best one first. What is shown is one that can be drawn here; the others are kept.
function readImage(images: readonly XmlElement[], frame: Frame, { attributes }: Graphic, input: OdfInput): ImageFill | undefined {
  let svg: string | undefined, url: string | undefined;
  const ids: string[] = [], typeOf = (id: string): string => entryOf(input.media.media, id)!.type;
  for (const image of images) {
    const href = image.attributes['xlink:href'], id = input.media.add(input.file, href, image);
    if (id === undefined) {
      if (href && !input.file.isFlat && !/^(\.\/|ObjectReplacements\/|Pictures\/)/.test(href)) url ??= href;
    } else if (typeOf(id) === 'image/svg+xml') svg ??= id;
    else ids.push(id);
  }
  const media = ids.find((id) => typeOf(id) !== PDF) ?? ids[0], others = ids.filter((id) => id !== media);
  if (!media && !svg && !url) return undefined;
  const shown = media ?? svg, natural = shown ? pictureSize(entryOf(input.media.media, shown)!.data) : undefined, crop = readCrop(attributes['fo:clip'], natural);
  const changes = readChanges(attributes), opacity = percent(attributes['draw:image-opacity'] ?? attributes['draw:opacity']);
  return defined<ImageFill>({
    type: 'image', media: media ?? svg, svg: media ? svg : undefined, url: shown ? undefined : url, crop, opacity: opacity === undefined || opacity >= 1 ? undefined : opacity, changes: changes.length ? changes : undefined,
    extra: others.length ? others.map((id) => serialize(xml('draw:image', { 'xlink:href': id }))).join('') : undefined,
  });
}

// 'rect(top, right, bottom, left)', in lengths of the picture as large as it says it is
function readCrop(text: string | undefined, size: { readonly width: number; readonly height: number } | undefined): ImageFill['crop'] {
  const values = /^\s*rect\s*\(([^)]*)\)/.exec(text ?? '')?.[1]?.trim().split(/[\s,]+/).map((value) => length(value) ?? 0);
  if (!values || values.length < 4 || !size || values.every((value) => Math.abs(value) < 0.01)) return undefined;
  const [top, right, bottom, left] = values as [number, number, number, number], share = (value: number, of: number): number => round(value / of, 5);
  return { left: share(left, size.width), top: share(top, size.height), right: share(right, size.width), bottom: share(bottom, size.height) };
}

function readChanges(attributes: Attributes): ImageChange[] {
  const changes: ImageChange[] = [], mode = attributes['draw:color-mode'];
  if (mode === 'greyscale') changes.push({ type: 'grayscale' });
  if (mode === 'mono') changes.push({ type: 'threshold', at: 0.5 });
  const brightness = percent(attributes['draw:luminance']) ?? 0, contrast = percent(attributes['draw:contrast']) ?? 0;
  if (mode === 'watermark' || (brightness === WASHED_OUT.brightness && contrast === WASHED_OUT.contrast)) changes.push({ type: 'luminance', brightness: 0.7, contrast: -0.7 });
  else if (brightness || contrast) changes.push({ type: 'luminance', brightness, contrast });
  return changes;
}

function readPlayback(plugin: XmlElement, input: OdfInput): MediaPlayback | undefined {
  const href = plugin.attributes['xlink:href'], id = input.media.add(input.file, href), name = id ? entryOf(input.media.media, id)!.type : href ?? '';
  if (!href) return undefined;
  return { kind: /^audio|\.(mp3|wav|ogg|m4a|aac|flac|wma|aiff?|mid)$/i.test(name) ? 'audio' : 'video', ...(id ? { media: id } : { url: href }) };
}

// Volumes are decibels: 0 is all of it.
function readPlayedAs(plugin: XmlElement): PlayedAs {
  const said = new Map([...elements(plugin, 'draw:param')].map(({ attributes }) => [attributes['draw:name'], attributes['draw:value']])), decibels = number(said.get('VolumeDB')) ?? 0;
  return { ...(said.get('Loop') === 'true' && { loop: true }), ...(said.get('Mute') === 'true' && { muted: true }), ...(decibels < 0 && { volume: round(10 ** (decibels / 20), 2) }) };
}

// ---- documents in documents ----

type Base = ReturnType<typeof baseOf> & { readonly frame: Frame };

// The picture of an object is only for those who cannot draw it.
function readObject(element: XmlElement, base: Base, look: Pick<Shape, 'fill' | 'line' | 'effects'>, imageOf: () => ImageFill | undefined, input: OdfInput): Drawing | undefined {
  const href = element.attributes['xlink:href'], file = element.name === 'draw:object' ? input.file.object(href, element) : undefined;
  const formula = element.name === 'draw:object' ? readFormulaBox(element, input) : undefined;
  if (formula) return { ...formula, ...base };
  if (file?.xml('content.xml')) {
    if (file.kind.startsWith('chart') || file.section('content.xml', 'office:body')?.children.some((node) => typeof node === 'object' && 'name' in node && node.name === 'office:chart')) {
      return { type: 'chart', ...base, chart: readChart(file, input) };
    }
  }
  const image = imageOf(), picture = { ...(image && { image }), ...((look.fill?.type !== 'none' || look.line?.fill?.type !== 'none') && { look }) };
  if (file) {
    const data = file.isFlat ? undefined : repack(file), kind = file.kind || 'document';
    return defined<ObjectFrame>({ type: 'object', ...base, program: `opendocument.${kind}`, data: data && keep(input, `${kind}.${entryOf(EXTENSIONS, kind) ?? 'odf'}`, MIME + kind, data), ...picture, ...(file.isFlat && { extra: serialize(element) }) });
  }
  const data = input.media.add(input.file, href, element);
  return defined<ObjectFrame>({ type: 'object', ...base, data, url: data === undefined && href && !href.startsWith('./') ? href : undefined, ...picture });
}
const EXTENSIONS: Readonly<Record<string, string>> = { text: 'odt', spreadsheet: 'ods', presentation: 'odp', graphics: 'odg', formula: 'odf' };

function keep(input: OdfInput, name: string, type: string, data: Uint8Array): string {
  const { media } = input.media, dot = name.lastIndexOf('.');
  let id = name;
  for (let i = 2; Object.hasOwn(media, id); i++) id = `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
  setEntry(media, id, { type, data });
  return id;
}

// A document out of the package of another, in one of its own.
export function repack(file: OdfFile): Uint8Array {
  const files = file.names.filter((name) => name && !name.endsWith('/') && !/^(Thumbnails|META-INF)\/|^(mimetype|layout-cache)$/.test(name)).flatMap((name) => {
    const data = file.data(name);
    return data ? [{ name, type: file.type(name) || (name.endsWith('.xml') ? 'text/xml' : ''), data }] : [];
  });
  return writeZip(pack(MIME + (file.kind || 'text'), files, file.inner));
}
