// What PowerPoint says about a shape beside Office Art's records (OfficeArtClientData, MS-PPT 2.7.3): which placeholder
// it is, its links, the object it shows, how it is animated.
import { CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, type ArtShape, type Box } from '../../core/ole/art/index.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import type { Placeholder } from '../../core/drawing/model.ts';
import { points, T } from './names.ts';
import { PLACEHOLDERS, SIZES } from './placeholders.ts';
import { added } from './tags.ts';

export interface Client {
  readonly placeholder?: { readonly position: number; readonly kind: Omit<Placeholder, 'index'> };
  readonly click?: OleRecord;
  readonly hover?: OleRecord;
  readonly object?: number;                // of the list of external objects
  readonly animation?: OleRecord;          // AnimationInfoContainer
  readonly recolor?: OleRecord;
  readonly id?: number;                    // of the shape in the DrawingML that PowerPoint 2007 and later know
  readonly nine?: OleRecord;               // formatting of the text that later versions have added
  readonly ten?: OleRecord;
  readonly text: readonly OleRecord[];
}

const u32 = ({ data }: OleRecord, at = 0): number | undefined => (at + 4 <= data.length ? new DataView(data.buffer, data.byteOffset).getUint32(at, true) : undefined);

export function readClient(shape: ArtShape): Client {
  const data = findRecord(shape.host, CLIENT_DATA), text = findRecord(shape.host, CLIENT_TEXT), list = data ? records(data) : [];
  const atom = findRecord(list, T.Placeholder), newer = findRecord(list, T.RoundTripNewPlaceholder)?.data[0], footer = findRecord(list, T.RoundTripFooterPlaceholder)?.data[0];
  const kind = PLACEHOLDERS[newer ?? atom?.data[4] ?? footer ?? 0], size = SIZES[atom?.data[5] ?? 0];
  const position = atom ? (u32(atom) ?? 0) | 0 : -1;
  const reference = findRecord(list, T.ExObjRef), number = findRecord(list, T.RoundTripShapeId);
  return {
    ...(kind && { placeholder: { position, kind: { ...kind, ...(size && size !== 'full' && { size }) } } }),
    ...optional('click', findRecord(list, T.Interactive, 0)), ...optional('hover', findRecord(list, T.Interactive, 1)),
    ...optional('object', reference && u32(reference)), ...optional('animation', findRecord(list, T.AnimationInfo)), ...optional('recolor', findRecord(list, T.Recolor)),
    ...optional('id', number && u32(number)), ...optional('nine', findRecord(added(list, 9), T.StyleTextProp9)), ...optional('ten', findRecord(added(list, 10), T.StyleTextProp10)),
    text: text ? records(text) : [],
  };
}

const optional = <K extends string, V>(name: K, value: V | undefined): { readonly [key in K]?: V } => (value === undefined ? {} : { [name]: value } as { readonly [key in K]: V });

// Top, left, right and bottom, in this order, as short numbers. Among long ones left is first, whatever [MS-PPT] says: PowerPoint
// reads and writes them so.
export function readAnchor(shape: ArtShape): Box | undefined {
  const data = findRecord(shape.host, CLIENT_ANCHOR)?.data;
  if (!data || data.length < 8) return undefined;
  const view = new DataView(data.buffer, data.byteOffset), long = data.length >= 16;
  const [first, second, right, bottom] = [0, 1, 2, 3].map((i) => points(long ? view.getInt32(i * 4, true) : view.getInt16(i * 2, true))) as [number, number, number, number];
  const [left, top] = long ? [first, second] : [second, first];
  return { x: Math.min(left, right), y: Math.min(top, bottom), width: Math.abs(right - left), height: Math.abs(bottom - top) };
}
