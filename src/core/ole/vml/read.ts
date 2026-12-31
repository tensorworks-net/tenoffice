// VML, the drawings of Office 2000 to 2007: in Word documents beside newer drawings and for whatever Word never moved to
// them (embedded objects, watermarks), in sheets for notes and form controls, on slides for the pictures of objects.
import { CONNECTORS } from '../../drawing/geometry/old-shapes.ts';
import { isSideways } from '../../drawing/geometry/transform.ts';
import type { Drawing, Frame, Group, ObjectFrame, Picture, Shape, ShapeLook, TextBody } from '../../drawing/model.ts';
import { readTarget, type ReadContext } from '../../drawing/ooxml/context.ts';
import { entryOf } from '../../entries.ts';
import { attribute, child, elements, type XmlElement } from '../../package/xml.ts';
import { pointBounds } from '../../paint/bounds.ts';
import type { Hyperlink } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import { readFill, readImage, type LookContext } from '../art/fill.ts';
import { readLine, readShadow } from '../art/line.ts';
import type { ArtProps } from '../art/properties.ts';
import { readDepth } from '../art/depth.ts';
import { isWordArt, readBody, toWordArt } from '../art/text.ts';
import { readGeometry, typeOf } from './geometry.ts';
import { readHtml } from './html.ts';
import { attributesOf, partOf, propsOf, type Source } from './props.ts';
import { degrees, length, number, pair, readStyle, truth, type Style } from './values.ts';

export interface VmlDrawing {
  readonly drawing: Drawing;               // its frame begins at 0, 0
  readonly x: number;                      // where it is from what its style says it is measured from, in points
  readonly y: number;
  readonly style: Style;                   // all of the style, for what depends on the application: position, z-index, mso-wrap-…
  readonly element: XmlElement;            // the shape's, for what else it has: w10:wrap, x:ClientData, wrapcoords, o:allowoverlap…
  readonly rule?: { readonly percent?: number; readonly align: 'left' | 'center' | 'right' }; // a horizontal line across the column (<hr>), so wide
}

const PICTURE = 75, LINE = 20, TEXT_BOX = 202;
const SHAPES: ReadonlySet<string> = new Set(['v:shape', 'v:rect', 'v:roundrect', 'v:oval', 'v:line', 'v:polyline', 'v:curve', 'v:arc', 'v:image', 'v:group']);
const UNFILLED: ReadonlySet<number> = new Set([19, LINE, ...CONNECTORS, PICTURE]);
const DEEPEST = 100;                       // groups in groups

type TextFlow = NonNullable<Shape['textFlow']>;

// In a Word part the next box can be in an earlier paragraph. Word links by id (a name, if the
// shape has one), not the numeric o:spid. Resolve whole paths first, ignoring ambiguous links and
// loops. A continuation with its own text would lose it on conversion to DrawingML. Keep it separate.
function flowsOf(boxes: readonly XmlElement[]): Map<XmlElement, TextFlow> {
  const named = new Map<string, XmlElement | undefined>(), previous = new Map<string, string | undefined>(), next = new Map<string, string>();
  for (const box of boxes) {
    const id = attribute(box, 'id');
    if (id) named.set(id, named.has(id) ? undefined : box);
  }
  for (const [id, box] of named) {
    if (!box) continue;
    const to = readStyle(attribute(child(box, 'v:textbox'), 'style')).get('mso-next-textbox')?.replace(/^#/, '');
    if (!to || to === id || !named.get(to)) continue;
    if (previous.has(to)) {
      previous.set(to, undefined);
      continue;
    }
    const blocks = elements(child(named.get(to), 'v:textbox', 'w:txbxContent'));
    const blank = !blocks.length || (blocks.length === 1 && blocks[0]!.name === 'w:p' && !elements(blocks[0]).length);
    previous.set(to, blank ? id : undefined);
    next.set(id, to);
  }
  const result = new Map<XmlElement, TextFlow>();
  for (const [id, to] of next) {
    if (previous.get(id) || previous.get(to) !== id) continue;
    let current = id, part = 0;
    for (;;) {
      result.set(named.get(current)!, { id, part: part++ });
      const after = next.get(current);
      if (!after || previous.get(after) !== current) break;
      current = after;
    }
  }
  return result;
}

// Reads the VML of one part. Types are defined where they are first used and may be used by any shape after that, so
// one reader has to read them all, in order.
export class VmlReader {
  readonly #context: ReadContext;
  readonly #types = new Map<string, XmlElement>();
  readonly #flows = new Map<string, TextFlow>(); // of the text boxes that others go on in
  readonly #partFlows?: ReadonlyMap<XmlElement, TextFlow>;
  readonly #ids = new Set<string>();
  readonly #pictures: string[] = [];
  readonly #look: LookContext;

  constructor(context: ReadContext, boxes?: readonly XmlElement[]) {
    this.#context = context;
    if (boxes?.length) this.#partFlows = flowsOf(boxes);
    this.#look = { scheme: () => undefined, pictures: { media: context.media.media, id: (picture) => (typeof picture === 'number' ? this.#pictures[picture - 1] : undefined) } };
  }

  // The drawings in w:pict, in w:object, or in the root of a part that is all VML.
  read(parent: XmlElement): VmlDrawing[] {
    const found: VmlDrawing[] = [], objects = [...elements(parent, 'o:OLEObject')];
    for (const element of elements(parent)) {
      if (element.name === 'v:shapetype') this.#types.set(attribute(element, 'id') ?? '', element);
      if (!SHAPES.has(element.name)) continue;
      // A lone object often describes a picture without a matching ID. It must not replace
      // an unrelated group, which can have text and pictures of its own (fdo61343.docx).
      const one = this.#readTop(element), id = attribute(element, 'id'), spid = attribute(element, 'o:spid');
      const object = objects.find((each) => {
        const target = attribute(each, 'ShapeID');
        return target && (target === id || target === spid);
      }) ?? (objects.length === 1 && one.drawing.type !== 'group' ? objects[0] : undefined);
      found.push(object ? { ...one, drawing: this.#toObject(one.drawing, object) } : one);
    }
    return found;
  }

  #readTop(element: XmlElement): VmlDrawing {
    const style = readStyle(attribute(element, 'style'));
    const place = placeOf(element, style, OUTSIDE), offset = { x: length(style.get('margin-left'), 'px') ?? 0, y: length(style.get('margin-top'), 'px') ?? 0 };
    const drawing = this.#readShape(element, style, { ...place, x: 0, y: 0 }, 0);
    const rule = truth(attribute(element, 'o:hr')) && { ...percentOf(attribute(element, 'o:hrpct')), align: alignOf(attribute(element, 'o:hralign')) };
    return { drawing, x: place.x + offset.x, y: place.y + offset.y, style, element, ...(rule && { rule }) };
  }

  #readShape(element: XmlElement, style: Style, frame: Frame, depth: number): Drawing {
    const id = this.#idOf(element), common = { ...describe(element, style), id, frame };
    if (element.name === 'v:group') return { type: 'group', ...common, inner: innerOf(frame), children: depth > DEEPEST ? [] : this.#readChildren(element, frame, depth + 1) } satisfies Group;
    const type = this.#types.get((attribute(element, 'type') ?? '').replace(/^#/, '')), source: Source = { element, ...(type && { type }) };
    const kind = typeOf(source), props = propsOf(source, style, (attributes) => this.#pictureOf(attributes), frame), look = this.#lookOf(source, kind, props, frame);
    if (props.pib !== undefined || kind === PICTURE) {
      const image = readImage(props, this.#look), { geometry, fill, line, ...rest } = look, plain = geometry && 'preset' in geometry && geometry.preset === 'rect';
      return {
        type: 'picture', ...common, image, ...(!plain && geometry && { geometry }), ...(fill && fill.type !== 'none' && { fill }),
        ...(line?.fill && line.fill.type !== 'none' && { line }), ...rest,
      } satisfies Picture;
    }
    const { upsideDown, ...looks } = look, turned = upsideDown ? !frame.flipV : frame.flipV, { flipV: _, ...unturned } = frame;
    const text = this.#textOf(source), flow = this.#flowOf(source, id), body = bodyOf(source, props);
    // Mirrored from top to bottom, text used to stay as it was; in DrawingML it is turned over.
    const upright = turned && text && { rotation: 180 };
    const shape: Shape = {
      type: 'shape', ...common, frame: { ...unturned, ...(turned && { flipV: true }) }, ...looks, ...(CONNECTORS.has(kind) && { connector: {} }),
      ...((kind === TEXT_BOX || attribute(element, 'o:spt') === String(TEXT_BOX)) && { textBox: true }),
      ...(text && { text }), ...((text || Object.keys(body).length) && { body: { ...body, ...upright } }), ...(flow && { textFlow: flow }),
    };
    return isWordArt(kind, props) && props.gtextUNICODE !== undefined ? toWordArt(shape, kind, props, frame) : shape;
  }

  // Children are given in the size they are shown in, so the inner coordinates of a group are the outer ones.
  #readChildren(group: XmlElement, frame: Frame, depth: number): Drawing[] {
    const [width, height] = pair(attribute(group, 'coordsize'), number), [left = 0, top = 0] = pair(attribute(group, 'coordorigin'), number);
    const scaleX = frame.width / (width || 1000), scaleY = frame.height / (height || 1000);
    const inside: Units = {
      x: (text) => scaled(text, left, scaleX, frame.x), y: (text) => scaled(text, top, scaleY, frame.y),
      width: (text) => scaled(text, 0, scaleX, 0), height: (text) => scaled(text, 0, scaleY, 0),
    };
    const children: Drawing[] = [];
    for (const element of elements(group)) {
      if (element.name === 'v:shapetype') this.#types.set(attribute(element, 'id') ?? '', element);
      if (!SHAPES.has(element.name)) continue;
      const style = readStyle(attribute(element, 'style')), place = placeOf(element, style, inside);
      children.push(this.#readShape(element, style, isSideways(place.rotation) ? onItsSide(place, scaleX, scaleY) : place, depth));
    }
    return children;
  }

  #lookOf(source: Source, type: number, props: ArtProps, frame: Frame): ShapeLook & { readonly upsideDown?: true } {
    const { element } = source, way = partOf(source, 'v:path'), open = UNFILLED.has(type) || element.name === 'v:curve';
    const filled = (props.fFilled ?? !open) && truth(way('fillok')) !== false, lined = (props.fLine ?? type !== PICTURE) && truth(way('strokeok')) !== false;
    const mode = entryOf(BLACK_WHITE, attributesOf(source)('o:bwmode')?.toLowerCase() ?? '');
    const depth = readDepth(props, this.#look.scheme), points = element.name === 'v:polyline' || element.name === 'v:curve' ? pointsOf(element) : undefined;
    return {
      ...(points ? { geometry: throughPoints(points, element.name === 'v:curve') } : readGeometry(source, frame)),
      fill: filled ? readFill(props, this.#look) : { type: 'none' }, line: lined ? readLine(props, this.#look) : { fill: { type: 'none' } },
      ...(props.fShadow && truth(way('shadowok')) !== false && { effects: readShadow(props, this.#look) }), ...(depth && { scene3d: depth }), ...(mode && { blackWhite: mode }),
    };
  }

  #pictureOf(attributes: (name: string) => string | undefined): number | undefined {
    const { media } = readTarget(attributes('r:id') ?? attributes('o:relid'), this.#context);
    if (media === undefined) return undefined;
    const known = this.#pictures.indexOf(media);
    return known >= 0 ? known + 1 : this.#pictures.push(media);
  }

  #textOf({ element }: Source): RichText | undefined {
    const box = child(element, 'v:textbox'), content = child(box, 'w:txbxContent') ?? child(element, 'pvml:textdata');
    return content ? this.#context.textBox?.(content) : box && readHtml(box);
  }

  // Text boxes that go on in others name the next one. Those that name themselves go on nowhere.
  #flowOf(source: Source, id: string): Shape['textFlow'] {
    if (this.#partFlows) return this.#partFlows.get(source.element);
    const names = [attribute(source.element, 'id'), attribute(source.element, 'o:spid')], own = names.flatMap((name) => (name && this.#flows.get(name)) || []).at(0);
    const said = readStyle(partOf(source, 'v:textbox')('style')).get('mso-next-textbox')?.replace(/^#/, ''), next = names.includes(said) ? undefined : said;
    const flow = own ?? (next ? { id, part: 0 } : undefined);
    if (next && flow) this.#flows.set(next, { id: flow.id, part: flow.part + 1 });
    return flow;
  }

  #idOf(element: XmlElement): string {
    const said = attribute(element, 'o:spid') ?? attribute(element, 'id') ?? 'shape';
    let id = said;
    for (let i = 2; this.#ids.has(id); i++) id = `${said}-${i}`;
    this.#ids.add(id);
    return id;
  }

  #toObject(drawing: Drawing, object: XmlElement): ObjectFrame {
    const { data, url } = targetOf(readTarget(attribute(object, 'r:id'), this.#context)), program = attribute(object, 'ProgID');
    const { id, name, description, frame, link } = drawing, picture = drawing.type === 'picture' ? drawing : undefined;
    const look = picture && { ...(picture.fill && { fill: picture.fill }), ...(picture.line && { line: picture.line }), ...(picture.effects && { effects: picture.effects }) };
    return {
      type: 'object', id, ...(name && { name }), ...(description && { description }), ...(frame && { frame }), ...(link && { link }),
      ...(program && { program }), ...(data !== undefined && { data }), ...(url !== undefined && { url }), ...(attribute(object, 'DrawAspect') === 'Icon' && { icon: true }),
      ...(picture && { image: picture.image }), ...(look && Object.keys(look).length && { look }),
    };
  }
}

const targetOf = ({ media, url }: { readonly media?: string; readonly url?: string }): { readonly data?: string; readonly url?: string } =>
  ({ ...(media !== undefined && { data: media }), ...(url !== undefined && { url }) });
const innerOf = ({ x, y, width, height }: Frame): Frame => ({ x, y, width, height });
const percentOf = (text: string | undefined): { readonly percent?: number } => (Number(text) > 0 ? { percent: Number(text) / 1000 } : {});
const alignOf = (text: string | undefined): 'left' | 'center' | 'right' => (text === 'left' || text === 'right' ? text : 'center');

// ---- places ----

// How coordinates are written: as lengths, or in a group as numbers in its own coordinates.
type Units = Readonly<Record<'x' | 'y' | 'width' | 'height', (text: string | undefined) => number | undefined>>;
const plain = (text: string | undefined): number | undefined => length(text, 'px');
const OUTSIDE: Units = { x: plain, y: plain, width: plain, height: plain };
const scaled = (text: string | undefined, origin: number, scale: number, start: number): number | undefined => {
  const value = number(text);
  return value === undefined ? undefined : start + (value - origin) * scale;
};

function placeOf(element: XmlElement, style: Style, units: Units): Frame {
  const flip = style.get('flip') ?? '', turn = degrees(style.get('rotation')) ?? 0;
  let flipH = /x/i.test(flip), flipV = /y/i.test(flip);
  // Shapes are turned first and mirrored after that; in DrawingML it is the other way round.
  const rotation = Math.round(((((flipH === flipV ? turn : -turn) % 360) + 360) % 360) * 1000) / 1000;
  let box = {
    x: units.x(style.get('left')) ?? units.x('0')!, y: units.y(style.get('top')) ?? units.y('0')!,
    width: Math.max(0, units.width(style.get('width')) ?? 0), height: Math.max(0, units.height(style.get('height')) ?? 0),
  };
  if (element.name === 'v:line') {
    const [x1 = 0, y1 = 0] = pointOf(attribute(element, 'from') ?? '0,0', units), [x2 = 0, y2 = 0] = pointOf(attribute(element, 'to') ?? '10,10', units);
    box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
    flipH = flipH !== x2 < x1;
    flipV = flipV !== y2 < y1;
  }
  const points = element.name === 'v:polyline' || element.name === 'v:curve' ? pointsOf(element, units) : [];
  if (points.length) box = pointBounds(points);
  return { ...box, ...(rotation && { rotation }), ...(flipH && { flipH }), ...(flipV && { flipV }) };
}

// A group may be stretched, and of a shape on its side the height is what goes across.
const onItsSide = ({ x, y, width, height, ...rest }: Frame, scaleX: number, scaleY: number): Frame => {
  const across = (width / (scaleX || 1)) * scaleY, down = (height / (scaleY || 1)) * scaleX;
  return { ...rest, x: x + (width - across) / 2, y: y + (height - down) / 2, width: across, height: down };
};

const pointOf = (text: string, units: Units): readonly [number | undefined, number | undefined] => {
  const [x, y] = pair(text, (value) => value);
  return [units.x(x), units.y(y)];
};

type Point = readonly [x: number, y: number];

function pointsOf(element: XmlElement, units: Units = OUTSIDE): Point[] {
  const texts = element.name === 'v:curve' ? ['from', 'control1', 'control2', 'to'].map((name) => attribute(element, name) ?? '0,0').join(',') : attribute(element, 'points') ?? '';
  const values = texts.split(/[\s,]+/).filter(Boolean);
  return Array.from({ length: values.length >> 1 }, (_, i): Point => [units.x(values[i * 2]) ?? 0, units.y(values[i * 2 + 1]) ?? 0]);
}

// A line through points: the box is that of the points, so the outline is in fractions of it.
function throughPoints(points: readonly Point[], curved: boolean): NonNullable<ShapeLook['geometry']> {
  const box = pointBounds(points);
  const at = ([x, y]: Point): [number, number] => [Math.round(((x - box.x) / (box.width || 1)) * 21600), Math.round(((y - box.y) / (box.height || 1)) * 21600)];
  const [first = [0, 0], ...rest] = points.map(at), last = points.at(-1), closed = points.length > 2 && last![0] === points[0]![0] && last![1] === points[0]![1];
  const [one, two, three] = rest;
  return { custom: { paths: [{ width: 21600, height: 21600, commands: [
    ['moveTo', ...first],
    ...(curved && one && two && three ? [['cubicTo', ...one, ...two, ...three] as const] : rest.map((point) => ['lineTo', ...point] as const)),
    ...(closed ? [['close'] as const] : []),
  ] }] } };
}

// ---- what else a shape says ----

const BLACK_WHITE: Readonly<Record<string, string>> = {
  color: 'clr', grayscale: 'gray', lightgrayscale: 'ltGray', inversegray: 'invGray', grayoutline: 'grayWhite', blacktextandlines: 'blackGray', highcontrast: 'blackWhite', black: 'black',
  white: 'white', undrawn: 'hidden', hide: 'hidden',
};
const LOCKS: Readonly<Record<string, string>> = {
  grouping: 'group', aspectratio: 'aspect', position: 'move', rotation: 'rotate', selection: 'select', text: 'text', verticies: 'points', adjusthandles: 'adjust', shapetype: 'shapeType',
  cropping: 'crop', ungrouping: 'ungroup',
};

function describe(element: XmlElement, style: Style): Pick<Drawing, 'name' | 'title' | 'description' | 'hidden' | 'link' | 'locks'> {
  const id = attribute(element, 'id'), name = id?.startsWith('_x0000_') ? undefined : id?.replace(/_x([\da-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
  const url = attribute(element, 'href'), target = attribute(element, 'target'), title = attribute(element, 'title'), description = attribute(element, 'alt'), lock = child(element, 'o:lock');
  const locks = Object.entries(LOCKS).flatMap(([attributeName, ours]) => (truth(attribute(lock, attributeName)) ? [ours] : []));
  const link: Hyperlink | undefined = url ? { ...(url.startsWith('#') ? { anchor: url.slice(1) } : { url }), ...(title && { tooltip: title }), ...(target && { target }) } : undefined;
  return {
    ...(name && { name }), ...(title && !link && { title }), ...(description && { description }),
    ...(style.get('visibility') === 'hidden' && { hidden: true }), ...(link && { link }), ...(locks.length && { locks }),
  };
}

function bodyOf(source: Source, props: ArtProps): TextBody {
  const own = readStyle(partOf(source, 'v:textbox')('style')), columns = Number(own.get('mso-column-count')), gap = length(own.get('mso-column-margin')), turned = degrees(own.get('mso-rotate'));
  return {
    ...readBody(props), ...(columns > 1 && { columns }), ...(gap !== undefined && { columnGap: gap }), ...(turned && { rotation: turned }),
    ...(own.get('mso-layout-flow-alt') === 'top-to-bottom' && { direction: 'mongolian' }),
  };
}
