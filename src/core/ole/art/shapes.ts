// The shapes of a drawing as the records have them (MS-ODRAW 2.2.13–2.2.18, 2.2.36–2.2.40): the tree of groups, each
// shape's type, flags, properties and places. What they mean is up to read.ts and the application, whose own records,
// where a shape is on the page and what text it has, are handed on as they are.
import type { Warning } from '../../document/document.ts';
import { findRecord, records, recordAt, type OleRecord } from '../records.ts';
import { PRIMARY, readProperties, SECONDARY, TERTIARY, type ArtProps } from './properties.ts';

export const DGG_CONTAINER = 0xf000, DG_CONTAINER = 0xf002, SPGR_CONTAINER = 0xf003, SP_CONTAINER = 0xf004, SOLVER_CONTAINER = 0xf005;
export const DGG = 0xf006, DG = 0xf008, SPGR = 0xf009, SP = 0xf00a, CHILD_ANCHOR = 0xf00f, CONNECTOR_RULE = 0xf012, SPLIT_COLORS = 0xf11e;
export const CLIENT_TEXT = 0xf00d, CLIENT_ANCHOR = 0xf010, CLIENT_DATA = 0xf011; // the application's

const FLAGS = ['group', 'child', 'patriarch', 'deleted', 'ole', 'master', 'flipH', 'flipV', 'connector', 'anchored', 'background', 'typed'] as const;
export type ShapeFlag = (typeof FLAGS)[number];

export interface ArtRect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface ArtShape {
  readonly id: number;
  readonly type: number;                   // MSOSPT: 1 rectangle, 75 picture, 202 text box…; 0 for one that brings its outline
  readonly flags: ReadonlySet<ShapeFlag>;
  readonly props: ArtProps;
  readonly inner?: ArtRect;                // of a group: the coordinates of its children
  readonly childAnchor?: ArtRect;          // in the coordinates of the group it is in
  readonly host: readonly OleRecord[];     // the application's records: CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT and any that are not known
  readonly children?: readonly ArtShape[];
  readonly at: number;                     // where its container begins in the data
}

export interface ArtConnection { readonly connector: number; readonly start: number; readonly end: number; readonly startSite: number; readonly endSite: number }

export interface ArtDrawing {
  readonly shapes: readonly ArtShape[];    // from the back to the front
  readonly background?: ArtShape;          // a shape of its own, for the page or slide
  readonly connections: readonly ArtConnection[];
}

const DEEPEST = 100;                       // groups in groups

// `container` is the drawing (Dg container) or the bytes that begin with it.
export function readShapes(container: OleRecord | Uint8Array, warn?: (warning: Warning) => void): ArtDrawing {
  const drawing = container instanceof Uint8Array ? recordAt(container, 0) : container;
  const found = drawing ? records(drawing) : [];
  const patriarch = findRecord(found, SPGR_CONTAINER);
  const rest = found.filter(({ type }) => type === SP_CONTAINER).map((record) => readShape(record)), background = rest.find(isBackground);
  const top = patriarch && readGroup(patriarch, 0, warn);
  const loose = rest.filter((shape) => shape !== background && !shape.flags.has('patriarch') && !shape.flags.has('deleted'));
  const solver = findRecord(found, SOLVER_CONTAINER);
  return {
    shapes: [...(top?.flags.has('patriarch') || top?.children?.length ? top.children ?? [] : top ? [top] : []), ...loose],
    ...(background && { background }),
    connections: solver ? records(solver).flatMap(readConnection) : [],
  };
}

const isBackground = ({ flags }: ArtShape): boolean => flags.has('background');

// That of a drawing alone, without its shapes.
export const readBackground = (drawing: OleRecord): ArtShape | undefined => records(drawing).filter(({ type }) => type === SP_CONTAINER).map((record) => readShape(record)).find(isBackground);

// The first shape in the container is the group itself.
export function readGroup(container: OleRecord, depth = 0, warn?: (warning: Warning) => void): ArtShape | undefined {
  const [first, ...rest] = records(container);
  if (!first) return undefined;
  if (depth > DEEPEST) {
    warn?.({ message: `Groups are nested more than ${DEEPEST} deep; what is further in was left out` });
    return undefined;
  }
  const group = first.type === SP_CONTAINER ? readShape(first) : undefined;
  const children = (group ? rest : [first, ...rest]).flatMap((record): ArtShape[] => {
    const shape = record.type === SP_CONTAINER ? readShape(record) : record.type === SPGR_CONTAINER ? readGroup(record, depth + 1, warn) : undefined;
    return shape && !shape.flags.has('deleted') ? [shape] : [];
  });
  return group ? { ...group, children } : undefined;
}

export function readShape(container: OleRecord): ArtShape {
  let id = 0, type = 0, flags: ReadonlySet<ShapeFlag> = new Set(), props: ArtProps = {}, inner: ArtRect | undefined, childAnchor: ArtRect | undefined;
  const host: OleRecord[] = [];
  for (const record of records(container)) {
    const { data } = record;
    switch (record.type) {
      case SP: {
        if (data.length < 8) break;
        const view = new DataView(data.buffer, data.byteOffset), bits = view.getUint32(4, true);
        [id, type] = [view.getUint32(0, true), record.instance];
        flags = new Set(FLAGS.filter((_, i) => bits & (1 << i)));
        break;
      }
      case PRIMARY: case SECONDARY: case TERTIARY: props = { ...props, ...readProperties(record) }; break;
      case SPGR: inner = readRect(data); break;
      case CHILD_ANCHOR: childAnchor = readRect(data); break;
      default: host.push(record);
    }
  }
  return { id, type, flags, props, ...(inner && { inner }), ...(childAnchor && { childAnchor }), host, at: container.at };
}

function readRect(data: Uint8Array): ArtRect | undefined {
  if (data.length < 16) return undefined;
  const view = new DataView(data.buffer, data.byteOffset);
  return { left: view.getInt32(0, true), top: view.getInt32(4, true), right: view.getInt32(8, true), bottom: view.getInt32(12, true) };
}

function readConnection({ type, data }: OleRecord): ArtConnection[] {
  if (type !== CONNECTOR_RULE || data.length < 24) return [];
  const view = new DataView(data.buffer, data.byteOffset), at = (index: number): number => view.getUint32(index * 4, true);
  return [{ start: at(1), end: at(2), connector: at(3), startSite: at(4), endSite: at(5) }];
}

// All shapes, those in groups after their group.
export function* allShapes(shapes: readonly ArtShape[]): Generator<ArtShape> {
  for (const shape of shapes) {
    yield shape;
    if (shape.children) yield* allShapes(shape.children);
  }
}
