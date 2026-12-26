// New drawings, as PowerPoint would make them, and putting them into a list. Their ids and names are given when they go in.
import type { Chart } from '../../chart/model.ts';
import type { Color } from '../../color.ts';
import type { Media } from '../../document/document.ts';
import type { Edit, Op, Path } from '../../document/op.ts';
import { entryOf } from '../../entries.ts';
import { textOf, type Blocks } from '../../text/content.ts';
import { isParagraph, richText, type RichText } from '../../text/text.ts';
import type { ChartFrame, DiagramFrame, Drawing, DrawingTable, Frame, Geometry, InkDrawing, LineEnd, Picture, Shape, ShapeStyle, TableFrame } from '../model.ts';
import { refit, settle } from './arrange.ts';
import { endsOf, lead, route, siteAt, type ConnectorEnd, type SitePlace } from './connect.ts';
import { Draft } from './draft.ts';
import { copies, newNumber } from './ids.ts';
import { addMedia, sizeOf } from './media.ts';
import { everyPlaced, listAround, placedIn, type DrawingOptions, type DrawingSelection } from './places.ts';
import { around, fromPage, groupsAround, middle, tidy, type Point } from './transform.ts';

type New<T extends Drawing> = Omit<T, 'id'>;
export type NewDrawing = New<Shape> | New<Picture> | New<ChartFrame> | New<TableFrame> | New<Extract<Drawing, { type: 'group' }>> | New<Extract<Drawing, { type: 'object' }>> | New<DiagramFrame> | New<InkDrawing>;

// ---- making them ----

const accent: Color = { theme: 'accent1' };
const SHAPE_STYLE: ShapeStyle = {
  line: { index: 2, color: { theme: 'accent1', changes: [['shade', 0.15]] } }, fill: { index: 1, color: accent }, effect: { index: 0, color: accent }, font: { role: 'minor', color: { theme: 'lt1' } },
};
const LINE_STYLE: ShapeStyle = { line: { index: 1, color: accent }, fill: { index: 0, color: accent }, effect: { index: 0, color: accent }, font: { role: 'minor', color: { theme: 'tx1' } } };

// What people call the common ones; the others are named after the preset.
const NAMES: Readonly<Record<string, string>> = {
  rect: 'Rectangle', roundRect: 'Rounded Rectangle', ellipse: 'Oval', triangle: 'Triangle', rtTriangle: 'Right Triangle', line: 'Straight Connector', straightConnector1: 'Straight Arrow Connector',
  bentConnector: 'Elbow Connector', curvedConnector: 'Curved Connector', wedgeRectCallout: 'Speech Bubble', cloud: 'Cloud', rightArrow: 'Right Arrow', star5: 'Star',
};
export const nameOf = (geometry: Geometry | undefined): string => {
  if (!geometry || !('preset' in geometry)) return geometry ? 'Freeform' : 'Rectangle';
  const { preset } = geometry, words = preset.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
  return entryOf(NAMES, preset) ?? entryOf(NAMES, preset.replace(/\d$/, '')) ?? words[0]!.toUpperCase() + words.slice(1);
};

export type NewShape = Partial<Omit<Shape, 'id' | 'text'>> & { readonly text?: Blocks };

// Its text is in the middle, but for paragraphs that say something else.
export const shape = (geometry: string | Geometry, frame: Frame, { text = '', body, ...more }: NewShape = {}): New<Shape> => ({
  type: 'shape', frame, geometry: typeof geometry === 'string' ? { preset: geometry } : geometry, text: centered(textOf(text)), body: { anchor: 'center', ...body }, style: SHAPE_STYLE, ...more,
});
const centered = ({ blocks }: RichText): RichText => ({ blocks: blocks.map((block) => (isParagraph(block) ? { ...block, props: { align: 'center', ...block.props } } : block)) });

// It grows with its text. One that is only clicked, not drawn out, does not break lines.
export const textBox = (frame: Frame, text: Blocks = '', { body, ...more }: Omit<NewShape, 'text'> = {}): New<Shape> => ({
  type: 'shape', name: 'TextBox', textBox: true, frame, geometry: { preset: 'rect' }, fill: { type: 'none' }, text: textOf(text),
  body: { wrap: frame.width > 0, fit: { type: 'shape' }, ...body }, ...more,
});

// For an equation that has no text around it: as large as that is, as in Office.
export const equationBox = (x: number, y: number): New<Shape> =>
  textBox({ x, y, width: 0, height: 0 }, '', { body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } });

const ARROW: LineEnd = { type: 'triangle' };

// `preset`: 'line', 'straightConnector1', 'bentConnector3' or 'curvedConnector3'.
export const line = (from: Point, to: Point, { preset = 'line', arrow, ...more }: Partial<New<Shape>> & { readonly preset?: string; readonly arrow?: 'start' | 'end' | 'both' } = {}): New<Shape> => ({
  type: 'shape', connector: {}, ...route({ at: from }, { at: to }, { preset }), style: LINE_STYLE,
  ...(arrow && { line: { ...(arrow !== 'end' && { head: ARROW }), ...(arrow !== 'start' && { tail: ARROW }) } }), ...more,
});

export const picture = (media: string, frame: Frame, more: Partial<New<Picture>> = {}): New<Picture> => ({
  type: 'picture', name: 'Picture', frame, locks: ['aspect'], image: { type: 'image', media }, ...more,
});

export const chart = (content: Chart, frame: Frame, more: Partial<New<ChartFrame>> = {}): New<ChartFrame> => ({ type: 'chart', name: 'Chart', frame, chart: content, ...more });

const ROW = 29.2;                          // what a row of 18 point text needs
const MEDIUM_STYLE = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';

export function table(rows: number, columns: number, frame: Omit<Frame, 'height'> & { readonly height?: number }, more: Partial<DrawingTable> = {}): New<TableFrame> {
  const height = Math.max(ROW, (frame.height ?? 0) / rows);
  return {
    type: 'table', name: 'Table', locks: ['group'], frame: { ...frame, height: height * rows },
    table: {
      style: MEDIUM_STYLE, parts: { firstRow: true, bandedRows: true },
      columns: Array.from({ length: columns }, () => ({ id: newNumber(), width: frame.width / columns })),
      rows: Array.from({ length: rows }, () => ({ id: newNumber(), height, cells: Array.from({ length: columns }, () => ({ text: richText() })) })),
      ...more,
    },
  };
}

// ---- putting them in ----

// What another one among these is to be called: what it is and the next number. A copy of 'Oval 3' has a number of its own.
export function namesIn(there: readonly Drawing[]): (drawing: NewDrawing | Drawing) => string {
  const used = new Set(there.map(({ name }) => name));
  let number = there.reduce((most, { name }) => Math.max(most, Number(/ (\d{1,6})$/.exec(name ?? '')?.[1] ?? 0)), 0);
  return (drawing) => {
    const { name } = drawing, [, base, old] = /^(.*?)(?: (\d+))?$/s.exec(name ?? (drawing.type === 'shape' ? nameOf(drawing.geometry) : drawing.type === 'group' ? 'Group' : 'Object'))!;
    if (name !== undefined && old !== undefined && !used.has(name)) return name;
    return `${name === undefined && old !== undefined ? `${base} ${old}` : base} ${++number}`;
  };
}

// Into the list at a path, in front of what is there or at a place in the order. Frames are those on the page.
export function insert<D>(document: D, list: Path, drawings: readonly (NewDrawing | Drawing)[], at?: number): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document), there = draft.get<readonly Drawing[]>(list) ?? [], index = Math.min(at ?? there.length, there.length);
  const naming = namesIn(there), made = copies(drawings.map((drawing): Drawing => {
    const frame = drawing.frame && tidy(fromPage(document, [...list, index], drawing.frame));
    return { ...drawing, id: newNumber(), name: naming(drawing), ...(frame && { frame }) } as Drawing;
  })).drawings;
  draft.insert(list, index, made);
  settle(draft, made.map((_, i) => [...list, index + i]), {});
  return { ops: draft.ops, selection: { drawings: made.map((_, i) => ({ path: [...list, index + i] })) } };
}

// A picture from a file, in its own size or smaller if there is less room, about a point or in the middle.
export function insertPicture<D>(document: D, list: Path, media: Media, room: Frame, options: { readonly at?: Point; readonly description?: string } = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document), id = addMedia(draft, media), size = sizeOf(media) ?? { width: 72, height: 72 };
  const scale = Math.min(1, room.width / size.width, room.height / size.height);
  const { ops, selection } = insert(draft.document, list, [picture(id, around(options.at ?? middle(room), size.width * scale, size.height * scale), options.description ? { description: options.description } : {})]);
  return { ops: [...draft.ops, ...ops], selection };
}

// ---- connectors ----

// Where an end of a connector goes: a point, or a connection site of a shape in the same list.
export type EndPlace = Point | SitePlace;
const isSite = (place: EndPlace): place is SitePlace => 'site' in place;

export function insertConnector<D>(document: D, list: Path, from: EndPlace, to: EndPlace, look: Parameters<typeof line>[2] = {}, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const ends = [from, to].map((place): ConnectorEnd => (isSite(place) ? endAt(document, list, place, options) : { at: place }));
  const { preset = 'straightConnector1' } = look;
  const made = { ...line(ends[0]!.at, ends[1]!.at, { ...look, preset }), ...route(ends[0]!, ends[1]!, { preset }) };
  // Glued after it is in, for a connector that comes in as a copy does not hold on to what it did not bring.
  const { ops, selection } = insert(document, list, [made]), draft = new Draft<unknown>(document);
  draft.add(ops);
  for (const [side, place] of [['start', from], ['end', to]] as const) if (isSite(place)) draft.set([...selection.drawings[0]!.path, 'connector', side], { shape: place.shape, site: place.site });
  return { ops: joined(ops, draft), selection };
}

const endAt = (document: unknown, list: Path, { shape: id, site }: SitePlace, options: DrawingOptions): ConnectorEnd => {
  for (const placed of everyPlaced(document, list, options)) {
    if (placed.drawing.id !== id) continue;
    const end = siteAt(placed, site, options);
    if (end) return end;
  }
  throw new RangeError(`There is no site ${site} of a shape ${id}`);
};

// The insertion with what was then set on it, as one operation.
function joined(ops: readonly Op[], draft: Draft<unknown>): readonly Op[] {
  const [first] = ops;
  if (!first || !('insert' in first)) return draft.ops;
  return [{ ...first, insert: [draft.get([...first.path, first.at])] }];
}

// Drags an end of a connector to a point, or glues it to a site.
export function setConnectorEnd<D>(document: D, selection: DrawingSelection, side: 'start' | 'end', to: EndPlace, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path, drawing, frame } of placedIn(document, selection, options, 'points').slice(0, 1)) {
    if (drawing.type !== 'shape' || !drawing.connector) continue;
    const list = listAround(document, path), placed = [...everyPlaced(document, list, options)];
    const held = (which: 'start' | 'end', at: Point): ConnectorEnd => {
      const glue = drawing.connector![which], shape = glue && placed.find((other) => other.drawing.id === glue.shape);
      return (shape && siteAt(shape, glue.site, options)) ?? { at };
    };
    const [start, end] = endsOf(frame), next = isSite(to) ? endAt(document, list, to, options) : { at: to };
    draft.set([...path, 'connector', side], isSite(to) ? { shape: to.shape, site: to.site } : undefined);
    lead(draft, path, frame, side === 'start' ? next : held('start', start), side === 'end' ? next : held('end', end));
    groupsAround(draft.document, path).forEach((group) => refit(draft, group.path, options));
  }
  return { ops: draft.ops, selection };
}
